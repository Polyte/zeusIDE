/**
 * Checkpoints & rollback.
 *
 * A {@link Checkpoint} is a snapshot id bound to a position in a
 * {@link ChangeLog}. `rollback(id)` undoes every file op recorded after that
 * position by applying the inverse op through the base {@link FileSystem},
 * restoring exact prior content. Works for any FileSystem port (in-memory for
 * tests, real FS in the Theia layer).
 */
import type { FileSystem } from './ports.js';
import type { ChangeLog, FileDiff, FileOp } from './changeset.js';

export interface Checkpoint {
  id: string;
  /** Position in the change log this checkpoint pins. */
  index: number;
  label?: string;
  createdAt: number;
}

export class CheckpointManager {
  private readonly checkpoints = new Map<string, Checkpoint>();
  private counter = 0;

  constructor(
    private readonly fs: FileSystem,
    private readonly log: ChangeLog,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Create a checkpoint at the current head of the change log. */
  checkpoint(label?: string): Checkpoint {
    const id = `ckpt_${this.counter++}`;
    const cp: Checkpoint = {
      id,
      index: this.log.length,
      createdAt: this.now(),
      ...(label !== undefined ? { label } : {}),
    };
    this.checkpoints.set(id, cp);
    return cp;
  }

  get(id: string): Checkpoint | undefined {
    return this.checkpoints.get(id);
  }

  list(): Checkpoint[] {
    return [...this.checkpoints.values()].sort((a, b) => a.index - b.index);
  }

  /** Diffs accumulated since a checkpoint (net before/after per file). */
  diffsSince(id: string): FileDiff[] {
    const cp = this.require(id);
    return this.log.diffs(cp.index);
  }

  /**
   * Roll the filesystem back to the given checkpoint. Ops recorded after the
   * checkpoint are undone newest-first and removed from the log. Checkpoints
   * created after this one are invalidated (removed). Returns the ops undone.
   */
  async rollback(id: string): Promise<FileOp[]> {
    const cp = this.require(id);
    const undone = this.log.truncateFrom(cp.index); // newest-first
    for (const op of undone) {
      await this.invert(op);
    }
    // Drop checkpoints that pointed past the rollback target.
    for (const [cid, c] of [...this.checkpoints.entries()]) {
      if (c.index > cp.index) this.checkpoints.delete(cid);
    }
    return undone;
  }

  private async invert(op: FileOp): Promise<void> {
    // Restore the pre-op state: if the file existed before, write its prior
    // content; otherwise remove it.
    if (op.before === null) {
      if (await this.fs.exists(op.path)) {
        await this.fs.delete(op.path);
      }
    } else {
      await this.fs.write(op.path, op.before);
    }
  }

  private require(id: string): Checkpoint {
    const cp = this.checkpoints.get(id);
    if (!cp) throw new Error(`Unknown checkpoint: ${id}`);
    return cp;
  }
}
