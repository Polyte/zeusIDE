/**
 * Gateway port types.
 *
 * These mirror the shapes exported by `@zeuide/ai-gateway` so the real
 * tool-calling chat runner drops in at wiring time without changing this
 * package. They are intentionally re-declared locally (no hard dependency)
 * so the orchestration engine stays framework-agnostic and testable offline.
 */

export type Role = 'system' | 'user' | 'assistant' | 'tool';

export interface ChatMessage {
  role: Role;
  content: string;
  /** Tool name (for role:'tool' results) or optional speaker name. */
  name?: string;
  /** Correlates a role:'tool' result back to the assistant tool call. */
  toolCallId?: string;
}

export interface ToolDef {
  type: 'function';
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  tools?: ToolDef[];
  extra?: Record<string, unknown>;
}

/**
 * Streamed, incremental tool-call fragment. The gateway may split a single
 * tool call across many chunks; `index` identifies which call the fragment
 * belongs to, `argumentsDelta` is a slice of the (eventually complete) JSON
 * argument string.
 */
export interface ToolCallDelta {
  index: number;
  id?: string;
  name?: string;
  argumentsDelta?: string;
}

export interface ChatUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export interface ChatChunk {
  delta: string;
  finishReason?: string | null;
  usage?: ChatUsage;
  toolCalls?: ToolCallDelta[];
}

export interface ChatRunOpts {
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface ChatRunner {
  run(req: ChatRequest, opts?: ChatRunOpts): AsyncIterable<ChatChunk>;
}

/** A fully-assembled tool call, reconstructed from streamed {@link ToolCallDelta}s. */
export interface AssembledToolCall {
  index: number;
  id: string;
  name: string;
  /** Raw JSON argument string as produced by the model. */
  arguments: string;
}

/** Result of draining a {@link ChatRunner} stream into a single response. */
export interface AssembledResponse {
  text: string;
  toolCalls: AssembledToolCall[];
  finishReason: string | null;
  usage: ChatUsage;
}
