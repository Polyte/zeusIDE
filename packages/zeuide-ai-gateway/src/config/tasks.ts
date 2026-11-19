/**
 * Per-task model selection. Each task maps to a {provider, model} route, with
 * optional explicit fallbacks tried in order when the primary fails.
 */
import type { TaskConfig } from '../core/types.js';

/**
 * A reasonable local-first default: route everything at Ollama with small, fast
 * models, falling back to an LM Studio instance. Callers are expected to
 * override these with whatever models the user actually has installed; nothing
 * here assumes a specific model exists.
 */
export function defaultLocalTasks(opts?: {
  provider?: string;
  chatModel?: string;
  codeModel?: string;
  embedModel?: string;
  fallbackProvider?: string;
}): TaskConfig {
  const provider = opts?.provider ?? 'ollama';
  const chatModel = opts?.chatModel ?? 'llama3.1';
  const codeModel = opts?.codeModel ?? 'qwen2.5-coder';
  const embedModel = opts?.embedModel ?? 'nomic-embed-text';
  const fb = opts?.fallbackProvider;

  const route = (model: string) =>
    fb ? { provider, model, fallbacks: [{ provider: fb, model }] } : { provider, model };

  return {
    completion: route(codeModel),
    chat: route(chatModel),
    codegen: route(codeModel),
    debug: route(codeModel),
    review: route(codeModel),
    agent: route(chatModel),
    embeddings: route(embedModel),
  };
}
