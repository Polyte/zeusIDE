/**
 * Venice AI provider for ZeuIDE — implemented from the browser capture
 * `/home/parrot/Downloads/venice.ai.har` (REA-inspected traffic of
 * https://venice.ai).
 *
 * Evidence from the capture:
 * - POST https://outerface.venice.ai/api/inference/chat/agents/venice
 *   ?agentModelId=<model>&allowPaidImages=true&paidImagesMode=allow
 * - Body: {"input": {"messages": [...]}, "clientTools": [...]} — observed
 *   message items use Responses-API style `{type: "message", role, content:
 *   [{type: "output_text", text}]}`.
 * - Auth: no bearer token; Venice signs `x-venice-client-attestation`, plus
 *   `x-venice-distinct-id`, `x-venice-locale`, `x-venice-middleface-version`,
 *   `x-venice-version`, `x-venice-request-timestamp-ms`. For a headless IDE,
 *   supply the attestation via `extraHeaders`.
 * - Response: SSE (`text/event-stream`) with OpenAI "Responses"-style events;
 *   text deltas arrive as `event: response.output_text.delta` with
 *   `data.delta`.
 * - GET https://outerface.venice.ai/api/user/session exists as a cheap
 *   liveness/health probe (used by `health()`).
 */
import type {
  ChatChunk,
  ChatOptions,
  ChatRequest,
  HealthStatus,
  LLMProvider,
  ModelInfo,
} from '../core/types.js';
import { getJSON, postStream, type FetchLike, type HttpContext } from './http.js';
import { parseSSE, readableToBytes } from './stream.js';

export const VENICE_DEFAULT_BASE = 'https://outerface.venice.ai';
export const VENICE_DEFAULT_MODEL = 'deepseek-v4-1-flash-uncensored';

export interface VeniceConfig {
  /** Base URL. Default: https://outerface.venice.ai */
  baseURL?: string;
  /** Model id put in the chat URL. Default: VENICE_DEFAULT_MODEL. */
  modelId?: string;
  /** Extra headers sent with chat (e.g. x-venice-client-attestation). */
  extraHeaders?: Record<string, string>;
  /** Inject a custom fetch (tests / proxies). Defaults to global fetch. */
  fetch?: FetchLike;
}

/**
 * Map decoded SSE payloads from the Venice "Responses"-style stream to
 * unified ChatChunks (deltas from `response.output_text.delta` events).
 */
export async function* veniceEventsToChunks(
  events: AsyncIterable<unknown>,
): AsyncIterable<ChatChunk> {
  for await (const raw of events) {
    const ev = raw as { delta?: unknown };
    if (typeof ev?.delta === 'string' && ev.delta !== '') {
      yield { delta: ev.delta };
    }
  }
}

export class VeniceProvider implements LLMProvider {
  readonly id = 'venice';
  private readonly baseURL: string;
  private readonly modelId: string;
  private readonly extraHeaders: Record<string, string>;
  private readonly ctx: HttpContext;

  constructor(cfg: VeniceConfig = {}) {
    this.baseURL = (cfg.baseURL ?? VENICE_DEFAULT_BASE).replace(/\/+$/, '');
    this.modelId = cfg.modelId ?? VENICE_DEFAULT_MODEL;
    this.extraHeaders = { ...cfg.extraHeaders };
    this.ctx = { fetch: cfg.fetch ?? fetch, providerId: this.id };
  }

  /** Chat endpoint from the capture: agentModelId in the query. */
  chatPath(modelId = this.modelId): string {
    return `/api/inference/chat/agents/venice?agentModelId=${encodeURIComponent(modelId)}&allowPaidImages=true&paidImagesMode=allow`;
  }

  async *chat(req: ChatRequest, opts?: ChatOptions): AsyncIterable<ChatChunk> {
    const modelId = req.model ?? this.modelId;
    const body = this.buildChatBody(req, modelId);
    const res = await postStream(
      this.ctx,
      this.baseURL + this.chatPath(modelId),
      body,
      this.extraHeaders,
      opts?.signal,
    );
    yield* veniceEventsToChunks(parseSSE(readableToBytes(res.body!)));
  }

  /** No models endpoint was observed in the capture — the configured model is listed. */
  async listModels(): Promise<ModelInfo[]> {
    return [{ id: this.modelId }];
  }

  async health(signal?: AbortSignal): Promise<HealthStatus> {
    const start = Date.now();
    try {
      // Observed in the capture: GET /api/user/session as a liveness probe.
      await getJSON(this.ctx, `${this.baseURL}/api/user/session`, this.extraHeaders, signal);
      return { ok: true, latencyMs: Date.now() - start };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        detail: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /** Observed request shape: {"input": {"messages": [...]}, ...extras}. */
  private buildChatBody(req: ChatRequest, _modelId: string): Record<string, unknown> {
    return {
      input: {
        messages: req.messages.map(m => ({
          type: 'message',
          role: m.role,
          content: [{ type: 'output_text', text: m.content }],
        })),
      },
      ...(req.extra ?? {}),
    };
  }
}

export function createVenice(cfg: VeniceConfig = {}): VeniceProvider {
  return new VeniceProvider(cfg);
}
