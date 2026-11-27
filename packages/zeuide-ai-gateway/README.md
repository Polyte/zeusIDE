# @zeuide/ai-gateway

Provider-agnostic AI gateway for **ZeuIDE** (Phase 3). A standalone,
framework-agnostic TypeScript package that exposes a clean `LLMProvider`
interface with pluggable adapters, a `Gateway` that routes per-task requests,
**streams** responses, enforces **timeout + AbortSignal cancellation**, and does
**automatic fallback** across providers — local-first.

No framework dependencies. Compiles with `tsc`. Tests run offline (no network).

```
npm install
npm run build      # tsc -> dist/
npm test           # vitest (offline; real Ollama test auto-skips)
npm run typecheck
```

- **Node:** standardizes on Node 20 (works on 24; pure TS, no native modules).
- **TypeScript:** ~5.4, `strict` mode.
- **Test runner:** vitest (no native build step).

---

## The core interface

Every adapter implements `LLMProvider`:

```ts
interface LLMProvider {
  readonly id: string;
  listModels(signal?: AbortSignal): Promise<ModelInfo[]>;
  chat(req: ChatRequest, opts?: ChatOptions): AsyncIterable<ChatChunk>;
  embed?(req: EmbedRequest, opts?: ChatOptions): Promise<EmbedResponse>;
  health(signal?: AbortSignal): Promise<HealthStatus>;
}
```

Unified request / streamed chunk:

```ts
interface ChatRequest {
  model: string;
  messages: ChatMessage[];          // role: system|user|assistant|tool
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  stop?: string[];
  tools?: ToolDef[];                // OpenAI-style function tools
  extra?: Record<string, unknown>; // provider-specific passthrough
}

interface ChatChunk {
  delta: string;                    // incremental text (may be '')
  finishReason?: 'stop'|'length'|'tool_calls'|'content_filter'|'error'|null;
  usage?: { promptTokens?; completionTokens?; totalTokens? };
  toolCalls?: ToolCallDelta[];      // streamed, merged by index
  model?: string;
  raw?: unknown;                    // raw provider payload
}
```

`collect(stream)` assembles a full response (text, usage, finishReason, merged
tool-call arguments) from the chunk stream.

---

## The Gateway

```ts
import {
  Gateway, createOllama, createLMStudio, collect,
} from '@zeuide/ai-gateway';

const gw = new Gateway({
  providers: [createOllama(), createLMStudio()],
  // Per-task model selection: task -> { provider, model, fallbacks? }
  tasks: {
    chat:       { provider: 'ollama',   model: 'llama3.1',
                  fallbacks: [{ provider: 'lmstudio', model: 'local-model' }] },
    codegen:    { provider: 'ollama',   model: 'qwen2.5-coder' },
    embeddings: { provider: 'ollama',   model: 'nomic-embed-text' },
  },
  defaultTimeoutMs: 30_000,
  fallbackOrder: ['lmstudio'], // implicit fallback for tasks w/o explicit ones
});

// Stream a chat for a task (with timeout + cancellation + fallback):
const ac = new AbortController();
for await (const chunk of gw.chatTask('chat',
    { messages: [{ role: 'user', content: 'hello' }] },
    { signal: ac.signal, timeoutMs: 20_000 })) {
  process.stdout.write(chunk.delta);
}

// Or assemble the whole thing:
const res = await collect(gw.chatTask('codegen',
  { messages: [{ role: 'user', content: 'write a quicksort in TS' }] }));

// Embeddings (routed via the 'embeddings' task):
const emb = await gw.embedTask({ input: ['hello', 'world'] });

// Direct call to a specific provider (no fallback), still timeout+cancel aware:
for await (const c of gw.chat('ollama',
  { model: 'llama3.1', messages: [{ role: 'user', content: 'hi' }] })) { /* ... */ }

// Provider health:
const health = await gw.health(); // { ollama: {ok,...}, lmstudio: {ok,...} }
```

### Tasks

`completion | chat | codegen | debug | review | agent | embeddings`

Each maps to `{ provider, model, fallbacks? }`. `defaultLocalTasks()` returns a
sensible all-local default you can override with the models the user actually
has installed.

