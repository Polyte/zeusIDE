import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  InMemoryAvailabilityStore,
  ModelAvailability,
  __resetModelAvailabilityForTests,
} from '../src/index.js';
import { DiskAvailabilityStore } from '../src/node/index.js';

describe('model availability registry', () => {
  it('hides only explicitly failed models, and revives them on success', () => {
    const store = new InMemoryAvailabilityStore();
    expect(store.isModelUsable('ollama', 'qwen2.5:0.5b')).toBe(true);
    store.markModel({ providerId: 'ollama', modelId: 'broken:latest', ok: false, reason: 'HTTP 500' });
    expect(store.isModelUsable('ollama', 'broken:latest')).toBe(false);
    store.markModel({ providerId: 'ollama', modelId: 'broken:latest', ok: true });
    expect(store.isModelUsable('ollama', 'broken:latest')).toBe(true);
  });

  it('hides a failed provider and every namespaced unified model from it', () => {
    const availability = new ModelAvailability();
    availability.markProvider({ providerId: 'nvidia', ok: false, reason: 'no key' });
    expect(availability.isProviderUsable('nvidia')).toBe(false);
    expect(availability.isModelUsable('unified', 'nvidia/mistralai/mistral-large-latest')).toBe(false);
    expect(availability.isModelUsable('unified', 'ollama/qwen2.5:0.5b')).toBe(true);

    const filtered = availability.filterModels('unified', [
      { id: 'ollama/qwen2.5:0.5b' },
      { id: 'nvidia/mistralai/mistral-large-latest' },
    ]);
    expect(filtered.map(m => m.id)).toEqual(['ollama/qwen2.5:0.5b']);
  });

  it('hides a namespaced model when its source provider recorded the failure', () => {
    const availability = new ModelAvailability();
    availability.markModel({
      providerId: 'ollama',
      modelId: 'nomic-embed-text:latest',
      ok: false,
      reason: 'does not support chat',
    });
    expect(availability.isModelUsable('unified', 'ollama/nomic-embed-text:latest')).toBe(false);
    expect(availability.isModelUsable('unified', 'ollama/qwen2.5:0.5b')).toBe(true);
  });

  it('clears unified records when a source key changes', () => {
    const availability = new ModelAvailability();
    availability.markModel({ providerId: 'unified', modelId: 'nvidia/mistral-large', ok: false });
    availability.clearProvider('nvidia');
    expect(availability.isModelUsable('unified', 'nvidia/mistral-large')).toBe(true);
  });
});

describe('DiskAvailabilityStore', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zeuide-avail-'));
    __resetModelAvailabilityForTests();
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('persists failures and clears them on a successful retry', () => {
    const a = new DiskAvailabilityStore(dir);
    a.markModel({ providerId: 'unified', modelId: 'venice/deepseek', ok: false, reason: 'HTTP 402' });
    a.markProvider({ providerId: 'opencode', ok: false, reason: '429 free limit' });

    const b = new DiskAvailabilityStore(dir);
    expect(b.isModelUsable('unified', 'venice/deepseek')).toBe(false);
    expect(b.isProviderUsable('opencode')).toBe(false);

    b.markModel({ providerId: 'unified', modelId: 'venice/deepseek', ok: true });
    b.markProvider({ providerId: 'opencode', ok: true });
    expect(new DiskAvailabilityStore(dir).listModelRecords()).toEqual([]);
    expect(new DiskAvailabilityStore(dir).listProviderRecords()).toEqual([]);
  });

  it('tolerates a corrupt availability.json', () => {
    fs.writeFileSync(path.join(dir, 'availability.json'), '{not json');
    expect(new DiskAvailabilityStore(dir).listModelRecords()).toEqual([]);
  });
});
