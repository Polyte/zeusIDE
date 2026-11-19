/**
 * Ollama management API client (BACKEND ONLY).
 *
 * The gateway's {@link OllamaProvider} covers chat/embeddings/listModels/health,
 * but ZeuIDE's Model Manager also needs Ollama's *management* endpoints, which
 * the provider does not expose:
 *
 *   GET    /api/tags    -> list local models (+ size, details, capabilities)
 *   POST   /api/show    -> full model details (context length, parameters, …)
 *   POST   /api/pull    -> download a model (streams NDJSON progress)
 *   DELETE /api/delete  -> remove a local model
 *
 * These are the REAL Ollama endpoints. We reuse the gateway's NDJSON streaming
 * primitives (`parseNDJSON` / `readableToBytes`) for the pull progress stream so
 * the behaviour matches the chat streaming path. This module is imported only by
 * the node service — never by the frontend bundle.
 */

import { parseNDJSON, readableToBytes } from '@zeuide/ai-gateway';
import type { ModelEntry, ModelDetails, PullProgress } from '../common/model-manager-protocol';

/** Raw /api/tags row. */
interface OllamaTag {
    name: string;
    model?: string;
    size?: number;
    modified_at?: string;
    digest?: string;
    details?: {
        family?: string;
        families?: string[];
        parameter_size?: string;
        quantization_level?: string;
        context_length?: number;
        embedding_length?: number;
    };
    capabilities?: string[];
}

interface OllamaTagsResponse {
    models?: OllamaTag[];
}

/** Raw /api/show response (subset we surface). */
interface OllamaShowResponse {
    license?: string;
    modelfile?: string;
    parameters?: string;
    template?: string;
    details?: {
        family?: string;
        families?: string[];
        parameter_size?: string;
        quantization_level?: string;
    };
    model_info?: Record<string, unknown>;
    capabilities?: string[];
}

/** Raw /api/pull progress line. */
interface OllamaPullLine {
    status?: string;
    digest?: string;
    total?: number;
    completed?: number;
    error?: string;
}

export class OllamaAdmin {
    private readonly baseURL: string;

    constructor(baseURL: string) {
        this.baseURL = (baseURL || 'http://localhost:11434').replace(/\/+$/, '');
    }

    /** List local models with size + details + capabilities (GET /api/tags). */
    async listModels(signal?: AbortSignal): Promise<ModelEntry[]> {
        const res = await fetch(`${this.baseURL}/api/tags`, { method: 'GET', signal });
        if (!res.ok) {
            throw new Error(`Ollama /api/tags failed: HTTP ${res.status}`);
        }
        const body = (await res.json()) as OllamaTagsResponse;
        return (body.models ?? []).map(m => this.toEntry(m));
    }

    private toEntry(m: OllamaTag): ModelEntry {
        const d = m.details ?? {};
        const entry: ModelEntry = { id: m.name };
        if (m.size !== undefined) { entry.sizeBytes = m.size; }
        if (d.parameter_size) { entry.parameterSize = d.parameter_size; }
        if (d.quantization_level) { entry.quantization = d.quantization_level; }
        if (d.context_length !== undefined) { entry.contextLength = d.context_length; }
        if (d.family) { entry.family = d.family; }
        if (m.capabilities && m.capabilities.length > 0) { entry.capabilities = m.capabilities; }
        if (m.modified_at) { entry.modifiedAt = m.modified_at; }
        return entry;
    }

    /** Full details for one model (POST /api/show). Enriches the /api/tags row
     * with context length / architecture pulled from model_info where present. */
    async showModel(name: string, base?: ModelEntry, signal?: AbortSignal): Promise<ModelDetails> {
        const res = await fetch(`${this.baseURL}/api/show`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ model: name }),
            signal,
        });
        if (!res.ok) {
            throw new Error(`Ollama /api/show failed for '${name}': HTTP ${res.status}`);
        }
        const body = (await res.json()) as OllamaShowResponse;
        const d = body.details ?? {};
        const info = body.model_info ?? {};

        const details: ModelDetails = { id: name };
        if (base?.sizeBytes !== undefined) { details.sizeBytes = base.sizeBytes; }
        details.parameterSize = d.parameter_size ?? base?.parameterSize;
        details.quantization = d.quantization_level ?? base?.quantization;
        details.family = d.family ?? base?.family;
        if (d.families) { details.families = d.families; }
        if (body.capabilities && body.capabilities.length > 0) {
            details.capabilities = body.capabilities;
        } else if (base?.capabilities) {
            details.capabilities = base.capabilities;
        }

        // model_info keys are architecture-prefixed, e.g. 'qwen2.context_length'.
        const ctx = this.firstNumber(info, /\.context_length$/) ?? base?.contextLength;
        if (ctx !== undefined) { details.contextLength = ctx; }
        const emb = this.firstNumber(info, /\.embedding_length$/);
        if (emb !== undefined) { details.embeddingLength = emb; }
        const arch = typeof info['general.architecture'] === 'string'
            ? (info['general.architecture'] as string)
            : undefined;
        if (arch) { details.architecture = arch; }

        if (body.parameters) { details.parameters = body.parameters; }
        if (body.template) { details.template = body.template; }
        if (body.license) { details.license = body.license.split('\n').slice(0, 2).join(' ').slice(0, 200); }
        return details;
    }

    private firstNumber(info: Record<string, unknown>, suffix: RegExp): number | undefined {
        for (const [k, v] of Object.entries(info)) {
            if (suffix.test(k) && typeof v === 'number') {
                return v;
            }
        }
        return undefined;
    }

    /**
     * Download a model (POST /api/pull, stream:true). Invokes `onProgress` for
     * every NDJSON line. Returns the number of lines seen + the final status, so
     * callers can prove the streaming-progress path ran even for an
     * already-present model (Ollama still streams verify/success lines).
     */
    async pull(
        name: string,
        onProgress: (p: PullProgress) => void,
        signal?: AbortSignal,
    ): Promise<{ lineCount: number; finalStatus: string }> {
        const res = await fetch(`${this.baseURL}/api/pull`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ model: name, stream: true }),
            signal,
        });
        if (!res.ok || !res.body) {
            throw new Error(`Ollama /api/pull failed for '${name}': HTTP ${res.status}`);
        }
        let lineCount = 0;
        let finalStatus = '';
        for await (const raw of parseNDJSON(readableToBytes(res.body))) {
            const line = raw as OllamaPullLine;
            lineCount++;
            if (line.error) {
                throw new Error(`Ollama pull error: ${line.error}`);
            }
            const status = line.status ?? '';
            finalStatus = status || finalStatus;
            const progress: PullProgress = { status };
            if (line.digest) { progress.digest = line.digest; }
            if (line.total !== undefined) { progress.total = line.total; }
            if (line.completed !== undefined) { progress.completed = line.completed; }
            if (line.total && line.total > 0 && line.completed !== undefined) {
                progress.percent = Math.round((line.completed / line.total) * 100);
            }
            onProgress(progress);
        }
        return { lineCount, finalStatus };
    }

    /** Remove a local model (DELETE /api/delete). */
    async delete(name: string, signal?: AbortSignal): Promise<void> {
        const res = await fetch(`${this.baseURL}/api/delete`, {
            method: 'DELETE',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ model: name }),
            signal,
        });
        if (!res.ok) {
            const text = await res.text().catch(() => '');
            throw new Error(`Ollama /api/delete failed for '${name}': HTTP ${res.status} ${text}`.trim());
        }
    }
}
