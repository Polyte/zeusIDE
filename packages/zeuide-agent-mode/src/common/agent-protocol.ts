/**
 * Shared RPC contract between the ZeuIDE Agent Mode frontend and backend.
 *
 * SECURITY SPLIT (mirrors Phase 4's zeuide-ai-chat): this file is imported by
 * BOTH the frontend and the backend, so it MUST NOT import `@zeuide/agents-core`,
 * `@zeuide/ai-gateway` or any provider/orchestration code. Everything here is
 * plain data/interface shapes. The orchestration engine, the gateway, provider
 * adapters, API keys, the real FileSystem/CommandRunner and all effect execution
 * live EXCLUSIVELY in the `node` layer (see src/node). The frontend only ever
 * sees these erased shapes and talks to the backend over JSON-RPC.
 */

export const ZEU_AGENT_SERVICE_PATH = '/services/zeuide-agent-mode';

export const ZeuAgentService = Symbol('ZeuAgentService');
export const ZeuAgentClient = Symbol('ZeuAgentClient');

/** Execution modes and the read-only planning workflow. */
export type ZeuAgentMode = 'ask' | 'plan' | 'edit' | 'agent';

/** One of the 8 built-in specialized agents. */
export interface ZeuAgentInfo {
    id: string;
    role: string;
}

/** Non-secret config the frontend derives from preferences and pushes to the
 * backend. NO API keys ever appear here — the backend resolves those from env.
 * `workspaceRoot` is the file:// URI string of the open workspace root; the
 * backend confines all file operations beneath it. */
export interface ZeuAgentConfig {
    provider: string;
    model: string;
    baseUrl: string;
    /** file:// URI of the workspace root, or '' when no workspace is open. */
    workspaceRoot: string;
    defaultMode: ZeuAgentMode;
    maxSteps: number;
    maxTokens: number;
    /** Local-only mode: block ALL cloud egress regardless of consent. Default false. */
    localOnly?: boolean;
    /** Secret-scan policy for outbound (cloud) payloads. Default 'warn'. */
    secretScanPolicy?: 'off' | 'warn' | 'block';
}

/** Parameters to launch an agent task. */
export interface ZeuAgentTaskParams {
    agentId: string;
    mode: ZeuAgentMode;
    prompt: string;
    /** Optional override of the workspace root (file:// URI). */
    workspaceRoot?: string;
    /** When true, the orchestrator may route each plan step to a different
     * specialized agent (multi-agent team run) instead of forcing a single agent. */
    multiAgent?: boolean;
    /** User-reviewed plan steps to execute directly in Agent mode. */
    approvedSteps?: string[];
}

/** Token/step usage surfaced in the UI. */
export interface ZeuAgentUsage {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
}

/** A side-effecting action awaiting user approval (mirrors agents-core
 * PendingAction) plus a diff payload the UI renders for writes/deletes. */
export interface ZeuPendingAction {
    tool: string;
    summary: string;
    kind: 'write' | 'delete' | 'command' | 'other';
    details?: Record<string, unknown>;
    /** For write/delete: the file path. */
    path?: string;
    /** For write/delete: previous file contents ('' if new). */
    before?: string;
    /** For write: proposed new contents. */
    after?: string;
    /** Why a complete text diff could not be generated. */
    previewError?: string;
    /** For command: the command string. */
    command?: string;
}

/** A checkpoint the UI can roll back to. */
export interface ZeuCheckpoint {
    id: string;
    index: number;
    label?: string;
    createdAt: number;
    /** Number of file ops recorded since this checkpoint (0 = nothing to undo). */
    changeCount: number;
}

/** Result of a tool execution, surfaced in the log. */
export interface ZeuToolResult {
    ok: boolean;
    content: string;
    error?: string;
    denied?: boolean;
    data?: unknown;
}

/**
 * A single streamed event from a running agent task. This is a plain-data
 * projection of agents-core's `OrchestratorEvent` union (plus task-local ids),
 * re-declared locally so the frontend never imports engine types.
 */
