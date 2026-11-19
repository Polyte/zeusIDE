/**
 * Shared helpers for built-in tools: argument coercion and approval gating.
 */
import type { ToolContext, ToolResult } from '../tool.js';
import { deniedResult } from '../tool.js';
import type { PendingAction } from '../ports.js';

/** Coerce a tool `args` value (object or JSON string) into a record. */
export function asRecord(args: unknown): Record<string, unknown> {
  if (typeof args === 'string') {
    try {
      const parsed = JSON.parse(args);
      if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
    } catch {
      /* fall through */
    }
    return {};
  }
  if (args && typeof args === 'object') return args as Record<string, unknown>;
  return {};
}

export function requireString(
  args: Record<string, unknown>,
  key: string,
): { ok: true; value: string } | { ok: false; error: string } {
  const v = args[key];
  if (typeof v !== 'string' || v.length === 0) {
    return { ok: false, error: `Missing or invalid "${key}" (expected non-empty string)` };
  }
  return { ok: true, value: v };
}

/**
 * Enforce the active permission policy + approver for a side-effecting action.
 * Returns null if execution may proceed, or a denied {@link ToolResult} if it
 * must be blocked.
 */
export async function gate(
  ctx: ToolContext,
  action: PendingAction,
): Promise<ToolResult | null> {
  const disposition = ctx.policy.decide(action.tool);
  if (disposition === 'deny') {
    ctx.logger.log('warn', `Denied by policy: ${action.tool}`, { summary: action.summary });
    return deniedResult(`Policy denied tool "${action.tool}" in ${ctx.policy.mode} mode`);
  }
  if (disposition === 'ask') {
    const approved = await ctx.approver.requestApproval(action);
    if (!approved) {
      ctx.logger.log('info', `Approval denied: ${action.tool}`, { summary: action.summary });
      return deniedResult(`User denied approval for "${action.tool}"`);
    }
  }
  return null;
}
