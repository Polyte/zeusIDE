/**
 * Backend implementation of {@link ModelManagerService}.
 *
 * This is the ONLY place (besides the dashboard service that delegates to it)
 * where `@zeuide/ai-gateway` providers and the Ollama management API are touched.
 * It runs in the Theia backend (Node) process. The frontend talks to it over
 * JSON-RPC and never sees provider code, base URLs it did not set, or API keys.
 *
 * Reuses the provider-construction pattern from `zeu-ai-service.ts` (Phase 4):
 * provider/baseUrl from pushed config, Ollama default, keys resolved backend-side
 * only. Ollama-specific management (pull/delete/show with enriched listing) goes
 * through {@link OllamaAdmin}; other providers get health + model listing via the
 * gateway provider interface.
 *
 * Pull progress streams to the frontend via the client callback, keyed by
 * requestId (mirrors Phase 4's token streaming). Each pull is also recorded in
 * the shared {@link usageTracker} so the Dashboard's "Active AI tasks" reflects
 * real in-flight work.
 */

import { injectable, inject } from '@theia/core/shared/inversify';
import { ILogger } from '@theia/core/lib/common/logger';
import {
    createOllama,
    createLMStudio,
    createLlamaCpp,
    createVLLM,
    createGemini,
    createGroq,
    createOpenRouter,
    createVeniceFromEnv,
    createOpenCode,
    createNvidia,
    createUnified,
    createCustomProvider,
    customSourceId,
    normalizeCustomId,
    collect,
    OpenAICompatibleProvider,
    EnvSecretStore,
    DEFAULT_BASES,
    type LLMProvider,
    type KeyProvider,
    type CustomModelConfig,
} from '@zeuide/ai-gateway';
import { getCustomModelStore } from '@zeuide/ai-gateway/node';
import {
    ModelManagerService,
    ModelManagerClient,
    ModelManagerConfig,
    ProviderStatus,
    ProviderKind,
    ProviderTestResult,
    ModelEntry,
    ModelDetails,
    ModelPingResult,
    PullResult,
    PROVIDER_KINDS,
    CustomModelConfigDto,
    CustomModelTestResult,
} from '../common/model-manager-protocol';
import { getSharedSecurity, getModelAvailability, hasProviderKey } from '@zeuide/security';
import { OllamaAdmin } from './ollama-admin';
import { usageTracker } from './usage-tracker';

/** Which providers are "cloud" (remote/key-gated or signed-header) vs local. */
const CLOUD_PROVIDERS: ReadonlySet<ProviderKind> = new Set<ProviderKind>([
    'gemini', 'groq', 'openrouter', 'venice', 'opencode', 'nvidia', 'unified'
]);

/** Cloud endpoints that are not usable until a backend key is configured.
 * `unified` is intentionally excluded: it can still serve local Ollama models
 * even when every cloud source is unauthenticated. */
const KEY_REQUIRED_PROVIDERS: ReadonlySet<ProviderKind> = new Set<ProviderKind>([
    'gemini', 'groq', 'openrouter', 'venice', 'opencode', 'nvidia'
]);

@injectable()
export class ModelManagerServiceImpl implements ModelManagerService {

    @inject(ILogger)
    protected readonly logger: ILogger;

    protected client: ModelManagerClient | undefined;

    protected config: ModelManagerConfig = { provider: 'ollama', model: '', baseUrl: '' };

    /** API keys set from the UI, backend-only. Write-only from the frontend. */
    protected readonly keys = new Map<string, string>();

    /** Env-provided keys (e.g. ZEUIDE_GEMINI); read-only. */
    protected readonly secrets = new EnvSecretStore({ prefix: 'ZEUIDE_' });

    /** Same fail-closed egress gate used by chat / agent / tools. A ping is a
     * real model dispatch, so it must not bypass consent or local-only mode. */
    protected readonly security = getSharedSecurity();

    /** Shared record of endpoints/models that failed a REAL dispatch. Broken
     * entries are filtered out of every model list until they work again. */
    protected readonly availability = getModelAvailability();

    /** Verified user-added endpoints (backend-only, disk-backed). */
    protected readonly customModels = getCustomModelStore();

