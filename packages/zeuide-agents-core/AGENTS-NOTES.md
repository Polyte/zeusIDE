# AGENTS-NOTES — implemented vs. TODO (honest)

Scope: ZeuIDE multi-agent orchestration engine, Phases 6 + 8 **core**, as the
standalone package `@zeuide/agents-core`. Real logic throughout; no stubs, no
fake model output. Everything that touches the outside world is an injected
port, so the whole package is testable offline.

## Implemented (real, tested)

- **Ports**: `ChatRunner` + gateway types, `ContextRetriever`, `FileSystem`,
  `CommandRunner`, `Approver`, `Logger`. Matched to the shapes of
  `@zeuide/ai-gateway` / `@zeuide/tools-core` / `@zeuide/indexer`.
- **Tool abstraction + registry**: `Tool`, `ToolContext`, `ToolResult`,
  `ToolRegistry` (register/get/list/subset, export as `ToolDef[]`, allow-list
  filtering).
- **Built-in tools** (port-only): `read_file`, `write_file`, `delete_file`,
  `list_dir`, `run_command`, `search_context`, each with a JSON-Schema
  `parameters` declaration.
- **Effect mocks**: `InMemoryFileSystem`, `MockCommandRunner`,
  `MockContextRetriever`, `AutoApprove`/`AlwaysDeny`/`ScriptedApprover`,
  `MockChatRunner` (scripts text + tool-call sequences, records every request).
- **Change-set / checkpoint / rollback**: `ChangeLog` + `RecordingFileSystem`
  capture reversible ops with prior content; `CheckpointManager` snapshots and
  restores exact prior state and exposes per-file diffs.
- **Execution modes + policy**: Ask / Edit / Agent via `PermissionPolicy`
  (`allow|ask|deny`, per-tool rule overrides).
- **8 agent definitions** with system prompts + tool allow-lists.
- **Orchestrator**: model-driven multi-step tool loop, stream assembly
  (text + accumulated tool-call args), shared `ContextBundle` handoff, typed
  event log, token/iteration/step budgets, `AbortSignal` cancellation, per-step
  retry-then-surface recovery.
- **Planner**: model → JSON plan → parsed/normalized steps.
- **Structured output**: robust JSON extractor (prose + ```json fences +
  trailing commas + brace-in-string safe).

`npm test` → 46 tests, 7 files, all green, fully offline. `npm run typecheck`
and `npm run build` are clean.

## Assumptions worth knowing

- **Tool-call wire format**: the provided `ChatMessage` has no assistant-side
  `tool_calls` field, so this engine records the assistant's text as an
  `assistant` message and each tool result as a `role:'tool'` message
  (`toolCallId` + `name` + `content`). The exact serialization of the assistant
  *request* for a tool call is treated as a gateway-internal concern. If the
  real gateway needs tool calls echoed back in a specific structure, that
  mapping is a thin adapter at `runAgentStep`'s message-append sites.
- **Tool arguments** arrive as a JSON string from the model and are parsed with
  the tolerant extractor; malformed args yield a tool-level validation error fed
  back to the model rather than throwing.
- **Planning token usage** is folded into the orchestrator's running total but
  not charged against a single step's `usage`.
- **Rollback** uses the *base* `FileSystem` (not the recording decorator) so
  undo operations are not themselves recorded. Wire the base FS into
  `CheckpointManager` accordingly (the `Orchestrator` does this automatically).

## Deferred / belongs in the Theia layer (TODO)

- **Real `FileSystem` and `CommandRunner`** implementations (Theia FS service,
  Theia terminal/task API). The library intentionally ships none.
- **Real `Approver`** backed by an IDE approval dialog / permission UI.
- **Streaming into the UI**: events + `onText` hooks exist, but wiring them to a
  live chat/progress panel is a shell concern and is deferred.
- **Real-model validation**: all tests use `MockChatRunner`. Behavior against an
  actual model (prompt quality of the 8 agents, plan parsing robustness on real
  outputs, tool-call framing) is **pending** end-to-end validation once wired to
  `@zeuide/ai-gateway`.
- **Persistence**: change-log/checkpoints are in-memory per session; durable
  checkpoint storage (disk snapshots across sessions) is not implemented.
- **Concurrency**: agents run sequentially; parallel agent fan-out with merge is
  not implemented (the shared `ContextBundle` handoff is deliberately serial).
- **Timeouts**: `timeoutMs` is threaded to the gateway `ChatRunner` but the
  engine does not itself impose a wall-clock timeout (relies on gateway +
  `AbortSignal`).

## Drop-in location

Copy this package into the IDE repo at `packages/zeuide-agents-core/` and wire
the ports to the real gateway/tools-core/indexer + Theia services.
