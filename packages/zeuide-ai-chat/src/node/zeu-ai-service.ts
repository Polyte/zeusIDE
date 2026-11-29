/**
 * Backend implementation of {@link ZeuAIService}.
 *
 * This is the ONLY place where `@zeuide/ai-gateway` (providers, egress, keys)
 * is imported. It runs in the Theia backend (Node) process. The frontend talks
 * to it exclusively over JSON-RPC and never sees provider code or API keys.
 *
 * Streaming over RPC: Theia's RPC is bidirectional. The frontend registers a
 * client callback object; we push each token through `client.onToken(id, …)` as
 * the gateway yields chunks, and resolve the method promise with the assembled
 * result when the stream ends. Cancellation can't cross RPC as an AbortSignal,
 * so the frontend calls `cancel(id)` and we abort the matching AbortController.
 */

import { injectable } from '@theia/core/shared/inversify';
import { ILogger } from '@theia/core/lib/common/logger';
import { inject } from '@theia/core/shared/inversify';
import {
    Gateway,
    collect,
    createOllama,
    createLMStudio,
    createLlamaCpp,
    createVLLM,
    createGemini,
    createGroq,
    createOpenRouter,
    createTrae,
    createVeniceFromEnv,
    createOpenCode,
    createNvidia,
    createUnified,
    OpenAICompatibleProvider,
    MockProvider,
    ZeuserviceProvider,
    EnvSecretStore,
    secretKeyProvider,
    DEFAULT_BASES,
    isAbortError,
    type LLMProvider,
    type ChatMessage,
    type TaskKind,
    type TaskConfig
} from '@zeuide/ai-gateway';
import { getCustomModelStore } from '@zeuide/ai-gateway/node';
import {
    getSharedSecurity,
    getModelAvailability,
    hasProviderKey,
    EgressDeniedError,
    SecretExposureError,
    type SecretFinding
} from '@zeuide/security';
import {
    ZeuAIService,
    ZeuAIClient,
    ZeuAIConfig,
    ZeuAIStatus,
    ZeuChatParams,
    ZeuChatResult,
    ZeuCompletionParams,
    ZeuTaskKind,
    ZeuSecurityStatus,
    ZeuSecretFinding
} from '../common/protocol';

/** Sensible default model string when the provider lists nothing and the user
 * has not chosen one. Nothing is faked — a request with this model still hits a
 * real provider and will surface a real error if the model is absent. */
const FALLBACK_MODEL = 'qwen3.5:9b';

/** Cloud providers that cannot dispatch without a backend key. */
const KEY_REQUIRED_PROVIDERS: ReadonlySet<string> = new Set([
    'gemini', 'groq', 'openrouter', 'venice', 'opencode', 'nvidia'
]);

@injectable()
export class ZeuAIServiceImpl implements ZeuAIService {

    @inject(ILogger)
    protected readonly logger: ILogger;

    protected client: ZeuAIClient | undefined;

    protected config: ZeuAIConfig = {
        provider: 'ollama',
        model: 'qwen3.5:9b',
        baseUrl: '',
        completionEnabled: false
    };

    /** Built lazily / on configure(). */
    protected gateway: Gateway | undefined;
    protected primaryProvider: LLMProvider | undefined;
    protected usingMock = false;

    /** In-flight requests, for cancellation. */
    protected readonly inflight = new Map<string, AbortController>();

    /** Changes when a custom endpoint is added/removed, so status refreshes
     * rebuild the unified provider and immediately show the new models. */
    protected customSourcesKey = '';

    /** Secrets come from the environment on the backend only. Cloud keys are read
     * as e.g. ZEUIDE_GEMINI / ZEUIDE_OPENROUTER; local providers need none. */
    protected readonly secrets = new EnvSecretStore({ prefix: 'ZEUIDE_' });

