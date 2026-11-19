/**
 * Tool 3 — Documentation generation.
 *
 * Input: code or a project summary + the kind of doc wanted.
 * Output: Markdown.
 */

import type { ChatRequest, ChatRunner, ChatRunnerOptions } from '../ports.js';
import { collectText } from '../ports.js';
import type { ProjectContext } from '../budget.js';
import {
  DOCUMENTATION_PROMPT,
  renderCodeBlock,
  renderContextSection,
  joinSections,
  DEFAULT_CODE_BUDGET,
  DEFAULT_CONTEXT_BUDGET,
} from '../prompt/index.js';

export type DocKind = 'readme' | 'function-docs' | 'api-docs' | 'inline-comments';

export interface DocumentationInput {
  /** Source code to document (optional when `projectSummary` is supplied). */
  code?: string;
  language?: string;
  /** A natural-language description of the project/module to document. */
  projectSummary?: string;
  kind?: DocKind;
  context?: ProjectContext;
  /** Optional audience / style guidance, e.g. "for end users". */
  audience?: string;
}

export interface DocumentationOptions {
  model?: string;
  temperature?: number;
  codeBudget?: number;
  contextBudget?: number;
}

export interface DocumentationResult {
  /** Generated Markdown. */
  markdown: string;
  kind: DocKind;
  raw: string;
}

export const DEFAULT_MODEL = 'default';

const KIND_INSTRUCTION: Record<DocKind, string> = {
  readme:
    'Write a README for this project/module: title, one-paragraph overview, ' +
    'installation, usage with an example, configuration, and a brief API summary.',
  'function-docs':
    'Document each public function/method: a one-line summary, parameters with ' +
    'types and meaning, the return value, thrown errors, and a short example.',
  'api-docs':
    'Write reference API documentation: group by module/class, document each ' +
    'exported symbol with signature, description, params, returns and examples.',
  'inline-comments':
    'Produce the same code annotated with clear doc comments (JSDoc/docstrings/' +
    'Javadoc as appropriate) explaining intent; return it inside one code block.',
};

export function buildDocumentationRequest(
  input: DocumentationInput,
  opts: DocumentationOptions = {},
): ChatRequest {
  const kind = input.kind ?? 'readme';

  const material = input.code
    ? renderCodeBlock(input.code, input.language, opts.codeBudget ?? DEFAULT_CODE_BUDGET)
    : undefined;

  const user = joinSections(
    renderContextSection(input.context, { budget: opts.contextBudget ?? DEFAULT_CONTEXT_BUDGET }),
    KIND_INSTRUCTION[kind],
    input.audience ? `Target audience / style: ${input.audience}` : undefined,
    input.projectSummary ? `Project summary:\n${input.projectSummary.trim()}` : undefined,
    material ? `Source:\n${material}` : undefined,
  );

  return {
    model: opts.model ?? DEFAULT_MODEL,
    temperature: opts.temperature ?? 0.3,
    messages: [
      { role: 'system', content: DOCUMENTATION_PROMPT.system },
      { role: 'user', content: user },
    ],
  };
}

/**
 * Documentation output is Markdown, not JSON. We return it as-is, but if the
 * model wrapped the *entire* reply in a single ```markdown fence we unwrap it
 * (a common small-model quirk) so callers get clean Markdown.
 */
export function parseDocumentationResult(
  reply: string,
  kind: DocKind = 'readme',
): DocumentationResult {
  return { markdown: unwrapWholeFence(reply).trim(), kind, raw: reply };
}

export async function runDocumentation(
  runner: ChatRunner,
  input: DocumentationInput,
  opts: DocumentationOptions = {},
  runOpts?: ChatRunnerOptions,
): Promise<DocumentationResult> {
  const req = buildDocumentationRequest(input, opts);
  const { text } = await collectText(runner.run(req, runOpts));
  return parseDocumentationResult(text, input.kind ?? 'readme');
}

// --- internals -------------------------------------------------------------

function unwrapWholeFence(text: string): string {
  const trimmed = text.trim();
  const m = /^```[ \t]*(?:markdown|md)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/.exec(trimmed);
  return m ? m[1]! : text;
}
