/**
 * User-added OpenAI-compatible endpoints/models.
 *
 * This module is framework-agnostic: it only describes the config and builds a
 * gateway provider. The Node-only subpath (`@zeuide/ai-gateway/node`) owns the
 * on-disk store. API key VALUES are never stored here — the user supplies the
 * NAME of an environment variable that holds the key, and the backend reads it
 * at request time.
 */
import { OpenAICompatibleProvider } from './providers/openai-compatible.js';
import type { FetchLike } from './providers/http.js';
import type { ModelInfo } from './core/types.js';

export interface CustomModelConfig {
  /** Stable slug used as the unified namespace (`custom-<id>/<model>`). */
  id: string;
  /** Human label shown in the UI. */
  label: string;
  /** OpenAI-compatible base URL, including `/v1`. */
  baseUrl: string;
  /** NAME of the env var holding the API key (never the key itself). */
  keyEnv?: string;
  /** Header to place the key in. Default `Authorization` (sent as Bearer). */
  keyHeader?: string;
  /** Model ids that passed a real chat ping. */
  models: string[];
  /** When the endpoint was last verified successfully. */
  verifiedAt?: number;
  /** Optional injected fetch (used by tests/proxies). Never persisted. */
  fetch?: FetchLike;
}

/** Turn a user-entered label into a safe, stable namespace id. */
export function normalizeCustomId(input: string): string {
  const slug = input.toLowerCase().trim().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return slug || 'custom';
}

/** Unified namespace for one custom endpoint. */
export function customSourceId(config: Pick<CustomModelConfig, 'id'>): string {
  return `custom-${normalizeCustomId(config.id)}`;
}

/** Resolve the key from the named env var, backend-only. */
export function customKeyProvider(
  config: Pick<CustomModelConfig, 'keyEnv'>,
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  if (!config.keyEnv) return undefined;
  return env[config.keyEnv] || undefined;
}

/**
 * An adapter that always advertises the models that passed a real chat ping.
 *
 * Many OpenAI-compatible servers implement `/chat/completions` but NOT
 * `/models`. Without this override a verified custom model would be invisible
 * in the unified catalog and therefore in every model dropdown.
 */
export class VerifiedCustomProvider extends OpenAICompatibleProvider {
  constructor(
    private readonly verifiedModels: readonly string[],
    cfg: ConstructorParameters<typeof OpenAICompatibleProvider>[0],
  ) {
    super(cfg);
  }

  override async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    const discovered = await super.listModels(signal).catch(() => [] as ModelInfo[]);
    const ids = [...new Set([...this.verifiedModels, ...discovered.map(m => m.id)])];
    return ids.map(id => ({ id, name: id }));
  }
}

/** Build an OpenAI-compatible adapter for a verified custom endpoint. */
export function createCustomProvider(
  config: CustomModelConfig,
  env: Record<string, string | undefined> = process.env,
): OpenAICompatibleProvider {
  const key = customKeyProvider(config, env);
  const header = (config.keyHeader ?? 'Authorization').trim() || 'Authorization';
  return new VerifiedCustomProvider(config.models, {
    id: customSourceId(config),
    baseURL: config.baseUrl.replace(/\/+$/, ''),
    ...(header.toLowerCase() === 'authorization'
      ? { ...(key ? { apiKey: key } : {}) }
      : { ...(key ? { headers: { [header]: key } } : {}) }),
    ...(config.fetch ? { fetch: config.fetch } : {}),
  });
}
