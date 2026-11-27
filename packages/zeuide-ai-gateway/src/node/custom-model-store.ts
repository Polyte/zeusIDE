/**
 * Node-only persistence for user-added custom OpenAI-compatible endpoints.
 *
 * ONLY the backend imports this subpath. It stores config (base URL, env var
 * NAME, verified model ids) under `~/.zeuide/custom-models.json`. It never
 * stores or returns an API key value.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  createCustomProvider,
  customSourceId,
  normalizeCustomId,
  type CustomModelConfig,
} from '../custom-models.js';
import type { UnifiedSource } from '../providers/unified.js';

/** Resolve (and create) the ZeuIDE state dir. */
export function customModelsDir(override?: string): string {
  const dir = override ?? path.join(os.homedir(), '.zeuide');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function storePath(dir: string): string {
  return path.join(dir, 'custom-models.json');
}

function load(file: string): CustomModelConfig[] {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(parsed) ? (parsed as CustomModelConfig[]) : [];
  } catch {
    return [];
  }
}

export class CustomModelStore {
  constructor(private readonly dir: string = customModelsDir()) { }

  list(): CustomModelConfig[] {
    return load(storePath(this.dir));
  }

  upsert(config: CustomModelConfig): CustomModelConfig[] {
    const normalized: CustomModelConfig = {
      ...config,
      id: normalizeCustomId(config.id),
      baseUrl: config.baseUrl.replace(/\/+$/, ''),
      models: [...new Set(config.models.filter(Boolean))],
      verifiedAt: config.verifiedAt ?? Date.now(),
    };
    const all = this.list().filter(c => c.id !== normalized.id);
    all.push(normalized);
    fs.writeFileSync(storePath(this.dir), JSON.stringify(all, null, 2));
    return all;
  }

  remove(id: string): CustomModelConfig[] {
    const all = this.list().filter(c => c.id !== normalizeCustomId(id));
    fs.writeFileSync(storePath(this.dir), JSON.stringify(all, null, 2));
    return all;
  }

  get(id: string): CustomModelConfig | undefined {
    const wanted = normalizeCustomId(id);
    return this.list().find(c => c.id === wanted);
  }

  /** Sources for `createUnified({ extraSources })`. */
  unifiedSources(): UnifiedSource[] {
    return this.list().map(config => ({
      id: customSourceId(config),
      provider: createCustomProvider(config),
    }));
  }
}

let shared: CustomModelStore | undefined;

/** The process-wide store used by Model Manager, chat, Agent Mode and tools. */
export function getCustomModelStore(): CustomModelStore {
  if (!shared) shared = new CustomModelStore();
  return shared;
}

/** Test-only: point at a temp dir and drop the cached instance. */
export function __resetCustomModelStoreForTests(dir?: string): CustomModelStore {
  shared = dir ? new CustomModelStore(dir) : undefined;
  return shared ?? new CustomModelStore();
}
