# @zeuide/indexer

ZeuIDE's project-intelligence engine (Phase 5): a **standalone, framework-agnostic**
TypeScript package for workspace indexing and semantic retrieval.

- **No Theia / Electron / UI imports.** Pure Node + TypeScript.
- **One runtime dependency** (`ignore`, for `.gitignore` handling).
- **Offline-first.** The default vector store and the `MockEmbeddingProvider`
  let the whole test suite run with no network and no running services.
- Designed to drop into `packages/zeuide-indexer/` of the ZeuIDE monorepo.

## Pipeline

```
walk (gitignore-aware) ─▶ chunk (line windows) ─▶ embed (batched) ─▶ upsert (vector store)
                                                                         │
                                        search(query,k) ◀────────────────┘
                                        retrieveContext(query, budgetTokens)
```

## Install / build / test

```bash
npm install
npm run build     # tsc -> lib/
npm test          # vitest, fully offline
```

Requires Node ≥ 20 (developed on Node 24). TypeScript `~5.4`, strict mode.

## Embedding provider port (matches `@zeuide/ai-gateway`)

The indexer consumes embeddings through a small port whose shapes match the
gateway **exactly**, so the real gateway provider drops in at wiring time with no
adapter. The package never hard-depends on a running provider.

```ts
interface EmbedRequest  { model: string; input: string | string[]; }
interface EmbedResponse { model: string; embeddings: number[][]; usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number }; }
interface EmbeddingProvider { embed(req: EmbedRequest, opts?: { signal?: AbortSignal }): Promise<EmbedResponse>; }
```

`MockEmbeddingProvider` produces deterministic pseudo-vectors from a content hash
(FNV-1a + xorshift32, unit-normalized). Same text + model ⇒ identical vector, so
cosine geometry is reproducible in tests. It is **not** a semantic model.

## Quick start

```ts
import {
  InProcessVectorStore, Indexer, Retriever,
  MockEmbeddingProvider, analyzeProject,
} from '@zeuide/indexer';

const provider = new MockEmbeddingProvider(256);   // swap for the ai-gateway provider
const model = 'text-embedding-3-small';
const dimension = 256;

// File-backed index; a model/dimension change forces a clean reindex.
const { store } = await InProcessVectorStore.open('.zeuide/index.json', model, dimension);

const indexer = new Indexer({ provider, store });
await indexer.index({
  root: process.cwd(),
  batchSize: 64,
  onProgress: (p) => console.log(p.phase, p.chunksEmbedded, '/', p.chunksTotal),
  // signal: abortController.signal,  // cancelable
});

const retriever = new Retriever({ provider, store });
const hits = await retriever.search('where is auth handled?', 5);
const bundle = await retriever.retrieveContext('where is auth handled?', 2000);

// Project summary without an LLM (pure manifest parsing):
const overview = analyzeProject(process.cwd());
console.log(overview.languages, overview.ecosystems, overview.entryPoints);
```

## Components

| Component | Default impl | Pluggable seam |
|-----------|--------------|----------------|
| Walker | `walkWorkspace` — nested `.gitignore` + default/extra excludes, size cap, binary-extension skip, deterministic ordering | options |
| Chunker | `LineWindowChunker` — overlapping line windows, byte offsets + line ranges + language | `Chunker` interface (tree-sitter later) |
| Vector store | `InProcessVectorStore` — brute-force cosine, JSON persistence, model/dim metadata | `VectorStore` interface (sqlite-vec / LanceDB later) |
| Indexer | `Indexer` — incremental (hash + mtime), batched, cancelable, progress | — |
| Retrieval | `Retriever` — `search` + `retrieveContext` (dedup + token budget) | token heuristic |
| Project summary | `analyzeProject` — 8 manifest formats, pure parsing | — |

### Walker

- Honors nested `.gitignore` (deeper negations override shallower rules).
- Default excludes: `.git`, `.zeuide`, `node_modules`, `dist`, `lib`, `build`,
  `target`, `vendor`, caches, etc. Extend via `extraExcludes`, or replace with
  `overrideDefaultExcludes`.
- Skips binaries by extension and files over `maxFileSizeBytes` (default 1 MiB).
- Results are sorted by relative path — deterministic across runs and machines.

### Chunker

Line-window chunks carry `filePath`, `language` (by extension), 1-based
`startLine`/`endLine`, and UTF-8 `startByte`/`endByte`. Invariant (tested):
`Buffer.from(content).subarray(startByte, endByte)` equals `Buffer.from(chunk.text)`,
even with multibyte characters. Consecutive chunks overlap by exactly
`overlapLines`.

### Vector store

`InProcessVectorStore` keeps vectors in memory and does exact cosine NN; it
persists to a single JSON file via atomic temp-file rename. Index metadata stores
the embedding **model id + dimension**; `open()` returns `{ reset: true }` and a
fresh index when either changes — so a model switch cleanly forces a reindex.

### Indexer (incremental)

Per file: if `mtime + size` are unchanged it is skipped without reading; if the
content hash is unchanged (file merely touched) state is refreshed with no
re-embed; otherwise old chunks are dropped and the file is re-chunked and
re-embedded. Files absent on disk have their chunks and state removed. Embedding
is batched (`batchSize`) and cancelable via `AbortSignal`.

### Retrieval & token budgeting

`retrieveContext(query, budgetTokens)` takes candidates in similarity order,
drops exact-duplicate text and chunks whose line ranges overlap an already
included chunk from the same file, and fills until the budget is reached
(truncating the first snippet if it alone exceeds the budget). The returned
bundle reports `totalTokens` and whether it was `truncated`.

**Token-estimation heuristic:** `estimateTokens(text) = max(1, ceil(text.length / 4))`
— roughly four characters per token. It intentionally errs toward *over*-counting
so bundles stay within a real model's context window. Replace `estimateTokens`
with a real tokenizer to tighten the bound (see `INDEXER-NOTES.md`).

### Project summary

`analyzeProject(root)` detects and parses, with **no LLM and no network**:
`package.json`, `requirements.txt`, `go.mod`, `Cargo.toml`, `pom.xml`, `*.csproj`,
`composer.json`, `pubspec.yaml`. It returns languages, ecosystems, declared entry
points, and deduped dependency names, plus the per-manifest detail.

## License

MIT.