    // --- Security spine (backend-only, PROCESS-SHARED). The single fail-closed
    //     egress gate / consent pool / audit log / scan policy, shared with
    //     agent-mode and ai-tools so one consent grant covers all three. ---
    protected readonly security = getSharedSecurity();

    /** Shared with Model Manager: models that failed a real ping are removed. */
    protected readonly availability = getModelAvailability();

    setClient(client: ZeuAIClient | undefined): void {
        this.client = client;
    }

    dispose(): void {
        for (const ctrl of this.inflight.values()) {
            ctrl.abort();
        }
        this.inflight.clear();
        this.client = undefined;
    }

    async configure(config: ZeuAIConfig): Promise<void> {
        this.config = config;
        this.security.setLocalOnly(Boolean(config.localOnly));
        this.security.setSecretScanPolicy(config.secretScanPolicy ?? 'warn');
        this.rebuildGateway();
        this.logger.info(
            `[zeuide-ai] configured provider=${config.provider} model=${config.model || '(auto)'} ` +
            `baseUrl=${config.baseUrl || '(default)'} completion=${config.completionEnabled} ` +
            `localOnly=${this.security.isLocalOnly()} secretScan=${this.security.secretScanPolicy()}`
        );
    }

    /** Provider id actually targeted (honours the mock fallback). */
    protected activeProviderId(): string {
        return this.usingMock ? 'mock' : this.config.provider;
    }

    /**
     * The single egress chokepoint applied before any provider dispatch. For a
     * CLOUD provider with no consent (or in local-only mode) this THROWS before a
     * socket is ever opened. For LOCAL providers it passes freely. It also scans
     * the outbound text for secrets and, for cloud, blocks or warns per policy.
     *
     * Returns the scrubbed/original messages to send (identical here — redaction
     * is reserved for a future opt-in; we block or warn instead of silently
     * rewriting the user's prompt).
     */
    protected enforceEgress(messages: ChatMessage[], task: string): void {
        const providerId = this.activeProviderId();
        const baseUrl = this.providerBaseUrl();
        const outbound = messages.map(m => m.content).join('\n');

        // Fail-closed gate + secret scan on the PROCESS-SHARED spine. Throws
        // EgressDeniedError (cloud+no-consent / local-only) or SecretExposureError
        // ('block' policy with a secret bound for cloud); returns otherwise.
        const res = this.security.enforceEgress({
            providerId,
            baseUrl,
            outbound,
            task,
            messageCount: messages.length,
            actor: 'ai-chat'
        });

        if (res.findings.length > 0) {
            const kindList = [...new Set(res.findings.map(f => f.kind))];
            const kinds = kindList.join(', ');
            if (res.isLocal) {
                this.logger.info(`[zeuide-ai] secret scan (local ${providerId}): ${res.findings.length} finding(s) [${kinds}] — not blocked (local).`);
            } else if (res.warned) {
                this.logger.warn(`[zeuide-ai] secret scan (cloud ${providerId}): ${res.findings.length} finding(s) [${kinds}] — sending per 'warn' policy.`);
                // Surface a non-blocking banner to the panel (not for ghost-text
                // completion, where a banner would be noise). Counts/kinds only —
                // no raw secret value ever crosses RPC.
                if (task !== 'completion') {
                    this.client?.onSecretWarning({
                        provider: providerId,
                        count: res.findings.length,
                        kinds: kindList,
                        task: task as ZeuTaskKind
                    });
                }
            }
        }
    }

    protected toRpcFindings(findings: SecretFinding[]): ZeuSecretFinding[] {
        return findings.map(f => ({
            kind: f.kind,
            description: f.description,
            redacted: f.redacted,
            line: f.line,
            column: f.column,
            severity: f.severity
        }));
    }

