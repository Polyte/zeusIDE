/**
 * Shared RPC contract for the ZeuIDE AI Model Manager.
 *
 * SECURITY SPLIT (mirrors Phase 4's zeuide-ai-chat and Phase 6's agent-mode):
 * this file is imported by BOTH the frontend and the backend, so it MUST NOT
 * import `@zeuide/ai-gateway`, the Ollama admin client, or any provider/key
 * code. Everything here is plain data/interface shapes. The gateway, the
 * provider adapters, the Ollama management endpoints (/api/tags, /api/pull,
 * /api/delete, /api/show) and all API keys live EXCLUSIVELY in the `node` layer
 * (see src/node). The frontend only ever sees these erased shapes and talks to
 * the backend over JSON-RPC. API keys are write-only from the UI: a key is sent
 * to {@link ModelManagerService.setApiKey} and NEVER returned to the browser.
 */

export const ZEU_MODEL_MANAGER_SERVICE_PATH = '/services/zeuide-model-manager';

export const ModelManagerService = Symbol('ModelManagerService');
export const ModelManagerClient = Symbol('ModelManagerClient');

/** The provider kinds the manager knows how to probe. */
export type ProviderKind =
    | 'ollama'
    | 'lmstudio'
    | 'llamacpp'
    | 'vllm'
    | 'openai-compatible'
    | 'groq'
    | 'openrouter'
    | 'gemini'
    | 'venice'
    | 'opencode'
    | 'nvidia'
    | 'unified';

/** All provider kinds, in display order. Local first, cloud last. */
export const PROVIDER_KINDS: ProviderKind[] = [
    'ollama',
    'lmstudio',
    'llamacpp',
    'vllm',
    'openai-compatible',
    'groq',
    'openrouter',
    'gemini',
    'venice',
    'opencode',
    'nvidia',
    'unified',
];

/** Non-secret config the frontend derives from `zeuide.ai.*` preferences and
 * pushes to the backend. NO API keys here — those go through setApiKey only. */
export interface ModelManagerConfig {
    /** Active provider id (ollama | lmstudio | llamacpp | vllm | openai-compatible | gemini | venice | …). */
    provider: string;
    /** Active model id, '' = auto-pick. */
    model: string;
    /** Override base URL for the active provider, '' = provider default. */
    baseUrl: string;
    /** Per-task model overrides (task kind -> model id). */
    taskModels?: Record<string, string>;
}

/** Live status of one provider, from a real health probe. */
export interface ProviderStatus {
    id: ProviderKind;
    /** 'local' or 'cloud' — cloud providers need a key. */
    tier: 'local' | 'cloud';
    /** The base URL the probe hit. */
    baseUrl: string;
    /** Whether the provider answered a health probe. */
    reachable: boolean;
    /** Round-trip latency of the probe, ms. */
    latencyMs?: number;
    /** Number of models the provider reported (when reachable). */
    modelCount?: number;
    /** Error / health detail when not reachable. */
    detail?: string;
    /** Whether a key is configured for this provider (boolean only — the key
     * itself is NEVER sent to the frontend). */
    hasKey: boolean;
    /** True when this is the currently-active provider. */
    active: boolean;
}

/** Result of an explicit "Test" against one provider. */
export interface ProviderTestResult {
    id: string;
    ok: boolean;
    latencyMs: number;
    modelCount?: number;
    detail?: string;
}

/**
 * A user-added OpenAI-compatible endpoint. `keyEnv` is the NAME of a backend
 * environment variable — never an API key value. Only verified model ids are
 * persisted and shown in model dropdowns.
 */
export interface CustomModelConfigDto {
    id: string;
    label: string;
    baseUrl: string;
    keyEnv?: string;
    keyHeader?: string;
    models: string[];
    verifiedAt?: number;
}

/** Result of testing a custom endpoint (health + one real chat ping per model). */
export interface CustomModelTestResult {
    ok: boolean;
    providerId: string;
    /** Model ids that actually answered a chat request. */
    models: string[];
    latencyMs: number;
    detail?: string;
}

/** Result of a minimal live chat request against one specific model. */
export interface ModelPingResult {
    model: string;
    provider: string;
    ok: boolean;
    latencyMs: number;
    /** Short reply from the model (or the provider's error text on failure). */
    text: string;
}

/** One model listed on a provider, enriched where the provider exposes it. */
export interface ModelEntry {
    /** Model id / tag (e.g. 'qwen2.5:0.5b'). */
    id: string;
    /** On-disk size in bytes (Ollama), when known. */
    sizeBytes?: number;
    /** Parameter size label (e.g. '0.5B', '137M'), when known. */
    parameterSize?: string;
    /** Quantization label (e.g. 'Q4_K_M', 'F16'), when known. */
    quantization?: string;
    /** Context length in tokens, when known. */
    contextLength?: number;
    /** Capabilities (e.g. 'completion', 'tools', 'embedding'), when known. */
    capabilities?: string[];
    /** Model family (e.g. 'qwen2', 'nomic-bert'), when known. */
    family?: string;
    /** ISO timestamp the model was last modified, when known. */
    modifiedAt?: string;
}

