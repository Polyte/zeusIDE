/**
 * Robust structured-output helpers.
 *
 * Models routinely wrap JSON in prose and/or ```json fences, emit trailing
 * commas, or use single quotes. These helpers recover the first valid JSON
 * value from such output. This mirrors the approach used in tools-core; it is
 * a compact, dependency-free reimplementation.
 */

export interface ExtractResult<T = unknown> {
  ok: boolean;
  value?: T;
  error?: string;
  /** The raw substring that was parsed (useful for diagnostics). */
  source?: string;
}

/** Strip ```json ... ``` (or plain ``` ... ```) fences, returning inner text. */
export function stripCodeFences(text: string): string {
  const fence = /```(?:json|json5|jsonc)?\s*\n?([\s\S]*?)```/i;
  const m = fence.exec(text);
  if (m && typeof m[1] === 'string') return m[1].trim();
  return text;
}

/**
 * Find the first balanced JSON object or array in `text` and return its
 * substring, honoring quotes and escapes so braces inside strings do not
 * confuse the scanner. Returns null if none found.
 */
export function findFirstJsonSpan(text: string): string | null {
  const openers: Record<string, string> = { '{': '}', '[': ']' };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch !== '{' && ch !== '[') continue;
    const close = openers[ch];
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let j = i; j < text.length; j++) {
      const c = text[j];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (c === '\\') {
          escaped = true;
        } else if (c === '"') {
          inString = false;
        }
        continue;
      }
      if (c === '"') {
        inString = true;
        continue;
      }
      if (c === ch) depth++;
      else if (c === close) {
        depth--;
        if (depth === 0) {
          return text.slice(i, j + 1);
        }
      }
    }
    // Unbalanced from this opener; try the next candidate.
  }
  return null;
}

/** Remove trailing commas before } or ] which are common in model output. */
function removeTrailingCommas(json: string): string {
  return json.replace(/,(\s*[}\]])/g, '$1');
}

/**
 * Best-effort parse. Order of attempts:
 *  1. Parse the raw string.
 *  2. Strip code fences, parse.
 *  3. Extract first balanced JSON span, parse.
 *  4. Repair trailing commas on the span, parse.
 */
export function extractJson<T = unknown>(text: string): ExtractResult<T> {
  const attempts: Array<() => string | null> = [
    () => text,
    () => stripCodeFences(text),
    () => findFirstJsonSpan(text),
    () => {
      const span = findFirstJsonSpan(stripCodeFences(text));
      return span ? removeTrailingCommas(span) : null;
    },
    () => {
      const span = findFirstJsonSpan(text);
      return span ? removeTrailingCommas(span) : null;
    },
  ];

  let lastError = 'no JSON found';
  for (const attempt of attempts) {
    let candidate: string | null;
    try {
      candidate = attempt();
    } catch {
      continue;
    }
    if (candidate == null) continue;
    const trimmed = candidate.trim();
    if (!trimmed) continue;
    try {
      const value = JSON.parse(trimmed) as T;
      return { ok: true, value, source: trimmed };
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
    }
  }
  return { ok: false, error: lastError };
}

/** Like {@link extractJson} but throws on failure. */
export function extractJsonOrThrow<T = unknown>(text: string): T {
  const r = extractJson<T>(text);
  if (!r.ok || r.value === undefined) {
    throw new Error(`Failed to extract JSON: ${r.error ?? 'unknown error'}`);
  }
  return r.value;
}
