import type { JSONSchema } from '../json-schema.js';
import type { Tool, ToolContext, ToolResult } from '../tool.js';
import { fail, ok } from '../tool.js';
import { asRecord, gate, requireString } from './helpers.js';

const parameters: JSONSchema = {
  type: 'object',
  properties: {
    path: { type: 'string', description: 'Path of the file to create or overwrite.' },
    content: { type: 'string', description: 'Full new contents of the file.' },
  },
  required: ['path', 'content'],
  additionalProperties: false,
};

/**
 * Create or edit a file. Approval-gated. The mutation flows through the
 * RecordingFileSystem on the context, so it is captured as a reversible op.
 */
export const writeFileTool: Tool = {
  name: 'write_file',
  description: 'Create a new file or overwrite an existing file with new contents.',
  parameters,
  async execute(args: unknown, ctx: ToolContext): Promise<ToolResult> {
    const a = asRecord(args);
    const p = requireString(a, 'path');
    if (!p.ok) return fail(p.error);
    const content = a['content'];
    if (typeof content !== 'string') {
      return fail('Missing or invalid "content" (expected string)');
    }

    const existed = await ctx.fs.exists(p.value);
    const denied = await gate(ctx, {
      tool: 'write_file',
      kind: 'write',
      summary: `${existed ? 'Edit' : 'Create'} file ${p.value}`,
      details: { path: p.value, bytes: content.length, existed },
    });
    if (denied) return denied;

    try {
      await ctx.fs.write(p.value, content);
      return ok(`${existed ? 'Edited' : 'Created'} ${p.value} (${content.length} bytes)`, {
        path: p.value,
        existed,
        bytes: content.length,
      });
    } catch (e) {
      return fail(`Failed to write ${p.value}: ${e instanceof Error ? e.message : String(e)}`);
    }
  },
};
