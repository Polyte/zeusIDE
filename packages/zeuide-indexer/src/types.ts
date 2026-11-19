/** Shared domain types for the indexer. */

/** A file discovered by the walker. Paths are POSIX-style, relative to root. */
export interface WalkedFile {
  /** Path relative to the workspace root, using forward slashes. */
  relPath: string;
  /** Absolute filesystem path. */
  absPath: string;
  /** File size in bytes. */
  size: number;
  /** Last-modified time, epoch milliseconds. */
  mtimeMs: number;
}

/** A contiguous chunk of a source file. */
export interface Chunk {
  /** File path relative to root (forward slashes). */
  filePath: string;
  /** Detected language id (by extension). 'plaintext' if unknown. */
  language: string;
  /** 1-based inclusive start line. */
  startLine: number;
  /** 1-based inclusive end line. */
  endLine: number;
  /** Byte offset (UTF-8) of the first character of startLine in the file. */
  startByte: number;
  /** Byte offset (UTF-8) one past the last character of endLine. */
  endByte: number;
  /** The chunk text. */
  text: string;
}

/** A chunk persisted in a vector store with its embedding and identity. */
export interface StoredChunk extends Chunk {
  /** Stable id: `${filePath}#${startLine}-${endLine}`. */
  id: string;
  /** Content hash of the owning file (for incremental invalidation). */
  fileHash: string;
  /** Embedding vector. Length must equal store metadata dimension. */
  vector: number[];
}

/** A search hit. */
export interface SearchResult {
  chunk: StoredChunk;
  /** Cosine similarity in [-1, 1]; higher is closer. */
  score: number;
}

/** Index metadata recording which model/dimension produced the vectors. */
export interface IndexMetadata {
  /** Embedding model id. Changing it invalidates the whole index. */
  model: string;
  /** Vector dimension. Changing it invalidates the whole index. */
  dimension: number;
  /** Per-file state used for incremental indexing. */
  files: Record<string, FileState>;
  /** Schema/version marker for forward compatibility. */
  version: number;
}

/** Per-file bookkeeping for incremental indexing. */
export interface FileState {
  hash: string;
  mtimeMs: number;
  size: number;
  /** Chunk ids belonging to this file. */
  chunkIds: string[];
}
