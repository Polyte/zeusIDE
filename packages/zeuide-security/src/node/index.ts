/**
 * `@zeuide/security/node` — the Node-only subpath.
 *
 * Everything here may import `node:fs`/`node:os`. It is intentionally NOT
 * re-exported from the package root (`@zeuide/security`), so a frontend/browser
 * bundle that imports the root never pulls the filesystem code.
 */
export {
  resolveZeuideDir,
  createDiskPersistence,
  enableSharedSecurityPersistence,
  DiskConsentStore,
  DiskWorkspaceTrustStore,
  DiskAvailabilityStore,
} from './disk-persistence.js';
