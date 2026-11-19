/**
 * @zeuide/ai-gateway — provider-agnostic AI gateway for ZeuIDE.
 *
 * Public API surface. Import adapters, the Gateway, config helpers and the
 * secret-store abstraction from here.
 */

// Core types & contract
export type {
  Role,
  ChatMessage,
  ToolDef,
  ChatRequest,
  FinishReason,
  Usage,
  ToolCallDelta,
  ChatChunk,
  ModelInfo,
  HealthStatus,
  EmbedRequest,
  EmbedResponse,
  ChatOptions,
  LLMProvider,
  TaskKind,
  TaskRoute,
  TaskConfig,
} from './core/types.js';

// Errors
export {
  GatewayError,
  ProviderHttpError,
  TimeoutError,
  CancelledError,
  NoProviderError,
  isAbortError,
} from './core/errors.js';

// Gateway
export { Gateway, collect, type GatewayOptions } from './core/gateway.js';

// Providers
export {
  OpenAICompatibleProvider,
  openaiEventsToChunks,
  type OpenAICompatibleConfig,
} from './providers/openai-compatible.js';
export { OllamaProvider, ollamaEventsToChunks, type OllamaConfig } from './providers/ollama.js';
export { GeminiProvider, geminiEventsToChunks, type GeminiConfig } from './providers/gemini.js';
export { MockProvider, type MockProviderConfig } from './providers/mock.js';

// Streaming primitives (useful for custom adapters)
export {
  parseSSE,
  parseNDJSON,
  byteLines,
  readableToBytes,
  stringToBytes,
} from './providers/stream.js';
export {
  type FetchLike,
  type KeyProvider,
  resolveKey,
  bearer,
} from './providers/http.js';

// Config
export { DEFAULT_BASES } from './config/presets.js';
export {
  createOllama,
  createLMStudio,
  createLlamaCpp,
  createVLLM,
  createOpenRouter,
  createGroq,
  createGitHubModels,
  createHuggingFace,
  createGemini,
  type LocalOpenAICompatibleOptions,
  type CloudOptions,
} from './config/presets.js';
export { defaultLocalTasks } from './config/tasks.js';

// Secrets
export {
  type SecretStore,
  InMemorySecretStore,
  EnvSecretStore,
  type EnvSecretStoreOptions,
  secretKeyProvider,
} from './secrets/secret-store.js';
