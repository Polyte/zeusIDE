/**
 * {@link ChatRunner} adapter over `@zeuide/ai-gateway`.
 *
 * agents-core drives the model through the `ChatRunner` port: `run(req, opts)`
 * yields `ChatChunk`s carrying text deltas AND incremental tool-call deltas.
 * The engine reassembles those into complete tool calls and executes them.
 *
 * Two paths:
 *  - TEXT-ONLY requests (planning, Ask mode): stream via the gateway
 *    `LLMProvider.chat(...)`. The gateway's native Ollama adapter preserves the
 *    raw NDJSON event on `chunk.raw`, so if a streamed tool call does appear we
 *    still recover it from `raw.message.tool_calls`.
 *  - TOOL-ENABLED requests (Edit/Agent steps) against Ollama: issue a single
 *    NON-STREAMING `/api/chat` call. Small local models (e.g. qwen2.5:0.5b) are
 *    reliable at emitting tool calls non-streaming but frequently DROP them when
 *    `stream:true` — so for correctness we collect the whole message and surface
 *    its `tool_calls`. We assemble that into one `ChatChunk` the engine consumes
 *    identically to a streamed one. OpenAI-compatible providers stream tool
 *    calls natively, so they keep the streaming path.
 *
 * This is the ONLY coupling between the Agent Mode service and real provider
 * egress, and it lives in the backend (node) process. No keys cross to the UI.
 */
import type { LLMProvider, ChatChunk as GwChunk } from '@zeuide/ai-gateway';
import type {
    ChatRunner,
    ChatRequest,
    ChatRunOpts,
    ChatChunk,
    ToolCallDelta,
} from '@zeuide/agents-core';

interface RawOllamaToolCall {
    id?: string;
    function?: { index?: number; name?: string; arguments?: unknown };
}

class OllamaToolsUnsupportedError extends Error {}

/** Pull tool-call deltas out of a raw Ollama message, if present. */
function toolCallsFrom(calls: RawOllamaToolCall[] | undefined, base: number): ToolCallDelta[] | undefined {
    if (!Array.isArray(calls) || calls.length === 0) return undefined;
    const out: ToolCallDelta[] = [];
    calls.forEach((c, i) => {
        const fn = c.function;
        if (!fn || typeof fn.name !== 'string') return;
        // Ollama emits `arguments` as a JSON OBJECT; agents-core wants the raw
        // JSON string accumulated via argumentsDelta.
        const argsStr = typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(fn.arguments ?? {});
        const delta: ToolCallDelta = {
            index: typeof fn.index === 'number' ? fn.index : base + i,
            name: fn.name,
            argumentsDelta: argsStr,
        };
        if (typeof c.id === 'string') delta.id = c.id;
        out.push(delta);
    });
    return out.length ? out : undefined;
}

export interface GatewayChatRunnerOptions {
    /** Base URL of the Ollama endpoint; enables the non-streaming tool path. */
    ollamaBaseUrl?: string;
    /** Whether the active provider is Ollama-family (uses the non-stream path). */
    ollama?: boolean;
    /** Notify the task UI when an Ollama model falls back to text only. */
    onTextOnlyModel?: (model: string) => void;
    /**
     * Fail-closed egress guard, invoked ONCE before any provider dispatch (both
     * the streaming and the non-streaming Ollama path). It must THROW
     * (e.g. `EgressDeniedError` / `SecretExposureError`) to block the request;
     * returning normally allows it. Supplied by the backend service, which owns
     * the single `EgressPolicy`/`SecretScanner` — this adapter stays free of any
     * consent/secret logic of its own.
     */
    egressGuard?: (req: ChatRequest) => void;
}

export class GatewayChatRunner implements ChatRunner {
    private readonly textOnlyModels = new Set<string>();

    constructor(
        private readonly provider: LLMProvider,
        private readonly opts: GatewayChatRunnerOptions = {},
    ) {}

