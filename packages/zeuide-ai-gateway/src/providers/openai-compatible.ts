/**
 * One robust adapter for every OpenAI-compatible server. Configure instances
 * for LM Studio, llama.cpp, vLLM (local) and OpenRouter / Groq / GitHub Models /
 * Hugging Face router (cloud) by passing a different base URL and key.
 *
 * Endpoints (relative to `baseURL`, which includes the `/v1` segment):
 *   GET  /models
 *   POST /chat/completions   (stream:true -> SSE)
 *   POST /embeddings
 */
import type {
  ChatChunk,
  ChatOptions,
  ChatRequest,
  EmbedRequest,
  EmbedResponse,
  HealthStatus,
  LLMProvider,
  ModelInfo,
  ToolCallDelta,
  Usage,
} from '../core/types.js';
import {
  bearer,
  getJSON,
  postJSON,
  postStream,
  resolveKey,
  type FetchLike,
  type HttpContext,
  type KeyProvider,
} from './http.js';
import { parseSSE, readableToBytes } from './stream.js';

export interface OpenAICompatibleConfig {
  /** Stable provider id, e.g. "lmstudio", "vllm", "openrouter". */
  id: string;
  /** Base URL including the /v1 segment, e.g. http://localhost:1234/v1 */
  baseURL: string;
  /** Optional API key (string, or a resolver, e.g. () => secrets.get(id)). */
  apiKey?: KeyProvider;
  /** Extra headers sent with every request (e.g. OpenRouter attribution). */
  headers?: Record<string, string>;
  /** Inject a custom fetch (tests / proxies). Defaults to global fetch. */
  fetch?: FetchLike;
}

interface OpenAIModelsResponse {
  data?: Array<{ id: string; [k: string]: unknown }>;
}

interface OpenAIEmbeddingsResponse {
  model?: string;
  data?: Array<{ embedding: number[]; index: number }>;
  usage?: { prompt_tokens?: number; total_tokens?: number };
}

