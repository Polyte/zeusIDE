/**
 * A virtual provider that presents several real providers as one catalog and
 * routes each request to the right one based on a `source/model` prefix.
 *
 * Model ids are namespaced, e.g.:
 *   ollama/qwen2.5:0.5b      -> OllamaProvider
 *   opencode/big-pickle      -> OpenCode Zen (OpenAI-compatible)
 *   venice/deepseek-v4-1-... -> Venice official API
 *
 * An unprefixed id is sent to `defaultSource` (the first source), which keeps
 * the adapter compatible with callers that still pass bare model names.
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
import { GatewayError } from '../core/errors.js';

export interface UnifiedSource {
  /** Namespace for this source's models. Must not contain '/'. */
  id: string;
  provider: LLMProvider;
}

export class UnifiedProvider implements LLMProvider {
  readonly id = 'unified';

  private readonly sources: UnifiedSource[];

  constructor(sources: UnifiedSource[]) {
    if (sources.length === 0) throw new GatewayError('unified provider needs at least one source');
    this.sources = sources;
  }

  /** Resolve a namespaced model id to its source and bare model id. */
  resolveModel(model: string): { source: UnifiedSource; model: string } {
    const slash = model.indexOf('/');
    if (slash > 0) {
      const prefix = model.slice(0, slash);
      const source = this.sources.find((s) => s.id === prefix);
      if (source) return { source, model: model.slice(slash + 1) };
      throw new GatewayError(
        `unknown model source "${prefix}" (available: ${this.sources.map((s) => s.id).join(', ')})`,
      );
    }
    return { source: this.sources[0]!, model };
  }

  async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    const results = await Promise.all(
      this.sources.map(async ({ id, provider }) => {
        try {
          const models = await provider.listModels(signal);
          return models.map((m) => ({ ...m, id: `${id}/${m.id}` }));
        } catch {
          // A source that is offline simply contributes no models; the other
          // sources still populate the unified catalog.
          return [] as ModelInfo[];
        }
      }),
    );
    return results.flat();
  }

  async *chat(req: ChatRequest, opts?: ChatOptions): AsyncIterable<ChatChunk> {
    const { source, model } = this.resolveModel(req.model);
    for await (const chunk of source.provider.chat({ ...req, model }, opts)) {
      yield chunk.model ? { ...chunk, model: `${source.id}/${chunk.model}` } : chunk;
    }
  }

  async embed(req: EmbedRequest, opts?: ChatOptions): Promise<EmbedResponse> {
    const { source, model } = this.resolveModel(req.model);
    return source.provider.embed?.({ ...req, model }, opts) ??
      Promise.reject(new GatewayError(`provider "${source.id}" does not support embeddings`));
  }

  async health(signal?: AbortSignal): Promise<HealthStatus> {
    const checks = await Promise.all(
      this.sources.map(async ({ id, provider }) => {
        try {
          return { id, status: await provider.health(signal) };
        } catch (err) {
          return { id, status: { ok: false, detail: err instanceof Error ? err.message : String(err) } };
        }
      }),
    );
    const ok = checks.filter((c) => c.status.ok);
    return {
      ok: ok.length > 0,
      latencyMs: Math.max(0, ...checks.map((c) => c.status.latencyMs ?? 0)),
      models: checks.reduce((n, c) => n + (c.status.models ?? 0), 0),
      detail: ok.length === checks.length
        ? undefined
        : `offline sources: ${checks.filter((c) => !c.status.ok).map((c) => c.id).join(', ')}`,
    };
  }
}
