import type { JSONSchema } from '../json-schema.js';
import type { Tool, ToolContext, ToolResult } from '../tool.js';
import { fail, ok } from '../tool.js';
import { asRecord, requireString } from './helpers.js';

const parameters: JSONSchema = {
  type: 'object',
  properties: {
    path: { type: 'string', description: 'Path of the file to read.' },
  },
  required: ['path'],
  additionalProperties: false,
};

export const readFileTool: Tool = {
  name: 'read_file',
  description: 'Read the full text contents of a file.',
  parameters,
  async execute(args: unknown, ctx: ToolContext): Promise<ToolResult> {
    const a = asRecord(args);
    const p = requireString(a, 'path');
    if (!p.ok) return fail(p.error);
    if (!(await ctx.fs.exists(p.value))) {
      return fail(`File not found: ${p.value}`);
    }
    try {
      const content = await ctx.fs.read(p.value);
      return ok(content, { path: p.value, bytes: content.length });
    } catch (e) {
      return fail(`Failed to read ${p.value}: ${e instanceof Error ? e.message : String(e)}`);
    }
  },
};
