/**
 * Shared RPC contract between the ZeuIDE frontend and the backend
 * index/tools services.
 *
 * IMPORTANT (security split): this file is imported by BOTH the frontend and the
 * backend, so it must NOT import `@zeuide/ai-gateway`, `@zeuide/indexer`,
 * `@zeuide/tools-core` or any engine/provider code. Everything here is plain
 * data/interface shapes. The gateway, the vector store, the embedding provider,
 * the tool runners and any API keys live exclusively in the `node` layer
 * (see src/node). The frontend only ever sees these erased types and talks to
 * the backend over JSON-RPC.
 */

export const ZEU_INDEX_SERVICE_PATH = '/services/zeuide-index';
export const ZEU_TOOLS_SERVICE_PATH = '/services/zeuide-tools';

export const IndexService = Symbol('IndexService');
export const IndexClient = Symbol('IndexClient');
export const ToolsService = Symbol('ToolsService');
export const ToolsClient = Symbol('ToolsClient');

/**
 * Non-secret AI configuration the frontend derives from the `zeuide.ai.*`
 * Theia preferences and pushes to the backend. Secrets (API keys) are NEVER
 * included — the backend resolves those from env/SecretStore. Mirrors the
 * ai-chat config but adds the embeddings model used for the index.
 */
export interface AIToolsConfig {
    /** ollama | lmstudio | llamacpp | vllm | openai-compatible | gemini | … */
    provider: string;
    /** Chat/analysis model; empty means "auto-pick from the provider". */
    model: string;
    /** Provider base URL; empty means "use the provider default". */
    baseUrl: string;
    /** Embeddings model for the semantic index; empty means the default. */
    embedModel: string;
    /** Local-only mode: block ALL cloud egress regardless of consent. Default false. */
    localOnly?: boolean;
    /** Secret-scan policy for outbound (cloud) payloads. Default 'warn'. */
    secretScanPolicy?: 'off' | 'warn' | 'block';
}

// --------------------------------------------------------------------------
// Semantic search (Phase 5)
// --------------------------------------------------------------------------

/** A progress tick streamed to the UI while the index is (re)built. */
export interface IndexProgressEvent {
    phase: 'walk' | 'scan' | 'embed' | 'done' | 'error';
    filesTotal: number;
    filesScanned: number;
    filesToIndex: number;
    chunksEmbedded: number;
    chunksTotal: number;
    /** Human-readable detail (model, error message, …). */
    message?: string;
}

/** Current state of the index for a workspace, shown in the panel status line. */
export interface IndexStatus {
    /** True once an index exists on disk / in memory for the workspace. */
    indexed: boolean;
    /** Distinct files represented in the index. */
    fileCount: number;
    /** Chunks (vectors) stored in the index. */
    chunkCount: number;
    /** Embedding model the vectors were produced with. */
    embedModel: string;
    /** Vector dimension (real, discovered from the provider). */
    dimension: number;
    /** Absolute path of the persisted index db, when known. */
    dbPath?: string;
    /** True while a build/refresh is running. */
    building: boolean;
    /** Non-fatal note (e.g. "no embed model reachable"). */
    detail?: string;
}

/** One ranked search result (path + snippet + score + line range). */
export interface SearchHit {
    /** Absolute path on disk. */
    path: string;
    /** Path relative to the workspace root (for display). */
    relPath: string;
    /** 1-based first line of the chunk. */
    startLine: number;
    /** 1-based last line of the chunk. */
    endLine: number;
    /** Cosine similarity in [-1, 1]; higher is closer. */
    score: number;
    /** The chunk text. */
    snippet: string;
    /** Detected language id, when known. */
    language?: string;
}

export interface IndexService {
    /** Push the (non-secret) AI config; the backend (re)builds its Gateway. */
    configure(config: AIToolsConfig): Promise<void>;
    /** Current index status for the given workspace root. */
    getStatus(root: string): Promise<IndexStatus>;
    /**
     * Build or refresh the workspace index. Progress ticks arrive on the
     * {@link IndexClient} `onProgress`, keyed by `requestId`. `force` drops any
     * existing vectors first (full rebuild). Resolves with the final status.
     */
    indexWorkspace(requestId: string, root: string, force: boolean): Promise<IndexStatus>;
    /** Abort an in-flight {@link indexWorkspace} run. */
    cancel(requestId: string): Promise<void>;
    /** Ranked semantic search over the workspace index. */
    search(root: string, query: string, k: number): Promise<SearchHit[]>;
    dispose(): void;
    setClient(client: IndexClient | undefined): void;
}

export interface IndexClient {
    onProgress(requestId: string, event: IndexProgressEvent): void;
}

// --------------------------------------------------------------------------
// AI dev tools (Phase 7)
// --------------------------------------------------------------------------

export type ToolKind = 'review' | 'tests' | 'docs' | 'security' | 'explain' | 'sql' | 'debug';

/** Structured code-review finding (erased copy of the tools-core shape). */
export interface ReviewFindingDTO {
    severity: string;
    category: string;
    line: number | null;
    message: string;
    suggestion: string | null;
}

/** Structured security finding (erased copy of the tools-core shape). */
export interface SecurityFindingDTO {
    type: string;
    severity: string;
    line: number | null;
    message: string;
    remediation: string | null;
}

/** Parameters for a single tool invocation. */
export interface ToolRequest {
    kind: ToolKind;
    /** The code under analysis (selection or whole file). */
    code?: string;
    /** Editor language id (typescript, python, …). */
    language?: string;
    /** Absolute path of the active file, for framing + context retrieval. */
    filePath?: string;
    /** 1-based line where `code` starts in the file (so findings map back). */
    baseLine?: number;
    /** For the `explain`/`debug` tools: the error text. */
    error?: string;
    /** For the `sql` tool. */
    sql?: {
        mode: 'generate' | 'explain' | 'suggest-index';
        schema?: string;
        request?: string;
        query?: string;
        dialect?: string;
    };
    /** When true, retrieve project context from the index and feed it in. */
    useContext?: boolean;
    /** Workspace root (needed when `useContext`). */
    root?: string;
}

/** Result of a tool invocation. `text` is the rendered output for the channel. */
export interface ToolResult {
    kind: ToolKind;
    ok: boolean;
    /** True when the model reply could not be parsed into the expected shape. */
    parseError?: boolean;
    /** Human-readable rendered result for the output channel. */
    text: string;
    /** Structured findings for review (clickable in the UI). */
    reviewFindings?: ReviewFindingDTO[];
    /** Structured findings for the security scan. */
    securityFindings?: SecurityFindingDTO[];
    /** Model that actually served the response. */
    model?: string;
    /** Error message when `ok` is false (a real error, never a fake answer). */
    error?: string;
    /** Number of project-context chunks fed into the prompt. */
    contextUsed?: number;
}

export interface ToolsService {
    configure(config: AIToolsConfig): Promise<void>;
    /**
     * Run a tool. Raw model text streams to {@link ToolsClient} `onToken`
     * (keyed by `requestId`); the structured result resolves the promise and
     * is also delivered via `onDone`.
     */
    run(requestId: string, req: ToolRequest): Promise<ToolResult>;
    /** Abort an in-flight {@link run}. */
    cancel(requestId: string): Promise<void>;
    dispose(): void;
    setClient(client: ToolsClient | undefined): void;
}

export interface ToolsClient {
    onToken(requestId: string, token: string): void;
    onDone(requestId: string, result: ToolResult): void;
    onError(requestId: string, message: string): void;
}
