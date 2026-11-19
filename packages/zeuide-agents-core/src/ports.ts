/**
 * Injected effect ports.
 *
 * The library performs NO real I/O. Everything that touches the outside world
 * (filesystem, shell, context retrieval, logging, approval) goes through one
 * of these interfaces. The Theia/Electron layer supplies real implementations
 * at wiring time; tests supply in-memory/mock ones.
 */

/** Context retrieval, mirroring `@zeuide/indexer`. */
export interface ContextRetriever {
  retrieveContext(
    query: string,
    budgetTokens: number,
  ): Promise<{ path: string; snippet: string }[]>;
}

export interface FileSystem {
  read(path: string): Promise<string>;
  write(path: string, content: string): Promise<void>;
  delete(path: string): Promise<void>;
  list(dir: string): Promise<string[]>;
  exists(path: string): Promise<boolean>;
}

export interface CommandResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface CommandRunOpts {
  cwd?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface CommandRunner {
  run(cmd: string, opts?: CommandRunOpts): Promise<CommandResult>;
}

/** A side-effecting action awaiting user approval. */
export interface PendingAction {
  /** Tool that wants to run. */
  tool: string;
  /** Human-readable summary of what will happen. */
  summary: string;
  /** Classification used for policy/UX decisions. */
  kind: 'write' | 'delete' | 'command' | 'other';
  /** Structured details (file path, command string, etc.). */
  details?: Record<string, unknown>;
}

export interface Approver {
  requestApproval(action: PendingAction): Promise<boolean>;
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface Logger {
  log(level: LogLevel, message: string, data?: Record<string, unknown>): void;
}

/** A no-op logger for when logging is not wired. */
export const NullLogger: Logger = {
  log() {
    /* intentionally empty */
  },
};

/** A Logger that collects entries in memory (useful for tests/diagnostics). */
export class MemoryLogger implements Logger {
  readonly entries: Array<{
    level: LogLevel;
    message: string;
    data?: Record<string, unknown>;
  }> = [];

  log(level: LogLevel, message: string, data?: Record<string, unknown>): void {
    this.entries.push(data === undefined ? { level, message } : { level, message, data });
  }
}
