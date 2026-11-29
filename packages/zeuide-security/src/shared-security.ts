/**
 * Process-wide shared security spine.
 *
 * Phase 9 shipped one `EgressPolicy`/`ConsentStore`/`AuditLog`/`SecretScanner`
 * PER backend service (ai-chat, agent-mode, ai-tools), so a cloud-egress consent
 * granted through one service did not carry to the others. {@link SharedSecurity}
 * is the single instance all three delegate to: one consent pool, one audit log,
 * one local-only switch, one secret-scan policy — the "single backend-wide
 * EgressPolicy" end state from SECURITY-NOTES.md.
 *
 * It stays framework-agnostic (no `@theia`, Electron, DOM or `fs`): the Theia
 * backend owns persistence and simply calls {@link getSharedSecurity} from each
 * service. One backend (Node) process ⇒ one module instance ⇒ one spine, whether
 * bundled by esbuild or loaded as compiled `lib`. It is NOT a replacement for the
 * fail-closed classes — it composes them behind one method surface.
 */
import {
  AuditLog,
  InMemoryAuditSink,
  type AuditQuery,
  type AuditEvent,
  type AuditSink,
  type QueryableAuditSink,
} from './audit/audit-log.js';
import { EgressPolicy } from './egress/egress-policy.js';
import { InMemoryConsentStore, type ConsentRecord, type ConsentStore } from './egress/consent-store.js';
import { isLocalProvider } from './egress/provider-classification.js';
import { SecretScanner, type SecretFinding } from './secrets/secret-scanner.js';
import {
  WorkspaceTrust,
  InMemoryWorkspaceTrustStore,
  type WorkspaceTrustStore,
} from './trust/workspace-trust.js';
import { SecretExposureError } from './errors.js';
import type { AvailabilityStore } from './availability/model-availability.js';

export type SecretScanPolicy = 'off' | 'warn' | 'block';

/**
 * Durable-storage bundle the Theia backend injects into
 * {@link SharedSecurity.configurePersistence}. Built by the Node-only
 * `@zeuide/security/node` subpath (`createDiskPersistence`) so this core stays
 * free of any Node `fs` dependency.
 */
export interface SecurityPersistence {
  /** The directory the stores persist under (informational; e.g. `~/.zeuide`). */
  dir: string;
  /** Disk-backed consent store (loaded on construction, persists on mutation). */
  consent: ConsentStore;
  /** Append-only audit sink (e.g. a JSONL file sink). */
  auditSink: AuditSink;
  /** Optional disk-backed workspace-trust store. */
  trust?: WorkspaceTrustStore;
  /** Optional disk-backed endpoint/model availability registry. */
  availability?: AvailabilityStore;
}

/**
 * Audit sink that fans a record out to a queryable in-memory sink (so
 * {@link SharedSecurity.queryAudit} keeps working) AND a durable sink (e.g. the
 * JSONL file). Queries are served from memory.
 */
class TeeQueryableAuditSink implements QueryableAuditSink {
  constructor(private readonly mem: QueryableAuditSink, private readonly durable: AuditSink) {}
  append(event: AuditEvent): void {
    this.mem.append(event);
    this.durable.append(event);
  }
  query(filter?: AuditQuery): AuditEvent[] {
    return this.mem.query(filter);
  }
}

/** Everything a service needs to run one outbound-call pre-flight. */
export interface EnforceEgressArgs {
  /** Provider id as the gate should see it (use `'mock'` for the mock fallback). */
  providerId: string;
  /** Provider base URL (used to classify custom/openai-compatible endpoints). */
  baseUrl?: string;
  /** Workspace root used to scope provider consent. */
  workspace?: string;
  /** The assembled outbound text (messages joined, or embeddings input joined). */
  outbound: string;
  /** Logical task label for the audit trail (e.g. `'chat'`, `'agent'`, `'embeddings'`). */
  task: string;
  /** Number of messages/inputs in the request (audit detail). */
  messageCount: number;
  /** Which service is calling, for audit attribution. Default `'zeuide'`. */
  actor?: string;
}

/** Non-throwing outcome of a pre-flight that was allowed through. */
export interface EnforceEgressResult {
  /** Whether the target was classified local (traffic stays on the machine). */
  isLocal: boolean;
  /** Secret findings in the payload (empty when none or policy `'off'`). */
  findings: SecretFinding[];
  /** True when findings were present on a cloud call and sent under `'warn'`. */
  warned: boolean;
}

