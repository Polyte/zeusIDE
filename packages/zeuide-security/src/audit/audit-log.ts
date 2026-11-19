/**
 * Append-only, structured audit log.
 *
 * Every security-relevant decision (egress allow/deny, consent grant/revoke,
 * approval, secret-block, trust change) is recorded as a flat {@link AuditEvent}.
 * The log writes through an injectable {@link AuditSink}; the default sink keeps
 * events in memory (and is queryable). A file-backed sink adapter is provided so
 * the Theia backend can persist to `.zeuide/audit.log` without this core package
 * depending on `fs` at module scope.
 *
 * "Append-only" is enforced by shape: the sink exposes `append` and read access,
 * never update or delete.
 */

export type AuditDecision =
  | 'allow'
  | 'deny'
  | 'consent'
  | 'grant'
  | 'revoke'
  | 'block'
  | 'info';

/** A single structured audit record. */
export interface AuditEvent {
  /** Epoch milliseconds. */
  timestamp: number;
  /** Who/what triggered the action (e.g. 'egress-policy', 'user', 'agent'). */
  actor: string;
  /** What happened (e.g. 'egress.check', 'consent.grant', 'secret.block'). */
  action: string;
  /** The subject of the action (e.g. provider id, workspace root, command). */
  target: string;
  /** The outcome. */
  decision: AuditDecision;
  /** Optional structured detail. Never put raw secret material here. */
  detail?: Record<string, unknown>;
}

/** Fields the caller supplies; `timestamp` is filled in if omitted. */
export type AuditEventInput = Omit<AuditEvent, 'timestamp'> & { timestamp?: number };

/** Optional filter for querying a queryable sink. */
export interface AuditQuery {
  actor?: string;
  action?: string;
  target?: string;
  decision?: AuditDecision;
  /** Only events at/after this epoch-ms. */
  since?: number;
}

/**
 * The write surface the {@link AuditLog} uses. Append-only by design — there is
 * no update/delete. A sink MAY additionally implement {@link QueryableAuditSink}.
 */
export interface AuditSink {
  append(event: AuditEvent): void;
}

export interface QueryableAuditSink extends AuditSink {
  query(filter?: AuditQuery): AuditEvent[];
}

function matches(e: AuditEvent, f?: AuditQuery): boolean {
  if (!f) return true;
  if (f.actor !== undefined && e.actor !== f.actor) return false;
  if (f.action !== undefined && e.action !== f.action) return false;
  if (f.target !== undefined && e.target !== f.target) return false;
  if (f.decision !== undefined && e.decision !== f.decision) return false;
  if (f.since !== undefined && e.timestamp < f.since) return false;
  return true;
}

/** Default in-memory sink. Queryable; holds every appended event in order. */
export class InMemoryAuditSink implements QueryableAuditSink {
  private readonly events: AuditEvent[] = [];

  append(event: AuditEvent): void {
    // Freeze so a holder of a returned reference cannot mutate history.
    this.events.push(Object.freeze({ ...event }));
  }

  query(filter?: AuditQuery): AuditEvent[] {
    return this.events.filter(e => matches(e, filter)).map(e => ({ ...e }));
  }

  get size(): number {
    return this.events.length;
  }
}

/**
 * Thin file-sink adapter. Appends one JSON object per line (JSONL) so the log is
 * tail-able and append-only on disk. Kept as a documented adapter: the Theia
 * backend constructs it with the Node `fs` module injected, so this core package
 * carries no direct filesystem dependency.
 *
 * @example
 *   import * as fs from 'node:fs';
 *   const sink = new FileAuditSink({
 *     path: '.zeuide/audit.log',
 *     appendLine: (p, line) => fs.appendFileSync(p, line),
 *   });
 *   const audit = new AuditLog(sink);
 */
export interface FileAuditSinkOptions {
  path: string;
  /** Inject the actual append (e.g. `fs.appendFileSync`). Must add the newline. */
  appendLine: (path: string, line: string) => void;
}

export class FileAuditSink implements AuditSink {
  constructor(private readonly opts: FileAuditSinkOptions) {}

  append(event: AuditEvent): void {
    this.opts.appendLine(this.opts.path, JSON.stringify(event) + '\n');
  }
}

/**
 * The audit log facade. Records events through a sink and, when the sink is
 * queryable, supports reading them back.
 */
export class AuditLog {
  private readonly sink: AuditSink;

  constructor(sink?: AuditSink) {
    this.sink = sink ?? new InMemoryAuditSink();
  }

  /** Append an event. Returns the fully-formed (timestamped) event. */
  record(input: AuditEventInput): AuditEvent {
    const event: AuditEvent = {
      timestamp: input.timestamp ?? Date.now(),
      actor: input.actor,
      action: input.action,
      target: input.target,
      decision: input.decision,
      ...(input.detail !== undefined ? { detail: input.detail } : {}),
    };
    this.sink.append(event);
    return event;
  }

  /** Query recorded events if the underlying sink supports it. */
  query(filter?: AuditQuery): AuditEvent[] {
    const s = this.sink as Partial<QueryableAuditSink>;
    if (typeof s.query === 'function') {
      return s.query(filter);
    }
    throw new Error('the configured AuditSink is not queryable');
  }

  /** True when the underlying sink can be queried. */
  get queryable(): boolean {
    return typeof (this.sink as Partial<QueryableAuditSink>).query === 'function';
  }
}
