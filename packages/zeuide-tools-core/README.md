# @zeuide/tools-core

Framework-agnostic **AI dev-tools core** for ZeuIDE (Phase 7).

A small library of six AI developer tools. Each tool is a pure pair of:

1. a **prompt builder** — takes structured input (code, language, options, and
   optional retrieved project context) and produces a well-engineered
   `ChatRequest` (system + user messages), and
2. a **result parser** — turns the model's streamed reply into a typed,
   structured result.

There is **no framework coupling**: no Theia, no Electron, no live model inside
the library. Tools stream through a thin `ChatRunner` port that the real
`@zeuide/ai-gateway` implements, and that tests implement with an offline
`MockChatRunner`. `npm test` runs fully offline.

To consume it in the monorepo, copy this package to
`packages/zeuide-tools-core/`.

```
npm install      # dev deps only (typescript, vitest, @types/node); zero runtime deps
npm run build    # tsc -> dist/
npm test         # vitest, offline
npm run typecheck
```

## The gateway contract (how the Gateway plugs in)

The tools depend only on a **local copy** of the `@zeuide/ai-gateway` shapes
(`src/ports.ts`), so the real gateway drops in unchanged. The port the tools
call is:

```ts
interface ChatRunner {
  run(req: ChatRequest, opts?: { signal?: AbortSignal; timeoutMs?: number }): AsyncIterable<ChatChunk>;
}
```

`ChatRequest` / `ChatMessage` / `ChatChunk` match the gateway's
`src/core/types.ts` structurally (`ChatChunk.finishReason` is widened to
`string | null` here so any gateway chunk is assignable).

The gateway exposes `Gateway.chatTask(task)` which **implements `ChatRunner`**
(it selects a provider+model for the task, enforces timeout/cancel, streams
chunks, and falls back on failure). Wiring is one line:

```ts
import { Gateway } from '@zeuide/ai-gateway';
import { runCodeReview } from '@zeuide/tools-core';

const runner = gateway.chatTask('review'); // implements ChatRunner
const result = await runCodeReview(runner, { code, language: 'typescript' });
```

In tests, pass a `MockChatRunner` instead:

```ts
import { MockChatRunner, runCodeReview } from '@zeuide/tools-core';

const runner = new MockChatRunner('```json\n{"findings":[]}\n```');
const result = await runCodeReview(runner, { code, language: 'ts' });
```

> **Note on `req.model`.** Each builder sets `model: 'default'` (overridable via
> options). When you stream through `Gateway.chatTask(task)`, the gateway routes
> by *task*, so the `model` field is advisory — set it only when you want to pin
> a specific model.

## How retrieved context from `@zeuide/indexer` feeds in

Every analysis tool accepts an optional `context: ProjectContext`:

```ts
interface RetrievedChunk { path?: string; content: string; score?: number; language?: string; startLine?: number; }
interface ProjectContext { summary?: string; chunks?: RetrievedChunk[]; }
```

Retrieve relevant snippets from the indexer, rank them (highest score first),
and pass them in. `assembleContext` renders them into a labeled, fenced,
**budget-bounded** block that is prepended to the user message; lower-ranked
snippets are dropped first when the char budget is exceeded.

```ts
const hits = await indexer.search(query, { k: 6 }); // your indexer call
const context = {
  summary: 'Payments module.',
  chunks: hits.map(h => ({ path: h.path, content: h.text, score: h.score, startLine: h.line })),
};
await runCodeReview(runner, { code, language: 'ts', context });
```

## The tools

Each tool exports `build<Tool>Request(input, opts?)`,
`parse<Tool>Result(reply)`, and a convenience `run<Tool>(runner, input, opts?,
runOpts?)` that builds → streams → collects → parses.

| Tool | Input | Output |
| --- | --- | --- |
| **Code review** (`code-review.ts`) | `code`, `language?`, `context?`, `focus?` | `{ findings: { severity, category(bug\|smell\|security\|perf\|style\|duplication), line\|null, message, suggestion\|null }[] }` |
| **Test generation** (`test-generation.ts`) | `code`, `language?`, `framework?`, `modulePath?`, `context?` | `{ testCode, framework, language? }` |
| **Documentation** (`documentation.ts`) | `code?` / `projectSummary?`, `kind?(readme\|function-docs\|api-docs\|inline-comments)`, `audience?` | `{ markdown, kind }` |
| **Security scan** (`security-scan.ts`) | `code`, `language?`, `context?` | `{ findings: { type(sqli\|xss\|secret\|insecure-auth\|insecure-pattern), severity, line\|null, message, remediation\|null }[] }` |
| **SQL assistant** (`sql-assistant.ts`) | `mode(generate\|explain\|suggest-index)`, `schema?`, `request?`, `query?`, `dialect?` | `{ sql\|null, explanation }` |
| **Debugger-explain** (`debugger-explain.ts`) | `error`, `code?`, `language?`, `context?` | `{ probableCause, steps[], suggestedFix\|null }` |

All parsers set a `parseError` flag (and keep the `raw` reply) when the model
reply could not be parsed into the expected shape, so the UI can degrade
gracefully.

## Shared building blocks

- **`extract.ts` — structured-output extractor.** `extractJson` /
  `extractAllJson` pull the first (or every) valid JSON value out of a messy
  model reply: it prefers ```json fenced blocks, falls back to a
  string/escape-aware balanced `{...}`/`[...]` scan, and **repairs** trailing
  commas and `//` + `/* */` comments. Repair policy is conservative and
  documented in the file: trailing commas/comments are repaired; ambiguous
  damage (unquoted keys, unterminated strings, missing braces) is **rejected**,
  and extraction moves on to the next candidate. Disable repair with
  `{ repair: false }`.
- **`budget.ts` — budget-aware assembly.** `truncateToBudget` trims code/context
  to a **character** budget (a cheap token proxy) with a visible marker, keeping
  the `head` (default), `tail` (logs/stack traces) or `middle` (long files).
  `assembleContext` renders `ProjectContext` into a budgeted block.
- **`prompt/` — versioned prompts.** All prompt text lives in
  `prompt/prompts.ts`, each with a `version` string, so prompts are testable and
  tunable in one place. `prompt/index.ts` adds the render helpers
  (`renderCodeBlock`, `renderContextSection`, `joinSections`).

## Example: end to end

```ts
import { Gateway } from '@zeuide/ai-gateway';
import { runSecurityScan } from '@zeuide/tools-core';

const runner = gateway.chatTask('review');
const { findings, parseError } = await runSecurityScan(runner, {
  code: source,
  language: 'javascript',
});
if (!parseError) {
  for (const f of findings) {
    console.log(`[${f.severity}] ${f.type} @${f.line ?? '?'}: ${f.message}`);
  }
}
```

See `TOOLS-NOTES.md` for what is implemented vs. still TODO.
