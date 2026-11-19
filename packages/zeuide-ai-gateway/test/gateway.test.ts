import { describe, it, expect } from 'vitest';
import {
  Gateway,
  MockProvider,
  collect,
  TimeoutError,
  CancelledError,
  NoProviderError,
  type ChatChunk,
  type ChatRequest,
} from '../src/index.js';

const baseReq: Omit<ChatRequest, 'model'> = {
  messages: [{ role: 'user', content: 'hi' }],
};

async function drain(it: AsyncIterable<ChatChunk>): Promise<ChatChunk[]> {
  const out: ChatChunk[] = [];
  for await (const c of it) out.push(c);
  return out;
}

describe('Gateway streaming assembly', () => {
  it('streams and assembles a response via a task route', async () => {
    const gw = new Gateway({
      providers: [new MockProvider({ id: 'mock', script: ['Hel', 'lo', ' there'] })],
      tasks: { chat: { provider: 'mock', model: 'm1' } },
    });
    const result = await collect(gw.chatTask('chat', baseReq));
    expect(result.text).toBe('Hello there');
    expect(result.finishReason).toBe('stop');
    expect(result.usage?.completionTokens).toBe(3);
  });

  it('passes the routed model to the provider', async () => {
    const mock = new MockProvider({ id: 'mock', script: ['x'] });
    const gw = new Gateway({ providers: [mock], tasks: { codegen: { provider: 'mock', model: 'coder-7b' } } });
    await collect(gw.chatTask('codegen', baseReq));
    expect(mock.received[0]?.model).toBe('coder-7b');
  });

  it('request.model overrides the task model', async () => {
    const mock = new MockProvider({ id: 'mock', script: ['x'] });
    const gw = new Gateway({ providers: [mock], tasks: { chat: { provider: 'mock', model: 'default' } } });
    await collect(gw.chatTask('chat', { ...baseReq, model: 'override-model' }));
    expect(mock.received[0]?.model).toBe('override-model');
  });
});

describe('Gateway timeout', () => {
  it('throws TimeoutError when the provider is too slow', async () => {
    const gw = new Gateway({
      providers: [new MockProvider({ id: 'slow', script: ['a', 'b', 'c'], delayMs: 50 })],
      tasks: { chat: { provider: 'slow', model: 'm' } },
    });
    await expect(drain(gw.chatTask('chat', baseReq, { timeoutMs: 20 }))).rejects.toBeInstanceOf(
      TimeoutError,
    );
  });

  it('respects a default timeout set on the gateway', async () => {
    const gw = new Gateway({
      providers: [new MockProvider({ id: 'slow', script: ['a', 'b'], delayMs: 50 })],
      tasks: { chat: { provider: 'slow', model: 'm' } },
      defaultTimeoutMs: 15,
    });
    await expect(drain(gw.chatTask('chat', baseReq))).rejects.toBeInstanceOf(TimeoutError);
  });

  it('does not fire when the provider is fast enough', async () => {
    const gw = new Gateway({
      providers: [new MockProvider({ id: 'fast', script: ['ok'] })],
      tasks: { chat: { provider: 'fast', model: 'm' } },
    });
    const r = await collect(gw.chatTask('chat', baseReq, { timeoutMs: 1000 }));
    expect(r.text).toBe('ok');
  });
});

describe('Gateway cancellation via AbortSignal', () => {
  it('stops streaming and throws CancelledError when aborted mid-stream', async () => {
    const gw = new Gateway({
      providers: [new MockProvider({ id: 'slow', script: ['a', 'b', 'c', 'd'], delayMs: 30 })],
      tasks: { chat: { provider: 'slow', model: 'm' } },
    });
    const ac = new AbortController();
    const received: string[] = [];
    const run = (async () => {
      for await (const chunk of gw.chatTask('chat', baseReq, { signal: ac.signal })) {
        received.push(chunk.delta);
        if (received.length === 1) ac.abort();
      }
    })();
    await expect(run).rejects.toBeInstanceOf(CancelledError);
    expect(received.length).toBeLessThan(4);
  });

  it('throws immediately if the signal is already aborted', async () => {
    const gw = new Gateway({
      providers: [new MockProvider({ id: 'm', script: ['a'] })],
      tasks: { chat: { provider: 'm', model: 'm' } },
    });
    const ac = new AbortController();
    ac.abort();
    await expect(drain(gw.chatTask('chat', baseReq, { signal: ac.signal }))).rejects.toBeInstanceOf(
      CancelledError,
    );
  });

  it('cancellation does NOT trigger fallback', async () => {
    const second = new MockProvider({ id: 'second', script: ['fallback'] });
    const gw = new Gateway({
      providers: [new MockProvider({ id: 'first', script: ['a', 'b', 'c'], delayMs: 30 }), second],
      tasks: { chat: { provider: 'first', model: 'm', fallbacks: [{ provider: 'second', model: 'm' }] } },
    });
    const ac = new AbortController();
    const run = (async () => {
      for await (const _ of gw.chatTask('chat', baseReq, { signal: ac.signal })) {
        ac.abort();
      }
    })();
    await expect(run).rejects.toBeInstanceOf(CancelledError);
    expect(second.received).toHaveLength(0);
  });
});

