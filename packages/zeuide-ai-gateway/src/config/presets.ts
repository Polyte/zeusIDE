/**
 * Factory presets for the supported providers.
 *
 * LOCAL (default on, no key): Ollama + three OpenAI-compatible instances
 * (LM Studio, llama.cpp, vLLM).
 *
 * CLOUD (opt-in, key-gated): OpenRouter, Groq, GitHub Models, Hugging Face
 * router, Venice AI, NVIDIA AI Endpoints — all OpenAI-compatible — plus Gemini
 * (own adapter).
 * Venice's browser endpoint forbids programmatic use, so the IDE uses its
 * official API (`https://api.venice.ai/api/v1`) with a Bearer API key.
 * No assumption is made that any cloud tier is free or unlimited.
 */
import { OllamaProvider, type OllamaConfig } from '../providers/ollama.js';
import {
  OpenAICompatibleProvider,
  type OpenAICompatibleConfig,
} from '../providers/openai-compatible.js';
import { GeminiProvider, type GeminiConfig } from '../providers/gemini.js';
import type { KeyProvider } from '../providers/http.js';
import type { FetchLike } from '../providers/http.js';
import { TraeEndpoints, type TraeEndpointsConfig } from '../providers/trae.js';
import { VeniceProvider, type VeniceConfig } from '../providers/venice.js';
import { UnifiedProvider, type UnifiedSource } from '../providers/unified.js';

/** Default base URLs. Override per-install as needed. */
export const DEFAULT_BASES = {
  ollama: 'http://localhost:11434',
  lmstudio: 'http://localhost:1234/v1',
  llamacpp: 'http://localhost:8080/v1',
  vllm: 'http://localhost:8000/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  groq: 'https://api.groq.com/openai/v1',
  githubModels: 'https://models.github.ai/inference',
  huggingface: 'https://router.huggingface.co/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  /** The stand-alone tool app (Next.js chat interface at its origin). */
  zeuservice: 'http://localhost:3000',
  /** TRAE IDE AI (Aha) endpoint, default region (extracted from the TRAE build). */
  trae: 'https://a0ai-api.byteintlapi.com',
  /**
   * Venice AI official programmatic API (OpenAI-compatible). The browser chat
   * host used in venice.ai.har (`VENICE_DEFAULT_BASE`) rejects programmatic
   * calls with a 403 TOS error and must not be used by headless clients.
   */
  venice: 'https://api.venice.ai/api/v1',
  /** OpenCode Zen's OpenAI-compatible endpoint (also reachable via `opencode models`). */
  opencode: 'https://opencode.ai/zen/v1',
  /** NVIDIA NIM / AI Endpoints, including Mistral models (`mistralai/...`). */
  nvidia: 'https://integrate.api.nvidia.com/v1',
} as const;

// ---------- LOCAL ----------

export function createOllama(cfg: OllamaConfig = {}): OllamaProvider {
  return new OllamaProvider({ baseURL: DEFAULT_BASES.ollama, ...cfg });
}

export interface LocalOpenAICompatibleOptions {
  id?: string;
  baseURL?: string;
  /** Some local servers accept any key; usually none is needed. */
  apiKey?: KeyProvider;
  fetch?: FetchLike;
}

export function createLMStudio(opts: LocalOpenAICompatibleOptions = {}): OpenAICompatibleProvider {
  return new OpenAICompatibleProvider({
    id: opts.id ?? 'lmstudio',
    baseURL: opts.baseURL ?? DEFAULT_BASES.lmstudio,
    ...pick(opts),
  });
}

export function createLlamaCpp(opts: LocalOpenAICompatibleOptions = {}): OpenAICompatibleProvider {
  return new OpenAICompatibleProvider({
    id: opts.id ?? 'llamacpp',
    baseURL: opts.baseURL ?? DEFAULT_BASES.llamacpp,
    ...pick(opts),
  });
}

export function createVLLM(opts: LocalOpenAICompatibleOptions = {}): OpenAICompatibleProvider {
  return new OpenAICompatibleProvider({
    id: opts.id ?? 'vllm',
    baseURL: opts.baseURL ?? DEFAULT_BASES.vllm,
    ...pick(opts),
  });
}

// ---------- CLOUD (opt-in, key required) ----------

export interface CloudOptions {
  id?: string;
  apiKey: KeyProvider;
  baseURL?: string;
  headers?: Record<string, string>;
  fetch?: FetchLike;
}

