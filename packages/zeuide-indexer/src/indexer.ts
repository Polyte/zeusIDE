import * as fsp from 'node:fs/promises';
import { LineWindowChunker, type Chunker } from './chunker';
import type { EmbeddingProvider } from './ports';
import type { VectorStore } from './store';
import type { Chunk, StoredChunk } from './types';
import { contentHash } from './util';
import { walkWorkspace, type WalkOptions } from './walker';

export interface IndexProgress {
  phase: 'walk' | 'scan' | 'embed' | 'done';
  /** Files discovered by the walker. */
  filesTotal: number;
  /** Files examined so far in the scan phase. */
  filesScanned: number;
  /** Files that will be (re)embedded this run. */
  filesToIndex: number;
  /** Chunks embedded so far. */
  chunksEmbedded: number;
  /** Chunks that will be embedded this run. */
  chunksTotal: number;
}

export interface IndexResult {
  filesWalked: number;
  filesIndexed: number;
  filesUnchanged: number;
  filesDeleted: number;
  chunksEmbedded: number;
  chunksTotal: number;
}

export interface IndexRunOptions {
  /** Absolute workspace root. */
  root: string;
  /** Walker tuning (root is taken from `root` above). */
  walk?: Omit<WalkOptions, 'root'>;
  /** Texts embedded per provider call. Default: 32. */
  batchSize?: number;
  /** Progress callback. */
  onProgress?: (p: IndexProgress) => void;
  /** Cancellation. Throws AbortError when aborted. */
  signal?: AbortSignal;
}

interface PendingFile {
  filePath: string;
  fileHash: string;
  mtimeMs: number;
  size: number;
  chunks: Chunk[];
}

/**
 * Orchestrates walk -> chunk -> embed -> upsert with incremental re-indexing.
 *
 * Incremental strategy (per file):
 *  - mtime + size unchanged vs stored state  => skip entirely (no read).
 *  - content hash unchanged (file merely touched) => refresh state, no embed.
 *  - otherwise => drop old chunks, re-chunk, re-embed, upsert.
 *  - files present in the index but absent on disk => chunks + state removed.
 */
export class Indexer {
  private readonly provider: EmbeddingProvider;
  private readonly store: VectorStore;
  private readonly chunker: Chunker;

  constructor(opts: { provider: EmbeddingProvider; store: VectorStore; chunker?: Chunker }) {
    this.provider = opts.provider;
    this.store = opts.store;
    this.chunker = opts.chunker ?? new LineWindowChunker();
  }

