/**
 * Shared backend gateway holder for the ZeuIDE index + tools services.
 *
 * This is one of the few places (with the two service impls) where
 * `@zeuide/ai-gateway` is imported. It runs in the Theia backend (Node) process
 * and owns the single `Gateway` instance both services use, plus the two small
 * adapters that bridge the gateway to the framework-agnostic engine ports:
 *
 *   - {@link embeddingProvider} → implements `@zeuide/indexer`'s EmbeddingProvider
 *   - {@link chatRunner}        → implements `@zeuide/tools-core`'s ChatRunner
 *
 * The gateway-config pattern (provider/model/baseUrl from `zeuide.ai.*`
 * preferences, Ollama default, keys backend-only) mirrors
 * `zeuide-ai-chat/src/node/zeu-ai-service.ts`.
 */

import { injectable, inject } from '@theia/core/shared/inversify';
import { ILogger } from '@theia/core/lib/common/logger';
import {
    Gateway,
    createOllama,
    createLMStudio,
    createLlamaCpp,
    createVLLM,
    createGemini,
    OpenAICompatibleProvider,
    EnvSecretStore,
    secretKeyProvider,
    DEFAULT_BASES,
    type LLMProvider,
    type TaskKind,
    type TaskConfig,
    type ChatRequest as GatewayChatRequest
} from '@zeuide/ai-gateway';
import type { EmbeddingProvider } from '@zeuide/indexer';
import type { ChatRunner, ChatRequest as ToolsChatRequest, ChatChunk as ToolsChatChunk } from '@zeuide/tools-core';
import { AIToolsConfig } from '../common/protocol';

/** Chat/analysis model used when the provider lists nothing and the user has
 * not chosen one. A request with this model still hits a real provider and will
 * surface a real error if the model is absent. */
export const FALLBACK_CHAT_MODEL = 'qwen2.5:0.5b';

/** Default embeddings model. `nomic-embed-text` is the standard local embed
 * model for Ollama; pull it with `ollama pull nomic-embed-text`. */
export const DEFAULT_EMBED_MODEL = 'nomic-embed-text';

@injectable()
export class ZeuToolsGateway {

    @inject(ILogger)
    protected readonly logger: ILogger;

    protected config: AIToolsConfig = {
        provider: 'ollama',
        model: '',
        baseUrl: '',
        embedModel: ''
    };

    protected gatewayInstance: Gateway | undefined;
    protected primaryProvider: LLMProvider | undefined;

    protected readonly secrets = new EnvSecretStore({ prefix: 'ZEUIDE_' });

    configure(config: AIToolsConfig): void {
        this.config = config;
        this.rebuild();
        this.logger.info(
            `[zeuide-tools] configured provider=${config.provider} model=${config.model || '(auto)'} ` +
            `embedModel=${this.embedModel()} baseUrl=${config.baseUrl || '(default)'}`
        );
    }

    /** Chat/analysis model id (explicit > config > fallback). */
    chatModel(): string {
        return this.config.model || FALLBACK_CHAT_MODEL;
    }

    /** Embeddings model id (explicit > config > default). */
    embedModel(): string {
        return this.config.embedModel || DEFAULT_EMBED_MODEL;
    }

    provider(): LLMProvider {
        this.ensure();
        return this.primaryProvider!;
    }

    gateway(): Gateway {
        this.ensure();
        return this.gatewayInstance!;
    }

    baseUrl(): string {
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

    protected ensure(): void {
        if (!this.gatewayInstance) {
            this.rebuild();
        }
    }

    protected rebuild(): void {
        const { provider, baseUrl } = this.config;
        const p = this.createProvider(provider, baseUrl);
        this.primaryProvider = p;

        const chatModel = this.chatModel();
        const embedModel = this.embedModel();
        const tasks: TaskConfig = {};
        const taskKinds: TaskKind[] = ['completion', 'chat', 'codegen', 'debug', 'review', 'agent', 'embeddings'];
        for (const t of taskKinds) {
            tasks[t] = { provider: p.id, model: t === 'embeddings' ? embedModel : chatModel };
        }

        this.gatewayInstance = new Gateway({
            providers: [p],
            tasks,
            defaultTimeoutMs: 120_000
        });
    }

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

    /**
     * Adapter implementing `@zeuide/indexer`'s EmbeddingProvider over the
     * gateway's embeddings task. The indexer passes its configured embed model
     * id through `req.model`; the gateway routes it on the `embeddings` task.
     */
    embeddingProvider(): EmbeddingProvider {
        const gw = this.gateway();
        const model = this.embedModel();
        return {
            embed: (req, opts) =>
                gw.embedTask({ model: req.model || model, input: req.input }, opts)
        };
    }

    /**
     * Adapter implementing `@zeuide/tools-core`'s ChatRunner over the gateway's
     * task-routed streaming chat. The configured chat model is pinned so the
     * builder's advisory `model: 'default'` never leaks to the provider.
     */
    chatRunner(task: TaskKind): ChatRunner {
        const gw = this.gateway();
        const model = this.chatModel();
        return {
            run: (req: ToolsChatRequest, opts): AsyncIterable<ToolsChatChunk> =>
                gw.chatTask(
                    task,
                    { ...(req as unknown as GatewayChatRequest), model },
                    opts
                ) as AsyncIterable<ToolsChatChunk>
        };
    }
}
