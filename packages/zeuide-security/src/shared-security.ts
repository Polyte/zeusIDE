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
import { AuditLog, type AuditQuery, type AuditEvent } from './audit/audit-log.js';
import { EgressPolicy } from './egress/egress-policy.js';
import { InMemoryConsentStore, type ConsentRecord } from './egress/consent-store.js';
import { isLocalProvider } from './egress/provider-classification.js';
import { SecretScanner, type SecretFinding } from './secrets/secret-scanner.js';
import { SecretExposureError } from './errors.js';

export type SecretScanPolicy = 'off' | 'warn' | 'block';

/** Everything a service needs to run one outbound-call pre-flight. */
export interface EnforceEgressArgs {
  /** Provider id as the gate should see it (use `'mock'` for the mock fallback). */
  providerId: string;
  /** Provider base URL (used to classify custom/openai-compatible endpoints). */
  baseUrl?: string;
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
  readonly audit = new AuditLog();
  readonly consent = new InMemoryConsentStore();
  readonly egress = new EgressPolicy({ consent: this.consent, audit: this.audit, actor: 'zeuide-security' });
  readonly secretScanner = new SecretScanner();
  private policy: SecretScanPolicy = 'warn';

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
    const { providerId, baseUrl, outbound, task, messageCount } = args;
    const actor = args.actor ?? 'zeuide';
    const isLocal = isLocalProvider(providerId, baseUrl);

    // 1) Egress gate (throws for cloud+no-consent or local-only).
    this.egress.requireEgressAllowed(providerId, isLocal, {
      task,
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