    /** In-flight pulls, for cancellation. */
    protected readonly inflight = new Map<string, AbortController>();

    setClient(client: ModelManagerClient | undefined): void {
        this.client = client;
    }

    dispose(): void {
        for (const ctrl of this.inflight.values()) {
            ctrl.abort();
        }
        this.inflight.clear();
        this.client = undefined;
    }

    async configure(config: ModelManagerConfig): Promise<void> {
        this.config = { ...config };
        this.logger.info(
            `[zeuide-model-manager] configured provider=${config.provider} ` +
            `model=${config.model || '(auto)'} baseUrl=${config.baseUrl || '(default)'}`
        );
    }

    // ---------- providers ----------

    /** Default base URL for a provider kind. */
    protected defaultBase(id: ProviderKind): string {
        switch (id) {
            case 'lmstudio': return DEFAULT_BASES.lmstudio;
            case 'llamacpp': return DEFAULT_BASES.llamacpp;
            case 'vllm': return DEFAULT_BASES.vllm;
            case 'gemini': return DEFAULT_BASES.gemini;
            case 'venice': return DEFAULT_BASES.venice;
            case 'opencode': return DEFAULT_BASES.opencode;
            case 'nvidia': return DEFAULT_BASES.nvidia;
            case 'unified': return DEFAULT_BASES.ollama;
            case 'groq': return DEFAULT_BASES.groq;
            case 'openrouter': return DEFAULT_BASES.openrouter;
            case 'openai-compatible': return this.config.baseUrl || DEFAULT_BASES.lmstudio;
            case 'ollama':
            default: return DEFAULT_BASES.ollama;
        }
    }

    /** Resolve the base URL to probe for a provider: the user's override applies
     * only to the active provider; others use their default. */
    protected baseUrlFor(id: ProviderKind): string {
        if (id === this.config.provider && this.config.baseUrl) {
            return this.config.baseUrl;
        }
        return this.defaultBase(id);
    }

    /** A key provider: UI-set key first, then env. */
    protected keyProvider(provider: string): KeyProvider {
        return () => {
            const ui = this.keys.get(provider);
            if (ui) {
                return ui;
            }
            return this.secrets.get(provider);
        };
    }

    protected hasKeySync(provider: string): boolean {
        return Boolean(this.keys.get(provider));
    }

    /** Build a gateway provider for a kind at a given base URL. */
    protected buildProvider(id: ProviderKind, baseURL: string): LLMProvider {
        switch (id) {
            case 'ollama':
                return createOllama({ baseURL });
            case 'lmstudio':
                return createLMStudio({ baseURL });
            case 'llamacpp':
                return createLlamaCpp({ baseURL });
            case 'vllm':
                return createVLLM({ baseURL });
            case 'gemini':
                return createGemini({ apiKey: this.keyProvider('gemini'), baseURL });
            case 'groq':
                return createGroq({ apiKey: this.keyProvider('groq'), baseURL });
            case 'openrouter':
                return createOpenRouter({ apiKey: this.keyProvider('openrouter'), baseURL });
            case 'venice':
                // Official OpenAI-compatible Venice API; key from the UI or
                // backend env (the browser endpoint forbids programmatic use).
                return createVeniceFromEnv({ baseURL, apiKey: this.keyProvider('venice') });
            case 'opencode':
                return createOpenCode({ baseURL, apiKey: this.keyProvider('opencode') });
            case 'nvidia':
                return createNvidia({ baseURL, apiKey: this.keyProvider('nvidia') });
            case 'unified':
                // One catalog over local Ollama + OpenCode + NVIDIA + Venice.
                // Callers use namespaced ids (e.g. `ollama/qwen2.5:0.5b`).
                return createUnified({
                    apiKeys: {
                        opencode: this.keyProvider('opencode'),
                        nvidia: this.keyProvider('nvidia'),
                        venice: this.keyProvider('venice'),
                    },
                    extraSources: this.customModels.unifiedSources(),
                });
            case 'openai-compatible':
                return new OpenAICompatibleProvider({
                    id: 'openai-compatible',
                    baseURL,
                    apiKey: this.keyProvider('openai'),
                });
            default:
                return createOllama({ baseURL });
        }
    }

