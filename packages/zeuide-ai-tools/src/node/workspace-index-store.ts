/**
 * Singleton that owns the `@zeuide/indexer` vector stores, one per workspace
 * root. Shared by both the {@link IndexServiceImpl} (semantic search UI) and the
 * {@link ToolsServiceImpl} (so tools can feed retrieved project context into
 * their prompts). Keeping the loaded indexes here — instead of on the
 * per-connection service instances — means a search and a tool run see the same
 * in-memory index.
 *
 * Backend (Node) only. Imports the engine packages; never reaches the frontend.
 */

import * as fs from 'fs';
import * as path from 'path';
import { injectable, inject } from '@theia/core/shared/inversify';
import { ILogger } from '@theia/core/lib/common/logger';
import {
    InProcessVectorStore,
    Indexer,
    Retriever,
    type IndexProgress,
    type SearchResult
} from '@zeuide/indexer';
import { ZeuToolsGateway, DEFAULT_EMBED_MODEL } from './zeu-tools-gateway';

export const INDEX_DB_REL = path.join('.zeuide', 'index.db');

export interface LoadedIndex {
    store: InProcessVectorStore;
    retriever: Retriever;
    dimension: number;
    embedModel: string;
}

export interface IndexStatusData {
    indexed: boolean;
    fileCount: number;
    chunkCount: number;
    embedModel: string;
    dimension: number;
    dbPath: string;
}

@injectable()
export class WorkspaceIndexStore {

    @inject(ILogger)
    protected readonly logger: ILogger;

    @inject(ZeuToolsGateway)
    protected readonly gw: ZeuToolsGateway;

    protected readonly loaded = new Map<string, LoadedIndex>();
    protected readonly inflight = new Map<string, AbortController>();

    /** Drop all loaded indexes (e.g. after a model/base change). */
    clear(): void {
        this.loaded.clear();
    }

    dbPath(root: string): string {
        return path.join(path.resolve(root), INDEX_DB_REL);
    }

    busy(): boolean {
        return this.inflight.size > 0;
    }

    cancel(requestId: string): void {
        const c = this.inflight.get(requestId);
        if (c) {
            c.abort();
            this.inflight.delete(requestId);
        }
    }

    /** Embed one probe string to discover the real vector dimension (and prove
     * the embed model is reachable). Returns the dimension or throws. */
    async probeDimension(): Promise<number> {
        const model = this.gw.embedModel();
        const res = await this.gw.gateway().embedTask({ model, input: 'zeuide index probe' });
        const dim = res.embeddings?.[0]?.length ?? 0;
        if (!dim) {
            throw new Error(`embedding model '${model}' returned an empty vector`);
        }
        return dim;
    }

    /** Build or refresh the index for `root`, reporting progress via `onProgress`. */
    async build(
        requestId: string,
        root: string,
        force: boolean,
        onProgress: (p: IndexProgress) => void
    ): Promise<IndexStatusData> {
        const abs = path.resolve(root);
        const controller = new AbortController();
        this.inflight.set(requestId, controller);
        const embedModel = this.gw.embedModel();
        try {
            const dimension = await this.probeDimension();
            const dbPath = this.dbPath(abs);
            fs.mkdirSync(path.dirname(dbPath), { recursive: true });
            if (force && fs.existsSync(dbPath)) {
                fs.rmSync(dbPath);
            }

            const { store } = await InProcessVectorStore.open(dbPath, embedModel, dimension);
            const indexer = new Indexer({ provider: this.gw.embeddingProvider(), store });
            await indexer.index({
                root: abs,
                batchSize: 16,
                signal: controller.signal,
                onProgress
            });
            await store.persist();

            const retriever = new Retriever({ provider: this.gw.embeddingProvider(), store });
            this.loaded.set(abs, { store, retriever, dimension, embedModel });
            const status = this.statusFromStore(abs, store, dimension, embedModel);
            this.logger.info(
                `[zeuide-tools] indexed ${abs}: ${status.fileCount} files, ${status.chunkCount} chunks ` +
                `(${embedModel}, dim ${dimension})`
            );
            return status;
        } finally {
            this.inflight.delete(requestId);
        }
    }

    protected statusFromStore(
        abs: string,
        store: InProcessVectorStore,
        dimension: number,
        embedModel: string
    ): IndexStatusData {
        return {
            indexed: store.size() > 0,
            fileCount: Object.keys(store.metadata.files).length,
            chunkCount: store.size(),
            embedModel,
            dimension,
            dbPath: this.dbPath(abs)
        };
    }

    /** Status for `root`, from the loaded index or (lazily) the persisted file. */
    status(root: string): IndexStatusData {
        const abs = path.resolve(root);
        const dbPath = this.dbPath(abs);
        const li = this.loaded.get(abs);
        if (li) {
            return this.statusFromStore(abs, li.store, li.dimension, li.embedModel);
        }
        if (fs.existsSync(dbPath)) {
            try {
                const parsed = JSON.parse(fs.readFileSync(dbPath, 'utf8')) as {
                    metadata?: { model?: string; dimension?: number; files?: Record<string, unknown> };
                    chunks?: unknown[];
                };
                return {
                    indexed: (parsed.chunks?.length ?? 0) > 0,
                    fileCount: Object.keys(parsed.metadata?.files ?? {}).length,
                    chunkCount: parsed.chunks?.length ?? 0,
                    embedModel: parsed.metadata?.model ?? this.gw.embedModel(),
                    dimension: parsed.metadata?.dimension ?? 0,
                    dbPath
                };
            } catch {
                /* fall through */
            }
        }
        return {
            indexed: false,
            fileCount: 0,
            chunkCount: 0,
            embedModel: this.gw.embedModel() || DEFAULT_EMBED_MODEL,
            dimension: 0,
            dbPath
        };
    }

    /** Ensure an index is loaded for `root` (open the persisted db if present). */
    async ensureLoaded(root: string): Promise<LoadedIndex | undefined> {
        const abs = path.resolve(root);
        const existing = this.loaded.get(abs);
        if (existing) {
            return existing;
        }
        const dbPath = this.dbPath(abs);
        if (!fs.existsSync(dbPath)) {
            return undefined;
        }
        let model = this.gw.embedModel();
        let dimension = 0;
        try {
            const parsed = JSON.parse(fs.readFileSync(dbPath, 'utf8')) as {
                metadata?: { model?: string; dimension?: number };
            };
            model = parsed.metadata?.model ?? model;
            dimension = parsed.metadata?.dimension ?? 0;
        } catch {
            return undefined;
        }
        if (!dimension) {
            return undefined;
        }
        const { store } = await InProcessVectorStore.open(dbPath, model, dimension);
        const retriever = new Retriever({ provider: this.gw.embeddingProvider(), store });
        const li: LoadedIndex = { store, retriever, dimension, embedModel: model };
        this.loaded.set(abs, li);
        return li;
    }

    /** Ranked semantic search; empty when no index exists for `root`. */
    async search(root: string, query: string, k: number): Promise<SearchResult[]> {
        const li = await this.ensureLoaded(root);
        if (!li || li.store.size() === 0) {
            return [];
        }
        return li.retriever.search(query, Math.max(1, k));
    }
}
