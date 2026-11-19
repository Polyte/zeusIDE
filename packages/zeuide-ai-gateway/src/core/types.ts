/**
 * Core, framework-agnostic types for the ZeuIDE AI provider gateway.
 *
 * These describe the contract every provider adapter implements and the unified
 * request/response shapes the gateway routes over. Nothing here depends on a
 * specific provider or on Theia.
 */

export type Role = 'system' | 'user' | 'assistant' | 'tool';

export interface ChatMessage {
  role: Role;
  content: string;
  /** Optional name (OpenAI tool/function messages, Ollama "name"). */
  name?: string;
  /** For role==='tool': the id of the tool call this message answers. */
  toolCallId?: string;
}

/** A tool/function the model may call (OpenAI-compatible shape). */
export interface ToolDef {
  type: 'function';
  function: {
    name: string;
    description?: string;
    /** JSON Schema object describing the function parameters. */
    parameters?: Record<string, unknown>;
  };
}

/** Unified chat request. Providers map this onto their native wire format. */
export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  /** Stop sequences. */
  stop?: string[];
  /** Tools the model may invoke (if the provider/model supports it). */
  tools?: ToolDef[];
  /** Provider-specific escape hatch merged into the request body. */
  extra?: Record<string, unknown>;
}

export type FinishReason =
  | 'stop'
  | 'length'
  | 'tool_calls'
  | 'content_filter'
  | 'error'
  | null;

export interface Usage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

/** Incremental tool-call information carried on a streamed chunk. */
export interface ToolCallDelta {
  index: number;
  id?: string;
  name?: string;
  /** Incremental JSON string of the arguments. */
  argumentsDelta?: string;
}

/**
 * One streamed increment of a chat response. `delta` is the incremental text
 * (possibly empty, e.g. the final usage-only chunk). Assemble a full response
 * by concatenating `delta` across chunks (see `collect`).
 */
export interface ChatChunk {
  delta: string;
  finishReason?: FinishReason;
  usage?: Usage;
  toolCalls?: ToolCallDelta[];
  /** Model that actually served this chunk, when the provider reports it. */
  model?: string;
  /** Raw provider payload for this chunk (debugging / advanced use). */
  raw?: unknown;
}

export interface ModelInfo {
  id: string;
  name?: string;
  contextLength?: number;
  raw?: unknown;
}

export interface HealthStatus {
  ok: boolean;
  detail?: string;
  latencyMs?: number;
  /** Number of models the provider reported, when known. */
  models?: number;
}

export interface EmbedRequest {
  model: string;
  input: string | string[];
}

export interface EmbedResponse {
  model: string;
  /** One vector per input string (in input order). */
  embeddings: number[][];
  usage?: Usage;
}

/** Per-call controls honoured by both providers and the gateway. */
export interface ChatOptions {
  /** Caller cancellation. Aborting stops streaming promptly. */
  signal?: AbortSignal;
  /** Per-request timeout in ms. The gateway enforces this even if a provider does not. */
  timeoutMs?: number;
}

/**
 * The provider contract. Every adapter (Ollama, OpenAI-compatible, Gemini, a
 * test mock, ...) implements this. `embed` is optional.
 */
export interface LLMProvider {
  readonly id: string;
  listModels(signal?: AbortSignal): Promise<ModelInfo[]>;
  chat(req: ChatRequest, opts?: ChatOptions): AsyncIterable<ChatChunk>;
  embed?(req: EmbedRequest, opts?: ChatOptions): Promise<EmbedResponse>;
  health(signal?: AbortSignal): Promise<HealthStatus>;
}

/** Tasks the IDE routes to (potentially different) provider+model pairs. */
export type TaskKind =
  | 'completion'
  | 'chat'
  | 'codegen'
  | 'debug'
  | 'review'
  | 'agent'
  | 'embeddings';

export interface TaskRoute {
  provider: string;
  model: string;
  /** Ordered, explicit fallbacks tried (in order) when the primary fails. */
  fallbacks?: Array<{ provider: string; model: string }>;
}

export type TaskConfig = Partial<Record<TaskKind, TaskRoute>>;
