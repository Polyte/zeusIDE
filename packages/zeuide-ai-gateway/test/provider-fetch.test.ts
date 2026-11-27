import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  OpenAICompatibleProvider,
  OllamaProvider,
  collect,
  type FetchLike,
} from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string): string => readFileSync(join(here, 'fixtures', name), 'utf8');

interface Captured {
  url: string;
  init?: RequestInit;
}

function recordingFetch(handler: (url: string, init?: RequestInit) => Response): {
  fetch: FetchLike;
  calls: Captured[];
} {
  const calls: Captured[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    calls.push({ url, init });
    return handler(url, init);
  }) as FetchLike;
  return { fetch: fetchImpl, calls };
}

describe('OpenAICompatibleProvider over an injected fetch', () => {
  it('lists models, sends auth, streams and parses SSE', async () => {
    const { fetch, calls } = recordingFetch((url) => {
      if (url.endsWith('/models')) {
        return new Response(JSON.stringify({ data: [{ id: 'gpt-oss-20b' }, { id: 'qwen2.5' }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/chat/completions')) {
        return new Response(fixture('openai-sse.txt'), {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        });
      }
      return new Response('not found', { status: 404 });
    });

    const provider = new OpenAICompatibleProvider({
      id: 'lmstudio',
      baseURL: 'http://localhost:1234/v1',
      apiKey: 'sk-secret',
      fetch,
    });

    const models = await provider.listModels();
    expect(models.map((m) => m.id)).toEqual(['gpt-oss-20b', 'qwen2.5']);

    const result = await collect(
      provider.chat({ model: 'gpt-oss-20b', messages: [{ role: 'user', content: 'hi' }], temperature: 0.2 }),
    );
    expect(result.text).toBe('Hello, world');
    expect(result.usage?.totalTokens).toBe(14);

    // Auth header sent, body shaped correctly.
    const chatCall = calls.find((c) => c.url.endsWith('/chat/completions'))!;
    const headers = new Headers(chatCall.init?.headers);
    expect(headers.get('authorization')).toBe('Bearer sk-secret');
    const body = JSON.parse(String(chatCall.init?.body));
    expect(body).toMatchObject({ model: 'gpt-oss-20b', stream: true, temperature: 0.2 });
  });

  it('surfaces a ProviderHttpError on non-2xx', async () => {
    const { fetch } = recordingFetch(() => new Response('nope', { status: 500 }));
    const provider = new OpenAICompatibleProvider({ id: 'x', baseURL: 'http://h/v1', fetch });
    await expect(provider.listModels()).rejects.toMatchObject({ status: 500, providerId: 'x' });
  });

  it('includes the provider error body in the message (e.g. Venice 402)', async () => {
    const { fetch } = recordingFetch(() =>
      new Response('{"error":"Authentication required"}', { status: 402 }),
    );
    const provider = new OpenAICompatibleProvider({ id: 'venice', baseURL: 'http://h/v1', fetch });
    await expect(provider.listModels()).rejects.toThrow(
      'provider "venice" responded with HTTP 402: {"error":"Authentication required"}',
    );
  });
});

describe('OllamaProvider over an injected fetch', () => {
  it('lists tags and streams NDJSON chat', async () => {
    const { fetch, calls } = recordingFetch((url) => {
      if (url.endsWith('/api/tags')) {
        return new Response(JSON.stringify({ models: [{ name: 'llama3.1' }] }), { status: 200 });
      }
      if (url.endsWith('/api/chat')) {
        return new Response(fixture('ollama-ndjson.txt'), { status: 200 });
      }
      return new Response('nf', { status: 404 });
    });

    const provider = new OllamaProvider({ fetch });
    const models = await provider.listModels();
    expect(models.map((m) => m.id)).toEqual(['llama3.1']);

    const result = await collect(
      provider.chat({ model: 'llama3.1', messages: [{ role: 'user', content: 'hi' }], maxTokens: 64 }),
    );
    expect(result.text).toBe('Hello, world');
    expect(result.usage?.totalTokens).toBe(12);

    const chatCall = calls.find((c) => c.url.endsWith('/api/chat'))!;
    const body = JSON.parse(String(chatCall.init?.body));
    expect(body).toMatchObject({ model: 'llama3.1', stream: true, options: { num_predict: 64 } });
  });

  it('embeds by issuing one call per input', async () => {
    let n = 0;
    const { fetch } = recordingFetch(() => {
      n += 1;
      return new Response(JSON.stringify({ embedding: [n, n, n] }), { status: 200 });
    });
    const provider = new OllamaProvider({ fetch });
    const res = await provider.embed({ model: 'nomic-embed-text', input: ['a', 'b'] });
    expect(res.embeddings).toEqual([
      [1, 1, 1],
      [2, 2, 2],
    ]);
  });
});
