import { describe, it, expect } from 'vitest';
import {
  MockChatRunner,
  collectText,
  chunkText,
  type ChatRequest,
} from '../src/index.js';

const req: ChatRequest = {
  model: 'default',
  messages: [{ role: 'user', content: 'hi' }],
};

describe('MockChatRunner', () => {
  it('replays a string reply as chunks and records the request', async () => {
    const runner = new MockChatRunner('hello world');
    const { text, finishReason } = await collectText(runner.run(req));
    expect(text).toBe('hello world');
    expect(finishReason).toBe('stop');
    expect(runner.requests).toHaveLength(1);
    expect(runner.lastRequest).toBe(req);
  });

  it('replays explicit chunks with usage', async () => {
    const runner = new MockChatRunner({
      chunks: [
        { delta: 'a' },
        { delta: 'b', finishReason: 'stop', usage: { totalTokens: 7 } },
      ],
    });
    const { text, usage } = await collectText(runner.run(req));
    expect(text).toBe('ab');
    expect(usage?.totalTokens).toBe(7);
  });

  it('serves an array of scripts in call order, then throws', async () => {
    const runner = new MockChatRunner(['first', 'second']);
    expect((await collectText(runner.run(req))).text).toBe('first');
    expect((await collectText(runner.run(req))).text).toBe('second');
    await expect(async () => {
      for await (const _ of runner.run(req)) void _;
    }).rejects.toThrow(/no scripted reply/);
  });

  it('supports a function that computes the reply from the request', async () => {
    const runner = new MockChatRunner((r) => `echo:${r.messages[0]!.content}`);
    const { text } = await collectText(runner.run(req));
    expect(text).toBe('echo:hi');
  });

  it('aborts promptly when the signal is already aborted', async () => {
    const runner = new MockChatRunner('abcdef');
    const ac = new AbortController();
    ac.abort();
    await expect(async () => {
      for await (const _ of runner.run(req, { signal: ac.signal })) void _;
    }).rejects.toThrow(/abort/i);
  });
});

describe('chunkText', () => {
  it('splits into chunks of the given size and sets finishReason on the last', () => {
    const chunks = chunkText('abcdef', { chunkSize: 2 });
    expect(chunks.map((c) => c.delta)).toEqual(['ab', 'cd', 'ef']);
    expect(chunks[chunks.length - 1]!.finishReason).toBe('stop');
  });

  it('always yields at least one chunk for empty text', () => {
    const chunks = chunkText('');
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.delta).toBe('');
  });
});