/** Snapshot for a security-status UI. */
export interface SharedSecurityStatus {
  localOnly: boolean;
  secretScanPolicy: SecretScanPolicy;
  consents: ConsentRecord[];
}

export class SharedSecurity {
  // Mutable so persistence can swap the in-memory stores for disk-backed ones
  // (and rebuild the egress policy over them) on `configurePersistence`.
  audit = new AuditLog();
  consent: ConsentStore = new InMemoryConsentStore();
  egress = new EgressPolicy({ consent: this.consent, audit: this.audit, actor: 'zeuide-security' });
  readonly secretScanner = new SecretScanner();
  private policy: SecretScanPolicy = 'warn';
  private trustStore: WorkspaceTrustStore = new InMemoryWorkspaceTrustStore();
  private _workspaceTrust = new WorkspaceTrust({ store: this.trustStore });
  private persistent = false;
  private persistenceDir: string | undefined;

  /** Enable/disable local-only mode (forces ALL cloud egress denied). */
  setLocalOnly(on: boolean): void {
    this.egress.setLocalOnly(on);
  }

  isLocalOnly(): boolean {
    return this.egress.isLocalOnly();
  }

  /** Set the secret-scan policy applied to cloud-bound payloads. */
  setSecretScanPolicy(policy: SecretScanPolicy): void {
    this.policy = policy;
  }

  secretScanPolicy(): SecretScanPolicy {
    return this.policy;
  }

  /**
   * Fail-closed pre-flight run immediately before ANY provider dispatch.
   * Throws {@link EgressDeniedError} for cloud-without-consent or local-only
   * mode (local providers pass), then — for cloud calls under a `'block'`
   * policy — throws {@link SecretExposureError} if the payload carries secrets.
   * Local calls are scanned for the audit trail but never blocked. Returns the
   * outcome when the call is allowed so the caller can log in its own voice.
   */
  enforceEgress(args: EnforceEgressArgs): EnforceEgressResult {
    const { providerId, baseUrl, workspace, outbound, task, messageCount } = args;
    const actor = args.actor ?? 'zeuide';
    const isLocal = isLocalProvider(providerId, baseUrl);

    // 1) Egress gate (throws for cloud+no-consent or local-only).
    this.egress.requireEgressAllowed(providerId, isLocal, {
      task,
      ...(workspace === undefined ? {} : { workspace }),
      messageCount,
      byteLength: Buffer.byteLength(outbound, 'utf8'),
    });

    // 2) Secret scan.
    if (this.policy === 'off') {
      return { isLocal, findings: [], warned: false };
    }
    const findings = this.secretScanner.scan(outbound);
    if (findings.length === 0) {
      return { isLocal, findings: [], warned: false };
    }
    const kinds = [...new Set(findings.map(f => f.kind))];
    if (isLocal) {
      // Scanned for audit visibility, but nothing leaves the machine.
      return { isLocal, findings, warned: false };
    }
    if (this.policy === 'block') {
      this.audit.record({ actor, action: 'secret.block', target: providerId, decision: 'block', detail: { count: findings.length, kinds, task } });
      throw new SecretExposureError(findings.length, kinds);
    }
    this.audit.record({ actor, action: 'secret.warn', target: providerId, decision: 'info', detail: { count: findings.length, kinds, task } });
    return { isLocal, findings, warned: true };
  }

  /** Record cloud-egress consent for a provider (optionally per-workspace). */
  grantConsent(providerId: string, workspace?: string): ConsentRecord {
    const record = this.consent.grant(providerId, workspace ? { workspace } : undefined);
    this.audit.record({ actor: 'user', action: 'consent.grant', target: providerId, decision: 'grant', detail: workspace ? { workspace } : {} });
    return record;
  }

  /** Remove cloud-egress consent. Returns the number of records removed. */
  revokeConsent(providerId: string, workspace?: string): number {
    const removed = this.consent.revoke(providerId, workspace ? { workspace } : undefined);
    this.audit.record({ actor: 'user', action: 'consent.revoke', target: providerId, decision: 'revoke', detail: { removed, ...(workspace ? { workspace } : {}) } });
    return removed;
  }