    /** (Re)build the gateway + the active provider from the current config. */
    protected rebuildGateway(): void {
        this.usingMock = false;
        const { provider, baseUrl } = this.config;
        let p: LLMProvider;
        try {
            p = this.createProvider(provider, baseUrl);
        } catch (err) {
            this.logger.warn(`[zeuide-ai] provider '${provider}' init failed, using MockProvider: ${String(err)}`);
            p = this.createMock();
            this.usingMock = true;
        }
        this.primaryProvider = p;

        const model = this.config.model || FALLBACK_MODEL;
        const tasks: TaskConfig = {};
        const taskKinds: ZeuTaskKind[] = ['completion', 'chat', 'codegen', 'debug', 'review', 'agent', 'embeddings'];
        for (const t of taskKinds) {
            const perTask = this.config.taskModels?.[t];
            tasks[t as TaskKind] = { provider: p.id, model: perTask || model };
        }

        this.gateway = new Gateway({
            providers: [p],
            tasks,
            defaultTimeoutMs: 120_000
        });
        this.customSourcesKey = this.customSourcesSignature();
    }

    protected customSourcesSignature(): string {
        return getCustomModelStore().list()
            .map(c => `${c.id}:${c.models.join(',')}`)
            .join('|');
    }

    protected ensureGateway(): Gateway {
        const signature = this.customSourcesSignature();
        if (!this.gateway || signature !== this.customSourcesKey) {
            this.rebuildGateway();
        }
        return this.gateway!;
    }

    /** Map a provider id + base URL to a concrete gateway provider. */
    protected createProvider(id: string, baseUrl: string): LLMProvider {
        switch (id) {
            case 'ollama':
                return createOllama({ baseURL: baseUrl || DEFAULT_BASES.ollama });
            case 'lmstudio':
                return createLMStudio({ baseURL: baseUrl || DEFAULT_BASES.lmstudio });
            case 'llamacpp':
                return createLlamaCpp({ baseURL: baseUrl || DEFAULT_BASES.llamacpp });
            case 'vllm':
                return createVLLM({ baseURL: baseUrl || DEFAULT_BASES.vllm });
            case 'openai-compatible':
                // Generic OpenAI-compatible endpoint; key (if any) from env.
                return new OpenAICompatibleProvider({
                    id: 'openai-compatible',
                    baseURL: baseUrl || DEFAULT_BASES.lmstudio,
                    apiKey: secretKeyProvider(this.secrets, 'openai')
                });
            case 'gemini':
                return createGemini({
                    apiKey: secretKeyProvider(this.secrets, 'gemini'),
                    baseURL: baseUrl || DEFAULT_BASES.gemini
                });
            case 'groq':
                return createGroq({
                    apiKey: secretKeyProvider(this.secrets, 'groq'),
                    baseURL: baseUrl || DEFAULT_BASES.groq
                });
            case 'openrouter':
                return createOpenRouter({
                    apiKey: secretKeyProvider(this.secrets, 'openrouter'),
                    baseURL: baseUrl || DEFAULT_BASES.openrouter
                });
            case 'zeuservice':
                // Bridge to the stand-alone tool app; the tool owns its model
                // and keys, so no key is needed here.
                return new ZeuserviceProvider({ baseURL: baseUrl || DEFAULT_BASES.zeuservice });
            case 'trae':
                // TRAE IDE AI (Aha) endpoints — hosts extracted from the TRAE
                // build (see @zeuide/ai-gateway TRAE_ENDPOINTS). Key from
                // backend env (ZEUIDE_TRAE) and a cloud-egress consent.
                return createTrae({
                    apiKey: secretKeyProvider(this.secrets, 'trae')
                });
            case 'venice':
                // Official OpenAI-compatible Venice API; key from the backend
                // secret store or env (browser endpoint forbids programmatic use).
                return createVeniceFromEnv({
                    apiKey: secretKeyProvider(this.secrets, 'venice'),
                    baseURL: baseUrl || DEFAULT_BASES.venice,
                });
            case 'opencode':
                return createOpenCode({
                    apiKey: secretKeyProvider(this.secrets, 'opencode'),
                    baseURL: baseUrl || DEFAULT_BASES.opencode,
                });
            case 'nvidia':
                return createNvidia({
                    apiKey: secretKeyProvider(this.secrets, 'nvidia'),
                    baseURL: baseUrl || DEFAULT_BASES.nvidia,
                });
            case 'unified':
                return createUnified({
                    apiKeys: {
                        opencode: secretKeyProvider(this.secrets, 'opencode'),
                        nvidia: secretKeyProvider(this.secrets, 'nvidia'),
                        venice: secretKeyProvider(this.secrets, 'venice'),
                    },
                    extraSources: getCustomModelStore().unifiedSources(),
                });
            default:
                return createOllama({ baseURL: baseUrl || DEFAULT_BASES.ollama });
        }
    }

