import type { JSONSchema } from '../json-schema.js';
import type { Tool, ToolContext, ToolResult } from '../tool.js';
import { fail, ok } from '../tool.js';
import { asRecord, gate, requireString } from './helpers.js';

const parameters: JSONSchema = {
  type: 'object',
  properties: {
    path: { type: 'string', description: 'Path of the file to delete.' },
  },
  required: ['path'],
  additionalProperties: false,
};

/** Delete a file. Approval-gated; captured as a reversible op. */
export const deleteFileTool: Tool = {
  name: 'delete_file',
  description: 'Delete a file from the workspace.',
  parameters,
  async execute(args: unknown, ctx: ToolContext): Promise<ToolResult> {
    const a = asRecord(args);
    const p = requireString(a, 'path');
    if (!p.ok) return fail(p.error);
    if (!(await ctx.fs.exists(p.value))) {
      return fail(`File not found: ${p.value}`);
    }

    const denied = await gate(ctx, {
      tool: 'delete_file',
      kind: 'delete',
      summary: `Delete file ${p.value}`,
      details: { path: p.value },
    });
    if (denied) return denied;

    try {
      await ctx.fs.delete(p.value);
      return ok(`Deleted ${p.value}`, { path: p.value });
    } catch (e) {
      return fail(`Failed to delete ${p.value}: ${e instanceof Error ? e.message : String(e)}`);
    }
  },
};
