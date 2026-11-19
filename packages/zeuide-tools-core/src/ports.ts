/**
 * Loose coupling to the AI gateway.
 *
 * These are a LOCAL copy of the `@zeuide/ai-gateway` contract shapes. The tools
 * in this package depend only on these structural types, never on a concrete
 * gateway implementation, so the real `Gateway.chatTask(...)` (which implements
 * {@link ChatRunner}) drops in unchanged. The shapes are intentionally kept
 * structurally compatible with the gateway's `src/core/types.ts`:
 *   - `FinishReason` is widened to `string | null` here so any gateway finish
 *     reason (a narrower union) is assignable to a tools-core `ChatChunk`.
 *   - Only the fields the tools actually read are declared; a gateway chunk may
 *     carry extra fields (`toolCalls`, `model`, `raw`) and remains compatible.
 *
 * Nothing in this file imports a framework, Theia, Electron, or the gateway.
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
  stop?: string[];
  tools?: unknown[];
  /** Provider-specific escape hatch merged into the request body. */
  extra?: Record<string, unknown>;
}

export interface Usage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

/**
 * One streamed increment of a chat response. `delta` is the incremental text;
 * assemble a full response by concatenating `delta` across chunks (see
 * {@link collectText}).
 */
export interface ChatChunk {
  delta: string;
  finishReason?: string | null;
  usage?: Usage;
}

/** Per-call controls honoured by both providers and the gateway. */
export interface ChatRunnerOptions {
  /** Caller cancellation. Aborting stops streaming promptly. */
  signal?: AbortSignal;
  /** Per-request timeout in ms. */
  timeoutMs?: number;
}

/**
 * The thin port every tool streams through. The real `Gateway.chatTask(task)`
 * returns an object implementing this; tests pass a {@link MockChatRunner}.
 */
export interface ChatRunner {
  run(req: ChatRequest, opts?: ChatRunnerOptions): AsyncIterable<ChatChunk>;
}

/**
 * Drain a {@link ChatRunner} stream into the full concatenated text plus the
 * last seen finishReason/usage. Every tool uses this before parsing.
 */
export async function collectText(
  stream: AsyncIterable<ChatChunk>,
): Promise<{ text: string; finishReason: string | null; usage?: Usage }> {
  let text = '';
  let finishReason: string | null = null;
  let usage: Usage | undefined;
  for await (const chunk of stream) {
    if (chunk.delta) text += chunk.delta;
    if (chunk.finishReason !== undefined && chunk.finishReason !== null) {
      finishReason = chunk.finishReason;
    }
    if (chunk.usage) usage = chunk.usage;
  }
  return { text, finishReason, usage };
}

/**
 * Split a full reply string into `n`-character {@link ChatChunk}s, optionally
 * attaching a final finishReason/usage. Useful for building scripted replies.
 */
export function chunkText(
  text: string,
  opts: { chunkSize?: number; finishReason?: string | null; usage?: Usage } = {},
): ChatChunk[] {
  const size = Math.max(1, opts.chunkSize ?? 24);
  const chunks: ChatChunk[] = [];
  for (let i = 0; i < text.length; i += size) {
    chunks.push({ delta: text.slice(i, i + size) });
  }
  if (chunks.length === 0) chunks.push({ delta: '' });
  const last = chunks[chunks.length - 1]!;
  last.finishReason = opts.finishReason ?? 'stop';
  if (opts.usage) last.usage = opts.usage;
  return chunks;
}

/** A per-request script: either explicit chunks or a full-text reply. */
export type MockScript =
  | { chunks: ChatChunk[] }
  | { text: string; chunkSize?: number; finishReason?: string | null; usage?: Usage };

/**
 * Offline, deterministic {@link ChatRunner} for unit tests. It records every
 * request it receives and replays a scripted reply as streamed chunks. No
 * network, no live model.
 *
 * Construct with:
 *   - a plain string            -> replayed (chunked) for every request
 *   - a {@link MockScript}      -> one scripted reply for every request
 *   - an array of scripts       -> one per call, in order (then it throws)
 *   - a function (req) => script/string  -> computed per request
 */
export class MockChatRunner implements ChatRunner {
  /** Every request passed to {@link run}, in call order. */
  readonly requests: ChatRequest[] = [];

  private callIndex = 0;

  constructor(
    private readonly script:
      | string
      | MockScript
      | Array<string | MockScript>
      | ((req: ChatRequest, callIndex: number) => string | MockScript),
  ) {}

  /** The most recent request, or undefined if {@link run} was never called. */
  get lastRequest(): ChatRequest | undefined {
    return this.requests[this.requests.length - 1];
  }

  async *run(req: ChatRequest, opts?: ChatRunnerOptions): AsyncIterable<ChatChunk> {
    this.requests.push(req);
    const index = this.callIndex++;

    let picked: string | MockScript;
    if (typeof this.script === 'function') {
      picked = this.script(req, index);
    } else if (Array.isArray(this.script)) {
      const next = this.script[index];
      if (next === undefined) {
        throw new Error(
          `MockChatRunner: no scripted reply for call #${index} (only ${this.script.length} provided)`,
        );
      }
      picked = next;
    } else {
      picked = this.script;
    }

    const chunks = toChunks(picked);
    for (const chunk of chunks) {
      if (opts?.signal?.aborted) {
        throw new DOMException('The operation was aborted.', 'AbortError');
      }
      // Yield to the event loop so `await`/cancellation behave realistically.
      await Promise.resolve();
      yield chunk;
    }
  }
}

function toChunks(script: string | MockScript): ChatChunk[] {
  if (typeof script === 'string') return chunkText(script);
  if ('chunks' in script) return script.chunks;
  return chunkText(script.text, {
    chunkSize: script.chunkSize,
    finishReason: script.finishReason,
    usage: script.usage,
  });
}
