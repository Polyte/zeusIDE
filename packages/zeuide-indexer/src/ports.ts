/**
 * Ports / interfaces the indexer depends on.
 *
 * The embedding shapes below MATCH `@zeuide/ai-gateway` exactly so the real
 * gateway provider can be dropped in at wiring time without an adapter. We do
 * NOT hard-depend on the gateway package or any running provider: callers pass
 * an object that satisfies {@link EmbeddingProvider}.
 */

export interface EmbedRequest {
  model: string;
  input: string | string[];
}

export interface EmbedResponse {
  model: string;
  embeddings: number[][];
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
}

export interface EmbeddingProvider {
  embed(req: EmbedRequest, opts?: { signal?: AbortSignal }): Promise<EmbedResponse>;
}

/**
 * Deterministic, dependency-free embedding provider for offline tests and local
 * development. Produces pseudo-random but stable unit-ish vectors derived from a
 * hash of the input text. Same text + same model => identical vector, so cosine
 * similarity between repeated/near texts is meaningful and reproducible.
 *
 * This is NOT a semantic model. It gives stable geometry for tests, not meaning.
 */
export class MockEmbeddingProvider implements EmbeddingProvider {
  readonly dimension: number;
  /** Number of individual texts embedded across the lifetime of this instance. */
  callCount = 0;
  /** Number of embed() invocations (batches), regardless of batch size. */
  batchCount = 0;

  constructor(dimension = 32) {
    if (dimension <= 0) throw new Error('MockEmbeddingProvider: dimension must be > 0');
    this.dimension = dimension;
  }

  async embed(req: EmbedRequest, opts?: { signal?: AbortSignal }): Promise<EmbedResponse> {
    if (opts?.signal?.aborted) {
      throw abortError();
    }
    const inputs = Array.isArray(req.input) ? req.input : [req.input];
    this.batchCount += 1;
    this.callCount += inputs.length;
    const embeddings = inputs.map((text) => this.vectorFor(req.model, text));
    const promptTokens = inputs.reduce((n, t) => n + estimateTokens(t), 0);
    return {
      model: req.model,
      embeddings,
      usage: { promptTokens, totalTokens: promptTokens },
    };
  }

  /** Public so tests can assert determinism directly. */
  vectorFor(model: string, text: string): number[] {
    const seed = fnv1a(`${model}\u0000${text}`);
    const vec = new Array<number>(this.dimension);
    let state = seed >>> 0;
    let norm = 0;
    for (let i = 0; i < this.dimension; i++) {
      // xorshift32 PRNG seeded by the content hash.
      state ^= state << 13;
      state >>>= 0;
      state ^= state >> 17;
      state ^= state << 5;
      state >>>= 0;
      // Map to [-1, 1).
      const v = (state / 0xffffffff) * 2 - 1;
      vec[i] = v;
      norm += v * v;
    }
    norm = Math.sqrt(norm) || 1;
    for (let i = 0; i < this.dimension; i++) {
      vec[i] = vec[i]! / norm;
    }
    return vec;
  }
}

/** 32-bit FNV-1a hash of a string. */
export function fnv1a(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    // h *= 16777619 using 32-bit overflow-safe math.
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Cheap token estimate shared across the package. Heuristic: ~4 characters per
 * token (documented in README). Not a real tokenizer — see INDEXER-NOTES.md.
 */
export function estimateTokens(text: string): number {
  if (text.length === 0) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

function abortError(): Error {
  const err = new Error('The operation was aborted');
  err.name = 'AbortError';
  return err;
}
