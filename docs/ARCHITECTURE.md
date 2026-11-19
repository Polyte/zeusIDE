# ZeuIDE — Architecture Blueprint

> **Status:** Design blueprint (documentation only — no application code).
> **Target platform:** Eclipse Theia `1.58.4`, Yarn workspaces monorepo, TypeScript `strict`, dual target (browser + Electron).
> **Scope of this document:** System architecture, package map, service boundaries, DI model, AI orchestration, project intelligence, security, data stores, build/packaging, phase→package mapping, and risks.
> **Audience:** Senior engineers implementing ZeuIDE across parallel teams.

This document is the authoritative blueprint. It is intentionally implementation-free: it fixes names, boundaries, interfaces (signatures only), processes, and policies so that independent teams can build packages in parallel without colliding.

---

## 1. System overview

ZeuIDE is a thin, opinionated set of Theia **extensions** layered on the stock Theia shell, plus a **standalone AI gateway** process. Nothing in the product replaces Theia's core; we *contribute* to it. The non-negotiable architectural rule: **all AI provider traffic and all secret material live in a backend (Node) process, never in the frontend.** The frontend talks to AI only through JSON-RPC proxies.

### 1.1 Layered view

```mermaid
flowchart TB
    subgraph FE["Frontend process (browser renderer / Electron renderer)"]
        SHELL["Theia Shell\n(ApplicationShell, widgets, menus, commands)"]
        subgraph ZEXT["ZeuIDE frontend extensions"]
            CHAT["zeuide-ai-chat\n(Ask/Edit/Agent chat UI)"]
            INLINE["zeuide-inline\n(inline edit / ghost diff)"]
            COMPL["zeuide-completion\n(ghost-text completion)"]
            DASH["zeuide-dashboard\n(tokens, cost, agent runs)"]
            MODELUI["zeuide-model-manager (FE)\n(provider & model picker)"]
            CORE_FE["zeuide-core (FE)\n(contribution registry, approval UI, checkpoints)"]
        end
    end

    subgraph BE["Backend process (Node)"]
        subgraph ZSVC["ZeuIDE backend services"]
            ORCH["zeuide-orchestration\n(mode router, agent supervisor)"]
            AGENTS["zeuide-agents\n(Architect/Dev/Debug/Test/Sec/Docs/DB/DevOps)"]
            TOOLS["zeuide-tools\n(file/terminal/search/git tool impls)"]
            INDEXER["zeuide-indexer\n(scan, chunk, embed, vector store)"]
            MODELMGR["zeuide-model-manager (BE)\n(provider registry, health, discovery)"]
            SEC["zeuide-security\n(keystore, trust, approvals, audit)"]
            CORE_BE["zeuide-core (BE)\n(RPC paths, config, checkpoints store)"]
        end
        LS["Language services\n(Theia LSP + monaco)"]
        TERM["Terminal services\n(node-pty)"]
        FS["Filesystem services\n(Theia FileService backend)"]
    end

    subgraph GW["zeuide-ai-gateway (standalone service)"]
        ROUTER["Request router / normalizer"]
        ADAPT["Provider adapters\n(Ollama · LM Studio · llama.cpp · vLLM · OpenAI · Anthropic · ...)"]
        STREAM["Streaming + token accounting"]
    end

    subgraph PROV["Providers"]
        LOCAL["Local: Ollama / LM Studio / llama.cpp / vLLM"]
        CLOUD["Cloud (opt-in): OpenAI / Anthropic / Google / ..."]
    end

    SHELL --- ZEXT
    ZEXT -- "JSON-RPC (Theia RPC over WebSocket/IPC)" --> ZSVC
    ORCH --> AGENTS
    AGENTS --> TOOLS
    AGENTS --> INDEXER
    ORCH --> MODELMGR
    TOOLS --> FS
    TOOLS --> TERM
    TOOLS --> LS
    AGENTS -- "all model calls" --> SEC
    SEC -- "egress gate + key injection" --> GW
    MODELMGR -- "discovery/health" --> GW
    INDEXER -- "embeddings only" --> GW
    GW --> ADAPT
    ADAPT --> LOCAL
    ADAPT --> CLOUD

    classDef fe fill:#1f2d3d,stroke:#5aa9e6,color:#eaf2fb;
    classDef be fill:#1d2b22,stroke:#6bbf8a,color:#e9f7ee;
    classDef gw fill:#2d2440,stroke:#b58cf0,color:#f1eafb;
    classDef prov fill:#2e2a1d,stroke:#d9b45b,color:#f7f0dd;
    class SHELL,CHAT,INLINE,COMPL,DASH,MODELUI,CORE_FE fe;
    class ORCH,AGENTS,TOOLS,INDEXER,MODELMGR,SEC,CORE_BE,LS,TERM,FS be;
    class ROUTER,ADAPT,STREAM gw;
    class LOCAL,CLOUD prov;
```

### 1.2 Key invariants

1. **Keys & egress live in backend/gateway only.** The frontend never holds a provider API key and never opens a socket to a provider.
2. **One egress gate.** Every outbound AI request passes `zeuide-security`'s egress policy check before it reaches the gateway. This is the single enforcement point for "never send code to cloud without permission."
3. **Approval gates are server-authoritative.** The backend refuses to mutate files or run commands until it holds a valid, user-granted approval token for that operation; the UI cannot bypass this.
4. **The gateway is provider-agnostic and stateless-ish.** It normalizes request/response shapes, streams tokens, and accounts usage. It owns no workspace knowledge and no approval logic.

---

## 2. Monorepo package map

### 2.1 Workspace roots (already decided)

```jsonc
// package.json (root)
{
  "private": true,
  "workspaces": ["zeuide-app/*", "packages/*"]
}
```

