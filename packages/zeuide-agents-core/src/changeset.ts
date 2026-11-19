/**
 * Change-set recording.
 *
 * Every file mutation performed through a {@link RecordingFileSystem} is
 * captured as a reversible {@link FileOp} (including the prior content), so it
 * can be rolled back and reviewed as a before/after diff. See
 * {@link ./checkpoints} for snapshot/rollback on top of this log.
 */
import type { FileSystem } from './ports.js';

export type FileOpKind = 'write' | 'delete';

export interface FileOp {
  kind: FileOpKind;
  path: string;
  /** Content before the op; null if the file did not exist. */
  before: string | null;
  /** Content after the op; null if the file was deleted. */
  after: string | null;
  /** Monotonic sequence number within the owning {@link ChangeLog}. */
  seq: number;
  /** Wall-clock timestamp (ms). */
  at: number;
}

/** Net before/after view of a single path across a range of ops. */
export interface FileDiff {
  path: string;
  before: string | null;
  after: string | null;
  changed: boolean;
}

/**
 * Append-only log of file operations. Also serves as the undo stack used by
 * checkpoints/rollback.
 */
export class ChangeLog {
  private readonly ops: FileOp[] = [];
  private seqCounter = 0;
  private now: () => number;

  constructor(now: () => number = () => Date.now()) {
    this.now = now;
  }

  record(op: Omit<FileOp, 'seq' | 'at'>): FileOp {
    const full: FileOp = { ...op, seq: this.seqCounter++, at: this.now() };
    this.ops.push(full);
    return full;
  }

  /** Current number of recorded ops (a checkpoint marker). */
  get length(): number {
    return this.ops.length;
  }

  /** All ops, oldest first (a defensive copy). */
  all(): readonly FileOp[] {
    return this.ops.slice();
  }

  /** Ops recorded at or after `fromIndex`. */
  since(fromIndex: number): readonly FileOp[] {
    return this.ops.slice(Math.max(0, fromIndex));
  }

  /**
   * Remove and return ops from the end back to (and excluding) `toIndex`,
   * newest first. Used by rollback to pop the undo stack.
   */
  truncateFrom(toIndex: number): FileOp[] {
    if (toIndex < 0) toIndex = 0;
    if (toIndex >= this.ops.length) return [];
    const removed = this.ops.splice(toIndex);
    return removed.reverse();
  }

  /**
   * Net diff per path across ops in `[fromIndex, toIndex)`. For each touched
   * path, `before` is the content prior to the first op and `after` the
   * content after the last op in the range.
   */
  diffs(fromIndex = 0, toIndex: number = this.ops.length): FileDiff[] {
    const range = this.ops.slice(Math.max(0, fromIndex), toIndex);
    const first = new Map<string, string | null>();
    const last = new Map<string, string | null>();
    for (const op of range) {
      if (!first.has(op.path)) first.set(op.path, op.before);
      last.set(op.path, op.after);
    }
    const out: FileDiff[] = [];
    for (const path of last.keys()) {
      const before = first.get(path) ?? null;
      const after = last.get(path) ?? null;
      out.push({ path, before, after, changed: before !== after });
    }
    return out;
  }
}

/**
 * A {@link FileSystem} decorator that records every mutation into a
 * {@link ChangeLog}, capturing prior content for reversibility. Reads/list/
 * exists pass straight through to the base filesystem.
 */
export class RecordingFileSystem implements FileSystem {
  constructor(
    private readonly base: FileSystem,
    readonly log: ChangeLog,
  ) {}

  read(path: string): Promise<string> {
    return this.base.read(path);
  }

  async write(path: string, content: string): Promise<void> {
    const before = (await this.base.exists(path)) ? await this.base.read(path) : null;
    await this.base.write(path, content);
    this.log.record({ kind: 'write', path, before, after: content });
  }

  async delete(path: string): Promise<void> {
    const existed = await this.base.exists(path);
    const before = existed ? await this.base.read(path) : null;
    await this.base.delete(path);
    this.log.record({ kind: 'delete', path, before, after: null });
  }

  list(dir: string): Promise<string[]> {
    return this.base.list(dir);
  }

  exists(path: string): Promise<boolean> {
    return this.base.exists(path);
  }
}
