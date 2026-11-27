import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  createCustomProvider,
  customSourceId,
  normalizeCustomId,
  type FetchLike,
} from '../src/index.js';
import { CustomModelStore } from '../src/node/index.js';

describe('custom OpenAI-compatible endpoints', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zeuide-custom-')); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('normalizes ids and uses the named env var as a Bearer key', async () => {
    expect(normalizeCustomId('My Local LLM!')).toBe('my-local-llm');
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: input.toString(), init });
      return new Response(JSON.stringify({ data: [] }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    }) as FetchLike;

    const provider = createCustomProvider({
      id: 'my-local-llm',
      label: 'My Local LLM',
      baseUrl: 'http://localhost:9999/v1/',
      keyEnv: 'MY_SECRET_KEY',
      models: ['test-model'],
      fetch,
    }, { MY_SECRET_KEY: 'sk-from-env' });

    expect(provider.id).toBe(customSourceId({ id: 'my-local-llm' }));
    await provider.listModels();
    expect(calls[0]!.url).toBe('http://localhost:9999/v1/models');
    expect(new Headers(calls[0]!.init?.headers).get('authorization')).toBe('Bearer sk-from-env');
  });

  it('lists verified models even when the endpoint has no /models route', async () => {
    const fetch = (async (input: RequestInfo | URL) => {
      if (input.toString().endsWith('/models')) {
        return new Response('not found', { status: 404 });
      }
      return new Response(JSON.stringify({ data: [] }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    }) as FetchLike;

    const provider = createCustomProvider({
      id: 'no-models-route',
      label: 'No Models Route',
      baseUrl: 'http://localhost:9998/v1',
      models: ['verified-model', 'another-verified-model'],
      fetch,
    });

    expect((await provider.listModels()).map(m => m.id)).toEqual([
      'verified-model', 'another-verified-model',
    ]);
    // health() relies on listModels(); it must not mark a working endpoint down.
    expect((await provider.health()).ok).toBe(true);
  });

  it('persists verified models and never writes the key value', () => {
    const store = new CustomModelStore(dir);
    store.upsert({
      id: 'Acme API',
      label: 'Acme',
      baseUrl: 'https://acme.example/v1',
      keyEnv: 'ACME_KEY',
      models: ['acme-large', 'acme-large'],
    });
    const raw = fs.readFileSync(path.join(dir, 'custom-models.json'), 'utf8');
    expect(raw).toContain('ACME_KEY');
    expect(raw).not.toContain('sk-');
    expect(store.list()[0]!.models).toEqual(['acme-large']);
    expect(store.unifiedSources().map(s => s.id)).toEqual(['custom-acme-api']);

    store.remove('acme-api');
    expect(store.list()).toEqual([]);
  });
});
