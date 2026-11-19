/**
 * The Gateway: registers providers, routes a request to a provider+model per
 * task, streams the response, enforces a per-request timeout and AbortSignal
 * cancellation, and falls back to the next configured provider on failure.
 */
import type {
  ChatChunk,
  ChatOptions,
  ChatRequest,
  EmbedRequest,
  EmbedResponse,
  HealthStatus,
  LLMProvider,
  TaskConfig,
  TaskKind,
  TaskRoute,
} from './types.js';
import {
  CancelledError,
  GatewayError,
  NoProviderError,
  TimeoutError,
  isAbortError,
} from './errors.js';

export interface GatewayOptions {
  providers?: LLMProvider[];
  tasks?: TaskConfig;
  /** Default per-request timeout (ms). 0 / undefined disables the default. */
  defaultTimeoutMs?: number;
  /**
   * Global fallback order (provider ids). Used after a task route's own
   * `fallbacks`. For these implicit fallbacks the primary route's model name is
   * reused on the fallback provider.
   */
  fallbackOrder?: string[];
}

interface ResolvedRoute {
  provider: string;
  model: string;
}

export class Gateway {
  private readonly providers = new Map<string, LLMProvider>();
  private readonly tasks: TaskConfig;
  private readonly defaultTimeoutMs: number;
  private readonly fallbackOrder: string[];

  constructor(opts: GatewayOptions = {}) {
    for (const p of opts.providers ?? []) this.register(p);
    this.tasks = { ...(opts.tasks ?? {}) };
    this.defaultTimeoutMs = opts.defaultTimeoutMs ?? 0;
    this.fallbackOrder = [...(opts.fallbackOrder ?? [])];
  }

  register(provider: LLMProvider): this {
    this.providers.set(provider.id, provider);
    return this;
  }

  unregister(id: string): boolean {
    return this.providers.delete(id);
  }

  getProvider(id: string): LLMProvider {
    const p = this.providers.get(id);
    if (!p) throw new NoProviderError(`no provider registered with id "${id}"`);
    return p;
  }

  listProviders(): LLMProvider[] {
    return [...this.providers.values()];
  }

  setTask(task: TaskKind, route: TaskRoute): this {
    this.tasks[task] = route;
    return this;
  }

  getTask(task: TaskKind): TaskRoute | undefined {
    return this.tasks[task];
  }

  // ---- routing ----

  /** Ordered candidate routes for a task: primary, explicit fallbacks, then the
   * global fallbackOrder (reusing the primary model name). */
  private resolveCandidates(task: TaskKind, modelOverride?: string): ResolvedRoute[] {
    const route = this.tasks[task];
    if (!route) throw new NoProviderError(`no route configured for task "${task}"`);
    const model = modelOverride ?? route.model;
    const out: ResolvedRoute[] = [{ provider: route.provider, model }];
    for (const fb of route.fallbacks ?? []) {
      out.push({ provider: fb.provider, model: fb.model });
    }
    for (const pid of this.fallbackOrder) {
      if (!out.some((r) => r.provider === pid)) out.push({ provider: pid, model });
    }
    return out;
  }

  // ---- chat ----

  /**
   * Stream a chat response for a task, with automatic fallback. The request's
   * `model` field, if set, overrides the task's configured model for the
   * primary route.
   *
   * Fallback rule: if a candidate fails BEFORE emitting its first chunk, the
   * next candidate is tried. A failure AFTER the first chunk (mid-stream)
   * re-throws, because partial output has already been delivered. Caller
   * cancellation never triggers fallback.
   */
  async *chatTask(
    task: TaskKind,
    req: Omit<ChatRequest, 'model'> & { model?: string },
    opts?: ChatOptions,
  ): AsyncIterable<ChatChunk> {
    const candidates = this.resolveCandidates(task, req.model);
    let lastErr: unknown;

    for (const cand of candidates) {
      const provider = this.providers.get(cand.provider);
      if (!provider) {
        lastErr = new NoProviderError(`no provider registered with id "${cand.provider}"`);
        continue;
      }
      const fullReq: ChatRequest = { ...req, model: cand.model };
      let emitted = false;
      try {
        for await (const chunk of streamWithControl(provider, fullReq, opts, this.defaultTimeoutMs)) {
          emitted = true;
          yield chunk;
        }
        return; // success
      } catch (err) {
        lastErr = err;
        // Caller cancelled: never fall back, surface immediately.
        if (opts?.signal?.aborted) throw toCancel(err, opts.signal.reason);
        // Already delivered partial output: cannot cleanly switch providers.
        if (emitted) throw err;
        // Otherwise: try the next candidate.
      }
    }

    // With a single candidate there was nothing to fall back to, so surface the
    // original error (TimeoutError, ProviderHttpError, ...) unchanged. Only wrap
    // when several providers were genuinely tried and all failed.
    if (candidates.length === 1) throw lastErr;
    throw new NoProviderError(
      `all providers failed for task "${task}" (tried: ${candidates.map((c) => c.provider).join(', ')})`,
      { cause: lastErr },
    );
  }

  /** Stream from a specific provider+model (no fallback), still with timeout +
   * cancellation. Useful for direct calls and for the Model Manager UI. */
  async *chat(
    providerId: string,
    req: ChatRequest,
    opts?: ChatOptions,
  ): AsyncIterable<ChatChunk> {
    const provider = this.getProvider(providerId);
    yield* streamWithControl(provider, req, opts, this.defaultTimeoutMs);
  }

  // ---- embeddings ----

