/**
 * Bridge provider for the stand-alone tool app: a Next.js chat interface (the
 * app at `baseURL`, e.g. http://localhost:3000) whose `POST /api` — the route
 * in its `src/app/api/route.js` — answers a `{ messages, web? }` request with
 * the final answer as a streamed plain-text body.
 *
 * The tool owns its model and keys (it calls its own Groq endpoint), so ZeuIDE
 * needs no API key of its own: with the default base URL the security spine
 * classifies this provider as LOCAL and egress to it is not gated or counted
 * against consent. If `zeuide.ai.baseUrl` points somewhere remote, the normal
 * cloud-egress rules apply (consent required).
 *
 * The tool's chat route also gates on an Origin/Referer matching the request
 * host (`isAllowedOrigin`), so the provider sends `Referer` pointing at its
 * own app origin.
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
import { readableToBytes } from './stream.js';

export interface ZeuserviceConfig {
    /** Base URL of the tool app, e.g. "http://localhost:3000". */
    baseURL: string;
    /** Inject a custom fetch (tests / proxies). Defaults to global fetch. */
    fetch?: FetchLike;
}

/** The tool's single chat model. Its POST handler ignores the model field, so
 * the id is informational for ZeuIDE's status/auto-pick. */
const TOOL_MODELS: ModelInfo[] = [{ id: 'openai/gpt-oss-120b' }];

/** Subset of the tool's POST /api body we control. */
interface ZeuserviceChatBody {
    messages: ChatRequest['messages'];
    web?: boolean | 'always';
}

export class ZeuserviceProvider implements LLMProvider {
    readonly id = 'zeuservice';
    private readonly baseURL: string;
    private readonly ctx: HttpContext;

    constructor(cfg: ZeuserviceConfig) {
        const base = cfg.baseURL.trim().replace(/\/+$/, '');
        if (!base) {
            throw new Error('ZeuserviceProvider requires a base URL of the tool app (e.g. http://localhost:3000)');
        }
        this.baseURL = base;
        this.ctx = { fetch: cfg.fetch ?? fetch, providerId: this.id };
    }

    async listModels(): Promise<ModelInfo[]> {
        // The tool has no /models route — it serves exactly one model — so
        // list it statically instead of probing the app.
        return TOOL_MODELS.map((m) => ({ id: m.id }));
    }

    async *chat(req: ChatRequest, opts?: ChatOptions): AsyncIterable<ChatChunk> {
        const body: ZeuserviceChatBody = {
            messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
        };
        // The tool's `web` flag: true = automatic live-web enrichment,
        // 'always' = force a search, false = off. Unset = the tool's own
        // auto-detection.
        const web = req.extra?.web;
        if (typeof web === 'boolean' || web === 'always') {
            body.web = web;
        }
        const res = await postStream(
            this.ctx,
            `${this.baseURL}/api`,
            body,
            { referer: `${this.baseURL}/` },
            opts?.signal,
        );
        // The tool streams the answer as raw text (no usage/finish metadata).
        const decoder = new TextDecoder();
        for await (const bytes of readableToBytes(res.body!)) {
            const delta = decoder.decode(bytes, { stream: true });
            if (delta !== '') {
                yield { delta };
            }
        }
        const tail = decoder.decode();
        if (tail !== '') {
            yield { delta: tail };
        }
    }

    async health(signal?: AbortSignal): Promise<HealthStatus> {
        // `GET /api/browse` answers { ok: true } without calling the LLM — a
        // cheap liveness probe for the app.
        const start = Date.now();
        try {
            const res = await getJSON<{ ok?: boolean }>(this.ctx, `${this.baseURL}/api/browse`, {}, signal);
            if (res.ok !== true) {
                throw new Error('tool app reported not-ok');
            }
            return { ok: true, latencyMs: Date.now() - start, models: TOOL_MODELS.length };
        } catch (err) {
            return {
                ok: false,
                latencyMs: Date.now() - start,
                detail: err instanceof Error ? err.message : String(err),
            };
        }
    }
}