### 2.2 Directory layout

```
zeuide/
├─ package.json                      # root, yarn workspaces, scripts, lerna/nx optional
├─ tsconfig.base.json                # strict, composite project refs
├─ .yarnrc.yml / yarn.lock
├─ zeuide-app/
│  ├─ browser-app/                   # Theia browser assembly (frontend+backend served)
│  └─ electron-app/                  # Theia Electron assembly (main+renderer)
└─ packages/
   ├─ zeuide-branding/               # (anchor) product name, icons, themes, splash, about
   ├─ zeuide-ai-gateway/             # (anchor, standalone) provider adapters + router
   ├─ zeuide-core/                   # shared protocol, DI symbols, RPC paths, checkpoints
   ├─ zeuide-ai-chat/                # chat UI widget: Ask / Edit / Agent panes
   ├─ zeuide-inline/                 # inline edit (Cmd-K style) + ghost diff overlay
   ├─ zeuide-completion/             # ghost-text autocompletion (FIM)
   ├─ zeuide-orchestration/          # mode router + multi-agent supervisor (backend)
   ├─ zeuide-agents/                 # agent definitions + prompt/tool policy per role
   ├─ zeuide-tools/                  # tool implementations (fs/terminal/search/git/lsp)
   ├─ zeuide-indexer/                # scanning, chunking, embeddings, vector store
   ├─ zeuide-model-manager/          # provider registry, model discovery, health, UI
   ├─ zeuide-security/               # keystore, trust, approvals, secret scan, audit
   └─ zeuide-config/                 # settings schema, defaults, migration
```

### 2.3 Package responsibilities

| Package | Target(s) | Responsibility |
|---|---|---|
| **zeuide-branding** *(anchor)* | FE | Replaces Theia's product branding: app name, window title, icons, color themes, splash, "About". Pure contribution; no logic. |
| **zeuide-ai-gateway** *(anchor, standalone)* | Node service | Normalizes all model I/O behind one interface. Hosts provider adapters (local + cloud), handles streaming, retries, rate-limit backoff, and token accounting. **Built by a separate team**; ZeuIDE depends on its wire contract, not its internals. |
| **zeuide-core** | FE + BE (shared `common/`) | The spine. Owns shared TypeScript protocol types, Inversify DI symbols, JSON-RPC service paths, the checkpoint/rollback store, and the approval-token protocol. Every other ZeuIDE package depends on this and nothing else cross-package where avoidable. |
| **zeuide-ai-chat** | FE | The primary AI surface. Renders the chat widget with the three mode tabs (Ask/Edit/Agent), message history, streamed tokens, diff cards, tool-call cards, and approval prompts. Talks to `zeuide-orchestration` over RPC. |
| **zeuide-inline** | FE | In-editor transformation ("edit this selection"): captures selection + instruction, requests an Edit-mode transform, renders a ghost/inline diff in Monaco, and routes accept/reject through the checkpoint system. |
| **zeuide-completion** | FE + BE | Ghost-text completion. FE: Monaco `InlineCompletionsProvider` contribution, debouncing, caching. BE: fill-in-the-middle prompt assembly + gateway call. Latency-critical; isolated so it can be tuned/disabled independently. |
| **zeuide-orchestration** | BE | The brain. Routes a request by mode (Ask/Edit/Agent), runs the agent loop, enforces step/approval gates, manages shared context, and supervises multi-agent handoffs. |
| **zeuide-agents** | BE (+ FE registry view) | Declarative agent catalog: Architect, Developer, Debugging, Testing, Security, Docs, Database, DevOps. Each agent = system prompt + allowed tool set + model preference + output contract. No ad-hoc prompts elsewhere. |
| **zeuide-tools** | BE | The only place AI is allowed to touch the world: file read/write/patch, terminal exec, workspace search, git ops, LSP queries. Every tool enforces its approval policy and emits audit events. |
| **zeuide-indexer** | BE | Incremental, `.gitignore`-aware project scan; language-aware chunking; embedding via gateway; local vector store; retrieval API for context assembly. |
| **zeuide-model-manager** | FE + BE | Discovers installed local models (Ollama/LM Studio/etc.), tracks provider health/reachability, exposes model/provider selection UI, and persists per-mode model assignments. |
| **zeuide-security** | BE (+ FE prompts) | Secret storage (OS keychain), workspace-trust state, approval-policy engine, egress gate, secret detection on outbound payloads, and the append-only audit log. |
| **zeuide-config** | FE + BE (shared schema) | Settings schema + defaults (`PreferenceContribution`), local-only mode flag, provider defaults, migration between versions. |

**Dependency direction rule:** feature packages depend on `zeuide-core` (+ `zeuide-config`, `zeuide-security`) only. No feature package imports another feature package's internals; cross-feature collaboration goes through `zeuide-core` symbols + RPC. This keeps the 10 phases parallelizable (see §10).

---

## 3. Service boundaries & interfaces

### 3.1 The Theia frontend/backend split

Theia runs two cooperating processes:

- **Frontend (renderer):** the browser page (browser target) or Electron renderer. Hosts the Monaco editor, the shell, widgets, menus, commands. **No filesystem, no process spawning, no secrets.**
- **Backend (Node):** a Node server (browser target) or an Electron Node context. Hosts the filesystem, terminals (`node-pty`), language servers, and **all ZeuIDE AI logic**.

They communicate over Theia's **JSON-RPC** layer (`@theia/core` RPC), transported over a WebSocket (browser) or Electron IPC. A service is exposed by binding a `ConnectionHandler`/`RpcConnectionHandler` on a named path in the backend module, and consumed on the frontend via a proxy created by `ServiceConnectionProvider`. The proxy is an interface-shaped object whose method calls become RPC messages; return values are promises; a client object can be passed for server→client callbacks (used for streaming tokens and progress).