  /** Standalone secret scan (no egress decision), for a "check this text" UI. */
  scan(text: string): SecretFinding[] {
    return this.secretScanner.scan(text);
  }

  /** Snapshot for a status UI. */
  status(): SharedSecurityStatus {
    return {
      localOnly: this.isLocalOnly(),
      secretScanPolicy: this.policy,
      consents: this.consent.list(),
    };
  }

  /** Query the shared audit log. */
  queryAudit(query: AuditQuery = {}): AuditEvent[] {
    return this.audit.query(query);
  }

  /** The workspace-trust facade over the shared (possibly disk-backed) store. */
  workspaceTrust(): WorkspaceTrust {
    return this._workspaceTrust;
  }

  /** True once {@link configurePersistence} has attached disk persistence. */
  isPersistent(): boolean {
    return this.persistent;
  }

  /** The directory persistence writes to, or undefined when in-memory. */
  persistenceDirectory(): string | undefined {
    return this.persistenceDir;
  }

  /**
   * Attach durable, disk-backed persistence to this spine. IDEMPOTENT: the first
   * call swaps the in-memory consent/trust stores for the injected disk-backed
   * ones (migrating any grants/decisions already made this process into them),
   * tees the audit log to the durable sink (while staying queryable), and marks
   * persistence active; later calls are no-ops and return the active directory.
   *
   * `persistence` is INJECTED (built by `@zeuide/security/node`) so this core
   * never imports the Node `fs` module. Called without `persistence`, it is a no-op that
   * returns the current directory (nothing to attach).
   */
  configurePersistence(opts: { dir?: string; persistence?: SecurityPersistence } = {}): string | undefined {
    if (this.persistent) {
      return this.persistenceDir;
    }
    const persistence = opts.persistence;
    if (!persistence) {
      return this.persistenceDir;
    }

    // Preserve the live local-only state across the egress rebuild.
    const wasLocalOnly = this.egress.isLocalOnly();

    // 1) Migrate existing in-memory consent grants into the disk store (union;
    //    the disk store already loaded whatever was on disk).
    for (const r of this.consent.list()) {
      persistence.consent.grant(r.providerId, {
        ...(r.workspace !== undefined ? { workspace: r.workspace } : {}),
        ...(r.note !== undefined ? { note: r.note } : {}),
      });
    }
    this.consent = persistence.consent;

    // 2) Tee the audit log: replay this process's events into a fresh in-memory
    //    sink (keeps queryAudit working) and fan every future event to disk too.
    const mem = new InMemoryAuditSink();
    for (const e of this.safeAuditHistory()) {
      mem.append(e);
    }
    this.audit = new AuditLog(new TeeQueryableAuditSink(mem, persistence.auditSink));

    // 3) Rebuild the egress policy over the disk consent + teed audit, keeping
    //    the local-only state.
    this.egress = new EgressPolicy({ consent: this.consent, audit: this.audit, actor: 'zeuide-security' });
    this.egress.setLocalOnly(wasLocalOnly);

    // 4) Swap the workspace-trust store if a disk one was provided (migrate).
    if (persistence.trust) {
      for (const rec of this.trustStore.list()) {
        persistence.trust.set(rec.root, rec.state);
      }
      this.trustStore = persistence.trust;
      this._workspaceTrust = new WorkspaceTrust({ store: this.trustStore });
    }

    this.persistent = true;
    this.persistenceDir = persistence.dir;
    this.audit.record({ actor: 'system', action: 'persistence.enabled', target: persistence.dir, decision: 'info' });
    return this.persistenceDir;
  }

  /** Audit events recorded so far, or [] when the current sink isn't queryable. */
  private safeAuditHistory(): AuditEvent[] {
    try {
      return this.audit.query();
    } catch {
      return [];
    }
  }
}

let shared: SharedSecurity | undefined;

/**
 * The process-wide {@link SharedSecurity} instance. Lazily created on first use
 * and cached for the life of the backend process, so every service that calls
 * this shares one consent pool / audit log / local-only switch / scan policy.
 */
export function getSharedSecurity(): SharedSecurity {
  if (!shared) {
    shared = new SharedSecurity();
  }
  return shared;
}

/** Test-only: drop the cached instance so a fresh one is built next call. */
export function __resetSharedSecurityForTests(): void {
  shared = undefined;
}
