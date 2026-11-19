# @zeuide/agents-core

Framework-agnostic multi-agent **orchestration engine** for ZeuIDE (Phases 6 + 8
core). Pure TypeScript, no Theia/Electron, **no real filesystem or shell** inside
the library — every side effect goes through an injected port. `npm test` runs
fully offline with mocked ports and a scripted model.

```
npm install
npm run typecheck   # tsc --noEmit (strict, NodeNext ESM, noUncheckedIndexedAccess)
npm test            # vitest, offline
npm run build       # tsc -> dist/
```

## Design in one paragraph

The model, the tools, and the project index are reached only through **ports**
(interfaces). The engine supplies a tool registry, a set of built-in tools that
operate exclusively through those ports, a permission model with three execution
modes, a reversible change-log with checkpoints/rollback, eight specialized
agent definitions, and an orchestrator that drives the model's multi-step tool
loop under a policy while emitting a typed event log and enforcing budgets.

## Ports (the only coupling points)

These interfaces mirror the real packages so the implementations drop in at
wiring time without changing this library.

### Gateway (`@zeuide/ai-gateway`) — tool-calling chat

```ts
interface ChatRunner { run(req: ChatRequest, opts?: { signal?; timeoutMs? }): AsyncIterable<ChatChunk>; }
```

`ChatMessage`, `ToolDef`, `ChatRequest`, `ToolCallDelta`, `ChatChunk` match the
gateway shapes verbatim (see `src/gateway.ts`). Streamed `ChatChunk`s (text +
incremental `toolCalls`) are reassembled by `assembleStream()` into text plus
complete tool calls.

### Indexer (`@zeuide/indexer`) — context retrieval

```ts
interface ContextRetriever { retrieveContext(query: string, budgetTokens: number): Promise<{path; snippet}[]>; }
```

### Effect ports (`src/ports.ts`)

```ts
interface FileSystem   { read; write; delete; list; exists }
interface CommandRunner{ run(cmd, opts?): Promise<{stdout; stderr; exitCode}> }
interface Approver     { requestApproval(action: PendingAction): Promise<boolean> }
interface Logger       { log(level, message, data?) }
```

### Plugging in the real implementations

```ts
import { Orchestrator, createBuiltinRegistry } from '@zeuide/agents-core';

const orch = new Orchestrator({
  runner:    gateway,            // @zeuide/ai-gateway ChatRunner
  registry:  createBuiltinRegistry(),
  fs:        theiaFileSystem,    // FileSystem backed by Theia's FS service
  commands:  theiaTerminal,      // CommandRunner backed by a Theia terminal/task
  retriever: indexer,            // @zeuide/indexer ContextRetriever
  approver:  uiApprover,         // Approver backed by an IDE approval dialog
  model:     'claude-...',
});
```

The orchestrator wraps `fs` in a `RecordingFileSystem` so every mutation is
captured for checkpoint/rollback; it never touches disk itself.

## Tools

`Tool { name; description; parameters: JSONSchema; execute(args, ctx): Promise<ToolResult> }`.
A `ToolRegistry` registers tools and exports them as gateway `ToolDef[]`
(optionally filtered to an agent's allow-list). `ToolContext` carries the ports
plus the active `PermissionPolicy`.

Built-ins (all port-only): `read_file`, `write_file`, `delete_file`, `list_dir`,
`run_command`, `search_context`. `write_file`/`delete_file`/`run_command` pass
through the approval gate; file mutations are recorded as reversible ops.

## Execution modes & approval model

A `PermissionPolicy` maps a tool name to `allow | ask | deny`. Three modes:

| Mode    | Tools execute? | write / delete        | run_command | other tools |
|---------|----------------|-----------------------|-------------|-------------|
| **Ask**   | No (model answers only) | — | — | — |
| **Edit**  | Yes            | **ask** (approval)    | deny        | allow       |
| **Agent** | Yes (multi-step loop) | **ask** by default | **ask** by default | allow |

`ask` → the `Approver` is consulted (`approval-requested` / `approval-decided`
events fire). `deny` → the tool returns a denied result that is fed back to the
model. Explicit `rules` override the defaults in any mode.

## Change-sets, checkpoints, rollback

`ChangeLog` records each file op with its prior content. `CheckpointManager`
pins a position; `rollback(id)` inverts every op after it (restoring exact prior
content via the base `FileSystem`), and `diffsSince(id)` yields net before/after
per file. Works identically for the in-memory FS (tests) and a real FS (IDE).

## Orchestrator

- **Planning** — `createPlan()` asks the model for a JSON step list and parses
  it robustly (prose + ```json fences tolerated).
- **Execution loop** — `runAgentStep()` runs the model with the agent's tools,
  executes tool calls under the policy, appends `role:'tool'` results, and
  repeats until the model finishes or a budget is hit.
- **Shared context** — a `ContextBundle` (project summary, snippets, prior step
  results) is owned by the supervisor and handed between steps.
- **Events / log** — `plan-created`, `step-started`, `tool-called`,
  `approval-requested/decided`, `tool-result`, `step-finished`, `retry`,
  `error`, `budget-exceeded`, `cancelled`, `done`.
- **Budgets / recovery** — max tokens, max tool-loop iterations, max plan steps,
  per-step retries; cancellation via `AbortSignal`.

## The 8 agents

`architect`, `developer`, `debugging`, `testing`, `security`, `documentation`,
`database`, `devops` — each an `AgentDef { id; role; systemPrompt; allowedTools; model? }`.

## Offline test doubles

`InMemoryFileSystem`, `MockCommandRunner`, `MockContextRetriever`, `MockChatRunner`
(scripts assistant text **and** tool-call sequences, records requests),
`AutoApprove` / `AlwaysDeny` / `ScriptedApprover`.