**Why AI runs in the backend:** keys never reach the renderer; a compromised web page / extension cannot exfiltrate them; egress policy and audit are enforced at a single trusted tier; native modules (vector DB, pty, keychain) are Node-only anyway.

```mermaid
sequenceDiagram
    participant UI as Chat Widget (FE)
    participant Proxy as RPC Proxy (FE)
    participant Orch as Orchestration (BE)
    participant Sec as Security (BE)
    participant GW as AI Gateway
    UI->>Proxy: sendMessage(Agent, prompt)
    Proxy-->>Orch: JSON-RPC sendMessage(...)
    Orch->>Orch: assemble context (indexer retrieval)
    Orch->>Sec: checkEgress(payload, provider)
    Sec-->>Orch: allow (local) / needs-consent (cloud)
    Orch->>GW: chat.stream(request)
    GW-->>Orch: token stream
    Orch-->>Proxy: client.onToken(delta)  (server→client callback)
    Proxy-->>UI: render streamed tokens
    Orch->>Sec: requestApproval(write file X)
    Sec-->>UI: approval prompt (via client)
    UI-->>Sec: grant(token)
    Orch->>Orch: tools.applyPatch(token)
```

### 3.2 Core service interfaces (signatures only)

All interfaces live in `zeuide-core/src/common/` so both processes share the contract. `JsonRpcServer<Client>` denotes a service with a server→client callback channel.

```ts
// zeuide-core/src/common/ai-orchestration-protocol.ts
export const AI_ORCHESTRATION_PATH = '/services/zeuide/orchestration';

export type AiMode = 'ask' | 'edit' | 'agent';

export interface AiRequest {
  sessionId: string;
  mode: AiMode;
  prompt: string;
  activeResource?: string;          // current file URI
  selection?: TextRange;
  attachments?: ContextRef[];       // explicit @-mentions of files/symbols
  modelOverride?: ModelId;
}

export interface OrchestrationClient {               // backend -> frontend
  onToken(sessionId: string, delta: TokenDelta): void;
  onToolCall(sessionId: string, call: ToolCallEvent): void;
  onApprovalRequired(sessionId: string, req: ApprovalRequest): void;
  onCheckpoint(sessionId: string, cp: CheckpointRef): void;
  onUsage(sessionId: string, usage: UsageSnapshot): void;
  onDone(sessionId: string, result: TurnResult): void;
  onError(sessionId: string, err: AiError): void;
}

export interface OrchestrationService extends JsonRpcServer<OrchestrationClient> {
  send(req: AiRequest): Promise<TurnHandle>;
  cancel(sessionId: string): Promise<void>;
  resolveApproval(sessionId: string, approvalId: string, decision: ApprovalDecision): Promise<void>;
  listAgents(): Promise<AgentDescriptor[]>;
}
```

```ts
// zeuide-core/src/common/ai-gateway-protocol.ts  (the wire contract ZeuIDE depends on)
export interface ModelId { provider: string; model: string; }

export interface ChatRequest {
  model: ModelId;
  messages: ChatMessage[];
  tools?: ToolSchema[];
  temperature?: number;
  maxTokens?: number;
  stream: true;
}

export interface GatewayService {
  chat(req: ChatRequest, onDelta: (d: TokenDelta) => void): Promise<ChatResult>;
  embed(req: EmbedRequest): Promise<EmbedResult>;          // batch embeddings
  listModels(provider?: string): Promise<ModelDescriptor[]>;
  health(provider: string): Promise<ProviderHealth>;
}
```

```ts
// zeuide-core/src/common/agents-protocol.ts
export type AgentRole =
  | 'architect' | 'developer' | 'debugging' | 'testing'
  | 'security' | 'docs' | 'database' | 'devops';

export interface AgentDescriptor {
  role: AgentRole;
  displayName: string;
  systemPromptRef: string;          // id into prompt registry (not inline)
  allowedTools: ToolName[];         // least-privilege tool whitelist
  modelPreference: ModelSelector;   // e.g. "large-reasoning" | pinned ModelId
  outputContract: 'free' | 'structured-plan' | 'patch' | 'review';
}

export interface AgentRunner {
  run(ctx: AgentContext, task: AgentTask): AsyncIterable<AgentEvent>;
}
```

```ts
// zeuide-core/src/common/tools-protocol.ts
export interface ToolContext {
  workspace: string;
  approvals: ApprovalGate;          // tool must consult before side effects
  audit: AuditSink;
}

export interface Tool<I = unknown, O = unknown> {
  readonly name: ToolName;
  readonly schema: ToolSchema;
  readonly sideEffect: 'none' | 'read' | 'write' | 'exec';
  readonly approvalPolicy: ApprovalPolicy;
  invoke(input: I, ctx: ToolContext): Promise<O>;
}

// Representative built-in tools (each a Tool<...>):
//   fs.read, fs.write, fs.applyPatch, fs.listDir,
//   search.text, search.semantic,
//   terminal.exec, terminal.readOutput,
//   git.status, git.diff, git.commit, git.checkout,
//   lsp.definitions, lsp.references, lsp.diagnostics
```

```ts
// zeuide-core/src/common/indexer-protocol.ts
export const INDEXER_PATH = '/services/zeuide/indexer';

export interface IndexerService {
  ensureIndex(workspace: string): Promise<IndexStatus>;
  onFilesChanged(changes: FileChange[]): Promise<void>;      // incremental
  retrieve(query: RetrievalQuery): Promise<RetrievedChunk[]>; // kNN + rerank
  status(workspace: string): Promise<IndexStatus>;
  rebuild(workspace: string): Promise<void>;
}

export interface RetrievalQuery {
  text: string;
  k: number;
  scope?: { include?: string[]; exclude?: string[] };
  symbolBoost?: boolean;            // blend LSP symbol graph with vector hits
}
```

