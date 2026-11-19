/**
 * Tool 6 — Debugger / error explainer.
 *
 * Input: stack trace / error text (+ optional relevant code).
 * Output: { probableCause, steps[], suggestedFix? }.
 */

import type { ChatRequest, ChatRunner, ChatRunnerOptions } from '../ports.js';
import { collectText } from '../ports.js';
import type { ProjectContext } from '../budget.js';
import {
  DEBUGGER_EXPLAIN_PROMPT,
  renderCodeBlock,
  renderContextSection,
  joinSections,
  DEFAULT_CODE_BUDGET,
  DEFAULT_CONTEXT_BUDGET,
} from '../prompt/index.js';
import { truncate } from '../budget.js';
import { extractJson } from '../extract.js';

export interface DebuggerExplainInput {
  /** The error message or full stack trace. */
  error: string;
  /** Optional source code relevant to the error. */
  code?: string;
  language?: string;
  context?: ProjectContext;
}

export interface DebuggerExplainOptions {
  model?: string;
  temperature?: number;
  codeBudget?: number;
  contextBudget?: number;
  /** Char budget for the error/stack text (kept from the tail). Default 6000. */
  errorBudget?: number;
}

export interface DebuggerExplainResult {
  probableCause: string;
  steps: string[];
  suggestedFix: string | null;
  raw: string;
  parseError: boolean;
}

export const DEFAULT_MODEL = 'default';

export function buildDebuggerExplainRequest(
  input: DebuggerExplainInput,
  opts: DebuggerExplainOptions = {},
): ChatRequest {
  // Keep the tail of a stack trace — the originating frames usually matter most.
  const errorText = truncate(input.error, opts.errorBudget ?? 6000, { keep: 'tail' });

  const user = joinSections(
    renderContextSection(input.context, { budget: opts.contextBudget ?? DEFAULT_CONTEXT_BUDGET }),
    'Diagnose the following error. Identify the probable root cause, give ordered steps to confirm and fix it, and suggest a concrete fix if possible.',
    `Error / stack trace:\n\`\`\`\n${errorText}\n\`\`\``,
    input.code
      ? `Relevant ${input.language ?? ''} code:\n${renderCodeBlock(input.code, input.language, opts.codeBudget ?? DEFAULT_CODE_BUDGET)}`
      : undefined,
  );

  return {
    model: opts.model ?? DEFAULT_MODEL,
    temperature: opts.temperature ?? 0.2,
    messages: [
      { role: 'system', content: DEBUGGER_EXPLAIN_PROMPT.system },
      { role: 'user', content: user },
    ],
  };
}

export function parseDebuggerExplainResult(reply: string): DebuggerExplainResult {
  const parsed = extractJson<Record<string, unknown>>(reply, { want: 'object' });
  if (parsed && typeof parsed === 'object') {
    return {
      probableCause:
        typeof parsed.probableCause === 'string' ? parsed.probableCause.trim() : '',
      steps: coerceSteps(parsed.steps),
      suggestedFix:
        typeof parsed.suggestedFix === 'string' && parsed.suggestedFix.trim()
          ? parsed.suggestedFix.trim()
          : null,
      raw: reply,
      parseError: false,
    };
  }
  return {
    probableCause: reply.trim(),
    steps: [],
    suggestedFix: null,
    raw: reply,
    parseError: true,
  };
}

export async function runDebuggerExplain(
  runner: ChatRunner,
  input: DebuggerExplainInput,
  opts: DebuggerExplainOptions = {},
  runOpts?: ChatRunnerOptions,
): Promise<DebuggerExplainResult> {
  const req = buildDebuggerExplainRequest(input, opts);
  const { text } = await collectText(runner.run(req, runOpts));
  return parseDebuggerExplainResult(text);
}

// --- internals -------------------------------------------------------------

function coerceSteps(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((s) => (typeof s === 'string' ? s.trim() : ''))
    .filter((s) => s.length > 0);
}
