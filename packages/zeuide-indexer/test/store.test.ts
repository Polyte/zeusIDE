import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { InProcessVectorStore } from '../src/store';
import type { StoredChunk } from '../src/types';
import { makeTmpDir, rm } from './helpers';

function chunk(id: string, vector: number[]): StoredChunk {
  return {
    id,
    filePath: id.split('#')[0]!,
    language: 'typescript',
    startLine: 1,
    endLine: 1,
    startByte: 0,
    endByte: 1,
    text: `text-${id}`,
    fileHash: 'h',
    vector,
  };
}

describe('InProcessVectorStore', () => {
  let root: string;
  beforeEach(() => {
    root = makeTmpDir();
  });
  afterEach(() => rm(root));

  it('finds nearest neighbours by cosine similarity', async () => {
    const store = InProcessVectorStore.create('mock', 3);
    await store.upsertChunks([
      chunk('a.ts#1-1', [1, 0, 0]),
      chunk('b.ts#1-1', [0, 1, 0]),
      chunk('c.ts#1-1', [0.9, 0.1, 0]),
    ]);

    const results = await store.search([1, 0, 0], 2);
    expect(results).toHaveLength(2);
    expect(results[0]!.chunk.id).toBe('a.ts#1-1'); // identical direction
    expect(results[0]!.score).toBeCloseTo(1, 5);
    expect(results[1]!.chunk.id).toBe('c.ts#1-1'); // next closest
    expect(results[1]!.score).toBeGreaterThan(0.9);
  });

  it('cosine is magnitude-invariant', async () => {
    const store = InProcessVectorStore.create('mock', 2);
    await store.upsertChunks([chunk('x#1-1', [2, 0])]);
    const r = await store.search([100, 0], 1);
    expect(r[0]!.score).toBeCloseTo(1, 6);
  });

  it('round-trips through JSON persistence', async () => {
    const file = path.join(root, 'index.json');
    const opened = await InProcessVectorStore.open(file, 'mock-model', 3);
    expect(opened.reset).toBe(false);
    const store = opened.store;
    await store.upsertChunks([
      chunk('a.ts#1-1', [1, 0, 0]),
      chunk('b.ts#1-1', [0, 1, 0]),
    ]);
    store.setFileState('a.ts', { hash: 'ha', mtimeMs: 1, size: 2, chunkIds: ['a.ts#1-1'] });
    await store.persist();

    const reopened = await InProcessVectorStore.open(file, 'mock-model', 3);
    expect(reopened.reset).toBe(false);
    expect(reopened.store.size()).toBe(2);
    expect(reopened.store.getChunk('a.ts#1-1')?.text).toBe('text-a.ts#1-1');
    expect(reopened.store.getFileState('a.ts')?.hash).toBe('ha');
    const r = await reopened.store.search([1, 0, 0], 1);
    expect(r[0]!.chunk.id).toBe('a.ts#1-1');
  });

  it('resets the index when the model or dimension changes', async () => {
    const file = path.join(root, 'index.json');
    const first = await InProcessVectorStore.open(file, 'model-v1', 3);
    await first.store.upsertChunks([chunk('a.ts#1-1', [1, 0, 0])]);
    await first.store.persist();

    // Different model => reset.
    const changedModel = await InProcessVectorStore.open(file, 'model-v2', 3);
    expect(changedModel.reset).toBe(true);
    expect(changedModel.store.size()).toBe(0);

    // Different dimension => reset.
    await first.store.persist();
    const changedDim = await InProcessVectorStore.open(file, 'model-v1', 8);
    expect(changedDim.reset).toBe(true);
    expect(changedDim.store.size()).toBe(0);
  });

  it('removes chunks by file and updates state', async () => {
    const store = InProcessVectorStore.create('mock', 2);
    await store.upsertChunks([chunk('a.ts#1-1', [1, 0]), chunk('a.ts#2-2', [0, 1])]);
    store.setFileState('a.ts', {
      hash: 'h',
      mtimeMs: 1,
      size: 1,
      chunkIds: ['a.ts#1-1', 'a.ts#2-2'],
    });
    expect(store.size()).toBe(2);
    await store.removeChunksByFile('a.ts');
    expect(store.size()).toBe(0);
  });

  it('rejects vectors of the wrong dimension', async () => {
    const store = InProcessVectorStore.create('mock', 3);
    await expect(store.upsertChunks([chunk('a.ts#1-1', [1, 0])])).rejects.toThrow();
  });
});