  async embedTask(
    req: Omit<EmbedRequest, 'model'> & { model?: string },
    opts?: ChatOptions,
  ): Promise<EmbedResponse> {
    const candidates = this.resolveCandidates('embeddings', req.model);
    let lastErr: unknown;
    for (const cand of candidates) {
      const provider = this.providers.get(cand.provider);
      if (!provider?.embed) {
        lastErr = new GatewayError(`provider "${cand.provider}" does not support embeddings`);
        continue;
      }
      try {
        return await withControl(
          (signal) => provider.embed!({ model: cand.model, input: req.input }, { signal }),
          opts,
          this.defaultTimeoutMs,
        );
      } catch (err) {
        lastErr = err;
        if (opts?.signal?.aborted) throw toCancel(err, opts.signal.reason);
      }
    }
    if (candidates.length === 1) throw lastErr;
    throw new NoProviderError('all providers failed for task "embeddings"', { cause: lastErr });
  }

  // ---- health ----

  async health(signal?: AbortSignal): Promise<Record<string, HealthStatus>> {
    const entries = await Promise.all(
      this.listProviders().map(async (p): Promise<[string, HealthStatus]> => {
        try {
          return [p.id, await p.health(signal)];
        } catch (err) {
          return [p.id, { ok: false, detail: err instanceof Error ? err.message : String(err) }];
        }
      }),
    );
    return Object.fromEntries(entries);
  }
}

// ---- internals ----

function toCancel(err: unknown, reason: unknown): Error {
  if (err instanceof CancelledError) return err;
  if (err instanceof TimeoutError) return err;
  return new CancelledError(reason ?? err);
}

/**
 * Wrap a provider chat() stream with timeout + cancellation. Creates a linked
 * AbortController that aborts on the caller's signal OR when the timeout fires,
 * and surfaces a TimeoutError in the timeout case.
 */
async function* streamWithControl(
  provider: LLMProvider,
  req: ChatRequest,
  opts: ChatOptions | undefined,
  defaultTimeoutMs: number,
): AsyncIterable<ChatChunk> {
  const timeoutMs = opts?.timeoutMs ?? defaultTimeoutMs;
  const ac = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const onExternalAbort = (): void => ac.abort(opts?.signal?.reason);
  if (opts?.signal) {
    if (opts.signal.aborted) ac.abort(opts.signal.reason);
    else opts.signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  if (timeoutMs && timeoutMs > 0) {
    timer = setTimeout(() => {
      timedOut = true;
      ac.abort(new TimeoutError(timeoutMs));
    }, timeoutMs);
  }

  try {
    for await (const chunk of provider.chat(req, { signal: ac.signal })) {
      yield chunk;
    }
  } catch (err) {
    if (timedOut) throw new TimeoutError(timeoutMs);
    if (ac.signal.aborted) {
      // Aborted by the caller (external signal), not a timeout.
      throw toCancel(err, opts?.signal?.reason);
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
    opts?.signal?.removeEventListener('abort', onExternalAbort);
  }
}

/** Timeout + cancellation wrapper for a one-shot (non-streaming) call. */
async function withControl<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  opts: ChatOptions | undefined,
  defaultTimeoutMs: number,
): Promise<T> {
  const timeoutMs = opts?.timeoutMs ?? defaultTimeoutMs;
  const ac = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const onExternalAbort = (): void => ac.abort(opts?.signal?.reason);
  if (opts?.signal) {
    if (opts.signal.aborted) ac.abort(opts.signal.reason);
    else opts.signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  if (timeoutMs && timeoutMs > 0) {
    timer = setTimeout(() => {
      timedOut = true;
      ac.abort(new TimeoutError(timeoutMs));
    }, timeoutMs);
  }

  try {
    return await fn(ac.signal);
  } catch (err) {
    if (timedOut) throw new TimeoutError(timeoutMs);
    if (ac.signal.aborted) throw toCancel(err, opts?.signal?.reason);
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
    opts?.signal?.removeEventListener('abort', onExternalAbort);
  }
}

/** Assemble a full response from a chat stream: concatenated text + final usage
 * + finishReason + any tool calls (merged by index). */
export async function collect(stream: AsyncIterable<ChatChunk>): Promise<{
  text: string;
  finishReason: ChatChunk['finishReason'];
  usage?: ChatChunk['usage'];
  model?: string;
  toolCalls: Array<{ index: number; id?: string; name?: string; arguments: string }>;
}> {
  let text = '';
  let finishReason: ChatChunk['finishReason'] = undefined;
  let usage: ChatChunk['usage'] | undefined;
  let model: string | undefined;
  const tools = new Map<number, { index: number; id?: string; name?: string; arguments: string }>();

  for await (const chunk of stream) {
    text += chunk.delta;
    if (chunk.finishReason !== undefined && chunk.finishReason !== null) {
      finishReason = chunk.finishReason;
    }
    if (chunk.usage) usage = chunk.usage;
    if (chunk.model) model = chunk.model;
    for (const tc of chunk.toolCalls ?? []) {
      const existing = tools.get(tc.index) ?? { index: tc.index, arguments: '' };
      if (tc.id !== undefined) existing.id = tc.id;
      if (tc.name !== undefined) existing.name = tc.name;
      if (tc.argumentsDelta) existing.arguments += tc.argumentsDelta;
      tools.set(tc.index, existing);
    }
  }

  const result: {
    text: string;
    finishReason: ChatChunk['finishReason'];
    usage?: ChatChunk['usage'];
    model?: string;
    toolCalls: Array<{ index: number; id?: string; name?: string; arguments: string }>;
  } = {
    text,
    finishReason,
    toolCalls: [...tools.values()].sort((a, b) => a.index - b.index),
  };
  if (usage) result.usage = usage;
  if (model) result.model = model;
  return result;
}

export { isAbortError };