    /** A scripted mock used only when no real provider can be constructed. Its
     * answers are clearly labelled as mock so nothing masquerades as a model. */
    protected createMock(): MockProvider {
        return new MockProvider({
            id: 'mock',
            models: [{ id: 'mock-model' }],
            script: [
                '[mock] ',
                'No AI provider is reachable. ',
                'Configure zeuide.ai.provider / baseUrl and start a local model (e.g. Ollama).'
            ],
            delayMs: 10
        });
    }

    protected providerBaseUrl(): string {
        const { provider, baseUrl } = this.config;
        if (baseUrl) {
            return baseUrl;
        }
        switch (provider) {
            case 'lmstudio': return DEFAULT_BASES.lmstudio;
            case 'llamacpp': return DEFAULT_BASES.llamacpp;
            case 'vllm': return DEFAULT_BASES.vllm;
            case 'gemini': return DEFAULT_BASES.gemini;
            case 'groq': return DEFAULT_BASES.groq;
            case 'openrouter': return DEFAULT_BASES.openrouter;
            case 'zeuservice': return DEFAULT_BASES.zeuservice;
            case 'venice': return DEFAULT_BASES.venice;
            case 'opencode': return DEFAULT_BASES.opencode;
            case 'nvidia': return DEFAULT_BASES.nvidia;
            case 'unified': return DEFAULT_BASES.ollama;
            case 'ollama':
            default: return DEFAULT_BASES.ollama;
        }
    }

    /** Model ids that have not failed a real dispatch and whose source has a
     * key when one is required. Used for status lists and auto-picking, so a
     * broken model is never silently selected. */
    protected async usableModelIds(provider: LLMProvider, providerId: string): Promise<string[]> {
        const listed = this.availability.filterModels(providerId, await provider.listModels())
            .filter(model => !model.id.toLowerCase().includes('dolphin'));
        if (providerId !== 'unified') {
            if (KEY_REQUIRED_PROVIDERS.has(providerId)
                && !(hasProviderKey(providerId, process.env) || await this.secrets.get(providerId))) {
                return [];
            }
            return listed.map(m => m.id);
        }
        const sourceHasKey = new Map<string, boolean>();
        const out: string[] = [];
        for (const model of listed) {
            const slash = model.id.indexOf('/');
            if (slash > 0) {
                const source = model.id.slice(0, slash);
                if (KEY_REQUIRED_PROVIDERS.has(source)) {
                    if (!sourceHasKey.has(source)) {
                        sourceHasKey.set(source, Boolean(
                            hasProviderKey(source, process.env) || await this.secrets.get(source)
                        ));
                    }
                    if (!sourceHasKey.get(source)) {
                        continue;
                    }
                }
            }
            out.push(model.id);
        }
        return out;
    }

    protected markModelOutcome(providerId: string, modelId: string, ok: boolean, reason?: string): void {
        this.availability.markModel({
            providerId,
            modelId,
            ok,
            ...(ok || !reason ? {} : { reason }),
        });
    }

