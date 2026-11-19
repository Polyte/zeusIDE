/**
 * Thin Google Gemini adapter. Gemini uses its own REST shape (not
 * OpenAI-compatible on the native endpoint), so it needs a dedicated adapter.
 *
 * Base: https://generativelanguage.googleapis.com/v1beta
 *   GET  /models?key=KEY
 *   POST /models/{model}:streamGenerateContent?alt=sse&key=KEY   (SSE)
 *   POST /models/{model}:embedContent?key=KEY
 *
 * Key-gated and opt-in. The free/paid status of any tier is NOT assumed here.
 */
import type {
  ChatChunk,
  ChatMessage,
  ChatOptions,
  ChatRequest,
  EmbedRequest,
  EmbedResponse,
  HealthStatus,
  LLMProvider,
  ModelInfo,
} from '../core/types.js';
import { ProviderHttpError } from '../core/errors.js';
import { postStream, resolveKey, type FetchLike, type HttpContext, type KeyProvider } from './http.js';
import { parseSSE, readableToBytes } from './stream.js';

export interface GeminiConfig {
  id?: string;
  apiKey: KeyProvider;
  /** Default https://generativelanguage.googleapis.com/v1beta */
  baseURL?: string;
  fetch?: FetchLike;
}

interface GeminiStreamEvent {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string }> };
    finishReason?: string;
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
}

/** Map Gemini SSE events to unified ChatChunks. Exported for tests. */
export async function* geminiEventsToChunks(
  events: AsyncIterable<unknown>,
): AsyncIterable<ChatChunk> {
  for await (const raw of events) {
    const ev = raw as GeminiStreamEvent;
    const cand = ev.candidates?.[0];
    const text = (cand?.content?.parts ?? []).map((p) => p.text ?? '').join('');
    const chunk: ChatChunk = { delta: text, raw };
    if (cand?.finishReason) {
      chunk.finishReason = cand.finishReason === 'MAX_TOKENS' ? 'length' : 'stop';
    }
    if (ev.usageMetadata) {
      chunk.usage = {
        promptTokens: ev.usageMetadata.promptTokenCount ?? 0,
        completionTokens: ev.usageMetadata.candidatesTokenCount ?? 0,
        totalTokens: ev.usageMetadata.totalTokenCount ?? 0,
      };
    }
    if (chunk.delta === '' && chunk.finishReason === undefined && chunk.usage === undefined) {
      continue;
    }
    yield chunk;
  }
}

function toGeminiContents(messages: ChatMessage[]): {
  systemInstruction?: { parts: Array<{ text: string }> };
  contents: Array<{ role: string; parts: Array<{ text: string }> }>;
} {
  const systemParts: Array<{ text: string }> = [];
  const contents: Array<{ role: string; parts: Array<{ text: string }> }> = [];
  for (const m of messages) {
    if (m.role === 'system') {
      systemParts.push({ text: m.content });
    } else {
      contents.push({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      });
    }
  }
  const out: ReturnType<typeof toGeminiContents> = { contents };
  if (systemParts.length > 0) out.systemInstruction = { parts: systemParts };
  return out;
}

export class GeminiProvider implements LLMProvider {
  readonly id: string;
  private readonly baseURL: string;
  private readonly apiKey: KeyProvider;
  private readonly ctx: HttpContext;

  constructor(cfg: GeminiConfig) {
    this.id = cfg.id ?? 'gemini';
    this.baseURL = (cfg.baseURL ?? 'https://generativelanguage.googleapis.com/v1beta').replace(
      /\/+$/,
      '',
    );
    this.apiKey = cfg.apiKey;
    this.ctx = { fetch: cfg.fetch ?? fetch, providerId: this.id };
  }

  private async key(): Promise<string> {
    const k = await resolveKey(this.apiKey);
    if (!k) throw new ProviderHttpError(this.id, 401, 'missing Gemini API key');
    return k;
  }

  async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    const key = await this.key();
    const res = await this.ctx.fetch(`${this.baseURL}/models?key=${encodeURIComponent(key)}`, {
      method: 'GET',
      signal,
    });
    if (!res.ok) throw new ProviderHttpError(this.id, res.status, await res.text().catch(() => undefined));
    const body = (await res.json()) as { models?: Array<{ name: string; inputTokenLimit?: number }> };
    return (body.models ?? []).map((m) => {
      const id = m.name.replace(/^models\//, '');
      const info: ModelInfo = { id, name: id, raw: m };
      if (m.inputTokenLimit !== undefined) info.contextLength = m.inputTokenLimit;
      return info;
    });
  }

  async *chat(req: ChatRequest, opts?: ChatOptions): AsyncIterable<ChatChunk> {
    const key = await this.key();
    const { systemInstruction, contents } = toGeminiContents(req.messages);
    const generationConfig: Record<string, unknown> = {};
    if (req.temperature !== undefined) generationConfig.temperature = req.temperature;
    if (req.topP !== undefined) generationConfig.topP = req.topP;
    if (req.maxTokens !== undefined) generationConfig.maxOutputTokens = req.maxTokens;
    if (req.stop && req.stop.length > 0) generationConfig.stopSequences = req.stop;

    const body: Record<string, unknown> = { contents };
    if (systemInstruction) body.systemInstruction = systemInstruction;
    if (Object.keys(generationConfig).length > 0) body.generationConfig = generationConfig;

    const url = `${this.baseURL}/models/${encodeURIComponent(req.model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(key)}`;
    const res = await postStream(this.ctx, url, body, {}, opts?.signal);
    yield* geminiEventsToChunks(parseSSE(readableToBytes(res.body!)));
  }

  async embed(req: EmbedRequest, opts?: ChatOptions): Promise<EmbedResponse> {
    const key = await this.key();
    const inputs = Array.isArray(req.input) ? req.input : [req.input];
    const embeddings: number[][] = [];
    for (const text of inputs) {
      const url = `${this.baseURL}/models/${encodeURIComponent(req.model)}:embedContent?key=${encodeURIComponent(key)}`;
      const res = await this.ctx.fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: `models/${req.model}`,
          content: { parts: [{ text }] },
        }),
        signal: opts?.signal,
      });
      if (!res.ok) throw new ProviderHttpError(this.id, res.status, await res.text().catch(() => undefined));
      const body = (await res.json()) as { embedding?: { values?: number[] } };
      embeddings.push(body.embedding?.values ?? []);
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
}
