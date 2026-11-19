# TOOLS-NOTES — implemented vs. TODO (honest status)

Phase 7 AI dev-tools core, `@zeuide/tools-core`. This is an honest accounting of
what is done, what is deliberately out of scope for this package, and what is
still pending.

## Implemented (real code, tested offline)

- **Gateway contract port** (`src/ports.ts`) — local copy of the
  `@zeuide/ai-gateway` shapes (`Role`, `ChatMessage`, `ToolDef`, `ChatRequest`,
  `ChatChunk`, `Usage`, `ChatRunner`, options). Structurally compatible with the
  gateway's `src/core/types.ts`, verified by reading that file; `finishReason`
  widened to `string | null` so any gateway chunk is assignable.
- **`MockChatRunner`** — offline, deterministic `ChatRunner` for tests. Replays
  a string / scripted chunks / per-call array / request→reply function, records
  every request, and honours `AbortSignal`.
- **All six tools**, each a `build*Request` + `parse*Result` + `run*` trio:
  1. Code review — findings `{severity, category, line, message, suggestion}`.
  2. Test generation — `{testCode, framework, language?}`, per-language default
     framework + heuristic framework detection.
  3. Documentation — Markdown, four doc kinds, works from code or a summary.
  4. Security scan — findings `{type, severity, line, message, remediation}`.
  5. SQL assistant — three modes (generate / explain / suggest-index),
     `{sql, explanation}`.
  6. Debugger-explain — `{probableCause, steps[], suggestedFix}`.
- **Structured-output extractor** (`src/extract.ts`) — fenced-block-first, then
  string/escape-aware balanced scan; conservative trailing-comma + comment
  repair; `extractJson` / `extractAllJson` / `extractJsonResult` / `repairJson`.
- **Budget helper** (`src/budget.ts`) — `truncateToBudget` (head/tail/middle +
  marker) and `assembleContext` for retrieved `@zeuide/indexer` context.
- **Versioned prompts** (`src/prompt/prompts.ts`) — centralized, each with a
  `version` string; render helpers in `src/prompt/index.ts`.
- **Tests** — 82 tests across 9 files, all green, fully offline via
  `MockChatRunner`. Covers: built-request shape/options for every tool; parser
  round-trips from scripted replies; parser degradation (`parseError`) on
  non-JSON; the JSON extractor against prose-wrapped / fenced / trailing-comma /
  commented / multiple-block / brace-in-string / unrepairable inputs; and the
  budget truncation helper (all keep modes, custom marker, no-limit, overflow).
- **Build** — `tsc` strict (NodeNext ESM), `noUncheckedIndexedAccess`, emits
  `dist/` with declarations + source maps. Zero runtime dependencies.

## Repair policy (documented decision)

The extractor **repairs** two things because small local models emit them
constantly and the intent is unambiguous: trailing commas before `}`/`]`, and
`//` + `/* */` comments. It **rejects** (does not guess) ambiguous damage —
unquoted keys, unterminated strings, missing braces — and falls through to the
next JSON candidate, or returns `undefined`. Repair is on by default and can be
turned off with `extractJson(reply, { repair: false })`.

## Deliberately out of scope for this package

- **Streaming into the UI.** Tools expose `build*`/`parse*` and a convenience
  `run*` that fully drains the stream before parsing. Incremental
  stream-into-editor / progressive rendering belongs in the **Theia layer**,
  which can consume `runner.run(req)` directly and render chunks as they arrive;
  this package stays framework-free on purpose.
- **Live model execution, provider selection, retries, fallback, timeouts,
  secret storage.** Those are the **gateway's** responsibility
  (`@zeuide/ai-gateway`); tools only produce requests and consume chunks.
- **Retrieval itself.** `@zeuide/indexer` performs retrieval; this package only
  defines the `ProjectContext` shape it feeds in and budgets it into prompts.

## TODO / pending

- **Live-model validation is pending.** All tests use scripted replies. Prompts
  have **not** yet been validated against real models (local Ollama / Gemini via
  the gateway). Real small models will surface parser edge cases and
  prompt-adherence gaps; expect to iterate on `prompt/prompts.ts` and the
  parsers once wired to a live gateway.
- **Per-language / per-framework prompt tuning.** Prompts are currently general.
  Language- and framework-specific prompt variants (idiomatic pytest vs. junit
  vs. go test; language-specific review heuristics; dialect-specific SQL
  guidance) are TODO. The versioned-prompt structure is in place to support A/B
  tuning, but no variants are authored yet.
- **Token-accurate budgeting.** Budgeting is by **characters** (~4 chars/token
  proxy). A real per-model tokenizer would tighten prompt packing; the helper is
  structured so a token count can be divided in before calling it.
- **Streaming parsers.** Parsers operate on the full reply. Incremental parsing
  of partial JSON (to show findings as they stream) is a possible future
  enhancement, again most naturally driven from the UI layer.
- **Richer tool-call / function-calling path.** `ToolDef` is carried in the
  contract but the tools use plain fenced-JSON prompting rather than native
  tool-calling; a function-calling variant could improve JSON reliability on
  models that support it.
- **No fixture corpus from real runs.** Fixtures are hand-authored
  representative replies; a captured corpus of real model outputs (recorded once
  the gateway is live) would harden the parsers further.
