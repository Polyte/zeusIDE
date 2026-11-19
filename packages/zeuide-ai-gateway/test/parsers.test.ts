import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  parseSSE,
  parseNDJSON,
  stringToBytes,
  openaiEventsToChunks,
  ollamaEventsToChunks,
  collect,
  type ChatChunk,
} from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string): string => readFileSync(join(here, 'fixtures', name), 'utf8');

async function drain<T>(it: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
}

describe('OpenAI-compatible SSE parser', () => {
  const raw = fixture('openai-sse.txt');

  // Re-run with several chunk sizes to prove the byte-buffering handles splits
  // in the middle of a line and across event boundaries.
  for (const chunkSize of [1, 3, 7, 64, 100000]) {
    it(`assembles text + usage with chunkSize=${chunkSize}`, async () => {
      const chunks = await drain(openaiEventsToChunks(parseSSE(stringToBytes(raw, chunkSize))));
      const assembled = await collect(arrayAsStream(chunks));
      expect(assembled.text).toBe('Hello, world');
      expect(assembled.finishReason).toBe('stop');
      expect(assembled.usage).toEqual({ promptTokens: 11, completionTokens: 3, totalTokens: 14 });
      expect(assembled.model).toBe('gpt-oss-20b');
    });
  }

  it('drops [DONE] and empty keep-alive events', async () => {
    const chunks = await drain(openaiEventsToChunks(parseSSE(stringToBytes(raw, 5))));
    // Exactly: Hello / , / world / finish-stop / usage-only = 5 meaningful chunks
    expect(chunks.map((c) => c.delta)).toEqual(['Hello', ', ', 'world', '', '']);
    expect(chunks.at(-1)?.usage?.totalTokens).toBe(14);
  });

  it('accumulates streamed tool-call arguments by index', async () => {
    const raw2 = fixture('openai-sse-tools.txt');
    const chunks = await drain(openaiEventsToChunks(parseSSE(stringToBytes(raw2, 9))));
    const assembled = await collect(arrayAsStream(chunks));
    expect(assembled.finishReason).toBe('tool_calls');
    expect(assembled.toolCalls).toHaveLength(1);
    expect(assembled.toolCalls[0]).toMatchObject({
      index: 0,
      id: 'call_abc',
      name: 'get_weather',
      arguments: '{"city":"Paris"}',
    });
  });
});

describe('Ollama NDJSON parser', () => {
  const raw = fixture('ollama-ndjson.txt');

  for (const chunkSize of [1, 4, 13, 64, 100000]) {
    it(`assembles text + usage with chunkSize=${chunkSize}`, async () => {
      const chunks = await drain(ollamaEventsToChunks(parseNDJSON(stringToBytes(raw, chunkSize))));
      const assembled = await collect(arrayAsStream(chunks));
      expect(assembled.text).toBe('Hello, world');
      expect(assembled.finishReason).toBe('stop');
      expect(assembled.usage).toEqual({ promptTokens: 9, completionTokens: 3, totalTokens: 12 });
      expect(assembled.model).toBe('llama3.1');
    });
  }

  it('keeps the final done chunk even though its text is empty', async () => {
    const chunks = await drain(ollamaEventsToChunks(parseNDJSON(stringToBytes(raw, 7))));
    expect(chunks.map((c) => c.delta)).toEqual(['Hello', ', ', 'world', '']);
    expect(chunks.at(-1)?.finishReason).toBe('stop');
  });
});

async function* arrayAsStream(items: ChatChunk[]): AsyncIterable<ChatChunk> {
  for (const i of items) yield i;
}
