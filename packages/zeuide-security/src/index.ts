/**
 * @zeuide/security — framework-agnostic security + privacy core for ZeuIDE.
 *
 * The single fail-closed enforcement point for the product's non-negotiables:
 *   - "never send source code to cloud AI providers without permission"
 *     -> {@link EgressPolicy} + {@link ConsentStore} (+ local-only mode)
 *   - "never execute AI commands / auto-actions in an untrusted workspace"
 *     -> {@link WorkspaceTrust}
 *   - secret detection before egress -> {@link SecretScanner}
 *   - tamper-evident record of every decision -> {@link AuditLog}
 *
 * No Theia / Electron / DOM imports. Consumed by the Theia backend only.
 */

// Errors (the fail-closed signals)
export {
  SecurityError,
  EgressDeniedError,
  WorkspaceUntrustedError,
  SecretExposureError,
} from './errors.js';

// Egress policy + consent + classification
export {
  EgressPolicy,
  type EgressDecision,
  type EgressReason,
  type EgressPolicyOptions,
  type PayloadMeta,
} from './egress/egress-policy.js';
export {
  type ConsentStore,
  type ConsentRecord,
  type ConsentScope,
  InMemoryConsentStore,
} from './egress/consent-store.js';
export {
  isLocalProvider,
  isLocalBaseUrl,
  LOCAL_PROVIDER_IDS,
  CLOUD_PROVIDER_IDS,
} from './egress/provider-classification.js';

// Secret scanner
export {
  SecretScanner,
  type SecretScannerOptions,
  type SecretFinding,
  type SecretKind,
  type SecretSeverity,
  maskSecret,
  shannonEntropy,
} from './secrets/secret-scanner.js';

// Shared process-wide security spine (single consent pool / audit / policy)
export {
  SharedSecurity,
  getSharedSecurity,
  __resetSharedSecurityForTests,
  type SecretScanPolicy,
  type EnforceEgressArgs,
  type EnforceEgressResult,
  type SharedSecurityStatus,
} from './shared-security.js';

// Live endpoint/model availability (which real chat dispatches worked)
export {
  InMemoryAvailabilityStore,
  ModelAvailability,
  getModelAvailability,
  hasProviderKey,
  PROVIDER_KEY_ENV_VARS,
  __resetModelAvailabilityForTests,
  type AvailabilityStore,
  type ModelAvailabilityRecord,
  type ProviderAvailabilityRecord,
} from './availability/model-availability.js';

// Workspace trust
export {
  WorkspaceTrust,
  type WorkspaceTrustOptions,
  type WorkspaceTrustStore,
  type WorkspaceTrustRecord,
  type TrustState,
  InMemoryWorkspaceTrustStore,
  normalizeRoot,
} from './trust/workspace-trust.js';

// Audit log
export {
  AuditLog,
  type AuditEvent,
  type AuditEventInput,
  type AuditDecision,
  type AuditQuery,
  type AuditSink,
  type QueryableAuditSink,
  InMemoryAuditSink,
  FileAuditSink,
  type FileAuditSinkOptions,
} from './audit/audit-log.js';
