/**
 * Typed errors raised by the ZeuIDE security core.
 *
 * These are the fail-closed signals: when the egress gate or a trust check
 * refuses an operation it THROWS one of these rather than returning a soft
 * value, so a caller that forgets to inspect a decision still cannot proceed.
 */

export class SecurityError extends Error {
  override readonly cause?: unknown;
  constructor(message: string, options?: { cause?: unknown }) {
    super(message);
    this.name = 'SecurityError';
    this.cause = options?.cause;
  }
}

/**
 * Thrown by {@link EgressPolicy.requireEgressAllowed} when a cloud provider is
 * targeted without a recorded consent (or while local-only mode is on). This is
 * the choke point for "never send source code to cloud AI providers without the
 * user's configured permission".
 */
export class EgressDeniedError extends SecurityError {
  readonly providerId: string;
  /** Machine-readable reason, mirrors {@link EgressDecision.reason}. */
  readonly reason: string;
  constructor(providerId: string, reason: string, message: string) {
    super(message);
    this.name = 'EgressDeniedError';
    this.providerId = providerId;
    this.reason = reason;
  }
}

/**
 * Thrown when an operation that requires a trusted workspace (command exec, AI
 * auto-actions / writes) is attempted in an untrusted or unknown workspace.
 */
export class WorkspaceUntrustedError extends SecurityError {
  readonly workspace: string;
  constructor(workspace: string, message?: string) {
    super(message ?? `workspace is not trusted: ${workspace}`);
    this.name = 'WorkspaceUntrustedError';
    this.workspace = workspace;
  }
}

/**
 * Thrown when outbound text contains secrets and policy is set to BLOCK egress
 * on a finding. The findings are attached so the caller can surface them.
 */
export class SecretExposureError extends SecurityError {
  readonly findingCount: number;
  readonly kinds: string[];
  constructor(findingCount: number, kinds: string[], message?: string) {
    super(
      message ??
        `outbound payload contains ${findingCount} potential secret(s): ${kinds.join(', ')}`,
    );
    this.name = 'SecretExposureError';
    this.findingCount = findingCount;
    this.kinds = kinds;
  }
}