interface OpenAIStreamEvent {
  model?: string;
  choices?: Array<{
    delta?: {
      content?: string | null;
      tool_calls?: Array<{
        index: number;
        id?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
    finish_reason?: string | null;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | null;
}

/**
 * Map parsed OpenAI SSE events to unified ChatChunks. Exported for unit testing
 * against recorded payloads (no network).
 */
export async function* openaiEventsToChunks(
  events: AsyncIterable<unknown>,
): AsyncIterable<ChatChunk> {
  for await (const raw of events) {
    const ev = raw as OpenAIStreamEvent;
    const choice = ev.choices?.[0];
    const delta = choice?.delta?.content ?? '';
    const chunk: ChatChunk = { delta, raw };
    if (ev.model) chunk.model = ev.model;

    const finish = choice?.finish_reason;
    if (finish) chunk.finishReason = normalizeFinish(finish);

    const toolCalls = choice?.delta?.tool_calls;
    if (toolCalls && toolCalls.length > 0) {
      chunk.toolCalls = toolCalls.map((t): ToolCallDelta => {
        const d: ToolCallDelta = { index: t.index };
        if (t.id !== undefined) d.id = t.id;
        if (t.function?.name !== undefined) d.name = t.function.name;
        if (t.function?.arguments !== undefined) d.argumentsDelta = t.function.arguments;
        return d;
      });
    }

    if (ev.usage) {
      chunk.usage = mapUsage(ev.usage);
    }

    // Skip truly empty keep-alive events (no text, no finish, no usage, no tools).
    if (
      chunk.delta === '' &&
      chunk.finishReason === undefined &&
      chunk.usage === undefined &&
      chunk.toolCalls === undefined
    ) {
      continue;
    }
    yield chunk;
  }
}

function normalizeFinish(f: string): ChatChunk['finishReason'] {
  switch (f) {
    case 'stop':
    case 'length':
    case 'tool_calls':
    case 'content_filter':
      return f;
    case 'function_call':
      return 'tool_calls';
    default:
      return 'stop';
  }
}

function mapUsage(u: {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
}): Usage {
  const usage: Usage = {};
  if (u.prompt_tokens !== undefined) usage.promptTokens = u.prompt_tokens;
  if (u.completion_tokens !== undefined) usage.completionTokens = u.completion_tokens;
  if (u.total_tokens !== undefined) usage.totalTokens = u.total_tokens;
  return usage;
}

export class OpenAICompatibleProvider implements LLMProvider {
  readonly id: string;
  private readonly baseURL: string;
  private readonly apiKey: KeyProvider;
  private readonly extraHeaders: Record<string, string>;
  private readonly ctx: HttpContext;

  constructor(cfg: OpenAICompatibleConfig) {
    this.id = cfg.id;
    this.baseURL = cfg.baseURL.replace(/\/+$/, '');
    this.apiKey = cfg.apiKey;
    this.extraHeaders = cfg.headers ?? {};
    this.ctx = { fetch: cfg.fetch ?? fetch, providerId: cfg.id };
  }

  private async authHeaders(): Promise<Record<string, string>> {
    const key = await resolveKey(this.apiKey);
    return { ...this.extraHeaders, ...bearer(key) };
  }

  async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    const headers = await this.authHeaders();
    const res = await getJSON<OpenAIModelsResponse>(
      this.ctx,
      `${this.baseURL}/models`,
      headers,
      signal,
    );
    return (res.data ?? []).map((m) => ({ id: m.id, name: m.id, raw: m }));
  }

  async *chat(req: ChatRequest, opts?: ChatOptions): AsyncIterable<ChatChunk> {
    const headers = await this.authHeaders();
    const body = this.buildChatBody(req);
    const res = await postStream(
      this.ctx,
      `${this.baseURL}/chat/completions`,
      body,
      headers,
      opts?.signal,
    );
    yield* openaiEventsToChunks(parseSSE(readableToBytes(res.body!)));
  }

  async embed(req: EmbedRequest, opts?: ChatOptions): Promise<EmbedResponse> {
    const headers = await this.authHeaders();
    const res = await postJSON<OpenAIEmbeddingsResponse>(
      this.ctx,
      `${this.baseURL}/embeddings`,
      { model: req.model, input: req.input },
      headers,
      opts?.signal,
    );
    const sorted = (res.data ?? []).slice().sort((a, b) => a.index - b.index);
    const out: EmbedResponse = {
      model: res.model ?? req.model,
      embeddings: sorted.map((d) => d.embedding),
    };
    if (res.usage) {
      const usage: Usage = {};
      if (res.usage.prompt_tokens !== undefined) usage.promptTokens = res.usage.prompt_tokens;
      if (res.usage.total_tokens !== undefined) usage.totalTokens = res.usage.total_tokens;
      out.usage = usage;
    }
    return out;
  }

  async health(signal?: AbortSignal): Promise<HealthStatus> {
    const start = Date.now();
    try {
      const models = await this.listModels(signal);
      return { ok: true, latencyMs: Date.now() - start, models: models.length };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        detail: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private buildChatBody(req: ChatRequest): Record<string, unknown> {
    const body: Record<string, unknown> = {
      model: req.model,
      messages: req.messages.map((m) => {
        const msg: Record<string, unknown> = { role: m.role, content: m.content };
        if (m.name) msg.name = m.name;
        if (m.toolCallId) msg.tool_call_id = m.toolCallId;
        return msg;
      }),
      stream: true,
      // Ask servers that support it to include a final usage chunk.
      stream_options: { include_usage: true },
    };
    if (req.temperature !== undefined) body.temperature = req.temperature;
    if (req.topP !== undefined) body.top_p = req.topP;
    if (req.maxTokens !== undefined) body.max_tokens = req.maxTokens;
    if (req.stop && req.stop.length > 0) body.stop = req.stop;
    if (req.tools && req.tools.length > 0) body.tools = req.tools;
    if (req.extra) Object.assign(body, req.extra);
    return body;
  }
}
