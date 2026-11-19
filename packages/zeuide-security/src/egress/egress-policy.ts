/**
 * Egress policy — the SINGLE fail-closed enforcement point for
 * "never send source code to cloud AI providers without the user's permission".
 *
 * Rules, in order:
 *   1. LOCAL provider           -> ALLOW (traffic never leaves the machine/LAN).
 *   2. Local-only mode ON       -> DENY  (all cloud blocked, consent ignored).
 *   3. CLOUD provider + consent -> ALLOW (explicit, recorded user permission).
 *   4. CLOUD provider, no consent (default) -> DENY.
 *
 * {@link EgressPolicy.requireEgressAllowed} is the choke point callers use right
 * before any gateway call: it returns the decision when allowed and THROWS an
 * {@link EgressDeniedError} when not. Every decision is recorded in the audit log.
 */

import { AuditLog } from '../audit/audit-log.js';
import { EgressDeniedError } from '../errors.js';
import type { ConsentStore } from './consent-store.js';

export type EgressReason =
  | 'local-provider'
  | 'consented'
  | 'no-consent'
  | 'local-only-mode';

/** Non-secret metadata about the outbound payload, for decisions + audit. */
export interface PayloadMeta {
  /** Workspace root the request originates from (scopes consent). */
  workspace?: string;
  /** Approx byte size of the outbound payload. */
  byteLength?: number;
  /** Number of messages / chunks being sent. */
  messageCount?: number;
  /** IDE task kind (chat, codegen, embeddings, …), informational. */
  task?: string;
}

export interface EgressDecision {
  allow: boolean;
  providerId: string;
  isLocal: boolean;
  reason: EgressReason;
  /** Human-readable explanation suitable for surfacing to the user. */
  message: string;
}

export interface EgressPolicyOptions {
  consent: ConsentStore;
  /** Where decisions are recorded. A fresh in-memory log is used if omitted. */
  audit?: AuditLog;
  /** Start in local-only mode (all cloud egress denied). Default false. */
  localOnly?: boolean;
  /** Actor label recorded in the audit log. Default 'egress-policy'. */
  actor?: string;
}

export class EgressPolicy {
  private readonly consent: ConsentStore;
  private readonly audit: AuditLog;
  private readonly actor: string;
  private localOnly: boolean;

  constructor(opts: EgressPolicyOptions) {
    this.consent = opts.consent;
    this.audit = opts.audit ?? new AuditLog();
    this.actor = opts.actor ?? 'egress-policy';
    this.localOnly = opts.localOnly ?? false;
  }

  /** Enable/disable local-only mode (forces ALL cloud egress denied). */
  setLocalOnly(on: boolean): void {
    const changed = this.localOnly !== on;
    this.localOnly = on;
    if (changed) {
      this.audit.record({
        actor: this.actor,
        action: 'local-only.set',
        target: String(on),
        decision: 'info',
      });
    }
  }

  isLocalOnly(): boolean {
    return this.localOnly;
  }

  /** The consent store backing this policy (for grant/revoke/list UIs). */
  get consentStore(): ConsentStore {
    return this.consent;
  }

  /**
   * Decide whether an outbound request to `providerId` may proceed. Does NOT
   * throw — returns the decision and records it. `isLocal` is supplied by the
   * caller (compute it with {@link isLocalProvider} when you only have an id).
   */
  checkEgress(providerId: string, isLocal: boolean, payloadMeta: PayloadMeta = {}): EgressDecision {
    const decision = this.decide(providerId, isLocal, payloadMeta);
    this.audit.record({
      actor: this.actor,
      action: 'egress.check',
      target: providerId,
      decision: decision.allow ? 'allow' : 'deny',
      detail: {
        reason: decision.reason,
        isLocal: decision.isLocal,
        ...(payloadMeta.workspace !== undefined ? { workspace: payloadMeta.workspace } : {}),
        ...(payloadMeta.byteLength !== undefined ? { byteLength: payloadMeta.byteLength } : {}),
        ...(payloadMeta.messageCount !== undefined ? { messageCount: payloadMeta.messageCount } : {}),
        ...(payloadMeta.task !== undefined ? { task: payloadMeta.task } : {}),
      },
    });
    return decision;
  }

  /**
   * Fail-closed guard. Returns the decision when egress is allowed; throws
   * {@link EgressDeniedError} otherwise. This is the method the real call path
   * invokes immediately before dispatching to a provider.
   */
  requireEgressAllowed(
    providerId: string,
    isLocal: boolean,
    payloadMeta: PayloadMeta = {},
  ): EgressDecision {
    const decision = this.checkEgress(providerId, isLocal, payloadMeta);
    if (!decision.allow) {
      throw new EgressDeniedError(providerId, decision.reason, decision.message);
    }
    return decision;
  }

  private decide(providerId: string, isLocal: boolean, meta: PayloadMeta): EgressDecision {
    if (isLocal) {
      return {
        allow: true,
        providerId,
        isLocal: true,
        reason: 'local-provider',
        message: `Local provider "${providerId}" — traffic stays on this machine.`,
      };
    }
    if (this.localOnly) {
      return {
        allow: false,
        providerId,
        isLocal: false,
        reason: 'local-only-mode',
        message:
          `Local-only mode is ON: cloud provider "${providerId}" is blocked ` +
          `regardless of consent. Disable zeuide.security.localOnly to use cloud providers.`,
      };
    }
    if (this.consent.has(providerId, meta.workspace)) {
      return {
        allow: true,
        providerId,
        isLocal: false,
        reason: 'consented',
        message: `Cloud provider "${providerId}" has recorded consent for this scope.`,
      };
    }
    return {
      allow: false,
      providerId,
      isLocal: false,
      reason: 'no-consent',
      message:
        `Cloud provider "${providerId}" is blocked: no consent recorded. ` +
        `Grant consent (per-provider, optionally per-workspace) to allow sending data to it.`,
    };
  }
}
