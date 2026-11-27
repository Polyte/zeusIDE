/**
 * Shared RPC contract between the ZeuIDE frontend and the backend AI service.
 *
 * IMPORTANT (security split): this file is imported by BOTH the frontend and the
 * backend, so it must NOT import `@zeuide/ai-gateway` or any provider code.
 * Everything here is plain data/interface shapes. The gateway, provider adapters
 * and API keys live exclusively in the `node` layer (see src/node). The frontend
 * only ever sees these erased types and talks to the backend over JSON-RPC.
 */

export const ZEU_AI_SERVICE_PATH = '/services/zeuide-ai';

export const ZeuAIService = Symbol('ZeuAIService');
export const ZeuAIClient = Symbol('ZeuAIClient');

/** A single chat message exchanged over RPC (mirrors the gateway shape, kept
 * local so the frontend never imports gateway types). */
export interface ZeuChatMessage {
    role: 'system' | 'user' | 'assistant';
    content: string;
}

/** The IDE task the request should be routed to by the gateway. */
export type ZeuTaskKind =
    | 'completion'
    | 'chat'
    | 'codegen'
    | 'debug'
    | 'review'
    | 'agent'
    | 'embeddings';

/** Parameters for a streaming chat/edit request. */
export interface ZeuChatParams {
    task: ZeuTaskKind;
    messages: ZeuChatMessage[];
    /** Optional explicit model override; otherwise the configured model is used. */
    model?: string;
    temperature?: number;
    maxTokens?: number;
}

/** Parameters for a single (non-streaming) inline code completion. */
export interface ZeuCompletionParams {
    /** Text before the cursor (already trimmed/capped by the caller). */
    prefix: string;
    /** Text after the cursor. */
    suffix: string;
    /** Editor language id (typescript, python, …) for prompt context. */
    languageId: string;
    model?: string;
    maxTokens?: number;
}

/**
 * Non-secret AI configuration the frontend derives from Theia preferences and
 * pushes to the backend. Secrets (API keys) are NEVER included here — the
 * backend resolves those itself from env/SecretStore. This keeps provider/model
 * selection user-driven while honouring the "no keys in the frontend" rule.
 */
export interface ZeuAIConfig {
    /** ollama | lmstudio | llamacpp | vllm | openai-compatible | gemini | zeuservice | … */
    provider: string;
    /** Explicit model; empty means "auto-pick from the provider". */
    model: string;
    /** Provider base URL; empty means "use the provider default". */
    baseUrl: string;
    /** Whether inline ghost-text completion is enabled. */
    completionEnabled: boolean;
    /** Optional per-task model overrides (task kind -> model id). */
    taskModels?: Partial<Record<ZeuTaskKind, string>>;
    /**
     * Local-only mode: when true the backend's egress gate rejects ALL cloud
     * providers unconditionally (consent is ignored). Local providers (ollama/
     * lmstudio/llamacpp/vllm) are unaffected. Mirrors `zeuide.security.localOnly`.
     */
    localOnly?: boolean;
    /**
     * What to do when the secret scanner finds secrets in an OUTBOUND payload to
     * a cloud provider: 'off' = don't scan, 'warn' = log + audit but send,
     * 'block' = refuse the request. Default 'warn'. Local calls are scanned for
     * audit but never blocked (data never leaves the machine).
     */
    secretScanPolicy?: 'off' | 'warn' | 'block';
}

/** A consent record surfaced to the frontend (no secrets). */
export interface ZeuConsentInfo {
    providerId: string;
    /** undefined = global (all workspaces). */
    workspace?: string;
    grantedAt: number;
}

/** A single secret-scanner finding surfaced to the frontend (value redacted). */
export interface ZeuSecretFinding {
    kind: string;
    description: string;
    /** Masked value — the raw secret never crosses RPC. */
    redacted: string;
    line: number;
    column: number;
    severity: string;
}

/**
 * A non-blocking notice that a cloud-bound payload contained secret(s) and was
 * sent anyway under the 'warn' policy. Surfaced as a dismissible banner — the
 * raw secret values NEVER cross RPC (only counts/kinds).
 */
export interface ZeuSecretWarning {
    /** Provider the payload was sent to (e.g. 'gemini'). */
    provider: string;
    /** Number of secret findings in the outbound payload. */
    count: number;
    /** Distinct finding kinds (e.g. 'aws-access-key', 'generic-api-key'). */
    kinds: string[];
    /** Task the request was routed to (chat, codegen, …). */
    task: ZeuTaskKind;
}

