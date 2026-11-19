import type { JSONSchema } from '../json-schema.js';
import type { Tool, ToolContext, ToolResult } from '../tool.js';
import { fail, ok } from '../tool.js';
import { asRecord, requireString } from './helpers.js';

const parameters: JSONSchema = {
  type: 'object',
  properties: {
    query: { type: 'string', description: 'Natural-language query to search the project for.' },
    budgetTokens: {
      type: 'integer',
      description: 'Approximate token budget for retrieved snippets. Defaults to 2000.',
    },
  },
  required: ['query'],
  additionalProperties: false,
};

/** Retrieve relevant project context via the ContextRetriever port. */
export const searchContextTool: Tool = {
  name: 'search_context',
  description: 'Search the indexed project for code/context relevant to a query.',
  parameters,
  async execute(args: unknown, ctx: ToolContext): Promise<ToolResult> {
    const a = asRecord(args);
    const q = requireString(a, 'query');
    if (!q.ok) return fail(q.error);
    const budget =
      typeof a['budgetTokens'] === 'number' && a['budgetTokens'] > 0
        ? (a['budgetTokens'] as number)
        : 2000;
    try {
      const hits = await ctx.retriever.retrieveContext(q.value, budget);
      if (hits.length === 0) {
        return ok('No relevant context found.', { query: q.value, hits: [] });
      }
      const body = hits
        .map((h, i) => `[${i + 1}] ${h.path}\n${h.snippet}`)
        .join('\n\n');
      return ok(body, { query: q.value, hits });
    } catch (e) {
      return fail(`Context search failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  },
};