export function createOpenRouter(opts: CloudOptions): OpenAICompatibleProvider {
  return new OpenAICompatibleProvider({
    id: opts.id ?? 'openrouter',
    baseURL: opts.baseURL ?? DEFAULT_BASES.openrouter,
    apiKey: opts.apiKey,
    headers: opts.headers,
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
  });
}

export function createGroq(opts: CloudOptions): OpenAICompatibleProvider {
  return new OpenAICompatibleProvider({
    id: opts.id ?? 'groq',
    baseURL: opts.baseURL ?? DEFAULT_BASES.groq,
    apiKey: opts.apiKey,
    ...(opts.headers ? { headers: opts.headers } : {}),
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
  });
}

export function createGitHubModels(opts: CloudOptions): OpenAICompatibleProvider {
  return new OpenAICompatibleProvider({
    id: opts.id ?? 'github-models',
    baseURL: opts.baseURL ?? DEFAULT_BASES.githubModels,
    apiKey: opts.apiKey,
    ...(opts.headers ? { headers: opts.headers } : {}),
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
  });
}

export function createHuggingFace(opts: CloudOptions): OpenAICompatibleProvider {
  return new OpenAICompatibleProvider({
    id: opts.id ?? 'huggingface',
    baseURL: opts.baseURL ?? DEFAULT_BASES.huggingface,
    apiKey: opts.apiKey,
    ...(opts.headers ? { headers: opts.headers } : {}),
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
  });
}

export function createGemini(opts: GeminiConfig): GeminiProvider {
  return new GeminiProvider(opts);
}

// ---------- TRAE IDE AI services ----------

export function createTrae(cfg: TraeEndpointsConfig = {}): TraeEndpoints {
  return new TraeEndpoints(cfg);
}

// ---------- Venice AI ----------

/**
 * Legacy adapter for the browser chat stream captured in venice.ai.har.
 *
 * Kept for reference/tests only: the browser endpoint now responds with
 * `403 Programmatic use of this API is forbidden by TOS`. IDE integrations must
 * use `createVeniceFromEnv` (the official OpenAI-compatible API) instead.
 */
export function createVenice(cfg: VeniceConfig = {}): VeniceProvider {
  return new VeniceProvider(cfg);
}

export interface VeniceFromEnvOptions {
  apiKey?: KeyProvider;
  baseURL?: string;
  headers?: Record<string, string>;
  fetch?: FetchLike;
}

/**
 * Backend-only Venice factory for the Theia services.
 *
 * Venice's official API is OpenAI-compatible and authenticates with a Bearer
 * API key from https://venice.ai/settings/api. The key can be supplied by the
 * caller (e.g. the IDE's secret store) or via `ZEUIDE_VENICE_API_KEY` /
 * `VENICE_API_KEY`; it is never exposed to the browser.
 *
 * `ZEUIDE_VENICE_BASE_URL` can retarget the endpoint for an install.
 */
export function createVeniceFromEnv(
  cfg: VeniceFromEnvOptions = {},
  env: Record<string, string | undefined> = process.env,
): OpenAICompatibleProvider {
  // ZEUIDE_VENICE is what EnvSecretStore({ prefix: 'ZEUIDE_' }) resolves for the
  // `venice` key; the longer names are accepted for direct/headless callers.
  const apiKey = cfg.apiKey ?? env.ZEUIDE_VENICE ?? env.ZEUIDE_VENICE_API_KEY ?? env.VENICE_API_KEY;
  return new OpenAICompatibleProvider({
    id: 'venice',
    baseURL: cfg.baseURL ?? env.ZEUIDE_VENICE_BASE_URL ?? DEFAULT_BASES.venice,
    apiKey,
    ...(cfg.headers ? { headers: cfg.headers } : {}),
    ...(cfg.fetch ? { fetch: cfg.fetch } : {}),
  });
}

// ---------- OpenCode ----------

/**
 * OpenCode Zen exposes an OpenAI-compatible catalog at /v1/models. Free tiers
 * work without a key (subject to rate limits); a Zen key can be supplied via
 * the backend secret store or ZEUIDE_OPENCODE / OPENCODE_API_KEY.
 */
export interface OpenCodeOptions {
  apiKey?: KeyProvider;
  baseURL?: string;
  headers?: Record<string, string>;
  fetch?: FetchLike;
}