/** Security posture surfaced in the chat header / commands. */
export interface ZeuSecurityStatus {
    localOnly: boolean;
    secretScanPolicy: 'off' | 'warn' | 'block';
    consents: ZeuConsentInfo[];
}

export interface ZeuUsage {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
}

/** Result of a completed streaming request (also carries the full text so the
 * caller can apply it without having buffered every token). */
export interface ZeuChatResult {
    text: string;
    finishReason?: string | null;
    usage?: ZeuUsage;
    model?: string;
}

/** Status of the active provider/model, surfaced in the chat header. */
export interface ZeuAIStatus {
    /** Provider id as configured (ollama, lmstudio, …). */
    provider: string;
    /** Model the backend will use for chat (resolved, incl. auto-pick). */
    model: string;
    /** Base URL the provider talks to. */
    baseUrl: string;
    /** Whether the provider answered a health probe. */
    healthy: boolean;
    /** Human-readable detail (health detail, model count, or error). */
    detail?: string;
    /** Model ids discovered on the provider, when available. */
    availableModels?: string[];
    /** True when the backend fell back to the gateway MockProvider (no real
     * provider reachable). Lets the UI be honest about non-live answers. */
    usingMock: boolean;
}

/**
 * The backend AI service, exposed to the frontend over JSON-RPC.
 *
 * Streaming is delivered through the {@link ZeuAIClient} callback (`onToken`),
 * keyed by `requestId`. The returned promise resolves once the stream is fully
 * consumed (carrying the final text/usage) or rejects on error. Cancellation is
 * requested out-of-band via {@link cancel} (an AbortSignal cannot cross RPC).
 */
export interface ZeuAIService {
    /**
     * Push the (non-secret) AI config derived from frontend preferences. The
     * backend (re)builds its Gateway + providers from this. Call on startup and
     * whenever a `zeuide.ai.*` preference changes.
     */
    configure(config: ZeuAIConfig): Promise<void>;
    /** Current provider/model/health, probed live against the provider. */
    getStatus(): Promise<ZeuAIStatus>;
    /**
     * Stream a chat/edit response. Tokens arrive on the client's `onToken`.
     * Resolves with the assembled result when the stream ends.
     */
    chat(requestId: string, params: ZeuChatParams): Promise<ZeuChatResult>;
    /** Abort an in-flight {@link chat} request. No-op if unknown/finished. */
    cancel(requestId: string): Promise<void>;
    /**
     * Record the user's explicit consent to send data to a CLOUD provider. This
     * is the ONLY sanctioned way to lift the fail-closed egress block; it cannot
     * bypass the gate — it feeds it. Scope to a workspace to narrow the grant.
     */
    grantConsent(providerId: string, workspace?: string): Promise<void>;
    /** Revoke a previously granted cloud consent. */
    revokeConsent(providerId: string, workspace?: string): Promise<void>;
    /** Current security posture (local-only, scan policy, recorded consents). */
    getSecurityStatus(): Promise<ZeuSecurityStatus>;
    /**
     * Run the secret scanner over arbitrary text (powers "check exposed
     * secrets"). Findings are returned with values redacted.
     */
    scanForSecrets(text: string): Promise<ZeuSecretFinding[]>;
    /**
     * One-shot inline completion (no streaming — collected on the backend).
     * Returns the suggested insert text, or an empty string if none.
     */
    complete(params: ZeuCompletionParams): Promise<string>;
    /** Release the client reference on disconnect. */
    dispose(): void;
    setClient(client: ZeuAIClient | undefined): void;
}

/** Frontend-provided callback object for streaming tokens from the backend. */
export interface ZeuAIClient {
    /** An incremental token/delta for the given request. */
    onToken(requestId: string, token: string): void;
    /** The request finished successfully. */
    onDone(requestId: string, result: ZeuChatResult): void;
    /** The request failed. `message` is a real error (never a fake answer). */
    onError(requestId: string, message: string): void;
    /**
     * A cloud-bound payload contained secret(s) and was sent under the 'warn'
     * policy (nothing was blocked). Panel-level, not keyed by requestId — the UI
     * shows a dismissible banner. Fired in addition to the backend audit/log.
     */
    onSecretWarning(warning: ZeuSecretWarning): void;
}