describe('Gateway automatic fallback', () => {
  it('falls back to the next provider when the first throws before any output', async () => {
    const first = new MockProvider({ id: 'first', throwError: new Error('boom: first down') });
    const second = new MockProvider({ id: 'second', script: ['served by ', 'second'] });
    const gw = new Gateway({
      providers: [first, second],
      tasks: { chat: { provider: 'first', model: 'm1', fallbacks: [{ provider: 'second', model: 'm2' }] } },
    });
    const r = await collect(gw.chatTask('chat', baseReq));
    expect(r.text).toBe('served by second');
    expect(second.received[0]?.model).toBe('m2');
  });

  it('uses the global fallbackOrder when no explicit fallbacks are set', async () => {
    const first = new MockProvider({ id: 'first', throwError: new Error('down') });
    const backup = new MockProvider({ id: 'backup', script: ['backup ok'] });
    const gw = new Gateway({
      providers: [first, backup],
      tasks: { chat: { provider: 'first', model: 'shared-model' } },
      fallbackOrder: ['backup'],
    });
    const r = await collect(gw.chatTask('chat', baseReq));
    expect(r.text).toBe('backup ok');
    expect(backup.received[0]?.model).toBe('shared-model');
  });

  it('does NOT fall back once output has started (mid-stream failure re-throws)', async () => {
    const first = new MockProvider({ id: 'first', script: ['partial'], throwAfter: 1 });
    const second = new MockProvider({ id: 'second', script: ['should not run'] });
    const gw = new Gateway({
      providers: [first, second],
      tasks: { chat: { provider: 'first', model: 'm', fallbacks: [{ provider: 'second', model: 'm' }] } },
    });
    const received: string[] = [];
    const run = (async () => {
      for await (const c of gw.chatTask('chat', baseReq)) received.push(c.delta);
    })();
    await expect(run).rejects.toThrow(/mid-stream/);
    expect(received).toEqual(['partial']);
    expect(second.received).toHaveLength(0);
  });

  it('throws NoProviderError when every candidate fails', async () => {
    const gw = new Gateway({
      providers: [
        new MockProvider({ id: 'a', throwError: new Error('a down') }),
        new MockProvider({ id: 'b', throwError: new Error('b down') }),
      ],
      tasks: { chat: { provider: 'a', model: 'm', fallbacks: [{ provider: 'b', model: 'm' }] } },
    });
    await expect(drain(gw.chatTask('chat', baseReq))).rejects.toBeInstanceOf(NoProviderError);
  });

  it('falls back on a pre-first-chunk timeout', async () => {
    const slow = new MockProvider({ id: 'slow', script: ['x'], delayMs: 100 });
    const fast = new MockProvider({ id: 'fast', script: ['fast win'] });
    const gw = new Gateway({
      providers: [slow, fast],
      tasks: { chat: { provider: 'slow', model: 'm', fallbacks: [{ provider: 'fast', model: 'm' }] } },
    });
    const r = await collect(gw.chatTask('chat', baseReq, { timeoutMs: 25 }));
    expect(r.text).toBe('fast win');
  });
});

describe('Gateway embeddings + health', () => {
  it('routes embeddings and returns vectors', async () => {
    const gw = new Gateway({
      providers: [new MockProvider({ id: 'emb' })],
      tasks: { embeddings: { provider: 'emb', model: 'embed-1' } },
    });
    const r = await gw.embedTask({ input: ['ab', 'cde'] });
    expect(r.embeddings).toHaveLength(2);
    expect(r.embeddings[0]?.[0]).toBe(2);
    expect(r.embeddings[1]?.[0]).toBe(3);
  });

  it('aggregates provider health', async () => {
    const gw = new Gateway({
      providers: [
        new MockProvider({ id: 'up', healthy: true }),
        new MockProvider({ id: 'down', healthy: false }),
      ],
    });
    const h = await gw.health();
    expect(h.up?.ok).toBe(true);
    expect(h.down?.ok).toBe(false);
  });
});

describe('Gateway errors', () => {
  it('throws for an unknown task route', async () => {
    const gw = new Gateway({ providers: [new MockProvider({ id: 'm' })] });
    await expect(drain(gw.chatTask('review', baseReq))).rejects.toBeInstanceOf(NoProviderError);
  });

  it('getProvider throws for an unknown id', () => {
    const gw = new Gateway();
    expect(() => gw.getProvider('nope')).toThrow(NoProviderError);
  });
});
