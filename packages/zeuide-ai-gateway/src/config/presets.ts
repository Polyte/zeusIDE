/**
 * Factory presets for the supported providers.
 *
 * LOCAL (default on, no key): Ollama + three OpenAI-compatible instances
 * (LM Studio, llama.cpp, vLLM).
 *
 * CLOUD (opt-in, key-gated): OpenRouter, Groq, GitHub Models, Hugging Face
 * router — all OpenAI-compatible — plus Gemini (own adapter). No assumption is
 * made that any cloud tier is free or unlimited; a key must be supplied.
 */
import { OllamaProvider, type OllamaConfig } from '../providers/ollama.js';
import {
  OpenAICompatibleProvider,
  type OpenAICompatibleConfig,
} from '../providers/openai-compatible.js';
import { GeminiProvider, type GeminiConfig } from '../providers/gemini.js';
import type { KeyProvider } from '../providers/http.js';
import type { FetchLike } from '../providers/http.js';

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

function pick(
  opts: LocalOpenAICompatibleOptions,
): Partial<Pick<OpenAICompatibleConfig, 'apiKey' | 'fetch'>> {
  const out: Partial<Pick<OpenAICompatibleConfig, 'apiKey' | 'fetch'>> = {};
  if (opts.apiKey !== undefined) out.apiKey = opts.apiKey;
  if (opts.fetch !== undefined) out.fetch = opts.fetch;
  return out;
}
