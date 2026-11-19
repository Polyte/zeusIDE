/**
 * Offline mock implementations of every port, for tests and local wiring.
 * None of these perform real I/O or talk to a network/model.
 */
import type {
  ChatChunk,
  ChatRequest,
  ChatRunOpts,
  ChatRunner,
  ChatUsage,
  ToolCallDelta,
} from './gateway.js';
import type {
  Approver,
  CommandResult,
  CommandRunOpts,
  CommandRunner,
  ContextRetriever,
  FileSystem,
  PendingAction,
} from './ports.js';

// ---------------------------------------------------------------------------
// InMemoryFileSystem
// ---------------------------------------------------------------------------

/** A simple in-memory filesystem keyed by normalized path. */
export class InMemoryFileSystem implements FileSystem {
  private readonly files = new Map<string, string>();

  constructor(seed?: Record<string, string>) {
    if (seed) for (const [p, c] of Object.entries(seed)) this.files.set(norm(p), c);
  }

  async read(path: string): Promise<string> {
    const key = norm(path);
    if (!this.files.has(key)) throw new Error(`ENOENT: ${path}`);
    return this.files.get(key) as string;
  }

  async write(path: string, content: string): Promise<void> {
    this.files.set(norm(path), content);
  }

  async delete(path: string): Promise<void> {
    const key = norm(path);
    if (!this.files.has(key)) throw new Error(`ENOENT: ${path}`);
    this.files.delete(key);
  }

  async list(dir: string): Promise<string[]> {
    const prefix = norm(dir).replace(/\/+$/, '');
    const base = prefix === '.' || prefix === '' ? '' : prefix + '/';
    const names = new Set<string>();
    for (const full of this.files.keys()) {
      if (base && !full.startsWith(base)) continue;
      const rest = base ? full.slice(base.length) : full;
      const first = rest.split('/')[0];
      if (first) names.add(first);
    }
    return [...names].sort();
  }

  async exists(path: string): Promise<boolean> {
    return this.files.has(norm(path));
  }

  /** Test helper: snapshot the whole store. */
  snapshot(): Record<string, string> {
    return Object.fromEntries(this.files);
  }
}

function norm(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+/g, '/');
}

// ---------------------------------------------------------------------------
// MockCommandRunner
// ---------------------------------------------------------------------------

export interface ScriptedCommand {
  /** Exact command string or a RegExp matched against the command. */
  match: string | RegExp;
  result: Partial<CommandResult>;
}

/** A CommandRunner that returns scripted results and records invocations. */
export class MockCommandRunner implements CommandRunner {
  readonly calls: Array<{ cmd: string; opts?: CommandRunOpts }> = [];

  constructor(
    private readonly scripts: ScriptedCommand[] = [],
    private readonly fallback: CommandResult = { stdout: '', stderr: '', exitCode: 0 },
  ) {}

  async run(cmd: string, opts?: CommandRunOpts): Promise<CommandResult> {
    this.calls.push(opts === undefined ? { cmd } : { cmd, opts });
    if (opts?.signal?.aborted) throw new Error('Command aborted');
    for (const s of this.scripts) {
      const hit = typeof s.match === 'string' ? s.match === cmd : s.match.test(cmd);
      if (hit) {
        return { stdout: '', stderr: '', exitCode: 0, ...s.result };
      }
    }
    return this.fallback;
  }
}

// ---------------------------------------------------------------------------
// Approvers
// ---------------------------------------------------------------------------

/** Approves every request. */
export class AutoApprove implements Approver {
  readonly requests: PendingAction[] = [];
  async requestApproval(action: PendingAction): Promise<boolean> {
    this.requests.push(action);
    return true;
  }
}

/** Denies every request. */
export class AlwaysDeny implements Approver {
  readonly requests: PendingAction[] = [];
  async requestApproval(action: PendingAction): Promise<boolean> {
    this.requests.push(action);
    return false;
  }
}

/**
 * Approver driven by a queue of booleans and/or a predicate. Queue entries are
 * consumed in order; once exhausted the predicate (default: deny) decides.
 */
