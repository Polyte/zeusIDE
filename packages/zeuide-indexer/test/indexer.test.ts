import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LineWindowChunker } from '../src/chunker';
import { Indexer } from '../src/indexer';
import { MockEmbeddingProvider } from '../src/ports';
import { InProcessVectorStore } from '../src/store';
import { makeTmpDir, rm, writeFile } from './helpers';

const MODEL = 'mock-embed-v1';
const DIM = 16;

function lines(prefix: string, n: number): string {
  return Array.from({ length: n }, (_, i) => `${prefix} line ${i + 1}`).join('\n') + '\n';
}

describe('Indexer (incremental)', () => {
  let root: string;
  beforeEach(() => {
    root = makeTmpDir();
  });
  afterEach(() => rm(root));

  async function freshIndexer() {
    const provider = new MockEmbeddingProvider(DIM);
    const store = InProcessVectorStore.create(MODEL, DIM);
    const indexer = new Indexer({
      provider,
      store,
      chunker: new LineWindowChunker({ windowLines: 3, overlapLines: 1 }),
    });
    return { provider, store, indexer };
  }

  it('indexes a workspace end-to-end', async () => {
    writeFile(root, 'a.ts', lines('a', 5));
    writeFile(root, 'b.ts', lines('b', 7));
    writeFile(root, 'node_modules/x/index.js', 'ignored');

    const { provider, store, indexer } = await freshIndexer();
    const res = await indexer.index({ root, batchSize: 4 });

    expect(res.filesWalked).toBe(2); // node_modules excluded
    expect(res.filesIndexed).toBe(2);
    expect(res.chunksEmbedded).toBe(res.chunksTotal);
    expect(store.size()).toBe(res.chunksTotal);
    // Every text was embedded exactly once.
    expect(provider.callCount).toBe(res.chunksTotal);
  });

  it('re-embeds nothing when nothing changed', async () => {
    writeFile(root, 'a.ts', lines('a', 5));
    writeFile(root, 'b.ts', lines('b', 7));
    const { provider, indexer } = await freshIndexer();

    await indexer.index({ root });
    const countAfterFirst = provider.callCount;

    const res2 = await indexer.index({ root });
    expect(res2.filesIndexed).toBe(0);
    expect(res2.filesUnchanged).toBe(2);
    expect(res2.chunksEmbedded).toBe(0);
    expect(provider.callCount).toBe(countAfterFirst); // no new embeddings
  });

  it('re-embeds ONLY the changed file', async () => {
    writeFile(root, 'a.ts', lines('a', 5));
    writeFile(root, 'b.ts', lines('b', 7));
    const { provider, store, indexer } = await freshIndexer();

    await indexer.index({ root });
    const beforeCount = provider.callCount;

    // Record b.ts chunk ids so we can prove they are untouched.
    const bChunkIdsBefore = store.getFileState('b.ts')!.chunkIds.slice();

    // Change a.ts (different length => guaranteed detection).
    writeFile(root, 'a.ts', lines('a-modified-contents', 9));

    const res = await indexer.index({ root });
    expect(res.filesIndexed).toBe(1);
    expect(res.filesUnchanged).toBe(1);

    const aChunks = store.getFileState('a.ts')!.chunkIds.length;
    // Only a.ts's chunks were embedded this run.
    expect(res.chunksEmbedded).toBe(aChunks);
    expect(provider.callCount - beforeCount).toBe(aChunks);

    // b.ts chunks are byte-for-byte the same ids (never re-touched).
    expect(store.getFileState('b.ts')!.chunkIds).toEqual(bChunkIdsBefore);
  });

  it('drops chunks for deleted files', async () => {
    writeFile(root, 'a.ts', lines('a', 5));
    writeFile(root, 'b.ts', lines('b', 7));
    const { store, indexer } = await freshIndexer();

    await indexer.index({ root });
    expect(store.getFileState('b.ts')).toBeDefined();
    const sizeBefore = store.size();
    const bChunks = store.getFileState('b.ts')!.chunkIds.length;

    fs.rmSync(path.join(root, 'b.ts'));

    const res = await indexer.index({ root });
    expect(res.filesDeleted).toBe(1);
    expect(store.getFileState('b.ts')).toBeUndefined();
    expect(store.size()).toBe(sizeBefore - bChunks);
    // No b.ts chunks remain.
    expect(store.allChunks().some((c) => c.filePath === 'b.ts')).toBe(false);
  });

  it('reports progress phases', async () => {
    writeFile(root, 'a.ts', lines('a', 5));
    const { indexer } = await freshIndexer();
    const phases = new Set<string>();
    await indexer.index({ root, onProgress: (p) => phases.add(p.phase) });
    expect(phases.has('walk')).toBe(true);
    expect(phases.has('embed')).toBe(true);
    expect(phases.has('done')).toBe(true);
  });

  it('is cancelable via AbortSignal', async () => {
    writeFile(root, 'a.ts', lines('a', 20));
    const { indexer } = await freshIndexer();
    const ac = new AbortController();
    ac.abort();
    await expect(indexer.index({ root, signal: ac.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
  });

  it('persists the index across indexer instances (file-backed)', async () => {
    writeFile(root, 'a.ts', lines('a', 5));
    const indexFile = path.join(root, '.zeuide', 'index.json');

    const provider = new MockEmbeddingProvider(DIM);
    const opened = await InProcessVectorStore.open(indexFile, MODEL, DIM);
    const indexer = new Indexer({
      provider,
      store: opened.store,
      chunker: new LineWindowChunker({ windowLines: 3, overlapLines: 1 }),
    });
    const res1 = await indexer.index({ root });
    expect(res1.chunksEmbedded).toBeGreaterThan(0);

    // New process: reopen the same index file; a re-index should embed nothing.
    const provider2 = new MockEmbeddingProvider(DIM);
    const reopened = await InProcessVectorStore.open(indexFile, MODEL, DIM);
    expect(reopened.store.size()).toBe(res1.chunksTotal);
    const indexer2 = new Indexer({
      provider: provider2,
      store: reopened.store,
      chunker: new LineWindowChunker({ windowLines: 3, overlapLines: 1 }),
    });
    const res2 = await indexer2.index({ root });
    expect(res2.chunksEmbedded).toBe(0);
    expect(provider2.callCount).toBe(0);
  });
});
