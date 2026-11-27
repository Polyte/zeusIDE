# Gateway notes — implemented vs TODO (honest status)

Phase 3 of ZeuIDE: the AI provider gateway, as a standalone `@zeuide/ai-gateway`
package. This file is the honest ledger of what is real, what is stubbed, and
what belongs in the Theia UI layer.

## Implemented (real, tested)

- **Core contract** — `LLMProvider`, unified `ChatRequest`, streaming
  `ChatChunk` (delta/finishReason/usage/toolCalls), `EmbedRequest/Response`,
  `ModelInfo`, `HealthStatus`. Strict TS, no `any` on the public surface.
- **Gateway** — provider registration; per-task routing
  (`completion/chat/codegen/debug/review/agent/embeddings`); real streaming via
  `AsyncIterable`; per-request **timeout** (`TimeoutError`); **AbortSignal
  cancellation** (`CancelledError`, linked controller, listeners cleaned up);
  **automatic fallback** (explicit per-route `fallbacks` + global
  `fallbackOrder`), with the pre-first-chunk vs mid-stream rule. `collect()`
  assembles full responses incl. merged streamed tool-call arguments.
- **Ollama adapter** — real HTTP: `GET /api/tags`, `POST /api/chat`
  (`stream:true`, NDJSON), `POST /api/embeddings` (one call per input). Native
  API, not OpenAI-shaped.
- **OpenAICompatibleProvider** — one adapter: `GET /models`,
  `POST /chat/completions` (`stream:true`, SSE incl. `stream_options.include_usage`),
  `POST /embeddings`. Robust SSE parser (multi-line `data:`, `[DONE]`,
  comments/heartbeats, cross-chunk + mid-UTF-8 buffering). Streamed tool-calls
  mapped. Configured as **LM Studio**, **llama.cpp**, **vLLM** instances, and as
  the cloud providers below.
- **Gemini adapter** — thin, own REST shape: `:streamGenerateContent?alt=sse`,
  `systemInstruction`/`contents` mapping, `:embedContent`, `GET /models`.
- **Cloud presets** (opt-in, key-gated, OpenAI-compatible): OpenRouter, Groq,
  GitHub Models, Hugging Face router, Venice AI. No cloud tier is assumed
  free/unlimited.
- **Venice AI** — the IDE uses the official OpenAI-compatible API
  (`https://api.venice.ai/api/v1`) with a Bearer key from the backend secret
  store / `ZEUIDE_VENICE`; `createVeniceFromEnv()` wires it into AI chat,
  Agent Mode, AI tools and the Model Manager (cloud-tier egress). The legacy
  **VeniceProvider** implements the browser chat stream from `venice.ai.har`
  but that host now returns `403 Programmatic use of this API is forbidden by
  TOS`, so it is reference-only. See `docs/VENICE.md`.
- **ZeuserviceProvider** — bridge to the stand-alone tool app
  (`POST {baseURL}/api` → streamed plain text; `GET /api/browse` health probe,
  no LLM call). Tested over an injected `fetch`.
- **SecretStore abstraction** — interface + `InMemorySecretStore` +
  `EnvSecretStore` (prefix/normalization, injectable env). Keys flow through a
  lazy `KeyProvider`; **no key value is ever logged**.
- **MockProvider** — scripted chunks / delay / throw-before / throw-after, for
  deterministic Gateway tests.
- **Tests (42: 40 pass, 2 skipped offline)** — gateway logic (stream assembly,
  timeout, cancel, fallback, mid-stream-no-fallback, embeddings, health);
  SSE + NDJSON parsers against recorded fixtures at many chunk sizes; adapters
  over an injected `fetch`; a **live Ollama** test that is genuinely skipped
  unless `OLLAMA_HOST` answers. `npm test` passes offline; `npm run build`
  (tsc, strict) emits `dist/`.

## TODO / not implemented here (by design)

- **OS-keychain SecretStore** — only the interface + in-memory/env impls exist.
  A real keychain impl (keytar / libsecret / Windows Credential Manager / macOS
  Keychain) needs native modules and the Electron main process, so it belongs in
  the Theia layer, implementing `SecretStore` and injected here. Marked as a TODO
  in `src/secrets/secret-store.ts`.
- **Tool-call execution loop** — the gateway *streams and assembles* tool-call
  deltas but does not run an agentic execute-tool-then-continue loop; that
  orchestration lives above the gateway (agent task layer).
- **Retry/backoff policy** — fallback is implemented; automatic retry of the
  *same* provider with backoff on 429/5xx is not. Easy to add around
  `streamWithControl`; left out to avoid hidden cost/latency decisions.
- **Non-text content** — messages are text-only (`content: string`). Image/audio
  multimodal parts and non-text tool results are not modeled yet.
- **Gemini / cloud adapters are unverified against the live services** — they are
  implemented to the documented wire shapes and unit-tested via injected fetch /
  fixtures, but were not exercised against real cloud endpoints in this phase
  (no keys, opt-in only). Ollama + OpenAI-compatible local paths are the fully
  validated ones.
- **Token counting / cost estimation** — usage is surfaced when the provider
  reports it; no independent tokenizer or pricing table is bundled.

## Belongs in the Theia UI layer (not this package)

- **OS keychain integration** (above) — secure storage of provider keys.
- **Model Manager UI** — discovering/installing local models (e.g. `ollama pull`),
  listing models per provider (`listModels()` is provided), and the per-task
  model-selection settings UI that writes the `TaskConfig` this gateway consumes.
- **Provider enable/disable + onboarding** — toggling cloud providers on, entering
  keys, health indicators (the gateway exposes `health()` to feed this).
- **Base-URL / port configuration UI** for local servers (llama.cpp, vLLM, a
  remote Ollama host).

## Integration into the main repo

Copy this package to `packages/zeuide-ai-gateway/` in the ZeuIDE repo as the
workspace package `@zeuide/ai-gateway`. It is self-contained (only dev deps:
TypeScript, vitest, @types/node) and framework-agnostic — the Theia layer depends
on it and injects a keychain-backed `SecretStore` plus the user's `TaskConfig`.
