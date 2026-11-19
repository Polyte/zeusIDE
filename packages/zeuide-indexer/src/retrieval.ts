import { estimateTokens, type EmbeddingProvider } from './ports';
import type { VectorStore } from './store';
import type { SearchResult } from './types';

export interface ContextItem {
  filePath: string;
  startLine: number;
  endLine: number;
  score: number;
  /** The chunk text (possibly truncated to fit the budget). */
  snippet: string;
  /** Estimated token cost of this item (snippet + a small path header). */
  estTokens: number;
}

export interface ContextBundle {
  query: string;
  items: ContextItem[];
  /** Sum of item estTokens. */
  totalTokens: number;
  /** True if candidates were dropped due to the token budget. */
  truncated: boolean;
}

export interface RetrieveOptions {
  /**
   * How many nearest chunks to consider before dedup/budgeting. Larger =
   * better recall, more work. Default: min(store size, 100).
   */
  candidatePool?: number;
  /** Cancellation passed to the embedding provider. */
  signal?: AbortSignal;
}

/** Per-item header overhead (path + line marker) in estimated tokens. */
const HEADER_TOKENS = 6;

/**
 * Semantic search + context assembly over a {@link VectorStore}.
 *
 * Token budgeting uses the shared ~4-chars-per-token heuristic (see
 * {@link estimateTokens} and README). Swap in a real tokenizer by replacing that
 * function — the budget math here is tokenizer-agnostic.
 */
export class Retriever {
  private readonly provider: EmbeddingProvider;
  private readonly store: VectorStore;

  constructor(opts: { provider: EmbeddingProvider; store: VectorStore }) {
    this.provider = opts.provider;
    this.store = opts.store;
  }

  /** Top-k chunks with cosine scores. */
  async search(query: string, k: number, signal?: AbortSignal): Promise<SearchResult[]> {
    if (k <= 0) return [];
    const vector = await this.embedQuery(query, signal);
    return this.store.search(vector, k);
  }

  /**
   * Assemble a deduped, size-bounded context bundle for `query`.
   *
   * - Candidates are taken in similarity order.
   * - Chunks from the same file whose line ranges overlap an already-included
   *   chunk are dropped (dedup), as are exact text duplicates.
   * - Items are added until `budgetTokens` is reached; the first item is
   *   truncated to fit if it alone exceeds the budget.
   */
  async retrieveContext(
    query: string,
    budgetTokens: number,
    opts: RetrieveOptions = {},
  ): Promise<ContextBundle> {
    if (budgetTokens <= 0) {
      return { query, items: [], totalTokens: 0, truncated: this.store.size() > 0 };
    }
    const vector = await this.embedQuery(query, opts.signal);
    const pool = Math.min(
      this.store.size(),
      Math.max(1, opts.candidatePool ?? 100),
    );
    const candidates = await this.store.search(vector, pool);

    const items: ContextItem[] = [];
    const includedRanges = new Map<string, Array<[number, number]>>();
    const seenText = new Set<string>();
    let totalTokens = 0;
    let truncated = false;

    for (const cand of candidates) {
      const { chunk, score } = cand;

      // Exact-duplicate text dedup.
      if (seenText.has(chunk.text)) continue;

      // Line-range overlap dedup within a file.
      const ranges = includedRanges.get(chunk.filePath);
      if (ranges && ranges.some(([s, e]) => !(chunk.endLine < s || chunk.startLine > e))) {
        continue;
      }

      const remaining = budgetTokens - totalTokens;
      if (remaining <= HEADER_TOKENS) {
        truncated = true;
        break;
      }

      let snippet = chunk.text;
      let snippetTokens = estimateTokens(snippet);
      let itemTokens = snippetTokens + HEADER_TOKENS;

      if (itemTokens > remaining) {
        // Truncate snippet to fit the remaining budget (chars ~= tokens*4).
        const allowedSnippetTokens = Math.max(1, remaining - HEADER_TOKENS);
        const allowedChars = allowedSnippetTokens * 4;
        snippet = snippet.slice(0, allowedChars);
        snippetTokens = estimateTokens(snippet);
        itemTokens = snippetTokens + HEADER_TOKENS;
        truncated = true;
      }

      items.push({
        filePath: chunk.filePath,
        startLine: chunk.startLine,
        endLine: chunk.endLine,
        score,
        snippet,
        estTokens: itemTokens,
      });
      totalTokens += itemTokens;
      seenText.add(chunk.text);
      if (ranges) ranges.push([chunk.startLine, chunk.endLine]);
      else includedRanges.set(chunk.filePath, [[chunk.startLine, chunk.endLine]]);

      if (totalTokens >= budgetTokens) {
        // Reached budget; note if more candidates remained.
        if (candidates.indexOf(cand) < candidates.length - 1) truncated = true;
        break;
      }
    }

    return { query, items, totalTokens, truncated };
  }

  private async embedQuery(query: string, signal?: AbortSignal): Promise<number[]> {
    const res = await this.provider.embed(
      { model: this.store.metadata.model, input: query },
      signal ? { signal } : undefined,
    );
    const vector = res.embeddings[0];
    if (!vector) throw new Error('Retriever: embedding provider returned no vector for query');
    return vector;
  }
}