    async getProviders(): Promise<ProviderStatus[]> {
        const results = await Promise.all(
            PROVIDER_KINDS.map(id => this.probe(id))
        );
        // "Remove non-working endpoints": a provider with a recorded failure
        // (unreachable, no key, or a failed dispatch) is not offered at all.
        // Refresh re-probes every kind, so a recovery brings it back.
        return results.filter(s => this.availability.isProviderUsable(s.id));
    }

    /** Keys are boolean-only in the frontend, but must include env keys here. */
    protected async keyConfigured(provider: string): Promise<boolean> {
        if (this.keys.has(provider) || hasProviderKey(provider, process.env)) {
            return true;
        }
        return Boolean(await this.secrets.get(provider));
    }

    /** Clear a "no key" marker once a key has actually been supplied. Other
     * failure reasons are left intact — a key alone does not prove the endpoint
     * can dispatch a chat. */
    protected reviveAfterKey(id: ProviderKind): void {
        const recorded = this.availability.listProviderRecords()
            .find(r => r.providerId === id);
        if (recorded?.reason === 'no API key configured') {
            this.availability.markProvider({ providerId: id, ok: true });
        }
    }

    protected async probe(id: ProviderKind): Promise<ProviderStatus> {
        const tier: 'local' | 'cloud' = CLOUD_PROVIDERS.has(id) ? 'cloud' : 'local';
        const baseUrl = this.baseUrlFor(id);
        const keyName = id === 'openai-compatible' ? 'openai' : id;
        const hasKey = await this.keyConfigured(keyName);
        const status: ProviderStatus = {
            id,
            tier,
            baseUrl,
            reachable: false,
            hasKey: KEY_REQUIRED_PROVIDERS.has(id) ? hasKey : (this.hasKeySync(keyName) || hasKey),
            active: id === this.config.provider,
        };
        if (KEY_REQUIRED_PROVIDERS.has(id) && !hasKey) {
            status.detail = 'no API key configured';
            this.availability.markProvider({ providerId: id, ok: false, reason: status.detail });
            return status;
        }
        try {
            const provider = this.buildProvider(id, baseUrl);
            const health = await provider.health();
            status.reachable = health.ok;
            status.latencyMs = health.latencyMs;
            status.modelCount = health.models;
            if (!health.ok) {
                status.detail = health.detail;
                this.availability.markProvider({ providerId: id, ok: false, reason: health.detail ?? 'health check failed' });
            } else {
                this.reviveAfterKey(id);
            }
        } catch (err) {
            status.detail = err instanceof Error ? err.message : String(err);
            this.availability.markProvider({ providerId: id, ok: false, reason: status.detail });
        }
        return status;
    }

    async testProvider(id: string): Promise<ProviderTestResult> {
        const kind = (PROVIDER_KINDS as string[]).includes(id) ? (id as ProviderKind) : 'ollama';
        const start = Date.now();
        try {
            if (KEY_REQUIRED_PROVIDERS.has(kind) && !(await this.keyConfigured(kind))) {
                const detail = 'no API key configured';
                this.availability.markProvider({ providerId: kind, ok: false, reason: detail });
                return { id, ok: false, latencyMs: Date.now() - start, detail };
            }
            const provider = this.buildProvider(kind, this.baseUrlFor(kind));
            const health = await provider.health();
            this.availability.markProvider({
                providerId: kind,
                ok: health.ok,
                ...(health.ok ? {} : { reason: health.detail ?? 'health check failed' }),
            });
            return {
                id,
                ok: health.ok,
                latencyMs: health.latencyMs ?? (Date.now() - start),
                modelCount: health.models,
                detail: health.ok ? undefined : health.detail,
            };
        } catch (err) {
            const detail = err instanceof Error ? err.message : String(err);
            this.availability.markProvider({ providerId: kind, ok: false, reason: detail });
            return {
                id,
                ok: false,
                latencyMs: Date.now() - start,
                detail,
            };
        }
    }

    // ---------- models ----------

