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
    OpenAICompatibleProvider,
    EnvSecretStore,
    DEFAULT_BASES,
    type LLMProvider,
    type KeyProvider,
} from '@zeuide/ai-gateway';
import {
    ModelManagerService,
    ModelManagerClient,
    ModelManagerConfig,
    ProviderStatus,
    ProviderKind,
    ProviderTestResult,
    ModelEntry,
    ModelDetails,
    PullResult,
    PROVIDER_KINDS,
} from '../common/model-manager-protocol';
import { OllamaAdmin } from './ollama-admin';
import { usageTracker } from './usage-tracker';

/** Which providers are "cloud" (key-gated) vs local. */
const CLOUD_PROVIDERS: ReadonlySet<ProviderKind> = new Set<ProviderKind>(['gemini']);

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
        return results;
    }

    protected async probe(id: ProviderKind): Promise<ProviderStatus> {
        const tier: 'local' | 'cloud' = CLOUD_PROVIDERS.has(id) ? 'cloud' : 'local';
        const baseUrl = this.baseUrlFor(id);
        const keyName = id === 'openai-compatible' ? 'openai' : id;
        const status: ProviderStatus = {
            id,
            tier,
            baseUrl,
            reachable: false,
            hasKey: this.hasKeySync(keyName),
            active: id === this.config.provider,
        };
        try {
            const provider = this.buildProvider(id, baseUrl);
            const health = await provider.health();
            status.reachable = health.ok;
            status.latencyMs = health.latencyMs;
            status.modelCount = health.models;
            if (!health.ok) {
                status.detail = health.detail;
            }
        } catch (err) {
            status.detail = err instanceof Error ? err.message : String(err);
        }
        return status;
    }

    async testProvider(id: string): Promise<ProviderTestResult> {
        const kind = (PROVIDER_KINDS as string[]).includes(id) ? (id as ProviderKind) : 'ollama';
        const start = Date.now();
        try {
            const provider = this.buildProvider(kind, this.baseUrlFor(kind));
            const health = await provider.health();
            return {
                id,
                ok: health.ok,
                latencyMs: health.latencyMs ?? (Date.now() - start),
                modelCount: health.models,
                detail: health.ok ? undefined : health.detail,
            };
        } catch (err) {
            return {
                id,
                ok: false,
                latencyMs: Date.now() - start,
                detail: err instanceof Error ? err.message : String(err),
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
            return this.ollamaAdmin(providerId).listModels();
        }
        // Other providers: id-only listing via the gateway provider.
        const provider = this.buildProvider(kind, this.baseUrlFor(kind));
        const models = await provider.listModels();
        return models.map(m => ({ id: m.id }));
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
        this.logger.info(`[zeuide-model-manager] removed model '${model}'`);
    }

    // ---------- keys (write-only from the UI) ----------

    async setApiKey(provider: string, key: string): Promise<void> {
        if (key) {
            this.keys.set(provider, key);
            this.logger.info(`[zeuide-model-manager] stored API key for '${provider}' (backend-only)`);
        } else {
            this.keys.delete(provider);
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
}
