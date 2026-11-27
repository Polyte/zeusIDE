import { describe, it, expect } from 'vitest';
import {
  UnifiedProvider,
  MockProvider,
  collect,
  type LLMProvider,
  type UnifiedSource,
} from '../src/index.js';

function source(id: string, models: string[]): UnifiedSource {
  const provider: LLMProvider = new MockProvider({
    id,
    models: models.map((m) => ({ id: m })),
    script: [`[${id}] `, 'ok'],
  });
  return { id, provider };
}

describe('UnifiedProvider', () => {
  const sources = [
    source('ollama', ['qwen2.5:0.5b']),
    source('opencode', ['big-pickle']),
    source('venice', ['deepseek-v4-1-flash-uncensored']),
  ];

  it('lists namespaced model ids from every source', async () => {
    const provider = new UnifiedProvider(sources);
    const models = await provider.listModels();
    expect(models.map((m) => m.id)).toEqual([
      'ollama/qwen2.5:0.5b',
      'opencode/big-pickle',
      'venice/deepseek-v4-1-flash-uncensored',
    ]);
  });

  it('routes chat to the source named in the model id', async () => {
    const provider = new UnifiedProvider(sources);
    const out = await collect(provider.chat({
      model: 'opencode/big-pickle',
      messages: [{ role: 'user', content: 'hi' }],
    }));
    expect(out.text).toContain('[opencode] ok');
  });

  it('falls back to the first source for an unprefixed model id', async () => {
    const provider = new UnifiedProvider(sources);
    const out = await collect(provider.chat({
      model: 'qwen2.5:0.5b',
      messages: [{ role: 'user', content: 'hi' }],
    }));
    expect(out.text).toContain('[ollama] ok');
  });

  it('rejects an unknown source instead of silently using another provider', async () => {
    const provider = new UnifiedProvider(sources);
    await expect(collect(provider.chat({
      model: 'bogus/some-model',
      messages: [{ role: 'user', content: 'hi' }],
    }))).rejects.toThrow('unknown model source "bogus"');
  });

  it('reports health from all sources', async () => {
    const provider = new UnifiedProvider(sources);
    const health = await provider.health();
    expect(health.ok).toBe(true);
    expect(health.models).toBe(3);
  });
});
