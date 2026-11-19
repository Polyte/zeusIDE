/**
 * Workspace trust.
 *
 * An untrusted (or not-yet-decided) workspace must not run commands or let the
 * AI take auto-actions / writes — only read-only use is allowed. The trust state
 * is persisted through a {@link WorkspaceTrustStore}; this package ships an
 * in-memory implementation, and a disk-backed adapter is a thin wrapper (see
 * SECURITY-NOTES.md) so this core carries no filesystem dependency.
 *
 * Roots are normalised (trailing slash stripped) so `/w` and `/w/` are the same
 * workspace.
 */

export type TrustState = 'trusted' | 'untrusted' | 'unknown';

export interface WorkspaceTrustRecord {
  root: string;
  state: TrustState;
  updatedAt: number;
}

export interface WorkspaceTrustStore {
  get(root: string): TrustState;
  set(root: string, state: TrustState): void;
  list(): WorkspaceTrustRecord[];
  delete(root: string): void;
}

export function normalizeRoot(root: string): string {
  let r = root.trim();
  // Strip a single trailing slash (but keep a bare "/").
  if (r.length > 1 && (r.endsWith('/') || r.endsWith('\\'))) {
    r = r.slice(0, -1);
  }
  return r;
}

/** In-memory trust store. Process-lifetime; the base for a disk adapter. */
export class InMemoryWorkspaceTrustStore implements WorkspaceTrustStore {
  private readonly map = new Map<string, WorkspaceTrustRecord>();

  constructor(initial?: WorkspaceTrustRecord[]) {
    if (initial) {
      for (const r of initial) {
        this.map.set(normalizeRoot(r.root), { ...r, root: normalizeRoot(r.root) });
      }
    }
  }

  get(root: string): TrustState {
    return this.map.get(normalizeRoot(root))?.state ?? 'unknown';
  }

  set(root: string, state: TrustState): void {
    const r = normalizeRoot(root);
    this.map.set(r, { root: r, state, updatedAt: Date.now() });
  }

  list(): WorkspaceTrustRecord[] {
    return [...this.map.values()].map(r => ({ ...r }));
  }

  delete(root: string): void {
    this.map.delete(normalizeRoot(root));
  }
}

export interface WorkspaceTrustOptions {
  store?: WorkspaceTrustStore;
  /**
   * How an unknown workspace is treated by {@link WorkspaceTrust.isTrusted}.
   * Default 'untrusted' (fail-closed): a workspace is trusted only once granted.
   */
  defaultState?: Exclude<TrustState, 'unknown'>;
}

export class WorkspaceTrust {
  private readonly store: WorkspaceTrustStore;
  private readonly defaultState: Exclude<TrustState, 'unknown'>;

  constructor(opts: WorkspaceTrustOptions = {}) {
    this.store = opts.store ?? new InMemoryWorkspaceTrustStore();
    this.defaultState = opts.defaultState ?? 'untrusted';
  }

  /** Raw recorded state (may be 'unknown' when never decided). */
  getState(root: string): TrustState {
    return this.store.get(root);
  }

  /**
   * True only when the workspace is explicitly trusted — or, for an undecided
   * workspace, when {@link WorkspaceTrustOptions.defaultState} is 'trusted'.
   * Fail-closed by default.
   */
  isTrusted(root: string): boolean {
    const state = this.store.get(root);
    if (state === 'unknown') {
      return this.defaultState === 'trusted';
    }
    return state === 'trusted';
  }

  grant(root: string): void {
    this.store.set(root, 'trusted');
  }

  revoke(root: string): void {
    this.store.set(root, 'untrusted');
  }

  /** Forget any decision for a workspace (back to 'unknown'). */
  reset(root: string): void {
    this.store.delete(root);
  }

  list(): WorkspaceTrustRecord[] {
    return this.store.list();
  }
}
