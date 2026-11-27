import { describe, it, expect } from 'vitest';
import { ZeuserviceProvider, collect, type FetchLike } from '../src/index.js';

const BASE_URL = 'http://localhost:3000';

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

function newProvider(fetch: FetchLike): ZeuserviceProvider {
    return new ZeuserviceProvider({ baseURL: BASE_URL, fetch });
}

describe('ZeuserviceProvider over an injected fetch', () => {
    it('lists the tool model (static — the tool has no /models route)', async () => {
        const { fetch, calls } = recordingFetch(() => new Response('{}', { status: 200 }));
        const provider = newProvider(fetch);
        const models = await provider.listModels();
        expect(models.map((m) => m.id)).toEqual(['openai/gpt-oss-120b']);
        expect(calls).toHaveLength(0);
    });

    it('POSTs messages to /api/route.js and streams the plain-text answer', async () => {
        const { fetch, calls } = recordingFetch((url) => {
            if (url.endsWith('/api')) {
                return new Response('Hello from the tool', {
                    status: 200,
                    headers: { 'content-type': 'text/plain; charset=utf-8' },
                });
            }
            return new Response('nf', { status: 404 });
        });
        const provider = newProvider(fetch);
        const result = await collect(
            provider.chat({ model: 'openai/gpt-oss-120b', messages: [{ role: 'user', content: 'hi' }] }),
        );
        expect(result.text).toBe('Hello from the tool');

        expect(calls).toHaveLength(1);
        const call = calls[0]!;
        expect(call.url).toBe(`${BASE_URL}/api`);
        const body = JSON.parse(String(call.init?.body)) as Record<string, unknown>;
        expect(body.messages).toEqual([{ role: 'user', content: 'hi' }]);
        expect('web' in body).toBe(false);
        const headers = new Headers(call.init?.headers);
        expect(headers.get('referer')).toBe(`${BASE_URL}/`);
    });

    it('forwards the tool web flag via ChatRequest.extra', async () => {
        const { fetch, calls } = recordingFetch((url) => {
            if (url.endsWith('/api')) {
                return new Response('ok', { status: 200 });
            }
            return new Response('nf', { status: 404 });
        });
        const provider = newProvider(fetch);
        await collect(
            provider.chat({
                model: 'openai/gpt-oss-120b',
                messages: [{ role: 'user', content: 'hi' }],
                extra: { web: 'always' },
            }),
        );
        const body = JSON.parse(String(calls[0]?.init?.body)) as Record<string, unknown>;
        expect(body.web).toBe('always');
    });

    it('surfaces a ProviderHttpError on non-2xx', async () => {
        const { fetch } = recordingFetch(() => new Response('nope', { status: 503 }));
        const provider = newProvider(fetch);
        const err = await collect(provider.chat({ model: 'm', messages: [{ role: 'user', content: 'hi' }] })).then(
            () => undefined,
            (e: unknown) => e,
        );
        expect(err).toMatchObject({ providerId: 'zeuservice', status: 503 });
    });

    it('health: ok via GET /api/browse, not-ok when the app is down', async () => {
        const okFetch = recordingFetch((url) => {
            if (url.endsWith('/api/browse')) {
                return new Response(JSON.stringify({ ok: true, configured: false }), { status: 200 });
            }
            return new Response('nf', { status: 404 });
        });
        expect((await newProvider(okFetch.fetch).health()).ok).toBe(true);

        const badFetch = recordingFetch(() => new Response('nf', { status: 404 }));
        expect((await newProvider(badFetch.fetch).health()).ok).toBe(false);
    });
});