    async *run(req: ChatRequest, opts?: ChatRunOpts): AsyncIterable<ChatChunk> {
        // Fail-closed security pre-flight BEFORE any socket is opened. Throws to
        // block (cloud without consent, local-only mode, or an exposed secret).
        this.opts.egressGuard?.(req);
        const hasTools = Array.isArray(req.tools) && req.tools.length > 0;
        if (hasTools && this.opts.ollama && this.opts.ollamaBaseUrl) {
            if (!this.textOnlyModels.has(req.model)) {
                try {
                    yield* this.runOllamaNonStreaming(req, opts);
                    return;
                } catch (error) {
                    if (!(error instanceof OllamaToolsUnsupportedError)) {
                        throw error;
                    }
                    this.textOnlyModels.add(req.model);
                    this.opts.onTextOnlyModel?.(req.model);
                }
            }
            yield* this.runStreaming({ ...req, tools: undefined }, opts, true);
            return;
        }
        yield* this.runStreaming(req, opts);
    }

    /** Streaming path (text-only, or non-Ollama providers). */
    private async *runStreaming(req: ChatRequest, opts?: ChatRunOpts, textOnly = false): AsyncIterable<ChatChunk> {
        const gwReq = {
            model: req.model,
            messages: req.messages,
            // Low temperature keeps planning/parsing deterministic.
            temperature: req.temperature ?? 0,
            maxTokens: req.maxTokens,
            tools: req.tools,
            extra: req.extra,
        };
        const chatOpts = opts?.signal ? { signal: opts.signal } : undefined;
        let base = 0;
        for await (const gw of this.provider.chat(gwReq as never, chatOpts) as AsyncIterable<GwChunk>) {
            const chunk: ChatChunk = { delta: gw.delta ?? '' };
            if (gw.finishReason !== undefined) {
                chunk.finishReason = textOnly && gw.finishReason === 'tool_calls' ? 'stop' : gw.finishReason;
            }
            if (gw.usage !== undefined) chunk.usage = gw.usage;
            if (textOnly) {
                yield chunk;
                continue;
            }
            if (gw.toolCalls && gw.toolCalls.length > 0) {
                chunk.toolCalls = gw.toolCalls;
                base += gw.toolCalls.length;
            } else {
                const raw = gw.raw as { message?: { tool_calls?: RawOllamaToolCall[] } } | undefined;
                const recovered = toolCallsFrom(raw?.message?.tool_calls, base);
                if (recovered) {
                    chunk.toolCalls = recovered;
                    base += recovered.length;
                }
            }
            yield chunk;
        }
    }

    /** Non-streaming Ollama path: reliable tool-call emission for small models. */
    private async *runOllamaNonStreaming(req: ChatRequest, opts?: ChatRunOpts): AsyncIterable<ChatChunk> {
        const base = (this.opts.ollamaBaseUrl ?? 'http://localhost:11434').replace(/\/+$/, '');
        const body = {
            model: req.model,
            stream: false,
            options: { temperature: req.temperature ?? 0 },
            messages: req.messages.map(m => {
                const mm: Record<string, unknown> = { role: m.role, content: m.content };
                if (m.name) mm.name = m.name;
                return mm;
            }),
            tools: req.tools,
        };
        const res = await fetch(`${base}/api/chat`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
            signal: opts?.signal,
        });
        if (!res.ok) {
            const body = await res.text().catch(() => '');
            const message = `Ollama /api/chat failed: HTTP ${res.status} ${body}`;
            if (res.status === 400) {
                let reason: unknown;
                try {
                    reason = JSON.parse(body)?.error;
                } catch { /* Preserve the original HTTP error for non-JSON responses. */ }
                if (typeof reason === 'string' && /\bdoes not support tools\.?$/i.test(reason.trim())) {
                    throw new OllamaToolsUnsupportedError(message);
                }
            }
            throw new Error(message);
        }
        const data = await res.json() as {
            message?: { content?: string; tool_calls?: RawOllamaToolCall[] };
            done_reason?: string;
            prompt_eval_count?: number;
            eval_count?: number;
        };
        const chunk: ChatChunk = { delta: data.message?.content ?? '' };
        const toolCalls = toolCallsFrom(data.message?.tool_calls, 0);
        if (toolCalls) chunk.toolCalls = toolCalls;
        chunk.finishReason = toolCalls ? 'tool_calls' : (data.done_reason === 'length' ? 'length' : 'stop');
        const promptTokens = data.prompt_eval_count ?? 0;
        const completionTokens = data.eval_count ?? 0;
        chunk.usage = { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens };
        yield chunk;
    }
}
