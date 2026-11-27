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
export { ZeuserviceProvider, type ZeuserviceConfig } from './providers/zeuservice.js';
export {
  TraeEndpoints,
  TraeProvider,
  createTrae,
  TRAE_ENDPOINTS,
  type TraeEndpointService,
  type TraeEndpointsConfig,
} from './providers/trae.js';
export {
  VeniceProvider,
  veniceEventsToChunks,
  VENICE_DEFAULT_BASE,
  VENICE_DEFAULT_MODEL,
  type VeniceConfig,
} from './providers/venice.js';
export { MockProvider, type MockProviderConfig } from './providers/mock.js';
export { UnifiedProvider, type UnifiedSource } from './providers/unified.js';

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
  createVenice,
  createVeniceFromEnv,
  createOpenCode,
  createNvidia,
  createUnified,
  type OpenCodeOptions,
  type NvidiaOptions,
  type UnifiedOptions,
  type LocalOpenAICompatibleOptions,
  type CloudOptions,
} from './config/presets.js';
export {
  createCustomProvider,
  VerifiedCustomProvider,
  customKeyProvider,
  customSourceId,
  normalizeCustomId,
  type CustomModelConfig,
} from './custom-models.js';
export { defaultLocalTasks } from './config/tasks.js';

// Secrets
export {
  type SecretStore,
  InMemorySecretStore,
  EnvSecretStore,
  type EnvSecretStoreOptions,
  secretKeyProvider,
} from './secrets/secret-store.js';
