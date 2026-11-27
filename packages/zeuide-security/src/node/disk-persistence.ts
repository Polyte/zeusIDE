/**
 * Node-only disk persistence for the ZeuIDE security spine.
 *
 * This is the ONLY file in `@zeuide/security` that touches the filesystem. It is
 * reachable solely through the `@zeuide/security/node` subpath export, so the
 * framework-agnostic core (`src/index.ts`, `src/shared-security.ts`) — and the
 * frontend bundle that depends on it — never statically pulls `node:fs`.
 *
 * It persists the security spine's durable state under `~/.zeuide/` (override
 * with an explicit dir):
 *   - consent.json  — cloud-egress ConsentRecord[]  (grant/revoke/clear)
 *   - trust.json    — WorkspaceTrustRecord[]         (trust set/delete)
 *   - availability.json — failed endpoints/models    (hidden from catalogs)
 *   - audit.log     — append-only JSONL audit stream
 *
 * All reads tolerate a missing or corrupt file (start empty, never throw out of
 * a constructor). Writes are synchronous so a mutation is durable before the
 * call returns — matching the synchronous, fail-closed shape of the stores.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  InMemoryConsentStore,
  type ConsentScope,
  type ConsentRecord,
} from '../egress/consent-store.js';
import {
  InMemoryWorkspaceTrustStore,
  type WorkspaceTrustRecord,
  type TrustState,
} from '../trust/workspace-trust.js';
import { FileAuditSink } from '../audit/audit-log.js';
import {
  InMemoryAvailabilityStore,
  type AvailabilityStore,
  type ModelAvailabilityRecord,
  type ProviderAvailabilityRecord,
} from '../availability/model-availability.js';
import {
  getSharedSecurity,
  type SecurityPersistence,
} from '../shared-security.js';
import { getModelAvailability } from '../availability/model-availability.js';

/** Resolve (and create) the ZeuIDE state dir. Default `~/.zeuide`. */
export function resolveZeuideDir(override?: string): string {
  const dir = override ?? path.join(os.homedir(), '.zeuide');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Read a JSON array from disk, tolerating a missing or corrupt file. */
function loadJsonArray<T>(file: string): T[] {
  try {
    const data: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(data) ? (data as T[]) : [];
  } catch {
    // ENOENT, bad JSON, non-array, permission error, … → start empty.
    return [];
  }
}

/** Write a JSON array to disk (pretty, atomic-enough via a single write). */
function writeJson(file: string, value: unknown): void {
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
}

/**
 * Consent store that loads `consent.json` on construction and rewrites it on
 * every mutation. Extends the in-memory store so all lookup/merge semantics are
 * identical; only the mutations also hit disk.
 */
export class DiskConsentStore extends InMemoryConsentStore {
  private readonly file: string;

  constructor(dir: string) {
    const file = path.join(dir, 'consent.json');
    super(loadJsonArray<ConsentRecord>(file));
    this.file = file;
  }

  override grant(providerId: string, scope?: ConsentScope): ConsentRecord {
    const record = super.grant(providerId, scope);
    this.persist();
    return record;
  }

  override revoke(providerId: string, scope?: { workspace?: string; all?: boolean }): number {
    const removed = super.revoke(providerId, scope);
    this.persist();
    return removed;
  }

  override clear(): void {
    super.clear();
    this.persist();
  }

  private persist(): void {
    writeJson(this.file, this.list());
  }
}

/**
 * Workspace trust store that loads `trust.json` on construction and rewrites it
 * on every mutation.
 */
export class DiskWorkspaceTrustStore extends InMemoryWorkspaceTrustStore {
  private readonly file: string;

  constructor(dir: string) {
    const file = path.join(dir, 'trust.json');
    super(loadJsonArray<WorkspaceTrustRecord>(file));
    this.file = file;
  }

  override set(root: string, state: TrustState): void {
    super.set(root, state);
    this.persist();
  }

  override delete(root: string): void {
    super.delete(root);
    this.persist();
  }

  private persist(): void {
    writeJson(this.file, this.list());
  }
}

interface AvailabilityFile {
  providers?: ProviderAvailabilityRecord[];
  models?: ModelAvailabilityRecord[];
}

/** Read `availability.json`, tolerating a missing or corrupt file. */
function loadAvailability(file: string): AvailabilityFile {
  try {
    const data: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
    const obj = data as AvailabilityFile;
    return {
      ...(Array.isArray(obj.providers) ? { providers: obj.providers } : {}),
      ...(Array.isArray(obj.models) ? { models: obj.models } : {}),
    };
  } catch {
    return {};
  }
}

/**
 * Availability store backed by `availability.json`. Only recorded FAILURES are
 * persisted: success clears the record, so a model comes back as soon as a real
 * dispatch works again (or the user presses "Reset hidden").
 */
export class DiskAvailabilityStore extends InMemoryAvailabilityStore {
  private readonly file: string;

  constructor(dir: string) {
    const file = path.join(dir, 'availability.json');
    super(loadAvailability(file));
    this.file = file;
  }

  override markModel(record: Parameters<AvailabilityStore['markModel']>[0]): void {
    super.markModel(record);
    this.persist();
  }

  override markProvider(record: Parameters<AvailabilityStore['markProvider']>[0]): void {
    super.markProvider(record);
    this.persist();
  }

  override clearProvider(providerId: string): void {
    super.clearProvider(providerId);
    this.persist();
  }

  override clearAll(): void {
    super.clearAll();
    this.persist();
  }

  private persist(): void {
    writeJson(this.file, {
      providers: this.listProviderRecords(),
      models: this.listModelRecords(),
    });
  }
}

/**
 * Build the full disk-backed persistence bundle for `dir` (default `~/.zeuide`).
 * The returned object satisfies {@link SecurityPersistence} and can be handed to
 * {@link SharedSecurity.configurePersistence}.
 */
export function createDiskPersistence(dir?: string): SecurityPersistence {
  const resolved = resolveZeuideDir(dir);
  const consent = new DiskConsentStore(resolved);
  const trust = new DiskWorkspaceTrustStore(resolved);
  const auditSink = new FileAuditSink({
    path: path.join(resolved, 'audit.log'),
    appendLine: (p, line) => fs.appendFileSync(p, line),
  });
  const availability = new DiskAvailabilityStore(resolved);
  return { dir: resolved, consent, trust, auditSink, availability };
}

/**
 * Convenience for the Theia backend: build disk persistence under `dir`
 * (default `~/.zeuide`) and attach it to the process-wide shared spine. Returns
 * the directory in use. Idempotent (delegates to the idempotent
 * {@link SharedSecurity.configurePersistence}).
 */
export function enableSharedSecurityPersistence(dir?: string): string {
  const persistence = createDiskPersistence(dir);
  // Always returns a dir here since `persistence` is provided; coalesce for the type.
  const result = getSharedSecurity().configurePersistence({ dir: persistence.dir, persistence }) ?? persistence.dir;
  if (persistence.availability) {
    getModelAvailability().configurePersistence(persistence.availability);
  }
  return result;
}
