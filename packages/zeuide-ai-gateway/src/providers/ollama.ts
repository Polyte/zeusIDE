/**
 * Native Ollama adapter. Ollama is NOT OpenAI-compatible on its primary API, so
 * it gets its own adapter.
 *
 * Endpoints (relative to `baseURL`, default http://localhost:11434):
 *   GET  /api/tags         -> list local models
 *   POST /api/chat         (stream:true -> NDJSON)
 *   POST /api/embeddings   -> single embedding per request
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
} from '../core/types.js';
import { getJSON, postJSON, postStream, type FetchLike, type HttpContext } from './http.js';
import { parseNDJSON, readableToBytes } from './stream.js';

export interface OllamaConfig {
  id?: string;
  /** Default http://localhost:11434 (OLLAMA_HOST style). No trailing /v1. */
  baseURL?: string;
  fetch?: FetchLike;
}

interface OllamaTagsResponse {
  models?: Array<{
    name: string;
    model?: string;
    details?: { parameter_size?: string };
    [k: string]: unknown;
  }>;
}

interface OllamaChatEvent {
  model?: string;
  message?: { role?: string; content?: string };
  done?: boolean;
  done_reason?: string;
  prompt_eval_count?: number;
  eval_count?: number;
}

interface OllamaEmbeddingsResponse {
  embedding?: number[];
}

/** Map parsed Ollama NDJSON events to unified ChatChunks. Exported for tests. */
export async function* ollamaEventsToChunks(
  events: AsyncIterable<unknown>,
): AsyncIterable<ChatChunk> {
  for await (const raw of events) {
    const ev = raw as OllamaChatEvent;
    const delta = ev.message?.content ?? '';
    const chunk: ChatChunk = { delta, raw };
    if (ev.model) chunk.model = ev.model;
    if (ev.done) {
      chunk.finishReason = ev.done_reason === 'length' ? 'length' : 'stop';
      if (ev.prompt_eval_count !== undefined || ev.eval_count !== undefined) {
        const promptTokens = ev.prompt_eval_count ?? 0;
        const completionTokens = ev.eval_count ?? 0;
        chunk.usage = {
          promptTokens,
          completionTokens,
          totalTokens: promptTokens + completionTokens,
        };
      }
    }
    // Keep done chunks even when their text is empty (they carry usage/finish).
    if (chunk.delta === '' && chunk.finishReason === undefined && chunk.usage === undefined) {
      continue;
    }
    yield chunk;
  }
}

export class OllamaProvider implements LLMProvider {
  readonly id: string;
  private readonly baseURL: string;
  private readonly ctx: HttpContext;

  constructor(cfg: OllamaConfig = {}) {
    this.id = cfg.id ?? 'ollama';
    this.baseURL = (cfg.baseURL ?? 'http://localhost:11434').replace(/\/+$/, '');
    this.ctx = { fetch: cfg.fetch ?? fetch, providerId: this.id };
  }

  async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    const res = await getJSON<OllamaTagsResponse>(this.ctx, `${this.baseURL}/api/tags`, {}, signal);
    return (res.models ?? []).map((m) => ({ id: m.name, name: m.name, raw: m }));
  }

  async *chat(req: ChatRequest, opts?: ChatOptions): AsyncIterable<ChatChunk> {
    const body = this.buildChatBody(req);
    const res = await postStream(this.ctx, `${this.baseURL}/api/chat`, body, {}, opts?.signal);
    yield* ollamaEventsToChunks(parseNDJSON(readableToBytes(res.body!)));
  }

  async embed(req: EmbedRequest, opts?: ChatOptions): Promise<EmbedResponse> {
    const inputs = Array.isArray(req.input) ? req.input : [req.input];
    // Ollama /api/embeddings takes a single prompt; issue one call per input.
    const embeddings: number[][] = [];
    for (const prompt of inputs) {
      const res = await postJSON<OllamaEmbeddingsResponse>(
        this.ctx,
        `${this.baseURL}/api/embeddings`,
        { model: req.model, prompt },
        {},
        opts?.signal,
      );
      embeddings.push(res.embedding ?? []);
    }
    return { model: req.model, embeddings };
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
    const options: Record<string, unknown> = {};
    if (req.temperature !== undefined) options.temperature = req.temperature;
    if (req.topP !== undefined) options.top_p = req.topP;
    if (req.maxTokens !== undefined) options.num_predict = req.maxTokens;
    if (req.stop && req.stop.length > 0) options.stop = req.stop;

    const body: Record<string, unknown> = {
      model: req.model,
      messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
      stream: true,
    };
    if (Object.keys(options).length > 0) body.options = options;
    if (req.tools && req.tools.length > 0) body.tools = req.tools;
    if (req.extra) Object.assign(body, req.extra);
    return body;
  }
}