    protected activeProviderKind(providerId?: string): ProviderKind {
        const id = providerId || this.config.provider;
        return (PROVIDER_KINDS as string[]).includes(id) ? (id as ProviderKind) : 'ollama';
    }

    protected ollamaAdmin(providerId?: string): OllamaAdmin {
        return new OllamaAdmin(this.baseUrlFor(this.activeProviderKind(providerId)));
    }

    async listModels(providerId?: string): Promise<ModelEntry[]> {
        const kind = this.activeProviderKind(providerId);
        if (kind === 'ollama') {
            // Enriched listing via /api/tags (size + context + capabilities).
            return this.availability.filterModels(kind, await this.ollamaAdmin(providerId).listModels());
        }
        // Other providers: id-only listing via the gateway provider.
        const provider = this.buildProvider(kind, this.baseUrlFor(kind));
        const models = await provider.listModels();
        return this.availability.filterModels(kind, models).map(m => ({ id: m.id }));
    }

    async showModel(id: string, providerId?: string): Promise<ModelDetails> {
        const kind = this.activeProviderKind(providerId);
        if (kind !== 'ollama') {
            // No management detail endpoint for non-Ollama providers; return what
            // the listing knows so the UI still shows something real.
            const list = await this.listModels(providerId);
            const found = list.find(m => m.id === id);
            return { id, ...(found ?? {}) };
        }
        const admin = this.ollamaAdmin(providerId);
        let base: ModelEntry | undefined;
        try {
            const list = await admin.listModels();
            base = list.find(m => m.id === id);
        } catch {
            /* best-effort enrichment */
        }
        return admin.showModel(id, base);
    }

    /**
     * Minimal live chat dispatch against one model. This proves the whole path
     * works (provider construction, backend key, egress consent, network and
     * streaming), not just that a /models catalog answered.
     */
    async pingModel(model: string, providerId?: string): Promise<ModelPingResult> {
        const kind = this.activeProviderKind(providerId);
        const baseUrl = this.baseUrlFor(kind);
        const started = Date.now();
        const messages = [
            { role: 'system' as const, content: 'You are a connectivity probe. Reply with exactly PONG and nothing else.' },
            { role: 'user' as const, content: 'ping' },
        ];
        try {
            // A ping is a real dispatch: apply the same fail-closed gate as chat.
            this.security.enforceEgress({
                providerId: kind,
                baseUrl,
                outbound: messages.map(m => m.content).join('\n'),
                task: 'chat',
                messageCount: messages.length,
                actor: 'zeuide-model-manager',
            });
            const provider = this.buildProvider(kind, baseUrl);
            const result = await collect(provider.chat({
                model,
                messages,
                temperature: 0,
                // Some local models emit "thinking" tokens first; 16 can be
                // exhausted before any visible reply appears.
                maxTokens: 64,
            }));
            const text = result.text.trim();
            const ok = text.length > 0;
            const reason = ok ? undefined : 'empty response';
            this.availability.markModel({ providerId: kind, modelId: model, ok, ...(reason ? { reason } : {}) });
            if (ok && kind === 'unified') {
                // A successful namespaced dispatch proves that source works.
                const source = model.split('/')[0];
                if (source && source !== 'unified') {
                    this.availability.markProvider({ providerId: source, ok: true });
                }
            }
            return {
                model,
                provider: kind,
                ok,
                latencyMs: Date.now() - started,
                text: text.slice(0, 400) || '(empty response)',
            };
        } catch (err) {
            const detail = err instanceof Error ? err.message : String(err);
            this.availability.markModel({ providerId: kind, modelId: model, ok: false, reason: detail });
            return {
                model,
                provider: kind,
                ok: false,
                latencyMs: Date.now() - started,
                text: detail,
            };
        }
    }

