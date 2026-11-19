import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import type { FileState, IndexMetadata, SearchResult, StoredChunk } from './types';

/**
 * Pluggable vector index. The shipped default is {@link InProcessVectorStore}
 * (brute-force cosine over an in-memory array, persisted to one JSON file).
 *
 * ADAPTER SEAM — a sqlite-vec / LanceDB / pgvector backend implements this same
 * interface. Those backends do approximate/exact NN natively; the only extra
 * contract is that {@link metadata} (model + dimension) is stored alongside the
 * vectors so a model change forces a reindex. See INDEXER-NOTES.md for the full
 * adapter checklist and a worked TODO.
 */
export interface VectorStore {
  /** Current index metadata (model, dimension, per-file state). */
  readonly metadata: IndexMetadata;

  /** Insert or replace chunks (matched by `id`). */
  upsertChunks(chunks: StoredChunk[]): Promise<void>;

  /** Remove every chunk belonging to `filePath`. */
  removeChunksByFile(filePath: string): Promise<void>;

  /** Brute-force / native top-k nearest neighbours by cosine similarity. */
  search(queryVector: number[], k: number): Promise<SearchResult[]>;

  /** Record per-file incremental state. */
  setFileState(filePath: string, state: FileState): void;
  /** Drop per-file incremental state. */
  removeFileState(filePath: string): void;
  /** Read per-file incremental state. */
  getFileState(filePath: string): FileState | undefined;

  /** Fetch a single chunk by id. */
  getChunk(id: string): StoredChunk | undefined;
  /** All stored chunks (iteration order unspecified). */
  allChunks(): StoredChunk[];
  /** Number of stored chunks. */
  size(): number;

  /** Flush state to the backing store (no-op for pure in-memory). */
  persist(): Promise<void>;
}

const INDEX_VERSION = 1;

interface PersistShape {
  version: number;
  metadata: IndexMetadata;
  chunks: StoredChunk[];
}

/**
 * Default dependency-light store: all vectors in memory, exact cosine search,
 * persisted to a single JSON file. Suitable for small/medium workspaces and for
 * the offline test path. Swap for a native adapter at scale (see seam above).
 */
export class InProcessVectorStore implements VectorStore {
  readonly metadata: IndexMetadata;
  private readonly chunks = new Map<string, StoredChunk>();
  /** Cached vector norms, keyed by chunk id. */
  private readonly norms = new Map<string, number>();
  private readonly filePath: string | null;

  private constructor(metadata: IndexMetadata, filePath: string | null) {
    this.metadata = metadata;
    this.filePath = filePath;
  }

  /**
   * Create an in-memory store (no persistence). `model`/`dimension` are fixed
   * for the life of the index; changing them means reindexing.
   */
  static create(model: string, dimension: number): InProcessVectorStore {
    return new InProcessVectorStore(emptyMetadata(model, dimension), null);
  }

  /**
   * Open a file-backed store. If the file exists, it is loaded and its metadata
   * is validated against `model`/`dimension`: on a mismatch the index is reset
   * (returns a fresh empty store) so callers can reindex cleanly.
   */
  static async open(
    filePath: string,
    model: string,
    dimension: number,
  ): Promise<{ store: InProcessVectorStore; reset: boolean }> {
    const abs = path.resolve(filePath);
    if (!fs.existsSync(abs)) {
      return { store: new InProcessVectorStore(emptyMetadata(model, dimension), abs), reset: false };
    }
    let parsed: PersistShape;
    try {
      parsed = JSON.parse(await fsp.readFile(abs, 'utf8')) as PersistShape;
    } catch {
      // Corrupt index file: start fresh rather than throw.
      return { store: new InProcessVectorStore(emptyMetadata(model, dimension), abs), reset: true };
    }
    const metaMismatch =
      !parsed.metadata ||
      parsed.metadata.model !== model ||
      parsed.metadata.dimension !== dimension ||
      parsed.version !== INDEX_VERSION;
    if (metaMismatch) {
      return { store: new InProcessVectorStore(emptyMetadata(model, dimension), abs), reset: true };
    }
    const store = new InProcessVectorStore(parsed.metadata, abs);
    for (const c of parsed.chunks ?? []) {
      store.chunks.set(c.id, c);
      store.norms.set(c.id, vectorNorm(c.vector));
    }
    return { store, reset: false };
  }

  async upsertChunks(chunks: StoredChunk[]): Promise<void> {
    for (const c of chunks) {
      if (c.vector.length !== this.metadata.dimension) {
        throw new Error(
          `InProcessVectorStore.upsertChunks: vector length ${c.vector.length} ` +
            `!= index dimension ${this.metadata.dimension} (chunk ${c.id})`,
        );
      }
      this.chunks.set(c.id, c);
      this.norms.set(c.id, vectorNorm(c.vector));
    }
  }

  async removeChunksByFile(filePath: string): Promise<void> {
    const state = this.metadata.files[filePath];
    if (state) {
      for (const id of state.chunkIds) {
        this.chunks.delete(id);
        this.norms.delete(id);
      }
      return;
    }
    // Fallback: scan (e.g. if file-state was lost).
    for (const [id, chunk] of this.chunks) {
      if (chunk.filePath === filePath) {
        this.chunks.delete(id);
        this.norms.delete(id);
      }
    }
  }

  async search(queryVector: number[], k: number): Promise<SearchResult[]> {
    if (k <= 0) return [];
    if (queryVector.length !== this.metadata.dimension) {
      throw new Error(
        `InProcessVectorStore.search: query length ${queryVector.length} ` +
          `!= index dimension ${this.metadata.dimension}`,
      );
    }
    const qNorm = vectorNorm(queryVector) || 1;
    const scored: SearchResult[] = [];
    for (const chunk of this.chunks.values()) {
      const cNorm = this.norms.get(chunk.id) || 1;
      const score = dot(queryVector, chunk.vector) / (qNorm * cNorm);
      scored.push({ chunk, score });
    }
    // Deterministic order: score desc, then id asc as tiebreak.
    scored.sort((a, b) =>
      b.score !== a.score ? b.score - a.score : a.chunk.id < b.chunk.id ? -1 : 1,
    );
    return scored.slice(0, k);
  }

  setFileState(filePath: string, state: FileState): void {
    this.metadata.files[filePath] = state;
  }

  removeFileState(filePath: string): void {
    delete this.metadata.files[filePath];
  }

  getFileState(filePath: string): FileState | undefined {
    return this.metadata.files[filePath];
  }

  getChunk(id: string): StoredChunk | undefined {
    return this.chunks.get(id);
  }

  allChunks(): StoredChunk[] {
    return [...this.chunks.values()];
  }

  size(): number {
    return this.chunks.size;
  }

  async persist(): Promise<void> {
    if (!this.filePath) return;
    // Deterministic on-disk ordering for stable round-trips and diffs.
    const chunks = this.allChunks().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const shape: PersistShape = {
      version: INDEX_VERSION,
      metadata: this.metadata,
      chunks,
    };
    await fsp.mkdir(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(shape), 'utf8');
    await fsp.rename(tmp, this.filePath); // atomic replace
  }
}

function emptyMetadata(model: string, dimension: number): IndexMetadata {
  return { model, dimension, files: {}, version: INDEX_VERSION };
}

function vectorNorm(v: number[]): number {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i]! * v[i]!;
  return Math.sqrt(s);
}

function dot(a: number[], b: number[]): number {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += a[i]! * b[i]!;
  return s;
}
