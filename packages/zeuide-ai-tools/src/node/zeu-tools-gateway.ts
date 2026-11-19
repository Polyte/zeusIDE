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
import {
    EgressPolicy,
    InMemoryConsentStore,
    AuditLog,
    SecretScanner,
    isLocalProvider,
    SecretExposureError,
} from '@zeuide/security';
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

    // --- security: fail-closed egress gate + secret scan (mirrors ai-chat) ---
    protected readonly audit = new AuditLog();
    protected readonly consent = new InMemoryConsentStore();
    protected readonly egress = new EgressPolicy({ consent: this.consent, audit: this.audit, actor: 'ai-tools' });
    protected readonly secretScanner = new SecretScanner();
    protected secretScanPolicy: 'off' | 'warn' | 'block' = 'warn';

    configure(config: AIToolsConfig): void {
        this.config = config;
        this.egress.setLocalOnly(Boolean(config.localOnly));
        this.secretScanPolicy = config.secretScanPolicy ?? 'warn';
        this.rebuild();
        this.logger.info(
            `[zeuide-tools] configured provider=${config.provider} model=${config.model || '(auto)'} ` +
            `embedModel=${this.embedModel()} baseUrl=${config.baseUrl || '(default)'} ` +
            `localOnly=${this.egress.isLocalOnly()} secretScan=${this.secretScanPolicy}`
        );
    }

    /** Provider id as the egress gate sees it. */
    protected activeProviderId(): string {
        return this.primaryProvider?.id || this.config.provider;
    }

    /**
     * Fail-closed security pre-flight for an outbound model call (chat OR
     * embeddings). Mirrors `zeu-ai-service.enforceEgress`: the egress gate throws
     * `EgressDeniedError` for cloud-without-consent or local-only mode (local
     * providers pass), then the secret scanner blocks/warns per policy on cloud
     * calls. Invoked immediately before the gateway dispatch.
     */
    protected enforceEgress(outbound: string, messageCount: number, task: string): void {
        const providerId = this.activeProviderId();
        const isLocal = isLocalProvider(providerId, this.baseUrl());

        this.egress.requireEgressAllowed(providerId, isLocal, {
            task,
            messageCount,
            byteLength: Buffer.byteLength(outbound, 'utf8'),
        });

        if (this.secretScanPolicy === 'off') {
            return;
        }
        const findings = this.secretScanner.scan(outbound);
        if (findings.length === 0) {
            return;
        }
        const kinds = [...new Set(findings.map(f => f.kind))];
        if (isLocal) {
            this.logger.info(`[zeuide-tools] secret scan (local ${providerId}, ${task}): ${findings.length} finding(s) [${kinds.join(', ')}] — not blocked (local).`);
            return;
        }
        if (this.secretScanPolicy === 'block') {
            this.audit.record({ actor: 'ai-tools', action: 'secret.block', target: providerId, decision: 'block', detail: { count: findings.length, kinds, task } });
            throw new SecretExposureError(findings.length, kinds);
        }
        this.audit.record({ actor: 'ai-tools', action: 'secret.warn', target: providerId, decision: 'info', detail: { count: findings.length, kinds, task } });
        this.logger.warn(`[zeuide-tools] secret scan (cloud ${providerId}, ${task}): ${findings.length} finding(s) [${kinds.join(', ')}] — sending per 'warn' policy.`);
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
            embed: (req, opts) => {
                const inputs = Array.isArray(req.input) ? req.input : [req.input];
                // Fail-closed gate + secret scan before embeddings leave the process.
                this.enforceEgress(inputs.join('\n'), inputs.length, 'embeddings');
                return gw.embedTask({ model: req.model || model, input: req.input }, opts);
            }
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
            run: (req: ToolsChatRequest, opts): AsyncIterable<ToolsChatChunk> => {
                // Fail-closed gate + secret scan before any socket is opened.
                this.enforceEgress(req.messages.map(m => m.content).join('\n'), req.messages.length, task);
                return gw.chatTask(
                    task,
                    { ...(req as unknown as GatewayChatRequest), model },
                    opts
                ) as AsyncIterable<ToolsChatChunk>;
            }
        };
    }
}
