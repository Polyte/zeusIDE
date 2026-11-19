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
| `zeuide-agent-mode` (`gateway-chat-runner.ts`) | **documented TODO** | Add the same one-line guard before the gateway `chat(...)` call. See below. |
| `zeuide-ai-tools` (`zeu-tools-gateway.ts`) | **documented TODO** | Add the guard in the `chatRunner` adapter and in the embeddings path. See below. |

### The exact guard to add (agent-mode / ai-tools)

```ts
import { EgressPolicy, SecretScanner, isLocalProvider } from '@zeuide/security';

// once, shared instance (ideally a single backend-wide EgressPolicy):
const isLocal = isLocalProvider(provider.id, baseUrl);
egress.requireEgressAllowed(provider.id, isLocal, { task, messageCount: messages.length });
// optional: run secretScanner.scan over the assembled outbound messages and
// block/warn per policy before dispatch.
```

This belongs immediately before the gateway call in
`gateway-chat-runner.ts#run` and in `zeu-tools-gateway.ts`'s chat/embed adapters.

## Honest TODO

- **Single backend-wide EgressPolicy instance.** Today ai-chat constructs its own
  policy + consent + audit. A shared `zeuide-security` backend module binding one
  `EgressPolicy`/`ConsentStore`/`AuditLog` across chat, agent-mode and ai-tools is
  the clean end state (mirrors the `SecurityService` RPC path in the blueprint).
- **Keychain-backed consent/secret persistence.** Consent is in-memory per
  process; disk + OS-keychain persistence is the documented adapter above, not yet
  shipped.
- **Disk-backed trust/audit.** Same: adapters are defined; the Node bindings that
  point them at `.zeuide/` are TODO.
- **Entropy tuning.** The high-entropy heuristic is deliberately conservative
  (length ≥ 20, ≥ 2 char classes, entropy ≥ 4.0) to limit false positives; a
  per-language allow-list would reduce them further.
