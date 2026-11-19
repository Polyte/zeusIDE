/**
 * @zeuide/indexer — framework-agnostic project indexing + semantic retrieval.
 *
 * No Theia/Electron imports. The only runtime dependency is `ignore`.
 */

// Ports / interfaces
export {
  type EmbedRequest,
  type EmbedResponse,
  type EmbeddingProvider,
  MockEmbeddingProvider,
  estimateTokens,
  fnv1a,
} from './ports';

// Domain types
export type {
  WalkedFile,
  Chunk,
  StoredChunk,
  SearchResult,
  IndexMetadata,
  FileState,
} from './types';

// Walker
export {
  walkWorkspace,
  type WalkOptions,
  DEFAULT_EXCLUDES,
  DEFAULT_BINARY_EXTENSIONS,
} from './walker';

// Chunker
export {
  type Chunker,
  type ChunkInput,
  LineWindowChunker,
  type LineWindowOptions,
} from './chunker';

// Vector store
export { type VectorStore, InProcessVectorStore } from './store';

// Indexer
export {
  Indexer,
  chunkId,
  type IndexRunOptions,
  type IndexResult,
  type IndexProgress,
} from './indexer';

// Retrieval
export {
  Retriever,
  type ContextItem,
  type ContextBundle,
  type RetrieveOptions,
} from './retrieval';

// Manifests / project summary
export {
  analyzeProject,
  parseManifest,
  manifestKindForFile,
  summarize,
  type ManifestKind,
  type ManifestInfo,
  type Dependency,
  type ProjectOverview,
} from './manifests';

// Utilities
export { contentHash, languageForPath, toPosix } from './util';