```ts
// zeuide-core/src/common/security-protocol.ts
export const SECURITY_PATH = '/services/zeuide/security';

export interface EgressDecision { allow: boolean; reason: string; requiresConsent?: ConsentPrompt; }

export interface SecurityService extends JsonRpcServer<SecurityClient> {
  // single enforcement point for "never send code to cloud without permission"
  checkEgress(payload: OutboundAiPayload, target: ModelId): Promise<EgressDecision>;
  // secrets never cross to frontend; only setter/labels do
  setSecret(ref: SecretRef, value: string): Promise<void>;
  hasSecret(ref: SecretRef): Promise<boolean>;
  getWorkspaceTrust(workspace: string): Promise<TrustState>;
  setWorkspaceTrust(workspace: string, trust: TrustState): Promise<void>;
  requestApproval(req: ApprovalRequest): Promise<ApprovalToken>;
  scanForSecrets(text: string): Promise<SecretFinding[]>;
  audit(event: AuditEvent): Promise<void>;
}
```

```ts
// zeuide-core/src/common/model-manager-protocol.ts
export const MODEL_MANAGER_PATH = '/services/zeuide/models';

export interface ModelManagerService extends JsonRpcServer<ModelManagerClient> {
  discoverLocal(): Promise<ProviderInventory>;     // probes Ollama/LM Studio/etc.
  listAvailable(): Promise<ModelDescriptor[]>;
  getAssignment(mode: AiMode): Promise<ModelId>;   // per-mode model mapping
  setAssignment(mode: AiMode, model: ModelId): Promise<void>;
  health(provider: string): Promise<ProviderHealth>;
}
```

### 3.3 Process placement summary

| Service | Process | Rationale |
|---|---|---|
| Chat widget, inline UI, completion provider, dashboard, model picker UI | **Frontend** | Pure UI/Monaco integration. |
| Orchestration, agents, tools, indexer, security, model-manager (logic), config schema | **Backend (Node)** | Secrets, fs, pty, native modules, egress gate. |
| AI gateway | **Standalone service** (co-located with backend or separate port/IPC) | Provider isolation; independently deployable; reused by indexer (embeddings) and agents (chat). |

---

## 4. Dependency-injection & extension model

ZeuIDE is built entirely with **Theia's Inversify container** and **contribution points**. Each package ships one or more `ContainerModule`s exported from a `frontend-module.ts` and/or `backend-module.ts`, referenced from the package's `package.json` under the `theiaExtensions` field.

```jsonc
// packages/zeuide-ai-chat/package.json (excerpt)
{
  "theiaExtensions": [
    {
      "frontend": "lib/browser/zeuide-chat-frontend-module",
      "backend":  "lib/node/zeuide-chat-backend-module"    // if present
    }
  ]
}
```

### 4.1 Contribution points we use

| Theia contribution | ZeuIDE usage |
|---|---|
| `CommandContribution` | `zeuide.chat.focus`, `zeuide.inline.edit`, `zeuide.agent.run`, `zeuide.index.rebuild`, `zeuide.checkpoint.rollback`, etc. |
| `KeybindingContribution` | Cmd/Ctrl-L (chat), Cmd/Ctrl-K (inline edit), Tab (accept completion). |
| `MenuContribution` | Context-menu "Edit with ZeuIDE", "Explain", "Add to chat"; main-menu AI submenu. |
| `WidgetFactory` + `AbstractViewContribution` | Chat widget, Dashboard widget, Model Manager view, Agent Runs view. |
| `FrontendApplicationContribution` | Bootstrap: restore sessions, warm model list, register Monaco providers. |
| `BackendApplicationContribution` | Bootstrap backend: open vector store, start index watcher, init keystore. |
| `InlineCompletionsProvider` (Monaco) | `zeuide-completion` ghost text. |
| `PreferenceContribution` | `zeuide-config` settings schema. |
| `ConnectionHandler` / `RpcConnectionHandler` | Expose each backend service on its RPC path. |
| `ColorContribution`, `ThemeContribution` | `zeuide-branding`. |

### 4.2 DI symbol discipline

- All injection tokens (`Symbol` or `InjectionToken`) are declared **once** in `zeuide-core/src/common/di-symbols.ts`. Feature packages import symbols, never redeclare.
- Multi-injection (`@multiInject`) is used for pluggable sets: `Tool`, `AgentDescriptor`, `ProviderAdapter`, `SecretScanner`. A package contributes by `bind(ToolSymbol).to(MyTool)` — orchestration consumes the whole set without knowing the members. This is how new agents/tools are added without touching the orchestrator.

```ts
// Example binding pattern (illustrative, not application code to ship here)
bind(Tool).to(FsApplyPatchTool).inSingletonScope();
bind(AgentDescriptor).toConstantValue(DEVELOPER_AGENT);
bind(OrchestrationService).to(OrchestrationServiceImpl).inSingletonScope();
bind(ConnectionHandler).toDynamicValue(ctx =>
  new RpcConnectionHandler<OrchestrationClient>(AI_ORCHESTRATION_PATH, client => {
    const svc = ctx.container.get<OrchestrationServiceImpl>(OrchestrationService);
    svc.setClient(client);
    return svc;
  })
).inSingletonScope();
```

### 4.3 Frontend proxy pattern

The frontend obtains a backend service as a typed proxy:

```ts
// Illustrative — frontend module
bind(OrchestrationService).toDynamicValue(ctx => {
  const provider = ctx.container.get(ServiceConnectionProvider);
  const client = ctx.container.get(OrchestrationClientImpl);
  return provider.createProxy<OrchestrationService>(AI_ORCHESTRATION_PATH, client);
}).inSingletonScope();
```

