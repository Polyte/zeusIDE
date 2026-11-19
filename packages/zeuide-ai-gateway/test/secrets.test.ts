import { describe, it, expect } from 'vitest';
import {
  InMemorySecretStore,
  EnvSecretStore,
  secretKeyProvider,
  resolveKey,
} from '../src/index.js';

describe('InMemorySecretStore', () => {
  it('sets, gets and deletes', async () => {
    const s = new InMemorySecretStore();
    expect(await s.get('openrouter')).toBeUndefined();
    await s.set('openrouter', 'sk-test-123');
    expect(await s.get('openrouter')).toBe('sk-test-123');
    await s.delete('openrouter');
    expect(await s.get('openrouter')).toBeUndefined();
  });

  it('accepts initial values', async () => {
    const s = new InMemorySecretStore({ groq: 'gk-1' });
    expect(await s.get('groq')).toBe('gk-1');
  });
});

describe('EnvSecretStore', () => {
  it('reads from an injected env with normalization', async () => {
    const env = { ZEUIDE_GITHUB_MODELS: 'ghp-xyz' };
    const s = new EnvSecretStore({ prefix: 'ZEUIDE_', env });
    expect(await s.get('github-models')).toBe('ghp-xyz');
    expect(await s.get('missing')).toBeUndefined();
  });

  it('set/delete mutate the injected env only', async () => {
    const env: Record<string, string | undefined> = {};
    const s = new EnvSecretStore({ prefix: 'P_', env });
    await s.set('groq', 'gk');
    expect(env.P_GROQ).toBe('gk');
    await s.delete('groq');
    expect(env.P_GROQ).toBeUndefined();
  });
});

describe('secretKeyProvider / resolveKey', () => {
  it('produces a lazy resolver usable as a KeyProvider', async () => {
    const s = new InMemorySecretStore({ openrouter: 'sk-abc' });
    const provider = secretKeyProvider(s, 'openrouter');
    expect(await resolveKey(provider)).toBe('sk-abc');
    expect(await resolveKey('literal')).toBe('literal');
    expect(await resolveKey(undefined)).toBeUndefined();
  });
});
