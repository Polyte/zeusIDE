import { describe, it, expect } from 'vitest';
import { createNvidia, createUnified, collect, type FetchLike } from '../src/index.js';

function recordingFetch(handler: (url: string, init?: RequestInit) => Response): {
  fetch: FetchLike;
  calls: Array<{ url: string; init?: RequestInit }>;
} {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    calls.push({ url, init });
    return handler(url, init);
  }) as FetchLike;
  return { fetch, calls };
}

describe('NVIDIA AI Endpoints provider', () => {
  it('uses the NVIDIA base URL, Bearer key and exposes Mistral models', async () => {
    const { fetch, calls } = recordingFetch((url) => {
      if (url.endsWith('/models')) {
        return new Response(JSON.stringify({
          data: [
            { id: 'mistralai/mistral-large-latest' },
            { id: 'minimaxai/minimax-m3.1-flash' },
          ],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('not found', { status: 404 });
    });

    const provider = createNvidia({ apiKey: 'nvapi-test-key', fetch }, {});
    expect(provider.id).toBe('nvidia');
    const models = await provider.listModels();
    expect(models.map(m => m.id)).toContain('mistralai/mistral-large-latest');

    const url = calls[0]!.url;
    expect(url).toBe('https://integrate.api.nvidia.com/v1/models');
    const headers = new Headers(calls[0]!.init?.headers);
    expect(headers.get('authorization')).toBe('Bearer nvapi-test-key');
  });

  it('accepts keys from the standard NVIDIA env vars', async () => {
    const { fetch, calls } = recordingFetch(() =>
      new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } }),
    );
    const provider = createNvidia({ fetch }, { NVIDIA_API_KEY: 'nvapi-from-env' });
    await provider.listModels();
    expect(new Headers(calls[0]!.init?.headers).get('authorization')).toBe('Bearer nvapi-from-env');
  });

  it('includes NVIDIA in the unified catalog', async () => {
    const { fetch } = recordingFetch((url) => {
      if (url.includes('nvidia')) {
        return new Response(JSON.stringify({ data: [{ id: 'mistralai/mistral-large-latest' }] }), {
          status: 200, headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('opencode')) {
        return new Response(JSON.stringify({ data: [{ id: 'big-pickle' }] }), {
          status: 200, headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('venice')) {
        return new Response(JSON.stringify({ data: [{ id: 'venice-model' }] }), {
          status: 200, headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ models: [{ name: 'qwen2.5:0.5b' }] }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    });
    const provider = createUnified({ fetch }, {});
    const models = await provider.listModels();
    expect(models.map(m => m.id)).toContain('nvidia/mistralai/mistral-large-latest');
  });
});
