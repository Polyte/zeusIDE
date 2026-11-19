/**
 * Budget-aware prompt assembly.
 *
 * Model context windows are finite and this package is model-agnostic, so we
 * budget by *characters* (a cheap, deterministic proxy for tokens — roughly
 * 1 token ~= 4 chars for code). Callers pass a char budget and we truncate
 * included code / retrieved context to fit, leaving a visible marker so the
 * model (and a human reading the prompt) knows content was elided.
 *
 * Nothing here is provider-specific; swap the char budget for a token budget by
 * pre-dividing if a caller has a real tokenizer.
 */

export const DEFAULT_TRUNCATION_MARKER =
  '\n\n/* … truncated by ZeuIDE: content exceeded the prompt budget … */\n';

export interface TruncateOptions {
  /** Marker inserted where content was removed. */
  marker?: string;
  /**
   * Where to keep text when truncating:
   *  - 'head' (default): keep the first `budget` chars (good for source files).
   *  - 'tail': keep the last `budget` chars (good for logs / stack traces).
   *  - 'middle': keep head + tail, drop the middle (good for long files where
   *    both the top imports and the bottom matter).
   */
  keep?: 'head' | 'tail' | 'middle';
}

export interface TruncateResult {
  text: string;
  truncated: boolean;
  /** Number of source characters dropped (0 when not truncated). */
  droppedChars: number;
}

/**
 * Truncate `text` so that its result length (including the marker) does not
 * exceed `budget` characters. A non-positive or non-finite budget is treated as
 * "no limit".
 */
export function truncateToBudget(
  text: string,
  budget: number,
  opts: TruncateOptions = {},
): TruncateResult {
  if (!Number.isFinite(budget) || budget <= 0 || text.length <= budget) {
    return { text, truncated: false, droppedChars: 0 };
  }
  const marker = opts.marker ?? DEFAULT_TRUNCATION_MARKER;
  const keep = opts.keep ?? 'head';

  // If the marker alone cannot fit, fall back to a hard slice of the budget.
  if (marker.length >= budget) {
    return {
      text: text.slice(0, budget),
      truncated: true,
      droppedChars: text.length - budget,
    };
  }

  const room = budget - marker.length;
  let result: string;
  if (keep === 'tail') {
    result = marker + text.slice(text.length - room);
  } else if (keep === 'middle') {
    const headLen = Math.ceil(room / 2);
    const tailLen = room - headLen;
    result = text.slice(0, headLen) + marker + text.slice(text.length - tailLen);
  } else {
    result = text.slice(0, room) + marker;
  }
  return {
    text: result,
    truncated: true,
    droppedChars: text.length - room,
  };
}

/** Convenience: just the truncated string. */
export function truncate(text: string, budget: number, opts?: TruncateOptions): string {
  return truncateToBudget(text, budget, opts).text;
}

/**
 * One retrieved snippet from `@zeuide/indexer` (loose shape — only the fields
 * these tools read are required).
 */
export interface RetrievedChunk {
  /** Repo-relative path the snippet came from, when known. */
  path?: string;
  /** The snippet text. */
  content: string;
  /** Retrieval score (higher = more relevant), when known. */
  score?: number;
  /** Detected language, when known. */
  language?: string;
  /** 1-based start line in the source file, when known. */
  startLine?: number;
}

/** Retrieved project context fed in from `@zeuide/indexer`. */
export interface ProjectContext {
  /** A short natural-language project/area summary. */
  summary?: string;
  /** Ranked, retrieved code snippets relevant to the request. */
  chunks?: RetrievedChunk[];
}

export interface AssembleContextOptions {
  /** Total char budget for the assembled context block. Default: 4000. */
  budget?: number;
  /** Per-snippet char budget before the shared budget is applied. */
  perChunkBudget?: number;
}

/**
 * Render {@link ProjectContext} into a compact, labeled text block that fits a
 * char budget. Snippets are emitted in the order given (callers should pass
 * them already ranked by the indexer); lower-ranked snippets are dropped first
 * when the budget runs out. Returns an empty string when there is nothing to
 * include.
 */
export function assembleContext(
  ctx: ProjectContext | undefined,
  opts: AssembleContextOptions = {},
): string {
  if (!ctx) return '';
  const budget = opts.budget ?? 4000;
  const perChunk = opts.perChunkBudget ?? Math.max(400, Math.floor(budget / 3));

  const parts: string[] = [];
  if (ctx.summary && ctx.summary.trim()) {
    parts.push(`Project summary:\n${ctx.summary.trim()}`);
  }

  for (const chunk of ctx.chunks ?? []) {
    if (!chunk.content || !chunk.content.trim()) continue;
    const label = snippetLabel(chunk);
    const body = truncate(chunk.content, perChunk);
    parts.push(`${label}\n${fence(body, chunk.language)}`);
  }

  if (parts.length === 0) return '';

  // Join, then enforce the overall budget (keeping the highest-ranked first).
  let assembled = '';
  for (const part of parts) {
    const candidate = assembled ? `${assembled}\n\n${part}` : part;
    if (candidate.length > budget) {
      if (!assembled) {
        // The very first part already overflows — hard-truncate it.
        return truncate(part, budget);
      }
      assembled += `\n\n/* … ${remainingCount(parts, part)} more context snippet(s) omitted for budget … */`;
      break;
    }
    assembled = candidate;
  }
  return assembled;
}

function snippetLabel(chunk: RetrievedChunk): string {
  const where = chunk.path ?? 'snippet';
  const line = chunk.startLine ? `:${chunk.startLine}` : '';
  const score =
    typeof chunk.score === 'number' ? ` (score ${chunk.score.toFixed(3)})` : '';
  return `From ${where}${line}${score}:`;
}

function fence(body: string, language?: string): string {
  return `\`\`\`${language ?? ''}\n${body}\n\`\`\``;
}

function remainingCount(parts: string[], current: string): number {
  const idx = parts.indexOf(current);
  return idx < 0 ? 0 : parts.length - idx;
}