export type ZeuAgentEvent =
    | { type: 'plan-created'; steps: Array<{ title: string; detail?: string; agentId?: string }> }
    | { type: 'step-started'; stepIndex: number; title: string; agentId: string }
    | { type: 'model-chunk'; stepIndex: number; delta: string }
    | { type: 'tool-called'; stepIndex: number; tool: string; args: unknown }
    | { type: 'tool-result'; stepIndex: number; tool: string; result: ZeuToolResult }
    | { type: 'approval-requested'; stepIndex: number; action: ZeuPendingAction }
    | { type: 'approval-decided'; stepIndex: number; action: ZeuPendingAction; approved: boolean }
    | { type: 'step-finished'; stepIndex: number; title: string; usage: ZeuAgentUsage }
    | { type: 'retry'; stepIndex: number; attempt: number; error: string }
    | { type: 'error'; stepIndex?: number; error: string }
    | { type: 'cloud-consent-required'; providerId: string; workspace: string }
    | { type: 'text-only-model'; model: string }
    | { type: 'budget-exceeded'; reason: string }
    | { type: 'cancelled'; reason: string }
    | { type: 'done'; usage: ZeuAgentUsage };

/** Final result of a task run. */
export interface ZeuAgentRunResult {
    stopReason: string;
    usage: ZeuAgentUsage;
    stepCount: number;
    checkpoints: ZeuCheckpoint[];
    /** Human-readable steps returned by Plan mode for review. */
    reviewPlan?: string[];
}

/** Provider/model health, surfaced in the panel header. */
export interface ZeuAgentStatus {
    provider: string;
    model: string;
    baseUrl: string;
    healthy: boolean;
    detail?: string;
    availableModels?: string[];
    usingMock: boolean;
    workspaceRoot: string;
}

/**
 * The backend Agent Mode service, exposed to the frontend over JSON-RPC.
 *
 * Streaming (events, approval requests) is delivered through the
 * {@link ZeuAgentClient} callback, keyed by `taskId`. Approvals are a real
 * round-trip: the backend pushes `onApprovalRequest(taskId, actionId, action)`
 * and blocks the engine until the frontend calls {@link approve}. Cancellation
 * is out-of-band via {@link cancel} (an AbortSignal cannot cross RPC).
 */
export interface ZeuAgentService {
    /** Push the (non-secret) config derived from preferences. */
    configure(config: ZeuAgentConfig): Promise<void>;
    /** Current provider/model/health + workspace root. */
    getStatus(): Promise<ZeuAgentStatus>;
    /** The 8 built-in agents (id + role). */
    listAgents(): Promise<ZeuAgentInfo[]>;
    /**
     * Start an agent task. Events stream to the client's `onEvent`; approvals to
     * `onApprovalRequest`. Resolves with the run result when the task ends, or
     * rejects on a hard error.
     */
    startTask(taskId: string, params: ZeuAgentTaskParams): Promise<ZeuAgentRunResult>;
    /** Resolve a pending approval (true = approve, false = reject). */
    approve(actionId: string, approved: boolean): Promise<void>;
    /** Abort an in-flight task. No-op if unknown/finished. */
    cancel(taskId: string): Promise<void>;
    /** List checkpoints recorded for a task's session. */
    listCheckpoints(taskId: string): Promise<ZeuCheckpoint[]>;
    /** Roll files back to the given checkpoint; returns the undone file paths. */
    rollback(taskId: string, checkpointId: string): Promise<string[]>;
    dispose(): void;
    setClient(client: ZeuAgentClient | undefined): void;
}

/** Frontend-provided callback object for streaming from the backend. */
export interface ZeuAgentClient {
    /** An orchestration event for the given task. */
    onEvent(taskId: string, event: ZeuAgentEvent): void;
    /** The engine requests approval; resolve via {@link ZeuAgentService.approve}. */
    onApprovalRequest(taskId: string, actionId: string, action: ZeuPendingAction): void;
    /** The task finished successfully. */
    onDone(taskId: string, result: ZeuAgentRunResult): void;
    /** The task failed with a real error (never a fake answer). */
    onError(taskId: string, message: string): void;
}