  async index(opts: IndexRunOptions): Promise<IndexResult> {
    const batchSize = Math.max(1, opts.batchSize ?? 32);
    const model = this.store.metadata.model;
    const report = makeReporter(opts.onProgress);

    throwIfAborted(opts.signal);

    // ---- Walk ----
    const files = walkWorkspace({ root: opts.root, ...(opts.walk ?? {}) });
    const currentPaths = new Set(files.map((f) => f.relPath));
    report({ phase: 'walk', filesTotal: files.length, filesScanned: 0, filesToIndex: 0, chunksEmbedded: 0, chunksTotal: 0 });

    // ---- Deletions ----
    let filesDeleted = 0;
    for (const knownPath of Object.keys(this.store.metadata.files)) {
      if (!currentPaths.has(knownPath)) {
        await this.store.removeChunksByFile(knownPath);
        this.store.removeFileState(knownPath);
        filesDeleted += 1;
      }
    }

    // ---- Scan: decide which files need (re)indexing ----
    const pending: PendingFile[] = [];
    let filesUnchanged = 0;
    let scanned = 0;
    for (const file of files) {
      throwIfAborted(opts.signal);
      const prev = this.store.getFileState(file.relPath);

      // Fast path: identical mtime + size => assume unchanged.
      if (prev && prev.mtimeMs === file.mtimeMs && prev.size === file.size) {
        filesUnchanged += 1;
        scanned += 1;
        continue;
      }

      let content: string;
      try {
        content = await fsp.readFile(file.absPath, 'utf8');
      } catch {
        scanned += 1;
        continue; // unreadable; skip
      }
      const hash = contentHash(content);

      if (prev && prev.hash === hash) {
        // Content unchanged, only mtime moved: refresh state, no re-embed.
        this.store.setFileState(file.relPath, {
          hash,
          mtimeMs: file.mtimeMs,
          size: file.size,
          chunkIds: prev.chunkIds,
        });
        filesUnchanged += 1;
        scanned += 1;
        continue;
      }

      const chunks = this.chunker
        .chunk({ filePath: file.relPath, content })
        .filter((c) => c.text.trim().length > 0);
      pending.push({
        filePath: file.relPath,
        fileHash: hash,
        mtimeMs: file.mtimeMs,
        size: file.size,
        chunks,
      });
      scanned += 1;
      report({
        phase: 'scan',
        filesTotal: files.length,
        filesScanned: scanned,
        filesToIndex: pending.length,
        chunksEmbedded: 0,
        chunksTotal: 0,
      });
    }

    // ---- Flatten pending chunks for batched embedding ----
    interface Flat {
      file: PendingFile;
      chunk: Chunk;
      vector?: number[];
    }
    const flat: Flat[] = [];
    for (const pf of pending) {
      for (const c of pf.chunks) flat.push({ file: pf, chunk: c });
    }
    const chunksTotal = flat.length;
    let chunksEmbedded = 0;
    report({
      phase: 'embed',
      filesTotal: files.length,
      filesScanned: scanned,
      filesToIndex: pending.length,
      chunksEmbedded,
      chunksTotal,
    });

    // ---- Embed in batches ----
    for (let i = 0; i < flat.length; i += batchSize) {
      throwIfAborted(opts.signal);
      const batch = flat.slice(i, i + batchSize);
      const res = await this.provider.embed(
        { model, input: batch.map((b) => b.chunk.text) },
        opts.signal ? { signal: opts.signal } : undefined,
      );
      if (res.embeddings.length !== batch.length) {
        throw new Error(
          `Indexer: provider returned ${res.embeddings.length} embeddings for ${batch.length} inputs`,
        );
      }
      for (let j = 0; j < batch.length; j++) {
        batch[j]!.vector = res.embeddings[j]!;
      }
      chunksEmbedded += batch.length;
      report({
        phase: 'embed',
        filesTotal: files.length,
        filesScanned: scanned,
        filesToIndex: pending.length,
        chunksEmbedded,
        chunksTotal,
      });
    }

    // ---- Upsert per file + update incremental state ----
    // Remove old chunks for every file being reindexed, then write new ones.
    const byFile = new Map<string, Flat[]>();
    for (const f of flat) {
      const list = byFile.get(f.file.filePath);
      if (list) list.push(f);
      else byFile.set(f.file.filePath, [f]);
    }

    let filesIndexed = 0;
    for (const pf of pending) {
      await this.store.removeChunksByFile(pf.filePath);
      const flats = byFile.get(pf.filePath) ?? [];
      const stored: StoredChunk[] = flats.map((f) => ({
        ...f.chunk,
        id: chunkId(f.chunk.filePath, f.chunk.startLine, f.chunk.endLine),
        fileHash: pf.fileHash,
        vector: f.vector!,
      }));
      await this.store.upsertChunks(stored);
      this.store.setFileState(pf.filePath, {
        hash: pf.fileHash,
        mtimeMs: pf.mtimeMs,
        size: pf.size,
        chunkIds: stored.map((s) => s.id),
      });
      filesIndexed += 1;
    }

    await this.store.persist();
    report({
      phase: 'done',
      filesTotal: files.length,
      filesScanned: scanned,
      filesToIndex: pending.length,
      chunksEmbedded,
      chunksTotal,
    });

    return {
      filesWalked: files.length,
      filesIndexed,
      filesUnchanged,
      filesDeleted,
      chunksEmbedded,
      chunksTotal,
    };
  }
}

export function chunkId(filePath: string, startLine: number, endLine: number): string {
  return `${filePath}#${startLine}-${endLine}`;
}

function makeReporter(cb?: (p: IndexProgress) => void): (p: IndexProgress) => void {
  return cb ? (p) => cb(p) : () => undefined;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const err = new Error('The operation was aborted');
    err.name = 'AbortError';
    throw err;
  }
}
