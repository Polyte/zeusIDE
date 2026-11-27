/**
 * Local vs cloud provider classification.
 *
 * The egress gate treats LOCAL providers (traffic stays on the machine / LAN) as
 * always-allowed, and CLOUD providers as deny-by-default. This mirrors the set
 * used by `@zeuide/ai-gateway`'s presets: local = ollama / lmstudio / llamacpp /
 * vllm (+ localhost custom endpoints); cloud = openrouter / groq / gemini /
 * venice / github / hf and any other.
 *
 * Classification is intentionally conservative: anything NOT provably local is
 * treated as cloud (fail-closed). A caller can still pass an explicit `isLocal`
 * to {@link EgressPolicy.checkEgress}; this helper exists so callers that only
 * have a provider id and/or base URL can compute it the same way.
 */

/** Provider ids considered local (no cloud egress). */
export const LOCAL_PROVIDER_IDS: ReadonlySet<string> = new Set([
  'ollama',
  'lmstudio',
  'llamacpp',
  'vllm',
  'local',
  'localhost',
  'custom-localhost',
  'mock',
]);

/** Provider ids considered cloud (deny-by-default). Non-exhaustive. */
export const CLOUD_PROVIDER_IDS: ReadonlySet<string> = new Set([
  'openrouter',
  'groq',
  'gemini',
  'google',
  'github',
  'github-models',
  'hf',
  'huggingface',
  'openai',
  'anthropic',
  'venice',
  'opencode',
  'nvidia',
  // Unified catalog can route to Venice/OpenCode; its reported base URL is the
  // local Ollama default, so it must not inherit a "local" classification.
  'unified',
]);

const LOCAL_HOST_RE = /^(https?:\/\/)?(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|::1)(:\d+)?/i;

/** True when the base URL points at the local machine. */
export function isLocalBaseUrl(baseUrl: string | undefined): boolean {
  if (!baseUrl) return false;
  return LOCAL_HOST_RE.test(baseUrl.trim());
}

/**
 * Classify a provider as local. A provider is local when its id is in the local
 * set, OR (for a generic/custom provider) its base URL is a localhost URL.
 * Everything else — including unknown ids — is treated as cloud.
 */
export function isLocalProvider(providerId: string, baseUrl?: string): boolean {
  const id = providerId.trim().toLowerCase();
  if (LOCAL_PROVIDER_IDS.has(id)) {
    return true;
  }
  if (CLOUD_PROVIDER_IDS.has(id)) {
    return false;
  }
  // Unknown id: only local if it is explicitly a localhost endpoint.
  if (id === 'openai-compatible' || id === 'custom' || id === '') {
    return isLocalBaseUrl(baseUrl);
  }
  return isLocalBaseUrl(baseUrl);
}