### Timeout, cancellation, fallback semantics

- **Timeout** (`timeoutMs` per call, or `defaultTimeoutMs`): aborts the
  underlying request and throws `TimeoutError`.
- **Cancellation**: pass an `AbortSignal`; aborting stops the stream promptly and
  throws `CancelledError`. Caller cancellation **never** triggers fallback.
- **Fallback**: candidates are tried in order — primary route, then the route's
  explicit `fallbacks`, then the global `fallbackOrder` (reusing the primary
  model name). A candidate that fails **before** emitting its first chunk (error
  or pre-first-token timeout) advances to the next. A failure **after** output
  has begun re-throws (partial output was already delivered). If every candidate
  fails, `NoProviderError` is thrown (a single-candidate failure surfaces the
  original error, e.g. `TimeoutError`).

---

## Providers / adapters

### Local (built fully, real HTTP, default on, no key)

| Adapter | Factory | Default base | Wire format |
|---|---|---|---|
| **Ollama** | `createOllama()` | `http://localhost:11434` | native `/api/*`, NDJSON stream |
| **LM Studio** | `createLMStudio()` | `http://localhost:1234/v1` | OpenAI-compatible, SSE |
| **llama.cpp server** | `createLlamaCpp()` | `http://localhost:8080/v1` | OpenAI-compatible, SSE |
| **vLLM** | `createVLLM()` | `http://localhost:8000/v1` | OpenAI-compatible, SSE |

LM Studio, llama.cpp and vLLM all share **one** robust
`OpenAICompatibleProvider` (base URL + optional key + model list), configured as
three instances. Ollama has its own native adapter.

**Ollama** endpoints: `GET /api/tags`, `POST /api/chat` (`stream:true`, NDJSON),
`POST /api/embeddings`.
**OpenAI-compatible** endpoints: `GET /models`, `POST /chat/completions`
(`stream:true`, SSE), `POST /embeddings`.

### Cloud (opt-in, key-gated — build as OpenAI-compatible where possible)

| Provider | Factory | Base | Adapter |
|---|---|---|---|
| OpenRouter | `createOpenRouter({apiKey})` | `https://openrouter.ai/api/v1` | OpenAI-compatible |
| Groq | `createGroq({apiKey})` | `https://api.groq.com/openai/v1` | OpenAI-compatible |
| GitHub Models | `createGitHubModels({apiKey})` | `https://models.github.ai/inference` | OpenAI-compatible |
| Hugging Face (router) | `createHuggingFace({apiKey})` | `https://router.huggingface.co/v1` | OpenAI-compatible |
| Google Gemini | `createGemini({apiKey})` | `https://generativelanguage.googleapis.com/v1beta` | own thin adapter |

Cloud providers require a key and are never assumed to be free/unlimited. Gemini
uses its own REST shape (`:streamGenerateContent?alt=sse`,
`systemInstruction` + `contents`), so it gets a dedicated adapter.

```ts
import { createOpenRouter, createGemini, InMemorySecretStore, secretKeyProvider } from '@zeuide/ai-gateway';

const secrets = new InMemorySecretStore({ openrouter: process.env.OPENROUTER_KEY! });
const openrouter = createOpenRouter({
  apiKey: secretKeyProvider(secrets, 'openrouter'),        // lazy, never logged
  headers: { 'HTTP-Referer': 'https://zeuide.dev', 'X-Title': 'ZeuIDE' },
});
const gemini = createGemini({ apiKey: () => secrets.get('gemini') });
```

### Bridge: the stand-alone tool app (`ZeuserviceProvider`)

`ZeuserviceProvider` (id `zeuservice`) is a bridge to the stand-alone tool
app — a Next.js chat interface (e.g. running at `http://localhost:3000`) whose
`POST /api` — the route in its `src/app/api/route.js` — answers a
`{ messages, web? }` request with the final answer as a streamed plain-text
body. The tool owns its model and keys (it calls its own Groq endpoint), so
ZeuIDE needs no API key of its own: the provider lists the tool's single
model (`openai/gpt-oss-120b`) and its health probe is `GET /api/browse` (no
LLM call). With the default base URL the app is classified LOCAL by the egress
gate; a remote `baseURL` is treated as cloud and requires consent.