---

## 5. AI orchestration layer

### 5.1 The three modes

| Mode | Intent | Tools allowed | Writes? | Agent loop? |
|---|---|---|---|---|
| **Ask** | Q&A about code; read-only reasoning | read/search/lsp only | No | No (single or few turns) |
| **Edit** | Targeted change to known file(s)/selection | read + propose patch | Yes, via diff + approval | No (bounded) |
| **Agent** | Autonomous multi-step task | full tool set per agent policy | Yes, gated | Yes (plan→act→observe loop) |

```mermaid
flowchart LR
    REQ[AiRequest] --> ROUTER{mode}
    ROUTER -->|ask| ASKFLOW[Retrieve context\n+ single completion\nREAD-ONLY tools]
    ROUTER -->|edit| EDITFLOW[Retrieve context\n+ generate patch\n→ diff card → approval]
    ROUTER -->|agent| AGENTFLOW[Supervisor loop]
    AGENTFLOW --> PLAN[Plan step]
    PLAN --> PICK[Select agent / tool]
    PICK --> GATE{approval\nrequired?}
    GATE -->|yes| APPROVE[User approves]
    GATE -->|no| ACT
    APPROVE --> ACT[Invoke tool]
    ACT --> OBS[Observe result\n+ checkpoint]
    OBS --> DONE{task complete?}
    DONE -->|no| PLAN
    DONE -->|yes| RESULT[TurnResult]
```

### 5.2 Multi-agent system & shared context

The **orchestrator** (`zeuide-orchestration`) is the only component that spawns agents and the only owner of shared project context. Agents never talk to each other directly — they are invoked by the supervisor, which:

1. Classifies the task and optionally picks a lead agent (e.g. Architect for "design", Developer for "implement").
2. Assembles a **ContextBundle** once (retrieved chunks + open files + diagnostics + task state) and passes read-only slices to each agent per its policy. This prevents N agents each re-indexing or drifting on stale context.
3. Mediates **handoffs**: an agent returns a structured result (`structured-plan`, `patch`, `review`) that the supervisor validates against the agent's `outputContract` before routing to the next agent (e.g. Developer's patch → Testing agent → Security agent).
4. Enforces **least privilege**: each agent only sees the tools in its `allowedTools` whitelist. The Security and Debugging agents, for instance, get read + exec but not `fs.write`.

```mermaid
flowchart TB
    SUP[Supervisor / Orchestrator]
    CTX[(Shared ContextBundle\nowned by supervisor)]
    SUP --> CTX
    SUP -->|slice| A1[Architect]
    SUP -->|slice| A2[Developer]
    SUP -->|slice| A3[Testing]
    SUP -->|slice| A4[Security]
    A1 -->|plan| SUP
    A2 -->|patch| SUP
    A3 -->|results| SUP
    A4 -->|findings| SUP
    SUP --> GATE[Approval + Checkpoint]
```

### 5.3 Approval / checkpoint / rollback / diff

- **Approval gate.** Any `write`/`exec` tool call produces an `ApprovalRequest` surfaced in the UI (per-op, batch, or "allow for session" per policy — see §7). The backend holds the mutation until it receives a valid `ApprovalToken`. No token → no side effect. Server-authoritative.
- **Checkpoints.** Before the first mutation of an agent turn, and after each accepted change, the orchestrator writes a **checkpoint** — a lightweight snapshot of the affected files (content hashes + before-images) stored in `zeuide-core`'s checkpoint store (SQLite + content-addressed blobs under `.zeuide/`). Checkpoints are turn-scoped and independent of the user's own git history.
- **Rollback.** `zeuide.checkpoint.rollback` restores before-images for a checkpoint (or a range), re-emitting the diffs so the user sees exactly what reverts.
- **Diff model.** Edits are never applied blind. Edit mode and agent writes both produce a **diff card** (Monaco diff / inline ghost diff via `zeuide-inline`) that the user accepts/rejects hunk-by-hunk; acceptance is what mints the approval token and advances the checkpoint.

### 5.4 Token & resource monitoring

- The gateway reports `UsageSnapshot` (prompt/completion tokens, latency, provider) per call; the orchestrator aggregates per session/agent/day and forwards to `zeuide-dashboard`.
- **Budgets:** per-session and per-day token/cost caps (config). On breach the orchestrator pauses the agent loop and raises an approval ("continue beyond budget?").
- **Resource guards:** max agent iterations, max tool calls per turn, wall-clock timeout, and max context tokens (triggers retrieval truncation / summarization). All enforced in the supervisor, surfaced in the dashboard.

---

## 6. Project intelligence

### 6.1 Indexing pipeline

```mermaid
flowchart LR
    WATCH[FileSystemWatcher\n+ git HEAD watch] --> FILTER[.gitignore / .zeuideignore\n+ binary/size filter]
    FILTER --> DIRTY[Dirty set\n(hash compare vs manifest)]
    DIRTY --> CHUNK[Language-aware chunking\n(tree-sitter: symbol/block boundaries)]
    CHUNK --> EMBED[Batch embed via gateway\n(local embedding model)]
    EMBED --> STORE[(Vector store\n+ chunk metadata in SQLite)]
    STORE --> RETR[Retrieve: kNN\n+ symbol-graph boost\n+ optional rerank]
```