/** Full details for one model, from Ollama /api/show where available. */
export interface ModelDetails {
    id: string;
    sizeBytes?: number;
    parameterSize?: string;
    quantization?: string;
    contextLength?: number;
    embeddingLength?: number;
    family?: string;
    families?: string[];
    capabilities?: string[];
    /** The model's declared architecture (from model_info), when present. */
    architecture?: string;
    /** First lines of the license, when present. */
    license?: string;
    /** Raw parameters block (Modelfile PARAMETER lines), when present. */
    parameters?: string;
    /** Template string, when present. */
    template?: string;
}

/** A single progress tick while pulling a model (from Ollama /api/pull NDJSON). */
export interface PullProgress {
    /** Status line, e.g. 'pulling manifest', 'downloading', 'verifying sha256', 'success'. */
    status: string;
    /** Layer digest currently downloading, when present. */
    digest?: string;
    /** Total bytes for the current layer, when present. */
    total?: number;
    /** Bytes completed for the current layer, when present. */
    completed?: number;
    /** Derived 0..100 percent for the current layer (total>0), else undefined. */
    percent?: number;
}

/** Final result of a pull. */
export interface PullResult {
    ok: boolean;
    model: string;
    /** The last status line seen (e.g. 'success'). */
    finalStatus: string;
    /** Number of NDJSON progress lines observed (proves the stream path ran). */
    lineCount: number;
    detail?: string;
}

/**
 * The backend Model Manager service, exposed over JSON-RPC.
 *
 * Pull progress streams through the {@link ModelManagerClient} callback, keyed
 * by `requestId` (mirrors Phase 4's token streaming). Everything else is a plain
 * request/response. All provider/network/key work stays in the backend.
 */
export interface ModelManagerService {
    /** Push the non-secret config derived from `zeuide.ai.*` preferences. */
    configure(config: ModelManagerConfig): Promise<void>;
    /** Probe every known provider and return live reachability/latency. */
    getProviders(): Promise<ProviderStatus[]>;
    /** Explicitly health-test one provider (ok + latency + model count). */
    testProvider(id: string): Promise<ProviderTestResult>;
    /** List models on a provider (default: the active one), enriched where possible. */
    listModels(providerId?: string): Promise<ModelEntry[]>;
    /** Full details for one model (Ollama /api/show). */
    showModel(id: string, providerId?: string): Promise<ModelDetails>;
    /** Send a minimal live chat request to one model to prove it works. */
    pingModel(model: string, providerId?: string): Promise<ModelPingResult>;
    /**
     * Download a model (Ollama /api/pull). Progress ticks stream to the client's
     * `onPullProgress(requestId, …)`; resolves with the final result.
     */
    pullModel(requestId: string, model: string, providerId?: string): Promise<PullResult>;
    /** Abort an in-flight pull. No-op if unknown/finished. */
    cancelPull(requestId: string): Promise<void>;
    /** Remove a local model (Ollama /api/delete). */
    deleteModel(model: string, providerId?: string): Promise<void>;
    /**
     * Store an API key for a provider, backend-only. The key is write-only from
     * the UI: it is kept in the backend process and NEVER returned. Passing an
     * empty string clears it.
     */
    setApiKey(provider: string, key: string): Promise<void>;
    /** Whether a key is configured for a provider (boolean only). */
    hasApiKey(provider: string): Promise<boolean>;
    /** Forget recorded failures so hidden endpoints/models can be re-tested. */
    resetUnavailable(): Promise<void>;
    /** List verified user-added endpoints (config only; no key values). */
    listCustomModels(): Promise<CustomModelConfigDto[]>;
    /** Test a custom endpoint without saving it. */
    testCustomModel(config: CustomModelConfigDto): Promise<CustomModelTestResult>;
    /** Test, then persist only the models that passed a real chat ping. */
    addCustomModel(config: CustomModelConfigDto): Promise<CustomModelTestResult>;
    /** Remove a custom endpoint and hide its models everywhere. */
    removeCustomModel(id: string): Promise<void>;
    dispose(): void;
    setClient(client: ModelManagerClient | undefined): void;
}

/** Frontend-provided callback object for streaming pull progress. */
export interface ModelManagerClient {
    /** A progress tick for an in-flight pull. */
    onPullProgress(requestId: string, progress: PullProgress): void;
}
