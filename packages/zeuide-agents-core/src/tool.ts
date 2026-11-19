/**
 * Tool abstraction.
 *
 * A Tool is a named, JSON-Schema-described capability the model can invoke.
 * Tools operate ONLY through the ports carried on {@link ToolContext}; they
 * never touch a real filesystem or shell directly.
 */
import type { JSONSchema } from './json-schema.js';
import type {
  Approver,
  CommandRunner,
  ContextRetriever,
  FileSystem,
  Logger,
} from './ports.js';
import type { PermissionPolicy } from './policy.js';
import type { CheckpointManager } from './checkpoints.js';

export interface ToolResult {
  /** True if the tool ran to completion (even "not found" can be ok:true). */
  ok: boolean;
  /** Text payload fed back to the model as the tool result message. */
  content: string;
  /** Structured data for the UI / programmatic consumers. */
  data?: unknown;
  /** Present when ok is false. */
  error?: string;
  /** Set when a policy/approval gate blocked execution. */
  denied?: boolean;
}

/**
 * Everything a tool is allowed to touch. Carries the injected ports plus the
 * active permission policy. The RecordingFileSystem is passed as `fs` so file
 * mutations are captured for checkpoint/rollback.
 */
export interface ToolContext {
  fs: FileSystem;
  commands: CommandRunner;
  retriever: ContextRetriever;
  approver: Approver;
  logger: Logger;
  policy: PermissionPolicy;
  /** Optional: lets tools (or callers) create checkpoints around changes. */
  checkpoints?: CheckpointManager;
  /** Optional working directory hint for command execution. */
  cwd?: string;
  /** Optional cancellation signal propagated from the orchestrator. */
  signal?: AbortSignal;
}

export interface Tool {
  readonly name: string;
  readonly description: string;
  readonly parameters: JSONSchema;
  execute(args: unknown, ctx: ToolContext): Promise<ToolResult>;
}

/** Convenience constructors for tool results. */
export const ok = (content: string, data?: unknown): ToolResult =>
  data === undefined ? { ok: true, content } : { ok: true, content, data };

export const fail = (error: string, content?: string): ToolResult => ({
  ok: false,
  error,
  content: content ?? error,
});

export const deniedResult = (reason: string): ToolResult => ({
  ok: false,
  denied: true,
  error: reason,
  content: reason,
});