    async pullModel(requestId: string, model: string, providerId?: string): Promise<PullResult> {
        const kind = this.activeProviderKind(providerId);
        if (kind !== 'ollama') {
            throw new Error(
                `Model download is only supported for the Ollama provider (active: ${kind}). ` +
                `Switch zeuide.ai.provider to 'ollama' to pull local models.`
            );
        }
        const controller = new AbortController();
        this.inflight.set(requestId, controller);
        const task = usageTracker.start({ kind: 'pull', label: `Pull ${model}`, model, provider: 'ollama' });

        try {
            const admin = this.ollamaAdmin(providerId);
            const { lineCount, finalStatus } = await admin.pull(
                model,
                p => {
                    if (p.percent !== undefined) {
                        task.progress(p.percent);
                    }
                    this.client?.onPullProgress(requestId, p);
                },
                controller.signal,
            );
            const ok = /success/i.test(finalStatus) || lineCount > 0;
            task.finish({ ok });
            this.logger.info(
                `[zeuide-model-manager] pull '${model}' done: ${lineCount} progress lines, final='${finalStatus}'`
            );
            return { ok, model, finalStatus: finalStatus || 'done', lineCount };
        } catch (err) {
            task.finish({ ok: false });
            const detail = err instanceof Error ? err.message : String(err);
            this.logger.error(`[zeuide-model-manager] pull '${model}' failed: ${detail}`);
            return { ok: false, model, finalStatus: 'error', lineCount: 0, detail };
        } finally {
            this.inflight.delete(requestId);
        }
    }

    async cancelPull(requestId: string): Promise<void> {
        const ctrl = this.inflight.get(requestId);
        if (ctrl) {
            ctrl.abort();
            this.inflight.delete(requestId);
        }
    }

    async deleteModel(model: string, providerId?: string): Promise<void> {
        const kind = this.activeProviderKind(providerId);
        if (kind !== 'ollama') {
            throw new Error(
                `Model removal is only supported for the Ollama provider (active: ${kind}).`
            );
        }
        await this.ollamaAdmin(providerId).delete(model);
        this.availability.markModel({ providerId: kind, modelId: model, ok: true });
        this.logger.info(`[zeuide-model-manager] removed model '${model}'`);
    }

    // ---------- custom endpoints (user-added, verified before saving) ----------

    async listCustomModels(): Promise<CustomModelConfigDto[]> {
        return this.customModels.list();
    }

    protected toCustomConfig(dto: CustomModelConfigDto): CustomModelConfig {
        return {
            id: normalizeCustomId(dto.id),
            label: dto.label || dto.id,
            baseUrl: dto.baseUrl.trim().replace(/\/+$/, ''),
            ...(dto.keyEnv ? { keyEnv: dto.keyEnv.trim() } : {}),
            ...(dto.keyHeader ? { keyHeader: dto.keyHeader.trim() } : {}),
            models: dto.models.map(m => m.trim()).filter(Boolean),
        };
    }

    protected async pingCustomModel(
        provider: LLMProvider,
        sourceId: string,
        baseUrl: string,
        model: string,
    ): Promise<boolean> {
        const messages = [
            { role: 'system' as const, content: 'You are a connectivity probe. Reply with exactly PONG and nothing else.' },
            { role: 'user' as const, content: 'ping' },
        ];
        this.security.enforceEgress({
            providerId: sourceId,
            baseUrl,
            outbound: messages.map(m => m.content).join('\n'),
            task: 'chat',
            messageCount: messages.length,
            actor: 'zeuide-model-manager',
        });
        const result = await collect(provider.chat({
            model,
            messages,
            temperature: 0,
            maxTokens: 64,
        }));
        return result.text.trim().length > 0;
    }

