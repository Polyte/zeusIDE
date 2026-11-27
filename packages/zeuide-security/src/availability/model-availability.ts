/**
 * Runtime "does this endpoint/model actually work?" registry.
 *
 * Health endpoints only prove that a server answered `/v1/models`; they do NOT
 * prove that a chat request succeeds (Venice returns 402 without a key, OpenCode
 * returns 429 on the free tier, and a model can exist but fail to dispatch).
 * This registry records the result of REAL dispatches (the Model Manager's Ping
 * button and chat/agent failures) so broken endpoints/models can be removed from
 * every model list instead of being offered to the user.
 *
 * Framework-agnostic: no `fs`, no Theia, no DOM. The Node-only subpath supplies
 * a disk-backed store; this core only holds the process-wide instance.
 */

export interface ModelAvailabilityRecord {
  providerId: string;
  modelId: string;
  ok: boolean;
  reason?: string;
  checkedAt: number;
}

export interface ProviderAvailabilityRecord {
  providerId: string;
  ok: boolean;
  reason?: string;
  checkedAt: number;
}

export interface AvailabilityStore {
  listModelRecords(): ModelAvailabilityRecord[];
  listProviderRecords(): ProviderAvailabilityRecord[];
  /** Unknown models are usable; only an explicit recorded failure hides one. */
  isModelUsable(providerId: string, modelId: string): boolean;
  /** Unknown providers are usable; only an explicit recorded failure hides one. */
  isProviderUsable(providerId: string): boolean;
  markModel(record: Omit<ModelAvailabilityRecord, 'checkedAt'> & { checkedAt?: number }): void;
  markProvider(record: Omit<ProviderAvailabilityRecord, 'checkedAt'> & { checkedAt?: number }): void;
  /** Forget a provider and every model recorded under it. */
  clearProvider(providerId: string): void;
  /** Forget all recorded failures (used by the Model Manager "Reset hidden" action). */
  clearAll(): void;
}

/** Env var names that can configure a cloud provider key. The first is the
 * ZeuIDE secret-store name; the rest are provider-native aliases accepted by
 * the gateway factories. */
export const PROVIDER_KEY_ENV_VARS: Readonly<Record<string, readonly string[]>> = {
  gemini: ['ZEUIDE_GEMINI', 'GEMINI_API_KEY'],
  groq: ['ZEUIDE_GROQ', 'GROQ_API_KEY'],
  openrouter: ['ZEUIDE_OPENROUTER', 'OPENROUTER_API_KEY'],
  venice: ['ZEUIDE_VENICE', 'ZEUIDE_VENICE_API_KEY', 'VENICE_API_KEY'],
  opencode: ['ZEUIDE_OPENCODE', 'OPENCODE_API_KEY'],
  nvidia: ['ZEUIDE_NVIDIA', 'NVIDIA_API_KEY', 'NVAPI_KEY'],
};

/** True when any env var for `providerId` carries a non-empty key. */
export function hasProviderKey(
  providerId: string,
  env: Record<string, string | undefined>,
): boolean {
  return (PROVIDER_KEY_ENV_VARS[providerId] ?? [`ZEUIDE_${providerId.toUpperCase()}`])
    .some(name => Boolean(env[name]));
}

const modelKey = (providerId: string, modelId: string): string => `${providerId}::${modelId}`;

export class InMemoryAvailabilityStore implements AvailabilityStore {
  protected readonly models = new Map<string, ModelAvailabilityRecord>();
  protected readonly providers = new Map<string, ProviderAvailabilityRecord>();

  constructor(opts: {
    models?: ModelAvailabilityRecord[];
    providers?: ProviderAvailabilityRecord[];
  } = {}) {
    for (const r of opts.models ?? []) {
      if (!r.ok) this.models.set(modelKey(r.providerId, r.modelId), r);
    }
    for (const r of opts.providers ?? []) {
      if (!r.ok) this.providers.set(r.providerId, r);
    }
  }

  listModelRecords(): ModelAvailabilityRecord[] {
    return [...this.models.values()];
  }

  listProviderRecords(): ProviderAvailabilityRecord[] {
    return [...this.providers.values()];
  }

