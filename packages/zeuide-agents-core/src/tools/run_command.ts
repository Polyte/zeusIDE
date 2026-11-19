import type { JSONSchema } from '../json-schema.js';
import type { Tool, ToolContext, ToolResult } from '../tool.js';
import { fail } from '../tool.js';
import { asRecord, gate, requireString } from './helpers.js';
import type { CommandRunOpts } from '../ports.js';

const parameters: JSONSchema = {
  type: 'object',
  properties: {
    command: { type: 'string', description: 'Shell command to execute.' },
    cwd: { type: 'string', description: 'Optional working directory.' },
  },
  required: ['command'],
  additionalProperties: false,
};

/** Run a shell command through the CommandRunner port. Approval-gated. */
export const runCommandTool: Tool = {
  name: 'run_command',
  description: 'Execute a shell command and return its stdout, stderr and exit code.',
  parameters,
  async execute(args: unknown, ctx: ToolContext): Promise<ToolResult> {
    const a = asRecord(args);
    const cmd = requireString(a, 'command');
    if (!cmd.ok) return fail(cmd.error);
    const cwd = typeof a['cwd'] === 'string' ? (a['cwd'] as string) : ctx.cwd;

    const denied = await gate(ctx, {
      tool: 'run_command',
      kind: 'command',
      summary: `Run: ${cmd.value}`,
      details: { command: cmd.value, cwd },
    });
    if (denied) return denied;

    try {
      const opts: CommandRunOpts = {};
      if (cwd !== undefined) opts.cwd = cwd;
      if (ctx.signal !== undefined) opts.signal = ctx.signal;
      const res = await ctx.commands.run(cmd.value, opts);
      const summary =
        `exit=${res.exitCode}\n` +
        `--- stdout ---\n${res.stdout}\n` +
        `--- stderr ---\n${res.stderr}`;
      return {
        ok: res.exitCode === 0,
        content: summary,
        data: res,
        ...(res.exitCode === 0 ? {} : { error: `Command exited with code ${res.exitCode}` }),
      };
    } catch (e) {
      return fail(`Command failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  },
};
