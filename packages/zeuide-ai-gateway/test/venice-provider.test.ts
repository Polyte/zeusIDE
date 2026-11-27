import { describe, it, expect } from 'vitest';
import {
  VeniceProvider,
  createVenice,
  createVeniceFromEnv,
  veniceEventsToChunks,
  OpenAICompatibleProvider,
  DEFAULT_BASES,
  VENICE_DEFAULT_BASE,
  VENICE_DEFAULT_MODEL,
  collect,
  type FetchLike,
} from '../src/index.js';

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

function newProvider(fetch: FetchLike): VeniceProvider {
  return new VeniceProvider({ fetch });
}

describe('veniceEventsToChunks', () => {
  it('maps response.output_text.delta payloads to deltas, skips empties', async () => {
    const events: unknown[] = [
      { delta: 'The' },
      { delta: '' },
      { delta: ' user says hi' },
    ];
    const chunks: string[] = [];
    for await (const c of veniceEventsToChunks(events)) {
      chunks.push(c.delta);
    }
    expect(chunks).toEqual(['The', ' user says hi']);
  });
});

describe('VeniceProvider over an injected fetch', () => {
  it('lists the default model (no models endpoint was observed in the capture)', async () => {
    const provider = newProvider(recordingFetch(() => new Response('{}', { status: 200 })).fetch);
    expect((await provider.listModels()).map(m => m.id)).toEqual([VENICE_DEFAULT_MODEL]);
  });

  it('sends chat to the observed endpoint with the Responses-style body', async () => {
    const { fetch, calls } = recordingFetch(
      () => new Response('event: response.output_text.delta\ndata: {"delta":"Hi"}\n\n', { status: 200 }),
    );
    const provider = newProvider(fetch);
    const out = await collect(provider.chat({ model: VENICE_DEFAULT_MODEL, messages: [{ role: 'user', content: 'hi' }] }));
    expect(out.text).toBe('Hi');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(
      `${VENICE_DEFAULT_BASE}/api/inference/chat/agents/venice?agentModelId=${VENICE_DEFAULT_MODEL}&allowPaidImages=true&paidImagesMode=allow`,
    );
    const body = JSON.parse(String(calls[0]?.init?.body)) as {
      input: { messages: Array<{ type: string; role: string; content: Array<{ type: string; text: string }> }> };
    };
    expect(body.input.messages[0]!.type).toBe('message');
    expect(body.input.messages[0]!.content[0]!.type).toBe('output_text');
  });

  it('uses the request model id over the default', async () => {
    const { fetch, calls } = recordingFetch(() => new Response('', { status: 200 }));
    const provider = newProvider(fetch);
    await collect(provider.chat({ model: 'custom-model', messages: [{ role: 'user', content: 'hi' }] }));
    expect(calls[0]!.url).toContain('agentModelId=custom-model');
  });

  it('sends extraHeaders (client attestation) with the chat request', async () => {
    const { fetch, calls } = recordingFetch(() => new Response('', { status: 200 }));
    const provider = new VeniceProvider({
      fetch,
      extraHeaders: { 'x-venice-client-attestation': 'abc', 'x-venice-distinct-id': 'u-1' },
    });
    await collect(provider.chat({ model: VENICE_DEFAULT_MODEL, messages: [{ role: 'user', content: 'hi' }] }));
    const headers = new Headers(calls[0]?.init?.headers);
    expect(headers.get('x-venice-client-attestation')).toBe('abc');
    expect(headers.get('x-venice-distinct-id')).toBe('u-1');
  });

  it('health: GET /api/user/session, ok=false when the probe fails', async () => {
    const okFetch = recordingFetch(() => new Response('{}', { status: 200 }));
    expect((await newProvider(okFetch.fetch).health()).ok).toBe(true);
    const badFetch = recordingFetch(() => new Response('nf', { status: 404 }));
    expect((await newProvider(badFetch.fetch).health()).ok).toBe(false);
  });
});

describe('createVenice factory', () => {
  it('builds a VeniceProvider over the default base', () => {
    const provider = createVenice();
    expect(provider).toBeInstanceOf(VeniceProvider);
    expect(provider.chatPath()).toBe(
      `/api/inference/chat/agents/venice?agentModelId=${VENICE_DEFAULT_MODEL}&allowPaidImages=true&paidImagesMode=allow`,
    );
  });
});

describe('createVeniceFromEnv factory (official OpenAI-compatible API)', () => {
  it('uses the official API base and sends the env API key as a Bearer token', async () => {
    const { fetch, calls } = recordingFetch(() => new Response('', { status: 200 }));
    const provider = createVeniceFromEnv(
      { fetch },
      { ZEUIDE_VENICE_API_KEY: 'env-key' },
    );
    expect(provider).toBeInstanceOf(OpenAICompatibleProvider);
    expect(DEFAULT_BASES.venice).toBe('https://api.venice.ai/api/v1');
    await collect(provider.chat({ messages: [{ role: 'user', content: 'hi' }] }));
    expect(calls[0]!.url).toBe('https://api.venice.ai/api/v1/chat/completions');
    expect(new Headers(calls[0]!.init?.headers).get('authorization')).toBe('Bearer env-key');
  });

  it('prefers an explicit apiKey/baseURL over env values', async () => {
    const { fetch, calls } = recordingFetch(() => new Response('', { status: 200 }));
    const provider = createVeniceFromEnv(
      { fetch, apiKey: 'explicit-key', baseURL: 'https://example.test/v1' },
      {
        ZEUIDE_VENICE_API_KEY: 'env-key',
        ZEUIDE_VENICE_BASE_URL: 'https://env.test/v1',
      },
    );
    await collect(provider.chat({ messages: [{ role: 'user', content: 'hi' }] }));
    expect(calls[0]!.url).toBe('https://example.test/v1/chat/completions');
    expect(new Headers(calls[0]!.init?.headers).get('authorization')).toBe('Bearer explicit-key');
  });

  it('accepts ZEUIDE_VENICE (the EnvSecretStore name for the venice key)', async () => {
    const { fetch, calls } = recordingFetch(() => new Response('', { status: 200 }));
    const provider = createVeniceFromEnv({ fetch }, { ZEUIDE_VENICE: 'store-key' });
    await collect(provider.chat({ messages: [{ role: 'user', content: 'hi' }] }));
    expect(new Headers(calls[0]!.init?.headers).get('authorization')).toBe('Bearer store-key');
  });

  it('falls back to VENICE_API_KEY and ZEUIDE_VENICE_BASE_URL', async () => {
    const { fetch, calls } = recordingFetch(() => new Response('', { status: 200 }));
    const provider = createVeniceFromEnv(
      { fetch },
      {
        VENICE_API_KEY: 'fallback-key',
        ZEUIDE_VENICE_BASE_URL: 'https://env.test/v1',
      },
    );
    await collect(provider.chat({ messages: [{ role: 'user', content: 'hi' }] }));
    expect(calls[0]!.url).toBe('https://env.test/v1/chat/completions');
    expect(new Headers(calls[0]!.init?.headers).get('authorization')).toBe('Bearer fallback-key');
  });
});