    async getStatus(): Promise<ZeuAIStatus> {
        this.ensureGateway();
        const provider = this.primaryProvider!;
        const baseUrl = this.providerBaseUrl();
        let healthy = false;
        let detail: string | undefined;
        let availableModels: string[] | undefined;
        let resolvedModel = this.config.model || FALLBACK_MODEL;

        try {
            const h = await provider.health();
            healthy = h.ok;
            detail = h.detail;
            try {
                availableModels = await this.usableModelIds(provider, this.config.provider);
                // Never auto-pick a model that is known to be broken.
                if (availableModels.length > 0 && !availableModels.includes(resolvedModel)) {
                    resolvedModel = availableModels[0];
                }
            } catch {
                /* listing is best-effort */
            }
        } catch (err) {
            healthy = false;
            detail = err instanceof Error ? err.message : String(err);
        }

        return {
            provider: this.usingMock ? 'mock' : this.config.provider,
            model: resolvedModel,
            baseUrl,
            healthy,
            detail,
            availableModels,
            usingMock: this.usingMock
        };
    }

    /** Resolve the model to send: explicit override > config.model > first USABLE
     * model on the provider > FALLBACK_MODEL. A configured model that has failed
     * a real dispatch is skipped. */
    protected async resolveModel(explicit?: string): Promise<string> {
        let available: string[] = [];
        try {
            available = await this.usableModelIds(this.primaryProvider!, this.config.provider);
        } catch {
            /* listing is best-effort; explicit choices still work */
        }
        if (explicit && (available.length === 0 || available.includes(explicit))) {
            return explicit;
        }
        if (this.config.model && (available.length === 0 || available.includes(this.config.model))) {
            return this.config.model;
        }
        if (available.length > 0) {
            return available[0];
        }
        return FALLBACK_MODEL;
    }

    async chat(requestId: string, params: ZeuChatParams): Promise<ZeuChatResult> {
        const gateway = this.ensureGateway();
        const controller = new AbortController();
        this.inflight.set(requestId, controller);

        const messages: ChatMessage[] = params.messages.map(m => ({ role: m.role, content: m.content }));
        const model = await this.resolveModel(params.model);

        // SECURITY: fail-closed egress gate + secret scan BEFORE any network I/O.
        // A cloud provider without consent (or local-only mode) throws here, so
        // nothing is ever sent silently; the error is delivered to the UI.
        try {
            this.enforceEgress(messages, params.task);
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            if (err instanceof EgressDeniedError || err instanceof SecretExposureError) {
                this.logger.warn(`[zeuide-ai] chat ${requestId} blocked: ${message}`);
            } else {
                this.logger.error(`[zeuide-ai] chat ${requestId} pre-flight error: ${message}`);
            }
            this.inflight.delete(requestId);
            this.client?.onError(requestId, message);
            throw new Error(message);
        }

        let text = '';
        let finishReason: string | null | undefined;
        let usage: ZeuChatResult['usage'];
        let servedModel: string | undefined;

        try {
            const stream = gateway.chatTask(
                params.task as TaskKind,
                {
                    model,
                    messages,
                    temperature: params.temperature,
                    maxTokens: params.maxTokens
                },
                { signal: controller.signal }
            );
            for await (const chunk of stream) {
                if (chunk.delta) {
                    text += chunk.delta;
                    this.client?.onToken(requestId, chunk.delta);
                }
                if (chunk.finishReason) {
                    finishReason = chunk.finishReason;
                }
                if (chunk.usage) {
                    usage = chunk.usage;
                }
                if (chunk.model) {
                    servedModel = chunk.model;
                }
            }
            const result: ZeuChatResult = { text, finishReason, usage, model: servedModel ?? model };
            this.markModelOutcome(this.config.provider, model, true);
            this.client?.onDone(requestId, result);
            return result;
        } catch (err) {
            if (isAbortError(err)) {
                // Cancellation is not an error condition; deliver what we have.
                const result: ZeuChatResult = { text, finishReason: 'stop', usage, model: servedModel ?? model };
                this.client?.onDone(requestId, result);
                return result;
            }
            const message = err instanceof Error ? err.message : String(err);
            this.markModelOutcome(this.config.provider, model, false, message);
            this.logger.error(`[zeuide-ai] chat ${requestId} failed: ${message}`);
            this.client?.onError(requestId, message);
            throw new Error(message);
        } finally {
            this.inflight.delete(requestId);
        }
    }