- **Incremental & `.gitignore`-aware.** A persisted manifest (path → content hash → chunk ids) lets the indexer re-embed only changed files. Respects `.gitignore` plus a `.zeuideignore`; skips binaries and oversized files. Debounced batch processing keeps editing responsive.
- **Chunking.** Tree-sitter-based, splitting on symbol/block boundaries with overlap, so chunks map to functions/classes and carry `{path, range, symbol, language}` metadata.
- **Embeddings.** Produced through the gateway's `embed()` using a **local** embedding model by default (e.g. an Ollama/`nomic-embed`-class model), so indexing never leaves the machine unless the user opts into a cloud embedder.

### 6.2 Vector DB choice

**Evaluation:**

| Option | Form | Pros | Cons |
|---|---|---|---|
| **sqlite-vec** | SQLite extension | Single-file store co-located with our metadata DB; zero extra service; one native dep already in our stack; trivial backup; good up to ~1–3 M vectors with brute-force/ANN; SQL joins against chunk metadata. | Newer; ANN indexing less mature than specialized stores; very large repos need tuning. |
| **LanceDB** | Embedded columnar (Lance format) | Excellent scale, built-in ANN, versioned tables, great for huge monorepos. | Extra native dependency + on-disk format to manage; heavier than we need for the common case; another moving part to package per-OS. |
| **hnswlib-node** | In-memory HNSW index | Fast ANN; simple. | Index is in-memory (must persist/reload manually); no metadata store — we'd bolt SQLite alongside anyway; rebuild cost on large repos; memory pressure. |

**Recommendation: `sqlite-vec`.**
Rationale: ZeuIDE already keeps settings/metadata/checkpoints in SQLite (§8), so the vector store becomes **one more table in the same database file** — one native module, one file to back up, one transaction boundary joining vectors to chunk metadata and `.gitignore` manifests. For the overwhelming majority of projects (up to a few million chunks) its performance is more than adequate, and it keeps the "local-first, zero external service" promise cleanly. We define the vector access behind `IndexerService` so that **LanceDB can be swapped in as a `VectorStore` implementation for very large workspaces** without touching callers — a documented upgrade path, not a day-one dependency. hnswlib-node is rejected as primary because it forces a second metadata store and manual persistence for little gain over sqlite-vec at our scale.

### 6.3 Context-retrieval flow into prompts

1. Orchestrator builds a `RetrievalQuery` from the user prompt + active file + explicit `@` attachments.
2. `IndexerService.retrieve` returns top-k chunks (kNN over sqlite-vec), optionally **boosted by the LSP symbol graph** (definitions/references of symbols in the active selection) and reranked.
3. The orchestrator assembles the `ContextBundle` with a token budget: active selection → attachments → retrieved chunks (dedup, truncate), each tagged with provenance (path + range) so the model can cite and the UI can show sources.
4. The bundle is passed to agents as read-only context; the egress gate (§7) inspects the *assembled outbound payload*, not the raw repo.

---

## 7. Security model

```mermaid
flowchart TB
    subgraph FE2[Frontend]
        P[Approval prompts\nTrust banner\nConsent dialogs]
    end
    subgraph BE2[Backend: zeuide-security]
        KEY[Keystore\n(OS keychain / keytar-equiv)]
        TRUST[Workspace trust store]
        POLICY[Approval policy engine]
        EGRESS[Egress gate\n= single cloud consent point]
        SCAN[Secret scanner\n(entropy + rules)]
        AUDIT[(Append-only audit log)]
    end
    TOOLS2[Tools] -->|request| POLICY
    POLICY -->|prompt| P
    P -->|grant token| POLICY
    AGENTS2[Agents/Indexer] -->|outbound payload| EGRESS
    EGRESS --> SCAN
    SCAN -->|findings| EGRESS
    EGRESS -->|allow + inject key| GW2[AI Gateway]
    KEY --> EGRESS
    TRUST --> POLICY
    POLICY --> AUDIT
    EGRESS --> AUDIT
```

- **Key storage.** Provider API keys live in the OS keychain via the backend keystore (`keytar`-class native module); on headless Linux, an encrypted file store fallback. Keys are **never** returned to the frontend — only presence/labels. The gateway receives keys injected by the egress step, not from the renderer.
- **Workspace trust.** On opening a workspace the user sets trust. Untrusted workspaces: no `exec`, no auto-index, no agent writes — Ask mode (read-only) only. Mirrors VS Code's trust UX but enforced in the backend policy engine.
- **Terminal / AI approval policies.** Config-driven per operation class: `write`, `exec`, `git`, `networked-tool`. Modes: **ask-every-time** (default), **ask-once-per-session**, **allow-list** (e.g. `npm test`), **deny**. Exec approvals show the exact command + cwd. Approvals are minted per op and audited.
- **Secret detection.** Every outbound AI payload is scanned (entropy heuristics + rule set for keys/tokens/.env patterns). Findings block or redact before egress and warn the user. Also runs on files being added to context.
- **Audit log.** Append-only, local (`.zeuide/audit.log` + SQLite index): every tool side effect, every egress decision (provider, byte count, consent state), every approval, every checkpoint. User-inspectable; never transmitted.
- **Local-only mode.** A global switch (and per-workspace override) that makes the egress gate **reject all cloud providers unconditionally** — only local providers (Ollama/LM Studio/llama.cpp/vLLM) are reachable. This is the strongest state of the next point.
- **"Never send code to cloud without permission" — enforcement point.** The *single* chokepoint is `SecurityService.checkEgress`, called by the orchestrator/indexer immediately before any gateway call. For a **cloud** target it returns `requiresConsent` unless the user has granted scoped consent (per-workspace, with granularity: this request / this session / this workspace). Local targets pass freely. Because every AI path (chat, edit, agent, completion, embeddings) funnels through the gateway and every gateway call is preceded by `checkEgress`, there is no code path that can reach a cloud provider without a recorded consent. The frontend cannot call providers at all (§1.2), so this cannot be bypassed client-side.

---

## 8. Data stores

