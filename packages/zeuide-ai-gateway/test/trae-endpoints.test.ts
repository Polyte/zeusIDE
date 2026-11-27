import { describe, it, expect } from 'vitest';
import {
  TRAE_ENDPOINTS,
  TraeEndpoints,
  TraeProvider,
  ProviderHttpError,
  createTrae,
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

function okFetch(body: unknown = { ok: true }): { fetch: FetchLike; calls: Captured[] } {
  return recordingFetch(() => new Response(JSON.stringify(body), { status: 200 }));
}

describe('TRAE endpoint registry', () => {
  it('lists the expected services', () => {
    expect(Object.keys(TRAE_ENDPOINTS).sort()).toEqual(['aha-completion', 'ai-agent', 'trae-gallery']);
  });

  it('defaults: aha-completion -> a0ai-api.byteintlapi.com, ai-agent -> aipa.bytedance.net', () => {
    expect(TRAE_ENDPOINTS['aha-completion'].regions.default).toContain(
      'https://a0ai-api.byteintlapi.com',
    );
    expect(TRAE_ENDPOINTS['ai-agent'].regions.default[0]).toBe('https://aipa.bytedance.net');
    expect(TRAE_ENDPOINTS['trae-gallery'].regions.default).toEqual(['https://api.trae.ai']);
  });
});

describe('TraeEndpoints over an injected fetch', () => {
  it('picks the sg host for region "sg" and falls back for unknown regions', () => {
    const { fetch } = okFetch();
    const sg = new TraeEndpoints({ region: 'sg', fetch });
    expect(sg.baseUrl('aha-completion')).toBe('https://bytegate-sg.byteintlapi.com');
    const unknown = new TraeEndpoints({ region: 'eu', fetch });
    expect(unknown.baseUrl('aha-completion')).toBe('https://libraweb-va.tiktok.com');
  });

  it('GET request hits host+path and returns parsed JSON', async () => {
    const { fetch, calls } = okFetch({ data: [{ id: 'm1' }] });
    const trae = new TraeEndpoints({ fetch });
    const out = await trae.request('ai-agent', '/models');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://aipa.bytedance.net/models');
    expect(out).toEqual({ data: [{ id: 'm1' }] });
  });

  it('POST sends the bearer token and the JSON body', async () => {
    const { fetch, calls } = okFetch({ ok: true });
    const trae = new TraeEndpoints({ apiKey: 'tok-123', fetch });
    await trae.request('trae-gallery', '/v1/x', { method: 'POST', body: { a: 1 } });
    const call = calls[0]!;
    expect(call.url).toBe('https://api.trae.ai/v1/x');
    expect(JSON.parse(String(call.init?.body))).toEqual({ a: 1 });
    expect(new Headers(call.init?.headers).get('authorization')).toBe('Bearer tok-123');
  });

  it('surfaces ProviderHttpError on non-2xx', async () => {
    const { fetch } = recordingFetch(() => new Response('boom', { status: 502 }));
    const trae = new TraeEndpoints({ fetch });
    const err = await trae.request('aha-completion', '/x').then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toMatchObject({ providerId: 'trae', status: 502 });
    expect(err).toBeInstanceOf(ProviderHttpError);
  });

  it('createTrae factory builds a working client', () => {
    const { fetch } = okFetch();
    const trae = createTrae({ fetch });
    expect(trae).toBeInstanceOf(TraeProvider);
    expect(trae.baseUrl()).toBe('https://a0ai-api.byteintlapi.com');
  });

  it('TraeProvider lists models best-effort (empty when the host has none)', async () => {
    const { fetch } = recordingFetch(() => new Response('{}', { status: 200 }));
    const provider = createTrae({ fetch });
    const models = await provider.listModels();
    expect(Array.isArray(models)).toBe(true);
  });
});