Wire it up in ZeuIDE: `zeuide.ai.provider = "zeuservice"`, point
`zeuide.ai.baseUrl` at the app if it isn't serving on port 3000, and run the
tool with `npm run dev` (the tool's chat route rejects requests without a
matching origin header in production mode). The tool's `web` flag is
forwarded through `ChatRequest.extra`: `web: true` enables its automatic
live-web enrichment, `'always'` forces a search, `false` disables it — unset
means the tool's own auto-detection.

### Venice AI

The IDE's `venice` provider uses Venice's **official, OpenAI-compatible API** at
`https://api.venice.ai/api/v1` (`POST /chat/completions`, `GET /models`),
authenticated with a Bearer API key from https://venice.ai/settings/api. The
key is resolved by the backend secret store or, for headless installs, from
`ZEUIDE_VENICE` (aliases: `ZEUIDE_VENICE_API_KEY` / `VENICE_API_KEY`). Optional
`ZEUIDE_VENICE_BASE_URL` retargets the endpoint. Venice returns HTTP 402 for a
*missing* key as well as for insufficient balance; see `docs/VENICE.md`. Model IDs are listed by `GET /api/v1/models` (no key
needed) — they change often; the old browser default
`deepseek-v4-1-flash-uncensored` is still available.

`VeniceProvider` and `createVenice()` implement the browser chat stream from
`venice.ai.har` and are kept only as a reference implementation: that endpoint
now replies `403 Programmatic use of this API is forbidden by TOS`, so it must
not be used by headless clients. See `docs/VENICE.md` for details. Selecting
`venice` works in AI chat, Agent Mode, the AI tools and the Model Manager; it is
classified as cloud for the egress gate.

---

## Secure key storage

```ts
interface SecretStore {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}
```

Implementations: `InMemorySecretStore` (process-lifetime) and `EnvSecretStore`
(reads env vars with an optional prefix/normalization). Keys are passed to
adapters via a `KeyProvider` (a string **or** a lazy `() => Promise<string>`
resolver, e.g. `secretKeyProvider(store, 'openrouter')`). **Key values are never
logged anywhere in this package.** An OS-keychain implementation is a documented
TODO for the Theia layer (see `GATEWAY-NOTES.md`).

---

## Adding a new adapter

1. Implement `LLMProvider` (`src/providers/<name>.ts`). Reuse the streaming
   primitives: `parseSSE` / `parseNDJSON` over `readableToBytes(res.body)`, and
   the `http.ts` helpers (`postStream`, `getJSON`, `postJSON`, `bearer`,
   `resolveKey`).
2. Export a pure `…EventsToChunks(events)` mapper that turns parsed wire events
   into `ChatChunk`s — this is what you unit-test against a recorded fixture, no
   network needed.
3. Add a fixture under `test/fixtures/` and a parser test (feed it through
   `stringToBytes(raw, n)` at several chunk sizes to prove byte-buffering).
4. Add a factory in `src/config/presets.ts` and export from `src/index.ts`.
5. If it needs a key, accept a `KeyProvider` and resolve it per request; never
   log it.

If the server is OpenAI-compatible, you usually don't need a new adapter at all —
just add a `createX` preset around `OpenAICompatibleProvider`.

---

## Tests

- **Gateway logic** (`test/gateway.test.ts`) with a `MockProvider`: streaming
  assembly, timeout, AbortSignal cancellation, fallback-on-failure, mid-stream
  no-fallback, embeddings, health.
- **Parsers** (`test/parsers.test.ts`): OpenAI SSE and Ollama NDJSON against
  recorded fixtures, re-run at many chunk sizes (1..100k bytes) to exercise
  line/UTF-8 buffering; includes streamed tool-call accumulation.
- **Adapters over an injected `fetch`** (`test/provider-fetch.test.ts`): request
  shape, auth header, SSE/NDJSON end-to-end, HTTP error mapping — no real server.
- **Live Ollama** (`test/ollama.integration.test.ts`): **genuinely skipped**
  unless `OLLAMA_HOST` (default `http://localhost:11434`) answers `/api/tags`.

`npm test` is green offline.