### 8.1 Local SQLite (authoritative local store)

One SQLite database per user profile at `~/.zeuide/zeuide.db`, plus a per-workspace `.zeuide/workspace.db` for index/checkpoints. Sketch:

```sql
-- Global (~/.zeuide/zeuide.db)
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,            -- JSON
  updated_at INTEGER NOT NULL
);

CREATE TABLE providers (
  id TEXT PRIMARY KEY,           -- 'ollama','openai',...
  kind TEXT NOT NULL,            -- 'local' | 'cloud'
  base_url TEXT,
  secret_ref TEXT,              -- pointer into keychain, NOT the key
  enabled INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE model_assignments (
  mode TEXT PRIMARY KEY,         -- 'ask'|'edit'|'agent'|'embed'|'completion'
  provider TEXT NOT NULL,
  model TEXT NOT NULL
);

CREATE TABLE usage_log (
  id INTEGER PRIMARY KEY,
  ts INTEGER NOT NULL,
  session_id TEXT,
  agent_role TEXT,
  provider TEXT, model TEXT,
  prompt_tokens INTEGER, completion_tokens INTEGER,
  latency_ms INTEGER, cost_micros INTEGER
);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY,
  ts INTEGER NOT NULL,
  kind TEXT NOT NULL,            -- 'egress'|'approval'|'tool'|'trust'
  subject TEXT NOT NULL,         -- workspace/session
  detail TEXT NOT NULL,          -- JSON (provider, bytes, consent, cmd, ...)
  decision TEXT                  -- 'allow'|'deny'|'consent'
);

-- Per-workspace (.zeuide/workspace.db)
CREATE TABLE trust ( workspace TEXT PRIMARY KEY, state TEXT NOT NULL );

CREATE TABLE file_manifest (
  path TEXT PRIMARY KEY,
  content_hash TEXT NOT NULL,
  mtime INTEGER NOT NULL,
  lang TEXT,
  indexed_at INTEGER
);

CREATE TABLE chunks (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  start_line INTEGER, end_line INTEGER,
  symbol TEXT, lang TEXT,
  token_count INTEGER,
  FOREIGN KEY(path) REFERENCES file_manifest(path)
);

-- Vector store via sqlite-vec (virtual table), joined to chunks.id
CREATE VIRTUAL TABLE chunk_vectors USING vec0(
  chunk_id TEXT PRIMARY KEY,
  embedding FLOAT[768]
);

CREATE TABLE checkpoints (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  ts INTEGER NOT NULL,
  label TEXT
);
CREATE TABLE checkpoint_files (
  checkpoint_id TEXT NOT NULL,
  path TEXT NOT NULL,
  before_blob_hash TEXT NOT NULL,   -- content-addressed before-image
  PRIMARY KEY (checkpoint_id, path)
);
```

Before-image blobs stored content-addressed under `.zeuide/blobs/`.

### 8.2 PostgreSQL (optional cloud)

Not used in local-first operation. Fits **only** an optional **team/enterprise cloud tier**: shared usage analytics, centrally managed provider policy, team prompt/agent libraries, and SSO-scoped audit aggregation. It mirrors (not replaces) the local SQLite schema for the subset that is explicitly shared, behind an opt-in sync service. No source code or embeddings are synced unless a workspace policy enables it. Default build ships without any Postgres dependency.

### 8.3 Vector store location

Co-located in the per-workspace `.zeuide/workspace.db` via `sqlite-vec` (§6.2), so it travels with the workspace, is git-ignorable, and never leaves the machine. (LanceDB alternative would live under `.zeuide/vectors/` behind the same `VectorStore` interface.)

---

## 9. Build & packaging

### 9.1 Browser vs Electron targets

- **`zeuide-app/browser-app`** assembles a Theia browser application: a Node backend server + a webpack-bundled frontend served to the browser. Build: `theia build` (webpack) for the frontend, `tsc` for backend/common. Run: `theia start`.
- **`zeuide-app/electron-app`** assembles the Electron variant: Electron main process launches the Node backend in-process (or as a child), renderer loads the bundled frontend. Build adds `electron-builder` for per-OS installers (dmg/nsis/AppImage/deb).
- Shared `packages/*` compile once as **composite TS projects** (`tsconfig.base.json`, project references) and are consumed by both apps. Common/`node`/`browser` subfolders per package keep process-specific code separate (`src/common`, `src/node`, `src/browser`, `src/electron-browser` where needed).
- **Native modules** (sqlite-vec, keytar-equiv, node-pty) are rebuilt per Node/Electron ABI via `@theia/native-webpack-plugin` / `electron-rebuild`. These run **only in the backend**, keeping the frontend bundle free of native deps.

```mermaid
flowchart TB
    PKGS[packages/* (tsc composite)] --> BAPP[browser-app\ntheia build + start]
    PKGS --> EAPP[electron-app\ntheia build + electron-builder]
    GW[zeuide-ai-gateway] --> BAPP
    GW --> EAPP
    BAPP --> WEB[Served web IDE]
    EAPP --> INST[Per-OS installers\ndmg / nsis / AppImage / deb]
```

### 9.2 Extension marketplace: Open VSX (not MS Marketplace)

