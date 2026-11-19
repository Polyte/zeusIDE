# INDEXER-NOTES — implemented vs. TODO (honest)

This file tracks what is **actually built and tested** versus what is a
documented seam for later. No vaporware.

## Implemented (real code, tested offline)

- **Workspace walker** (`src/walker.ts`)
  - Nested `.gitignore` support via the `ignore` lib (pinned `7.0.14`), with
    deeper negations overriding shallower rules (uses `ignore().test()`).
  - Default excludes + configurable `extraExcludes` / `overrideDefaultExcludes`.
  - Binary-extension skip list + `maxFileSizeBytes` cap (default 1 MiB).
  - Deterministic ordering (sorted by relative path). Symlinks off by default.
- **Chunker** (`src/chunker.ts`)
  - `LineWindowChunker`: overlapping line windows; byte offsets, line ranges,
    language-by-extension. Byte-range↔text invariant holds for multibyte UTF-8.
  - `Chunker` interface so an AST chunker can replace it (see TODO).
- **Vector store** (`src/store.ts`)
  - `VectorStore` interface + `InProcessVectorStore` (brute-force cosine,
    single-file JSON persistence with atomic rename, model/dimension metadata,
    auto-reset on model/dim change).
- **Indexer** (`src/indexer.ts`)
  - walk → chunk → embed (batched) → upsert; incremental via content hash +
    mtime/size; deletions pruned; progress callbacks; `AbortSignal` cancellation.
- **Retrieval** (`src/retrieval.ts`)
  - `search(query, k)` and `retrieveContext(query, budgetTokens)` with
    overlap/exact dedup and a documented token-budget heuristic.
- **Project summary** (`src/manifests.ts`)
  - Pure parsers for `package.json`, `requirements.txt`, `go.mod`, `Cargo.toml`,
    `pom.xml`, `*.csproj`, `composer.json`, `pubspec.yaml` → structured overview.
- **Ports** (`src/ports.ts`)
  - `EmbeddingProvider` / `EmbedRequest` / `EmbedResponse` matching
    `@zeuide/ai-gateway`; deterministic `MockEmbeddingProvider`.
- **Tests**: 39 vitest cases across walker, chunker, store, indexer, retrieval,
  manifests — all green, fully offline.

## TODO / seams (NOT implemented yet)

### 1. Tree-sitter AST chunker
- **Status:** not implemented. `LineWindowChunker` is the shipped default.
- **Seam:** implement the existing `Chunker` interface
  (`chunk(input: ChunkInput): Chunk[]`) and pass it to `new Indexer({ chunker })`.
  Nothing else changes.
- **Plan:** use `web-tree-sitter` (WASM, no native build) or `tree-sitter` +
  per-language grammars; split on function/class/method nodes, fall back to the
  line-window chunker for unparsable files or unknown languages. Keep emitting
  the same `Chunk` shape (byte offsets + line ranges) so the store/retrieval
  layers are untouched. Native grammars were deliberately kept out of the test
  path to preserve the offline, no-native-deps guarantee.

### 2. Native vector adapters (sqlite-vec / LanceDB / pgvector)
- **Status:** not implemented. `InProcessVectorStore` (brute force) is the
  default and the only tested store.
- **Seam:** implement the `VectorStore` interface. Required contract:
  - persist index metadata (`model`, `dimension`) alongside vectors and reset /
    signal on mismatch (mirrors `InProcessVectorStore.open`);
  - `upsertChunks`, `removeChunksByFile`, `search(queryVector, k)`,
    per-file state accessors, `persist()`.
- **Plan (sqlite-vec):** one table `chunks(id, file_path, meta JSON, embedding)`
  using the `vec0` virtual table for ANN; a `files` table for incremental state;
  a `meta` row for model/dimension. **TODO:** add `better-sqlite3` + `sqlite-vec`
  as *optional* deps loaded lazily, never imported from the default/test path, so
  `npm test` stays offline and native-free.
- **Plan (LanceDB):** a table per index with an embedding column + scalar columns
  for `file_path`/line range; use LanceDB's vector search for `search`. Same
  lazy-load rule.
- Brute-force cosine is O(N·d) per query — fine for small/medium workspaces;
  switch to a native adapter when the chunk count makes that too slow.

### 3. Real tokenizer
- **Status:** heuristic only — `estimateTokens = max(1, ceil(len / 4))`.
- **Why:** zero deps, deterministic, offline; intentionally over-counts so
  context bundles stay within real context windows.
- **Plan:** swap in `tiktoken` / `@dqbd/tiktoken` (or the model-specific
  tokenizer exposed by `@zeuide/ai-gateway`) behind the same `estimateTokens`
  signature. `retrieveContext` budget math is tokenizer-agnostic and needs no
  change.

### 4. Smaller follow-ups
- **Watch mode / debounced reindex:** the indexer is incremental but pull-based;
  a file-watcher driving `index()` on change is not included.
- **Concurrency:** embedding batches run sequentially. A bounded-parallel
  provider could speed large reindexes (respect provider rate limits).
- **Encoding/binary sniffing:** files are read as UTF-8 and filtered by
  extension/size; there is no content-based binary sniff (e.g. NUL-byte check).
- **Cross-file gitignore negation:** handled via shallow→deep `test()` ordering;
  exotic git precedence edge cases are approximated, not bit-for-bit git.
