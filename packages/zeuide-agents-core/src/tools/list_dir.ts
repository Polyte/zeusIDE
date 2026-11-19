import type { JSONSchema } from '../json-schema.js';
import type { Tool, ToolContext, ToolResult } from '../tool.js';
import { fail, ok } from '../tool.js';
import { asRecord } from './helpers.js';

const parameters: JSONSchema = {
  type: 'object',
  properties: {
    dir: { type: 'string', description: 'Directory to list. Defaults to ".".' },
  },
  required: [],
  additionalProperties: false,
};

export const listDirTool: Tool = {
  name: 'list_dir',
  description: 'List the entries (files and subdirectories) of a directory.',
  parameters,
  async execute(args: unknown, ctx: ToolContext): Promise<ToolResult> {
    const a = asRecord(args);
    const dir = typeof a['dir'] === 'string' && a['dir'] ? (a['dir'] as string) : '.';
    try {
      const entries = await ctx.fs.list(dir);
      const body = entries.length ? entries.join('\n') : '(empty)';
      return ok(`${dir}:\n${body}`, { dir, entries });
    } catch (e) {
      return fail(`Failed to list ${dir}: ${e instanceof Error ? e.message : String(e)}`);
    }
  },
};
