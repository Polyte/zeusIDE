# @zeuide/security — implementation notes & honest TODO

## Design

- **Framework-agnostic.** No `@theia/*`, Electron, DOM or `fs` imports at module
  scope. The Theia backend owns the single instances and injects persistence.
- **Fail-closed everywhere.** Unknown provider ⇒ treated as cloud. Unknown
  workspace ⇒ untrusted. Cloud with no consent ⇒ denied. `requireEgressAllowed`
  and the trust checks **throw** rather than returning a soft value, so a caller
  that forgets to inspect a decision still cannot proceed.

## Persistence adapters (thin wrappers — the Node layer supplies them)

These interfaces exist so this package carries no filesystem/keychain
dependency; the Theia backend constructs disk-backed implementations.

- **ConsentStore** — `InMemoryConsentStore` is the base. A disk adapter loads a
  JSON array of `ConsentRecord` on construction and writes it back (sync) on each
  `grant`/`revoke`/`clear`. Target file: `~/.zeuide/consent.json`.
- **WorkspaceTrustStore** — `InMemoryWorkspaceTrustStore` is the base. Disk
  adapter persists `WorkspaceTrustRecord[]` to `.zeuide/trust.json`.
- **AuditSink** — `InMemoryAuditSink` (queryable) is the default. `FileAuditSink`
  is provided: append one JSON object per line to `.zeuide/audit.log` via an
  injected `appendLine` (e.g. `fs.appendFileSync`). Append-only by shape.

## Wiring status (Phase 9)

| Backend service | Guard wired? | Notes |
|---|---|---|
| `zeuide-ai-chat` (`zeu-ai-service.ts`) | **YES** | `requireEgressAllowed` + `SecretScanner.scan` before every chat/completion dispatch; local-only + consent RPC + commands. The reference integration. |
| `zeuide-agent-mode` (`gateway-chat-runner.ts`) | **YES** | `enforceEgress` wired: the `GatewayChatRunner` calls an injected `egressGuard` once at the top of `run()`, before BOTH the streaming and the non-streaming Ollama path — so no socket opens for a blocked request. |
| `zeuide-ai-tools` (`zeu-tools-gateway.ts`) | **YES** | `enforceEgress` guards BOTH adapters: `chatRunner().run` before `gw.chatTask`, and `embeddingProvider().embed` before `gw.embedTask`. |

Proven by `scripts/egress-guard-proof.mjs` (21 checks: local passes, cloud
blocked fail-closed, consent allows, local-only overrides, secret scan fires,
plus a structural grep of the compiled backends).

### The guard (now wired in agent-mode / ai-tools)

Each service holds its own `EgressPolicy` + `InMemoryConsentStore` + `AuditLog` +
`SecretScanner` and an `enforceEgress(outbound, count, task)` that mirrors
`zeu-ai-service`: `requireEgressAllowed` (throws `EgressDeniedError` for
cloud-without-consent / local-only), then `SecretScanner.scan` (block/warn per
policy on cloud; local is scanned for audit but never blocked). `configure()`
reads the new optional `localOnly` / `secretScanPolicy` config fields. It is
invoked immediately before the gateway dispatch:

- `gateway-chat-runner.ts#run` calls the injected `egressGuard(req)` — one choke
  point covering the streaming and non-streaming paths.
- `zeu-tools-gateway.ts` calls `enforceEgress` inside both `chatRunner().run`
  (before `gw.chatTask`) and `embeddingProvider().embed` (before `gw.embedTask`).

**Shared spine (done).** All three services now delegate to ONE process-wide
`SharedSecurity` (`getSharedSecurity()`): a single `EgressPolicy` / `ConsentStore`
/ `AuditLog` / `SecretScanner` + local-only switch + scan policy. A cloud consent
granted through ai-chat's command now covers agent-mode and ai-tools too; one
local-only toggle governs all three. `SharedSecurity` stays framework-agnostic
(no `@theia`/`fs`) — one backend process ⇒ one module instance ⇒ one spine. Proven
by `scripts/egress-guard-proof.mjs` (23 checks) and `test/shared-security.test.ts`
(10 tests).

## Honest TODO

- ~~**Single backend-wide EgressPolicy instance.**~~ **DONE** — `SharedSecurity`
  / `getSharedSecurity()`; all three services delegate to one spine.
- ~~**Disk-backed consent/trust/audit persistence.**~~ **DONE** — the
  `@zeuide/security/node` subpath ships `DiskConsentStore` / `DiskWorkspaceTrustStore`
  / a `FileAuditSink` and `enableSharedSecurityPersistence(dir?)`.
  `SharedSecurity.configurePersistence(...)` (idempotent) swaps the in-memory
  stores for disk-backed ones under `~/.zeuide/` (`consent.json`, `trust.json`,
  `audit.log`), migrating any existing grants and tee-ing audit to disk while
  staying queryable. Wired once at backend startup from the ai-chat backend
  module; consent + audit now survive restarts. All `fs`/`os` code lives only
  under `src/node/` — the package root stays frontend-safe.
- **OS-keychain (still open, optional).** Persistence is plaintext JSON under
  `~/.zeuide/`; moving consent/secrets into the OS keychain (keytar/libsecret) is
  a future hardening, not yet shipped.
- **Entropy tuning.** The high-entropy heuristic is deliberately conservative
  (length ≥ 20, ≥ 2 char classes, entropy ≥ 4.0) to limit false positives; a
  per-language allow-list would reduce them further.
