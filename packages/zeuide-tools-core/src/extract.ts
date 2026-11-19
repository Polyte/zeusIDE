/**
 * Robust structured-output extraction.
 *
 * Model replies are messy: they wrap JSON in prose ("Sure, here is the
 * review:"), fence it in ```json ... ```, emit several blocks, or add trailing
 * commas. These helpers pull the *first valid* JSON value out of such a reply.
 *
 * Strategy, in order:
 *   1. Scan fenced code blocks (```json / ```) first — the prompts always ask
 *      for one, so it is the most reliable signal.
 *   2. Otherwise scan the raw text for balanced {...} / [...] spans, respecting
 *      strings and escapes so braces inside string literals do not confuse it.
 *   3. For each candidate span, try `JSON.parse`. If that throws and
 *      `repair` is enabled (the default), apply a conservative repair pass
 *      (strip trailing commas, strip // and /* *​/ comments) and retry once.
 *
 * Repair policy (documented): we DO repair trailing commas and comments because
 * small models emit them constantly and the intent is unambiguous. We do NOT
 * attempt to quote unquoted keys, close unterminated strings, or guess missing
 * braces — those are ambiguous, so such a candidate is rejected and extraction
 * moves on to the next candidate (or returns undefined).
 */

export interface ExtractOptions {
  /** Which JSON shapes to accept. Default: both. */
  want?: 'object' | 'array' | 'any';
  /** Apply the trailing-comma / comment repair pass. Default: true. */
  repair?: boolean;
}

/**
 * Extract and parse the first valid JSON value from `reply`.
 * Returns `undefined` when nothing parseable is found.
 */
export function extractJson<T = unknown>(
  reply: string,
  opts: ExtractOptions = {},
): T | undefined {
  const want = opts.want ?? 'any';
  const repair = opts.repair ?? true;

  for (const candidate of candidateSpans(reply, want)) {
    const parsed = tryParse(candidate, repair);
    if (parsed !== NO_PARSE && matchesWant(parsed, want)) {
      return parsed as T;
    }
  }
  return undefined;
}

/** Extract *all* valid JSON values from `reply`, in order of appearance. */
export function extractAllJson<T = unknown>(
  reply: string,
  opts: ExtractOptions = {},
): T[] {
  const want = opts.want ?? 'any';
  const repair = opts.repair ?? true;
  const out: T[] = [];
  const seen = new Set<string>();
  for (const candidate of candidateSpans(reply, want)) {
    const parsed = tryParse(candidate, repair);
    if (parsed !== NO_PARSE && matchesWant(parsed, want)) {
      // Dedupe identical spans (fenced + raw scan can overlap).
      const key = candidate.trim();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(parsed as T);
      }
    }
  }
  return out;
}

/**
 * Like {@link extractJson} but returns a result object explaining what happened
 * — handy for tools that want to surface "the model did not return JSON".
 */
export function extractJsonResult<T = unknown>(
  reply: string,
  opts: ExtractOptions = {},
): { ok: true; value: T } | { ok: false; reason: string } {
  const value = extractJson<T>(reply, opts);
  if (value === undefined) {
    return { ok: false, reason: 'no valid JSON value found in model reply' };
  }
  return { ok: true, value };
}

// ---------------------------------------------------------------------------

const NO_PARSE = Symbol('no-parse');

function matchesWant(value: unknown, want: 'object' | 'array' | 'any'): boolean {
  if (want === 'any') return true;
  const isArray = Array.isArray(value);
  if (want === 'array') return isArray;
  return !isArray && typeof value === 'object' && value !== null;
}

function tryParse(text: string, repair: boolean): unknown {
  try {
    return JSON.parse(text);
  } catch {
    if (!repair) return NO_PARSE;
  }
  try {
    return JSON.parse(repairJson(text));
  } catch {
    return NO_PARSE;
  }
}

/**
 * Conservative repair: strip line/block comments and trailing commas that sit
 * before a closing `}` or `]`. Operates outside of string literals only.
 */
export function repairJson(text: string): string {
  // 1. Remove comments (outside strings).
  let out = '';
  let inString = false;
  let quote = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    const next = text[i + 1];
    if (inString) {
      out += ch;
      if (ch === '\\') {
        // Copy the escaped char verbatim.
        if (i + 1 < text.length) {
          out += text[i + 1]!;
          i++;
        }
      } else if (ch === quote) {
        inString = false;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = true;
      quote = ch;
      out += ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i++; // skip the closing '/'
      continue;
    }
    out += ch;
  }

  // 2. Strip trailing commas: `, }` -> ` }` and `, ]` -> ` ]` (outside strings).
  out = stripTrailingCommas(out);
  return out;
}

function stripTrailingCommas(text: string): string {
  let out = '';
  let inString = false;
  let quote = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      out += ch;
      if (ch === '\\') {
        if (i + 1 < text.length) {
          out += text[i + 1]!;
          i++;
        }
      } else if (ch === quote) {
        inString = false;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = true;
      quote = ch;
      out += ch;
      continue;
    }
    if (ch === ',') {
      // Look ahead past whitespace for a closing bracket.
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j]!)) j++;
      if (text[j] === '}' || text[j] === ']') {
        continue; // drop this comma
      }
    }
    out += ch;
  }
  return out;
}

/**
 * Yield candidate JSON spans from `reply`: fenced blocks first (highest
 * confidence), then balanced brace/bracket scans over the whole text.
 */
function* candidateSpans(
  reply: string,
  want: 'object' | 'array' | 'any',
): Generator<string> {
  for (const fenced of fencedBlocks(reply)) {
    // A fenced block may itself still contain prose + JSON; scan inside it too.
    const inner = balancedSpans(fenced, want);
    if (inner.length > 0) {
      for (const span of inner) yield span;
    } else {
      yield fenced;
    }
  }
  for (const span of balancedSpans(reply, want)) yield span;
}

/** Extract the contents of ``` ... ``` fences (``` or ```json etc.). */
function fencedBlocks(text: string): string[] {
  const blocks: string[] = [];
  const re = /```[ \t]*([A-Za-z0-9_-]*)[ \t]*\r?\n([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    blocks.push(m[2]!);
  }
  return blocks;
}

/**
 * Find balanced {...} and [...] spans, honoring string literals and escapes so
 * a `}` inside a string does not close an object. Returns spans in order of
 * their opening delimiter.
 */
function balancedSpans(text: string, want: 'object' | 'array' | 'any'): string[] {
  const spans: string[] = [];
  const openers =
    want === 'object' ? '{' : want === 'array' ? '[' : '{[';

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (!openers.includes(ch)) continue;
    const span = scanBalanced(text, i);
    if (span !== null) {
      spans.push(span);
      i += span.length - 1; // skip past this span; nested spans handled on reparse
    }
  }
  return spans;
}

function scanBalanced(text: string, start: number): string | null {
  const open = text[start]!;
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let quote = '';
  for (let i = start; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      if (ch === '\\') {
        i++; // skip escaped char
        continue;
      }
      if (ch === quote) inString = false;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = true;
      quote = ch;
      continue;
    }
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) {
        return text.slice(start, i + 1);
      }
    }
  }
  return null; // unbalanced
}