  isModelUsable(providerId: string, modelId: string): boolean {
    return !this.models.has(modelKey(providerId, modelId));
  }

  isProviderUsable(providerId: string): boolean {
    return !this.providers.has(providerId);
  }

  markModel(record: Omit<ModelAvailabilityRecord, 'checkedAt'> & { checkedAt?: number }): void {
    const key = modelKey(record.providerId, record.modelId);
    if (record.ok) {
      this.models.delete(key);
    } else {
      this.models.set(key, { ...record, checkedAt: record.checkedAt ?? Date.now() });
    }
  }

  markProvider(record: Omit<ProviderAvailabilityRecord, 'checkedAt'> & { checkedAt?: number }): void {
    if (record.ok) {
      this.providers.delete(record.providerId);
    } else {
      this.providers.set(record.providerId, { ...record, checkedAt: record.checkedAt ?? Date.now() });
    }
  }

  clearProvider(providerId: string): void {
    this.providers.delete(providerId);
    for (const [key, rec] of this.models) {
      if (rec.providerId === providerId) this.models.delete(key);
    }
  }

  clearAll(): void {
    this.models.clear();
    this.providers.clear();
  }
}

/** Process-wide facade so Model Manager, chat and Agent Mode share one view. */
export class ModelAvailability {
  protected store: AvailabilityStore = new InMemoryAvailabilityStore();
  private persistent = false;

  configurePersistence(store: AvailabilityStore): void {
    if (this.persistent) return;
    // Migrate failures recorded before persistence was attached.
    for (const r of this.store.listModelRecords()) {
      store.markModel(r);
    }
    for (const r of this.store.listProviderRecords()) {
      store.markProvider(r);
    }
    this.store = store;
    this.persistent = true;
  }

  listModelRecords(): ModelAvailabilityRecord[] {
    return this.store.listModelRecords();
  }

  listProviderRecords(): ProviderAvailabilityRecord[] {
    return this.store.listProviderRecords();
  }

  /**
   * Usable only when the provider itself is not known-broken and, for the
   * virtual `unified` catalog, the model's source prefix is usable too.
   */
  isModelUsable(providerId: string, modelId: string): boolean {
    if (!this.store.isProviderUsable(providerId)) return false;
    if (providerId === 'unified') {
      const slash = modelId.indexOf('/');
      if (slash > 0) {
        const source = modelId.slice(0, slash);
        if (!this.store.isProviderUsable(source)) return false;
        // A failure recorded by the source provider (e.g. an Ollama ping of
        // `qwen2.5:0.5b`) must also hide `ollama/qwen2.5:0.5b` in the catalog.
        if (!this.store.isModelUsable(source, modelId.slice(slash + 1))) return false;
      }
    }
    return this.store.isModelUsable(providerId, modelId);
  }

  isProviderUsable(providerId: string): boolean {
    return this.store.isProviderUsable(providerId);
  }

  markModel(record: Omit<ModelAvailabilityRecord, 'checkedAt'> & { checkedAt?: number }): void {
    this.store.markModel(record);
  }

  markProvider(record: Omit<ProviderAvailabilityRecord, 'checkedAt'> & { checkedAt?: number }): void {
    this.store.markProvider(record);
  }

  clearProvider(providerId: string): void {
    this.store.clearProvider(providerId);
    // A key change can revive namespaced entries in the unified catalog too.
    if (providerId !== 'unified') {
      this.store.clearProvider('unified');
    }
  }

  clearAll(): void {
    this.store.clearAll();
  }

  /** Drop models that have a recorded failure (or a failed source). */
  filterModels<T extends { id: string }>(providerId: string, models: T[]): T[] {
    return models.filter(m => this.isModelUsable(providerId, m.id));
  }

  /** Test-only: forget the cached instance. */
  reset(): void {
    this.store = new InMemoryAvailabilityStore();
    this.persistent = false;
  }
}

let shared: ModelAvailability | undefined;

/** The single process-wide availability registry. */
export function getModelAvailability(): ModelAvailability {
  if (!shared) shared = new ModelAvailability();
  return shared;
}

/** Test-only: drop the cached registry. */
export function __resetModelAvailabilityForTests(): void {
  shared = undefined;
}