export function createOpenCode(
  cfg: OpenCodeOptions = {},
  env: Record<string, string | undefined> = process.env,
): OpenAICompatibleProvider {
  return new OpenAICompatibleProvider({
    id: 'opencode',
    baseURL: cfg.baseURL ?? env.ZEUIDE_OPENCODE_BASE_URL ?? DEFAULT_BASES.opencode,
    apiKey: cfg.apiKey ?? env.ZEUIDE_OPENCODE ?? env.OPENCODE_API_KEY,
    ...(cfg.headers ? { headers: cfg.headers } : {}),
    ...(cfg.fetch ? { fetch: cfg.fetch } : {}),
  });
}

// ---------- NVIDIA NIM ----------

export interface NvidiaOptions {
  apiKey?: KeyProvider;
  baseURL?: string;
  headers?: Record<string, string>;
  fetch?: FetchLike;
}

/**
 * NVIDIA AI Endpoints / NIM catalog (OpenAI-compatible). Mistral models appear
 * as `mistralai/...` in `/v1/models`. Requires an `nvapi-...` key, supplied by
 * the backend secret store or `ZEUIDE_NVIDIA` / `NVIDIA_API_KEY`.
 */
export function createNvidia(
  cfg: NvidiaOptions = {},
  env: Record<string, string | undefined> = process.env,
): OpenAICompatibleProvider {
  return new OpenAICompatibleProvider({
    id: 'nvidia',
    baseURL: cfg.baseURL ?? env.ZEUIDE_NVIDIA_BASE_URL ?? DEFAULT_BASES.nvidia,
    apiKey: cfg.apiKey ?? env.ZEUIDE_NVIDIA ?? env.NVIDIA_API_KEY ?? env.NVAPI_KEY,
    ...(cfg.headers ? { headers: cfg.headers } : {}),
    ...(cfg.fetch ? { fetch: cfg.fetch } : {}),
  });
}

// ---------- Unified catalog ----------

export interface UnifiedOptions {
  fetch?: FetchLike;
  /** Key providers by source id, normally bound to the backend secret store. */
  apiKeys?: Record<string, KeyProvider>;
  /** Base URL overrides by source id. */
  bases?: Record<string, string>;
  /** Sources to expose. Default: local Ollama, OpenCode, NVIDIA, Venice. */
  sources?: string[];
  /** Backend-defined extra sources, e.g. verified user-added custom endpoints. */
  extraSources?: UnifiedSource[];
}

/** Build one catalog spanning local Ollama, OpenCode, NVIDIA and Venice. */
export function createUnified(
  opts: UnifiedOptions = {},
  env: Record<string, string | undefined> = process.env,
): UnifiedProvider {
  const ids = opts.sources ?? ['ollama', 'opencode', 'nvidia', 'venice'];
  const sources: UnifiedSource[] = [];
  for (const id of ids) {
    const baseURL = opts.bases?.[id];
    const apiKey = opts.apiKeys?.[id];
    switch (id) {
      case 'ollama':
        sources.push({ id, provider: createOllama({ ...(baseURL ? { baseURL } : {}), ...(opts.fetch ? { fetch: opts.fetch } : {}) }) });
        break;
      case 'opencode':
        sources.push({
          id,
          provider: createOpenCode(
            {
              ...(apiKey ? { apiKey } : {}),
              ...(baseURL ? { baseURL } : {}),
              ...(opts.fetch ? { fetch: opts.fetch } : {}),
            },
            env,
          ),
        });
        break;
      case 'nvidia':
        sources.push({
          id,
          provider: createNvidia(
            {
              ...(apiKey ? { apiKey } : {}),
              ...(baseURL ? { baseURL } : {}),
              ...(opts.fetch ? { fetch: opts.fetch } : {}),
            },
            env,
          ),
        });
        break;
      case 'venice':
        sources.push({
          id,
          provider: createVeniceFromEnv(
            {
              ...(apiKey ? { apiKey } : {}),
              ...(baseURL ? { baseURL } : {}),
              ...(opts.fetch ? { fetch: opts.fetch } : {}),
            },
            env,
          ),
        });
        break;
      default:
        throw new Error(`unsupported unified source "${id}"`);
    }
  }
  sources.push(...(opts.extraSources ?? []));
  return new UnifiedProvider(sources);
}

function pick(
  opts: LocalOpenAICompatibleOptions,
): Partial<Pick<OpenAICompatibleConfig, 'apiKey' | 'fetch'>> {
  const out: Partial<Pick<OpenAICompatibleConfig, 'apiKey' | 'fetch'>> = {};
  if (opts.apiKey !== undefined) out.apiKey = opts.apiKey;
  if (opts.fetch !== undefined) out.fetch = opts.fetch;
  return out;
}