export class ScriptedApprover implements Approver {
  readonly requests: PendingAction[] = [];
  private readonly queue: boolean[];

  constructor(
    decisions: boolean[] = [],
    private readonly predicate: (a: PendingAction) => boolean = () => false,
  ) {
    this.queue = [...decisions];
  }

  async requestApproval(action: PendingAction): Promise<boolean> {
    this.requests.push(action);
    if (this.queue.length > 0) return this.queue.shift() as boolean;
    return this.predicate(action);
  }
}

// ---------------------------------------------------------------------------
// MockContextRetriever
// ---------------------------------------------------------------------------

export class MockContextRetriever implements ContextRetriever {
  readonly calls: Array<{ query: string; budgetTokens: number }> = [];

  constructor(private readonly hits: { path: string; snippet: string }[] = []) {}

  async retrieveContext(
    query: string,
    budgetTokens: number,
  ): Promise<{ path: string; snippet: string }[]> {
    this.calls.push({ query, budgetTokens });
    return this.hits.slice();
  }
}

// ---------------------------------------------------------------------------
// MockChatRunner
// ---------------------------------------------------------------------------

export interface ScriptedToolCall {
  id?: string;
  name: string;
  /** Arguments as a JSON string or an object (stringified automatically). */
  arguments: string | Record<string, unknown>;
}

/** One scripted assistant response, emitted as a stream of ChatChunks. */
export interface ScriptedTurn {
  text?: string;
  /** If set, the text is streamed as these pieces instead of all at once. */
  textChunks?: string[];
  toolCalls?: ScriptedToolCall[];
  finishReason?: string;
  usage?: ChatUsage;
}

/**
 * A ChatRunner that replays scripted turns deterministically. Each call to
 * `run()` consumes the next turn. Records every request it receives.
 */
export class MockChatRunner implements ChatRunner {
  readonly requests: ChatRequest[] = [];
  private index = 0;

  constructor(private readonly turns: ScriptedTurn[] = []) {}

  /** Index of the next turn to be emitted. */
  get cursor(): number {
    return this.index;
  }

  get remaining(): number {
    return this.turns.length - this.index;
  }

  async *run(req: ChatRequest, opts?: ChatRunOpts): AsyncIterable<ChatChunk> {
    this.requests.push(req);
    const turn = this.turns[this.index];
    this.index++;
    if (!turn) {
      throw new Error(`MockChatRunner: no scripted turn at index ${this.index - 1}`);
    }

    // Stream text first.
    const pieces = turn.textChunks ?? (turn.text ? [turn.text] : []);
    for (const piece of pieces) {
      throwIfAborted(opts);
      yield { delta: piece, finishReason: null };
    }

    // Then tool calls, each split across two deltas to exercise assembly.
    const calls = turn.toolCalls ?? [];
    for (let i = 0; i < calls.length; i++) {
      throwIfAborted(opts);
      const call = calls[i] as ScriptedToolCall;
      const argStr =
        typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments);
      const mid = Math.floor(argStr.length / 2);
      const first: ToolCallDelta = {
        index: i,
        id: call.id ?? `call_${this.index}_${i}`,
        name: call.name,
        argumentsDelta: argStr.slice(0, mid),
      };
      yield { delta: '', finishReason: null, toolCalls: [first] };
      const second: ToolCallDelta = { index: i, argumentsDelta: argStr.slice(mid) };
      yield { delta: '', finishReason: null, toolCalls: [second] };
    }

    const finishReason = turn.finishReason ?? (calls.length > 0 ? 'tool_calls' : 'stop');
    const usage: ChatUsage = turn.usage ?? {
      promptTokens: 10,
      completionTokens: 5,
      totalTokens: 15,
    };
    yield { delta: '', finishReason, usage };
  }
}

function throwIfAborted(opts?: ChatRunOpts): void {
  if (opts?.signal?.aborted) {
    const err = new Error('Aborted');
    err.name = 'AbortError';
    throw err;
  }
}
