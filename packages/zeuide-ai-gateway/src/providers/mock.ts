/**
 * In-memory mock provider for tests and local development. It performs no
 * network I/O. Configure it to stream a scripted sequence of chunks, to throw
 * (to exercise fallback), or to delay between chunks (to exercise timeout /
 * cancellation).
 */
import type {
  ChatChunk,
  ChatOptions,
  ChatRequest,
  EmbedRequest,
  EmbedResponse,
  HealthStatus,
  LLMProvider,
  ModelInfo,
} from '../core/types.js';
import { CancelledError } from '../core/errors.js';

export interface MockProviderConfig {
  id: string;
  models?: ModelInfo[];
  /** Text pieces streamed one chunk at a time. Ignored if `chunks` is set. */
  script?: string[];
  /** Fully-formed chunks to stream (overrides `script`). */
  chunks?: ChatChunk[];
  /** ms delay before each chunk (lets timeout/abort fire mid-stream). */
  delayMs?: number;
  /** If set, chat() throws this before emitting anything (fallback test). */
  throwError?: Error;
  /** If set, throws after emitting this many chunks (mid-stream failure). */
  throwAfter?: number;
  healthy?: boolean;
  /** Records every request the provider received (assertions in tests). */
  readonly received?: ChatRequest[];
}

const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new CancelledError(signal.reason));
      return;
    }
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(t);
      reject(new CancelledError(signal?.reason));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });

export class MockProvider implements LLMProvider {
  readonly id: string;
  readonly received: ChatRequest[] = [];
  private readonly cfg: MockProviderConfig;

  constructor(cfg: MockProviderConfig) {
    this.id = cfg.id;
    this.cfg = cfg;
  }

  async listModels(): Promise<ModelInfo[]> {
    return this.cfg.models ?? [{ id: 'mock-model', name: 'mock-model' }];
  }

  async *chat(req: ChatRequest, opts?: ChatOptions): AsyncIterable<ChatChunk> {
    this.received.push(req);
    if (this.cfg.throwError) throw this.cfg.throwError;

    const chunks: ChatChunk[] =
      this.cfg.chunks ??
      (this.cfg.script ?? ['Hello', ' ', 'world']).map((text, i, arr) => {
        const c: ChatChunk = { delta: text };
        if (i === arr.length - 1) {
          c.finishReason = 'stop';
          c.usage = { promptTokens: 1, completionTokens: arr.length, totalTokens: arr.length + 1 };
        }
        return c;
      });

    let emitted = 0;
    for (const chunk of chunks) {
      if (opts?.signal?.aborted) throw new CancelledError(opts.signal.reason);
      if (this.cfg.delayMs) await sleep(this.cfg.delayMs, opts?.signal);
      yield chunk;
      emitted += 1;
      if (this.cfg.throwAfter !== undefined && emitted >= this.cfg.throwAfter) {
        throw new Error(`mock "${this.id}" failed mid-stream after ${emitted} chunk(s)`);
      }
    }
  }

  async embed(req: EmbedRequest): Promise<EmbedResponse> {
    const inputs = Array.isArray(req.input) ? req.input : [req.input];
    return {
      model: req.model,
      embeddings: inputs.map((s) => [s.length, 0, 1]),
    };
  }

  async health(): Promise<HealthStatus> {
    const ok = this.cfg.healthy ?? true;
    return ok ? { ok: true, models: 1 } : { ok: false, detail: 'mock unhealthy' };
  }
}
