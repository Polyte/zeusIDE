/**
 * Prompt-assembly helpers shared by the tools, plus re-exports of the versioned
 * prompt text. These render the user-facing portion of a {@link ChatRequest}
 * (code blocks, retrieved context, options) within a char budget.
 */

import {
  assembleContext,
  truncate,
  type ProjectContext,
  type AssembleContextOptions,
} from '../budget.js';

export * from './prompts.js';

/** Default char budget for an included code snippet before truncation. */
export const DEFAULT_CODE_BUDGET = 12000;
/** Default char budget for the assembled retrieved-context block. */
export const DEFAULT_CONTEXT_BUDGET = 4000;

/**
 * Render a labeled, fenced code block, truncated to `budget` chars.
 * `startLineHint` lets the model map 1-based line numbers back to the file.
 */
export function renderCodeBlock(
  code: string,
  language?: string,
  budget: number = DEFAULT_CODE_BUDGET,
): string {
  const body = truncate(code, budget, { keep: 'middle' });
  return `\`\`\`${language ?? ''}\n${body}\n\`\`\``;
}

/**
 * Render a retrieved-project-context section (from `@zeuide/indexer`) prefixed
 * with a header, or an empty string when there is nothing to include.
 */
export function renderContextSection(
  ctx: ProjectContext | undefined,
  opts: AssembleContextOptions = {},
): string {
  const assembled = assembleContext(ctx, {
    budget: opts.budget ?? DEFAULT_CONTEXT_BUDGET,
    ...(opts.perChunkBudget !== undefined ? { perChunkBudget: opts.perChunkBudget } : {}),
  });
  if (!assembled) return '';
  return [
    'Relevant project context retrieved from the codebase (for reference only; the',
    'code to act on is given separately):',
    '',
    assembled,
  ].join('\n');
}

/** Join non-empty sections with blank lines. */
export function joinSections(...sections: Array<string | undefined | false>): string {
  return sections.filter((s): s is string => !!s && s.trim().length > 0).join('\n\n');
}
