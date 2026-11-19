/**
 * Tool 1 — Code review.
 *
 * Input: code + language (+ optional retrieved project context).
 * Output: a list of findings { severity, category, line?, message, suggestion? }.
 */

import type { ChatRequest, ChatRunner, ChatRunnerOptions } from '../ports.js';
import { collectText } from '../ports.js';
import type { ProjectContext } from '../budget.js';
import {
  CODE_REVIEW_PROMPT,
  renderCodeBlock,
  renderContextSection,
  joinSections,
  DEFAULT_CODE_BUDGET,
  DEFAULT_CONTEXT_BUDGET,
} from '../prompt/index.js';
import { extractJson } from '../extract.js';

export type Severity = 'info' | 'low' | 'medium' | 'high' | 'critical';
export type ReviewCategory =
  | 'bug'
  | 'smell'
  | 'security'
  | 'perf'
  | 'style'
  | 'duplication';

export interface ReviewFinding {
  severity: Severity;
  category: ReviewCategory;
  /** 1-based line in the supplied snippet, or null when not line-specific. */
  line: number | null;
  message: string;
  suggestion: string | null;
}

export interface CodeReviewInput {
  code: string;
  language?: string;
  context?: ProjectContext;
  /** Free-form extra guidance for the reviewer (e.g. "focus on concurrency"). */
  focus?: string;
}

export interface CodeReviewOptions {
  model?: string;
  temperature?: number;
  codeBudget?: number;
  contextBudget?: number;
}

export interface CodeReviewResult {
  findings: ReviewFinding[];
  /** The raw model reply, for debugging / display. */
  raw: string;
  /** True when the model reply could not be parsed into findings. */
  parseError: boolean;
}

export const DEFAULT_MODEL = 'default';

const VALID_SEVERITY = new Set<Severity>([
  'info',
  'low',
  'medium',
  'high',
  'critical',
]);
const VALID_CATEGORY = new Set<ReviewCategory>([
  'bug',
  'smell',
  'security',
  'perf',
  'style',
  'duplication',
]);

export function buildCodeReviewRequest(
  input: CodeReviewInput,
  opts: CodeReviewOptions = {},
): ChatRequest {
  const user = joinSections(
    renderContextSection(input.context, { budget: opts.contextBudget ?? DEFAULT_CONTEXT_BUDGET }),
    `Review the following ${input.language ?? 'code'} for bugs, code smells, security issues, performance problems, style issues and duplication.`,
    input.focus ? `Reviewer focus: ${input.focus}` : undefined,
    renderCodeBlock(input.code, input.language, opts.codeBudget ?? DEFAULT_CODE_BUDGET),
  );

  return {
    model: opts.model ?? DEFAULT_MODEL,
    temperature: opts.temperature ?? 0.1,
    messages: [
      { role: 'system', content: CODE_REVIEW_PROMPT.system },
      { role: 'user', content: user },
    ],
  };
}

export function parseCodeReviewResult(reply: string): CodeReviewResult {
  const parsed = extractJson<{ findings?: unknown } | unknown[]>(reply);
  const rawFindings = normalizeFindingsContainer(parsed);
  if (rawFindings === undefined) {
    return { findings: [], raw: reply, parseError: true };
  }
  const findings = rawFindings
    .map(coerceFinding)
    .filter((f): f is ReviewFinding => f !== undefined);
  return { findings, raw: reply, parseError: false };
}

export async function runCodeReview(
  runner: ChatRunner,
  input: CodeReviewInput,
  opts: CodeReviewOptions = {},
  runOpts?: ChatRunnerOptions,
): Promise<CodeReviewResult> {
  const req = buildCodeReviewRequest(input, opts);
  const { text } = await collectText(runner.run(req, runOpts));
  return parseCodeReviewResult(text);
}

// --- internals -------------------------------------------------------------

function normalizeFindingsContainer(parsed: unknown): unknown[] | undefined {
  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === 'object' && Array.isArray((parsed as any).findings)) {
    return (parsed as any).findings;
  }
  return undefined;
}

function coerceFinding(raw: unknown): ReviewFinding | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const message = typeof r.message === 'string' ? r.message.trim() : '';
  if (!message) return undefined;
  const severity = VALID_SEVERITY.has(r.severity as Severity)
    ? (r.severity as Severity)
    : 'info';
  const category = VALID_CATEGORY.has(r.category as ReviewCategory)
    ? (r.category as ReviewCategory)
    : 'smell';
  return {
    severity,
    category,
    line: coerceLine(r.line),
    message,
    suggestion:
      typeof r.suggestion === 'string' && r.suggestion.trim()
        ? r.suggestion.trim()
        : null,
  };
}

export function coerceLine(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.floor(value);
  }
  if (typeof value === 'string') {
    const n = Number.parseInt(value, 10);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}