ZeuIDE's VS Code-extension support points at the **Open VSX Registry**, configured via the `ovsx` / plugin host settings in the Theia apps. **Licensing reason:** the Microsoft Marketplace Terms of Use restrict the Marketplace and the proprietary `vscode` marketplace service to **Microsoft's own products (VS Code / Visual Studio)**. A third-party IDE (ZeuIDE, like Theia, Gitpod, Cursor's own base, VSCodium) connecting to it would violate those terms. Open VSX is a vendor-neutral, Eclipse Foundation-run, open registry with no such restriction, which is why every non-Microsoft Theia-based product uses it. This is a legal constraint, not a technical preference — do not switch the endpoint.

---

## 10. Phase → package mapping

Ten delivery phases. The dependency rule (§2.3) means teams own packages, not files, so phases can overlap where their packages don't intersect.

| Phase | Theme | Creates | Touches |
|---|---|---|---|
| **1. Foundation** | Theia app shells + branding | `zeuide-app/browser-app`, `zeuide-app/electron-app`, `zeuide-branding`, `zeuide-core` (skeleton), `zeuide-config` | root workspace, tsconfig, CI |
| **2. Gateway contract** | Wire up to the standalone gateway | `zeuide-core` protocol (`ai-gateway-protocol`), gateway client in `zeuide-model-manager` (BE) | `zeuide-ai-gateway` (contract only) |
| **3. Model management** | Local provider discovery + selection | `zeuide-model-manager` (FE+BE) | `zeuide-config`, `zeuide-core` |
| **4. Ask mode** | Read-only chat | `zeuide-ai-chat` (Ask), `zeuide-orchestration` (router + Ask flow), `zeuide-tools` (read/search/lsp) | `zeuide-core` |
| **5. Security spine** | Keystore, trust, egress gate, audit | `zeuide-security` | `zeuide-orchestration`, `zeuide-model-manager`, `zeuide-config` |
| **6. Indexing** | Project intelligence | `zeuide-indexer` (scan/chunk/embed/sqlite-vec/retrieve) | `zeuide-core`, `zeuide-tools` (search.semantic), gateway `embed` |
| **7. Edit mode** | Inline edits + diffs + checkpoints | `zeuide-inline`, checkpoint store in `zeuide-core`, Edit flow in `zeuide-orchestration` | `zeuide-ai-chat`, `zeuide-tools` (fs.applyPatch), `zeuide-security` |
| **8. Completion** | Ghost-text autocomplete | `zeuide-completion` (FE+BE) | gateway, `zeuide-config` |
| **9. Agent mode & multi-agent** | Autonomous orchestration | `zeuide-agents`, Agent loop + supervisor in `zeuide-orchestration`, exec/git tools in `zeuide-tools` | `zeuide-security` (approvals), `zeuide-indexer`, `zeuide-ai-chat` (Agent pane) |
| **10. Observability & polish** | Dashboard, budgets, hardening | `zeuide-dashboard` | `zeuide-orchestration` (usage), `zeuide-security` (audit view), packaging |

Parallelization notes: Phases 2–3 and 4–5 can run concurrently once `zeuide-core` protocols stabilize (Phase 1 freeze). Indexing (6) is independent of Edit (7) until Agent mode (9) consumes both. The gateway team runs fully in parallel against the Phase-2 contract.

---

## 11. Risks & open questions

| # | Risk | Impact | Mitigation |
|---|---|---|---|
| 1 | **Theia API churn** — Theia evolves and APIs (AI packages, RPC, Monaco bumps) break between minors. | Rework across packages. | Pin `1.58.4` across all `@theia/*`; wrap Theia touch-points behind `zeuide-core` adapters; dedicated upgrade spikes; contract tests on contribution points. |
| 2 | **Native-module build on Node/Electron** — sqlite-vec, keytar-equiv, node-pty need per-ABI rebuilds across OS × arch × (Node, Electron). | Broken installs, CI matrix pain. | Keep native deps backend-only; prebuilt binaries where available; `electron-rebuild` in CI matrix (win/mac/linux × x64/arm64); fallback file keystore on headless Linux. |
| 3 | **Vector DB performance at scale** — sqlite-vec on very large monorepos (multi-million chunks) may degrade. | Slow retrieval/indexing. | Abstract `VectorStore`; benchmark gate; documented LanceDB swap for large workspaces; chunk budget + incremental indexing; optional ANN tuning. |
| 4 | **Provider rate limits / availability** — cloud providers throttle; local servers go down or OOM. | Failed/slow turns. | Gateway-level backoff + retry + queue; health checks in model-manager; automatic fallback to a configured secondary model; surface clearly in UI; budgets to prevent runaway cost. |
| 5 | **Electron packaging per-OS** — signing/notarization (macOS), code-sign (Windows), AppImage/deb quirks, auto-update. | Shipping friction. | `electron-builder` with per-OS CI runners; Apple notarization + Windows cert in secrets; staged rollout; separate browser target as fallback distribution. |
| 6 | **Egress-gate completeness** — a new AI code path that forgets `checkEgress` would break the core privacy promise. | Security incident. | Make gateway client *require* a validated `EgressDecision` token in its call signature (fail-closed); lint/arch test forbidding direct provider calls; audit log review. |
| 7 | **Approval fatigue** — too many prompts in Agent mode push users to "allow all". | Weakened safety. | Tiered policies (allow-list safe ops, batch related writes, per-session scopes); clear diffs; good defaults; dashboard transparency. |
| 8 | **Gateway ownership seam** — gateway is built by a separate team; contract drift. | Integration breakage. | Freeze `ai-gateway-protocol` in `zeuide-core`; versioned contract + contract tests; consumer-driven contract on both sides. |

**Open questions for product/eng leadership:**
- Embedding model default: ship/download a specific local embedder, or require the user's Ollama to provide one?
- Checkpoint retention policy and interaction with the user's own git (auto-commit vs shadow store)?
- Multi-root workspace: one index/db per root or a merged index?
- Do we expose the gateway as a separate OS process (hardening, independent restart) or embed it in the Theia backend (simpler packaging)? Recommend separate process for key isolation; confirm against packaging budget.
- Enterprise tier scope: which audit/usage fields may sync to Postgres, and under what default (off)?

---

*End of blueprint.*
