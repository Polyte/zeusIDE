/**
 * Cloud-egress consent store.
 *
 * Consent is explicit, recorded permission for a specific CLOUD provider to
 * receive outbound payloads. Scope is per-provider, optionally narrowed to a
 * single workspace:
 *   - a GLOBAL grant (no workspace) allows the provider in every workspace;
 *   - a WORKSPACE grant allows the provider only in that workspace.
 *
 * Default state is NO consent for anything (deny-by-default lives in the policy).
 *
 * The interface is synchronous so the egress check stays a straight-line,
 * fail-closed call with no await between "decide" and "send". A disk-backed
 * adapter (see {@link ConsentStore} notes in SECURITY-NOTES.md) loads on
 * construction and persists on each mutation.
 */

export interface ConsentScope {
  /** Narrow the grant to one workspace root. Omit for a global grant. */
  workspace?: string;
  /** Optional free-text note recorded with the grant (not a secret). */
  note?: string;
}

export interface ConsentRecord {
  providerId: string;
  /** undefined = global (all workspaces). */
  workspace?: string;
  grantedAt: number;
  note?: string;
}

export interface ConsentStore {
  /** Record consent for a provider (optionally scoped to a workspace). */
  grant(providerId: string, scope?: ConsentScope): ConsentRecord;
  /**
   * Remove consent. With a workspace, removes that workspace's grant; without,
   * removes the global grant. Pass `{ all: true }` to clear every grant for the
   * provider. Returns the number of records removed.
   */
  revoke(providerId: string, scope?: { workspace?: string; all?: boolean }): number;
  /**
   * True when `providerId` is consented for `workspace`. A global grant for the
   * provider satisfies any workspace; a workspace-scoped grant satisfies only
   * that workspace.
   */
  has(providerId: string, workspace?: string): boolean;
  /** All current consent records. */
  list(): ConsentRecord[];
  /** Remove every consent record. */
  clear(): void;
}

function keyOf(providerId: string, workspace?: string): string {
  return `${providerId.toLowerCase()}\u0000${workspace ?? ''}`;
}

/** In-memory consent store. Process-lifetime; the base for a disk adapter. */
export class InMemoryConsentStore implements ConsentStore {
  private readonly records = new Map<string, ConsentRecord>();

  constructor(initial?: ConsentRecord[]) {
    if (initial) {
      for (const r of initial) {
        this.records.set(keyOf(r.providerId, r.workspace), { ...r });
      }
    }
  }

  grant(providerId: string, scope?: ConsentScope): ConsentRecord {
    const id = providerId.toLowerCase();
    const record: ConsentRecord = {
      providerId: id,
      grantedAt: Date.now(),
      ...(scope?.workspace !== undefined ? { workspace: scope.workspace } : {}),
      ...(scope?.note !== undefined ? { note: scope.note } : {}),
    };
    this.records.set(keyOf(id, scope?.workspace), record);
    return { ...record };
  }

  revoke(providerId: string, scope?: { workspace?: string; all?: boolean }): number {
    const id = providerId.toLowerCase();
    if (scope?.all) {
      let removed = 0;
      for (const [k, rec] of [...this.records]) {
        if (rec.providerId === id) {
          this.records.delete(k);
          removed++;
        }
      }
      return removed;
    }
    return this.records.delete(keyOf(id, scope?.workspace)) ? 1 : 0;
  }

  has(providerId: string, workspace?: string): boolean {
    const id = providerId.toLowerCase();
    // Global grant covers any workspace.
    if (this.records.has(keyOf(id, undefined))) {
      return true;
    }
    if (workspace !== undefined) {
      return this.records.has(keyOf(id, workspace));
    }
    return false;
  }

  list(): ConsentRecord[] {
    return [...this.records.values()].map(r => ({ ...r }));
  }

  clear(): void {
    this.records.clear();
  }
}
