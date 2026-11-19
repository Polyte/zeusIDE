import { describe, expect, it } from 'vitest';
import { MockEmbeddingProvider } from '../src/ports';
import { Retriever } from '../src/retrieval';
import { InProcessVectorStore } from '../src/store';
import type { StoredChunk } from '../src/types';

const MODEL = 'mock-embed-v1';
const DIM = 16;
const provider = new MockEmbeddingProvider(DIM);

/** Build a stored chunk whose vector is the mock embedding of `vecText`. */
function chunk(
  id: string,
  filePath: string,
  startLine: number,
  endLine: number,
  text: string,
  vecText: string,
): StoredChunk {
  return {
    id,
    filePath,
    language: 'typescript',
    startLine,
    endLine,
    startByte: 0,
    endByte: text.length,
    text,
    fileHash: 'h',
    vector: provider.vectorFor(MODEL, vecText),
  };
}

async function storeWith(chunks: StoredChunk[]): Promise<InProcessVectorStore> {
  const store = InProcessVectorStore.create(MODEL, DIM);
  await store.upsertChunks(chunks);
  return store;
}

describe('Retriever.search', () => {
  it('returns the exact match first', async () => {
    const store = await storeWith([
      chunk('a#1-1', 'a.ts', 1, 1, 'alpha body', 'query-key'),
      chunk('b#1-1', 'b.ts', 1, 1, 'beta body', 'something-else'),
    ]);
    const retriever = new Retriever({ provider, store });
    // Query text "query-key" embeds to exactly a#1-1's vector.
    const results = await retriever.search('query-key', 2);
    expect(results[0]!.chunk.id).toBe('a#1-1');
    expect(results[0]!.score).toBeCloseTo(1, 5);
  });
});

describe('Retriever.retrieveContext', () => {
  it('dedups overlapping chunks from the same file', async () => {
    const store = await storeWith([
      // Top hit (query matches this vector).
      chunk('a#1-10', 'a.ts', 1, 10, 'A'.repeat(20), 'query-key'),
      // Overlaps a#1-10 (lines 5-14) -> must be dropped.
      chunk('a#5-14', 'a.ts', 5, 14, 'B'.repeat(20), 'near-1'),
      // Different file -> kept.
      chunk('b#1-10', 'b.ts', 1, 10, 'C'.repeat(20), 'near-2'),
    ]);
    const retriever = new Retriever({ provider, store });
    const bundle = await retriever.retrieveContext('query-key', 10_000);

    const paths = bundle.items.map((i) => `${i.filePath}:${i.startLine}-${i.endLine}`);
    expect(paths).toContain('a.ts:1-10');
    expect(paths).toContain('b.ts:1-10');
    expect(paths).not.toContain('a.ts:5-14'); // overlapping chunk deduped
    expect(bundle.items).toHaveLength(2);
    expect(bundle.truncated).toBe(false);
  });

  it('respects the token budget and flags truncation', async () => {
    // Each snippet is 40 chars => ~10 tokens + 6 header = 16 tokens per item.
    const store = await storeWith([
      chunk('a#1-1', 'a.ts', 1, 1, 'A'.repeat(40), 'query-key'),
      chunk('b#1-1', 'b.ts', 1, 1, 'B'.repeat(40), 'near-1'),
      chunk('c#1-1', 'c.ts', 1, 1, 'C'.repeat(40), 'near-2'),
    ]);
    const retriever = new Retriever({ provider, store });

    const bundle = await retriever.retrieveContext('query-key', 20);
    expect(bundle.items.length).toBe(1); // only the first fits
    expect(bundle.totalTokens).toBeLessThanOrEqual(20);
    expect(bundle.truncated).toBe(true);
    expect(bundle.items[0]!.filePath).toBe('a.ts');
  });

  it('truncates a single oversized snippet to fit', async () => {
    const store = await storeWith([
      chunk('a#1-1', 'a.ts', 1, 1, 'A'.repeat(400), 'query-key'),
    ]);
    const retriever = new Retriever({ provider, store });
    const bundle = await retriever.retrieveContext('query-key', 15);
    expect(bundle.items).toHaveLength(1);
    expect(bundle.items[0]!.snippet.length).toBeLessThan(400);
    expect(bundle.totalTokens).toBeLessThanOrEqual(15);
    expect(bundle.truncated).toBe(true);
  });

  it('returns an empty bundle for a zero budget', async () => {
    const store = await storeWith([chunk('a#1-1', 'a.ts', 1, 1, 'A', 'query-key')]);
    const retriever = new Retriever({ provider, store });
    const bundle = await retriever.retrieveContext('query-key', 0);
    expect(bundle.items).toHaveLength(0);
    expect(bundle.truncated).toBe(true);
  });
});
