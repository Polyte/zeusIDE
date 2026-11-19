/**
 * Real Ollama integration test. GENUINELY SKIPPED unless an Ollama server is
 * reachable (health is probed at load time via `/api/tags`).
 *
 * Enable by running Ollama locally (or pointing OLLAMA_HOST at one):
 *   OLLAMA_HOST=http://localhost:11434 npm test
 *
 * Offline / CI: the describe block is skipped, so `npm test` stays green with no
 * network. When a server IS present it really streams a chat through it.
 */
import { describe, it, expect } from 'vitest';
import { OllamaProvider, Gateway, collect } from '../src/index.js';

const HOST = (process.env.OLLAMA_HOST ?? 'http://localhost:11434').replace(/\/+$/, '');

async function probe(): Promise<{ online: boolean; firstModel?: string }> {
  try {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 1500);
    const res = await fetch(`${HOST}/api/tags`, { signal: ac.signal });
    clearTimeout(t);
    if (!res.ok) return { online: false };
    const models = await new OllamaProvider({ baseURL: HOST }).listModels();
    return { online: true, firstModel: models[0]?.id };
  } catch {
    return { online: false };
  }
}

// Top-level await: decide skip vs run before the suite is registered.
const { online, firstModel } = await probe();

if (!online) {
  // eslint-disable-next-line no-console
  console.warn(`[integration] Ollama not reachable at ${HOST}; skipping live Ollama tests`);
}

describe.skipIf(!online)('Ollama integration (live)', () => {
  it('lists models', async () => {
    const provider = new OllamaProvider({ baseURL: HOST });
    const models = await provider.listModels();
    expect(Array.isArray(models)).toBe(true);
  });

  it.skipIf(!firstModel)('streams a real chat through the Gateway', async () => {
    const gw = new Gateway({
      providers: [new OllamaProvider({ baseURL: HOST })],
      tasks: { chat: { provider: 'ollama', model: firstModel! } },
      defaultTimeoutMs: 60000,
    });
    const result = await collect(
      gw.chatTask('chat', { messages: [{ role: 'user', content: 'Reply with the single word: pong' }] }),
    );
    expect(result.text.length).toBeGreaterThan(0);
    expect(result.finishReason).toBeDefined();
  });
});