    /** Test (and optionally save) a user-added OpenAI-compatible endpoint.
     * Only models that answer a real chat ping are kept. */
    protected async verifyCustom(
        dto: CustomModelConfigDto,
        persist: boolean,
    ): Promise<CustomModelTestResult> {
        const started = Date.now();
        const config = this.toCustomConfig(dto);
        const sourceId = customSourceId(config);
        try {
            if (!config.baseUrl) {
                throw new Error('Base URL is required (include the /v1 segment).');
            }
            if (config.keyEnv) {
                const key = process.env[config.keyEnv];
                if (!key) {
                    throw new Error(`Environment variable '${config.keyEnv}' is not set on the backend.`);
                }
            }
            // The user explicitly initiated this connection from the UI. Grant
            // consent for THIS source id so a remote endpoint can be tested;
            // localhost endpoints are always local and need no grant.
            this.security.grantConsent(sourceId);
            const provider = createCustomProvider(config);
            const health = await provider.health();
            if (!health.ok) {
                throw new Error(health.detail ?? 'endpoint health check failed');
            }
            // `/models` is optional on OpenAI-compatible servers. A user-entered
            // model id is enough to test and to appear in the dropdown later.
            const discovered = await provider.listModels().then(ms => ms.map(m => m.id)).catch(() => [] as string[]);
            const candidates = config.models.length ? config.models : discovered.slice(0, 1);
            if (candidates.length === 0) {
                throw new Error('No models were reported and no model id was entered.');
            }
            const working: string[] = [];
            for (const model of candidates) {
                try {
                    if (await this.pingCustomModel(provider, sourceId, config.baseUrl, model)) {
                        working.push(model);
                    }
                } catch (err) {
                    this.logger.warn(`[zeuide-model-manager] custom model '${model}' failed: ${String(err)}`);
                }
            }
            if (working.length === 0) {
                throw new Error('No entered model answered a real chat ping.');
            }
            if (persist) {
                this.customModels.upsert({ ...config, models: working, verifiedAt: Date.now() });
                this.availability.markProvider({ providerId: sourceId, ok: true });
                for (const model of working) {
                    this.availability.markModel({ providerId: sourceId, modelId: model, ok: true });
                }
                this.logger.info(
                    `[zeuide-model-manager] verified custom endpoint '${config.label}' ` +
                    `(${sourceId}) with ${working.length} working model(s)`
                );
            }
            return {
                ok: true,
                providerId: sourceId,
                models: working,
                latencyMs: Date.now() - started,
            };
        } catch (err) {
            const detail = err instanceof Error ? err.message : String(err);
            this.availability.markProvider({ providerId: sourceId, ok: false, reason: detail });
            return {
                ok: false,
                providerId: sourceId,
                models: [],
                latencyMs: Date.now() - started,
                detail,
            };
        }
    }

    async testCustomModel(dto: CustomModelConfigDto): Promise<CustomModelTestResult> {
        return this.verifyCustom(dto, false);
    }

    async addCustomModel(dto: CustomModelConfigDto): Promise<CustomModelTestResult> {
        return this.verifyCustom(dto, true);
    }

    async removeCustomModel(id: string): Promise<void> {
        const existing = this.customModels.get(id);
        this.customModels.remove(id);
        if (existing) {
            this.availability.clearProvider(customSourceId(existing));
        }
        this.logger.info(`[zeuide-model-manager] removed custom endpoint '${id}'`);
    }

    // ---------- keys (write-only from the UI) ----------

    async setApiKey(provider: string, key: string): Promise<void> {
        if (key) {
            this.keys.set(provider, key);
            // AI chat / Agent Mode / AI tools are separate service instances with
            // their own EnvSecretStore over process.env. Publish the UI-set key
            // there too so a key entered here actually reaches every consumer.
            await this.secrets.set(provider, key);
            // A new key can revive the endpoint and all its models; Refresh will
            // prove it with a real health ping before showing them again.
            this.availability.clearProvider(provider);
            this.logger.info(`[zeuide-model-manager] stored API key for '${provider}' (backend-only)`);
        } else {
            this.keys.delete(provider);
            await this.secrets.delete(provider);
            this.availability.markProvider({ providerId: provider, ok: false, reason: 'no API key configured' });
            this.logger.info(`[zeuide-model-manager] cleared API key for '${provider}'`);
        }
        // NOTE (keychain TODO): keys are held in this process's memory for the
        // session. A production build should persist them via the OS keychain
        // (e.g. @theia/core CredentialsService / keytar) — still backend-only.
    }

    async hasApiKey(provider: string): Promise<boolean> {
        if (this.keys.has(provider)) {
            return true;
        }
        return Boolean(await this.secrets.get(provider));
    }

    /** Forget recorded failures so hidden endpoints/models can be re-tested. */
    async resetUnavailable(): Promise<void> {
        this.availability.clearAll();
        this.logger.info('[zeuide-model-manager] cleared all recorded endpoint/model failures');
    }
}
