# @zeuide/security

Framework-agnostic security + privacy core for ZeuIDE. No Theia / Electron / DOM
imports — pure TypeScript, strict, unit-tested with vitest, runs offline.

This package is the **single fail-closed enforcement point** for the product's
non-negotiables:

- **never send source code to cloud AI providers without the user's permission**
- **never execute AI-generated commands / auto-actions in an untrusted workspace**

## What it enforces

| Concern | API | Rule |
|---|---|---|
| Cloud egress consent | `EgressPolicy`, `ConsentStore` | Local providers always allowed; cloud **denied by default**, allowed only with explicit recorded consent (per-provider, optional per-workspace). |
| Local-only mode | `EgressPolicy.setLocalOnly` | Global switch: **all** cloud egress denied regardless of consent. |
| Choke point | `EgressPolicy.requireEgressAllowed(providerId, isLocal, meta)` | Returns the decision when allowed, **throws `EgressDeniedError`** otherwise. Call it immediately before any provider dispatch. |
| Secret detection | `SecretScanner.scan` / `.redact` | AWS keys, GitHub/GitLab/Slack tokens, OpenAI/Anthropic/Google keys, PEM private-key blocks, JWTs, `password=`/`api_key=` assignments, high-entropy strings — with line/column offsets and a redaction helper. |
| Workspace trust | `WorkspaceTrust` | `isTrusted(root)` fail-closed (unknown ⇒ untrusted); grant/revoke; persisted via a `WorkspaceTrustStore` (in-memory here, disk adapter is a thin wrapper). |
| Audit | `AuditLog`, `AuditSink` | Append-only structured events (timestamp, actor, action, target, decision). In-memory queryable sink + a documented `FileAuditSink` (JSONL). |

## Egress decision order (fail-closed)

1. **Local** provider → allow.
2. **Local-only mode** on → deny (consent ignored).
3. **Cloud** + recorded consent → allow.
4. **Cloud**, no consent (default) → deny.

```ts
import { EgressPolicy, InMemoryConsentStore, SecretScanner, isLocalProvider } from '@zeuide/security';

const consent = new InMemoryConsentStore();
const policy = new EgressPolicy({ consent });

const isLocal = isLocalProvider(providerId, baseUrl);
policy.requireEgressAllowed(providerId, isLocal, { workspace, task: 'chat' }); // throws if cloud + no consent

// before sending code to a cloud provider:
const findings = new SecretScanner().scan(outgoingText);
```

See `SECURITY-NOTES.md` for the disk/keychain adapters and the wiring map.
