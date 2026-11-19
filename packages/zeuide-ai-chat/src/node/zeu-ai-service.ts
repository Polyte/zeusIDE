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
    OpenAICompatibleProvider,
    MockProvider,
    EnvSecretStore,
    secretKeyProvider,
    DEFAULT_BASES,
    isAbortError,
    type LLMProvider,
    type ChatMessage,
    type TaskKind,
    type TaskConfig
} from '@zeuide/ai-gateway';
import {
    ZeuAIService,
    ZeuAIClient,
    ZeuAIConfig,
    ZeuAIStatus,
    ZeuChatParams,
    ZeuChatResult,
    ZeuCompletionParams,
    ZeuTaskKind
} from '../common/protocol';

/** Sensible default model string when the provider lists nothing and the user
 * has not chosen one. Nothing is faked — a request with this model still hits a
 * real provider and will surface a real error if the model is absent. */
const FALLBACK_MODEL = 'llama3.2';

@injectable()
export class ZeuAIServiceImpl implements ZeuAIService {

    @inject(ILogger)
    protected readonly logger: ILogger;

    protected client: ZeuAIClient | undefined;

    protected config: ZeuAIConfig = {
        provider: 'ollama',
        model: '',
        baseUrl: '',
        completionEnabled: false
    };

    /** Built lazily / on configure(). */
    protected gateway: Gateway | undefined;
    protected primaryProvider: LLMProvider | undefined;
    protected usingMock = false;

    /** In-flight requests, for cancellation. */
    protected readonly inflight = new Map<string, AbortController>();

    /** Secrets come from the environment on the backend only. Cloud keys are read
     * as e.g. ZEUIDE_GEMINI / ZEUIDE_OPENROUTER; local providers need none. */
    protected readonly secrets = new EnvSecretStore({ prefix: 'ZEUIDE_' });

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
        this.rebuildGateway();
        this.logger.info(
            `[zeuide-ai] configured provider=${config.provider} model=${config.model || '(auto)'} ` +
            `baseUrl=${config.baseUrl || '(default)'} completion=${config.completionEnabled}`
        );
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
    }

    protected ensureGateway(): Gateway {
        if (!this.gateway) {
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
            case 'ollama':
            default: return DEFAULT_BASES.ollama;
        }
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
                const models = await provider.listModels();
                availableModels = models.map(m => m.id);
                // Auto-pick a model when the user didn't choose one.
                if (!this.config.model && availableModels.length > 0) {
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

    /** Resolve the model to send: explicit override > config.model > first listed
     * model on the provider > FALLBACK_MODEL. */
    protected async resolveModel(explicit?: string): Promise<string> {
        if (explicit) {
            return explicit;
        }
        if (this.config.model) {
            return this.config.model;
        }
        try {
            const models = await this.primaryProvider!.listModels();
            if (models.length > 0) {
                return models[0].id;
            }
        } catch {
            /* fall through */
        }
        return FALLBACK_MODEL;
    }

    async chat(requestId: string, params: ZeuChatParams): Promise<ZeuChatResult> {
        const gateway = this.ensureGateway();
        const controller = new AbortController();
        this.inflight.set(requestId, controller);

        const messages: ChatMessage[] = params.messages.map(m => ({ role: m.role, content: m.content }));
        const model = await this.resolveModel(params.model);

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
            const stream = gateway.chatTask(
                'completion',
                { model, messages: [system, user], maxTokens: params.maxTokens ?? 96, temperature: 0.1 },
                { signal: controller.signal, timeoutMs: 8_000 }
            );
            const collected = await collect(stream);
            return this.cleanCompletion(collected.text);
        } catch (err) {
            if (isAbortError(err)) {
                return '';
            }
            this.logger.warn(`[zeuide-ai] completion failed: ${err instanceof Error ? err.message : String(err)}`);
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