    async cancel(requestId: string): Promise<void> {
        const ctrl = this.inflight.get(requestId);
        if (ctrl) {
            ctrl.abort();
            this.inflight.delete(requestId);
        }
    }

    async grantConsent(providerId: string, workspace?: string): Promise<void> {
        const record = this.security.grantConsent(providerId, workspace);
        this.logger.info(`[zeuide-ai] consent GRANTED for cloud provider '${record.providerId}'${workspace ? ` (workspace ${workspace})` : ' (global)'} — shared across chat/agent/tools.`);
    }

    async revokeConsent(providerId: string, workspace?: string): Promise<void> {
        const removed = this.security.revokeConsent(providerId, workspace);
        this.logger.info(`[zeuide-ai] consent REVOKED for cloud provider '${providerId}' (${removed} record(s)).`);
    }

    async getSecurityStatus(): Promise<ZeuSecurityStatus> {
        const st = this.security.status();
        return {
            localOnly: st.localOnly,
            secretScanPolicy: st.secretScanPolicy,
            consents: st.consents.map(c => ({
                providerId: c.providerId,
                ...(c.workspace !== undefined ? { workspace: c.workspace } : {}),
                grantedAt: c.grantedAt
            }))
        };
    }

    async scanForSecrets(text: string): Promise<ZeuSecretFinding[]> {
        return this.toRpcFindings(this.security.scan(text));
    }

    async complete(params: ZeuCompletionParams): Promise<string> {
        const gateway = this.ensureGateway();
        const model = await this.resolveModel(params.model);
        const controller = new AbortController();
        // Keep completions snappy and cheap.
        const timeout = setTimeout(() => controller.abort(), 8_000);
        try {
            const system: ChatMessage = {
                role: 'system',
                content:
                    'You are a code completion engine. Continue the code at the cursor. ' +
                    'Output ONLY the raw code that should be inserted at the cursor — no prose, ' +
                    'no markdown fences, no explanations. Keep it short (a few lines at most).'
            };
            const user: ChatMessage = {
                role: 'user',
                content:
                    `Language: ${params.languageId}\n` +
                    `Complete the code at <CURSOR>.\n\n` +
                    `${params.prefix}<CURSOR>${params.suffix}`
            };
            // SECURITY: same fail-closed gate on the completion path (code context
            // is especially sensitive). Throws for cloud+no-consent before any I/O.
            this.enforceEgress([system, user], 'completion');
            const stream = gateway.chatTask(
                'completion',
                { model, messages: [system, user], maxTokens: params.maxTokens ?? 96, temperature: 0.1 },
                { signal: controller.signal, timeoutMs: 8_000 }
            );
            const collected = await collect(stream);
            this.markModelOutcome(this.config.provider, model, true);
            return this.cleanCompletion(collected.text);
        } catch (err) {
            if (isAbortError(err)) {
                return '';
            }
            const message = err instanceof Error ? err.message : String(err);
            this.markModelOutcome(this.config.provider, model, false, message);
            this.logger.warn(`[zeuide-ai] completion failed: ${message}`);
            return '';
        } finally {
            clearTimeout(timeout);
        }
    }

    /** Strip markdown fences / leading language tags a model may emit. */
    protected cleanCompletion(raw: string): string {
        let out = raw;
        const fence = out.match(/^```[a-zA-Z0-9]*\n([\s\S]*?)```\s*$/);
        if (fence) {
            out = fence[1];
        } else {
            out = out.replace(/^```[a-zA-Z0-9]*\n?/, '').replace(/```\s*$/, '');
        }
        return out;
    }
}
