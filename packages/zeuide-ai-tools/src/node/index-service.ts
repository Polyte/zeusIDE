/**
 * Backend implementation of {@link IndexService} (Phase 5 — semantic search).
 *
 * A thin, per-connection RPC facade over the shared {@link WorkspaceIndexStore}.
 * It streams build progress to the frontend over RPC and maps engine results to
 * the plain-data protocol shapes. All index/embedding work happens in the store
 * (and the gateway) in the backend process; the frontend never imports either.
 */

import * as path from 'path';
import { injectable, inject } from '@theia/core/shared/inversify';
import { ILogger } from '@theia/core/lib/common/logger';
import { isAbortError } from '@zeuide/ai-gateway';
import type { IndexProgress } from '@zeuide/indexer';
import {
    IndexService,
    IndexClient,
    IndexStatus,
    IndexProgressEvent,
    SearchHit,
    AIToolsConfig
} from '../common/protocol';
import { ZeuToolsGateway } from './zeu-tools-gateway';
import { WorkspaceIndexStore } from './workspace-index-store';

@injectable()
export class IndexServiceImpl implements IndexService {

    @inject(ILogger)
    protected readonly logger: ILogger;

    @inject(ZeuToolsGateway)
    protected readonly gw: ZeuToolsGateway;

    @inject(WorkspaceIndexStore)
    protected readonly store: WorkspaceIndexStore;

    protected client: IndexClient | undefined;

    setClient(client: IndexClient | undefined): void {
        this.client = client;
    }

    dispose(): void {
        this.client = undefined;
    }

    async configure(config: AIToolsConfig): Promise<void> {
        this.gw.configure(config);
        // A model/base change may invalidate loaded indexes.
        this.store.clear();
    }

    async getStatus(root: string): Promise<IndexStatus> {
        const s = this.store.status(root);
        return { ...s, building: this.store.busy() };
    }

    async indexWorkspace(requestId: string, root: string, force: boolean): Promise<IndexStatus> {
        try {
            const s = await this.store.build(requestId, root, force, (p: IndexProgress) => {
                const ev: IndexProgressEvent = {
                    phase: p.phase,
                    filesTotal: p.filesTotal,
                    filesScanned: p.filesScanned,
                    filesToIndex: p.filesToIndex,
                    chunksEmbedded: p.chunksEmbedded,
                    chunksTotal: p.chunksTotal,
                    message: this.gw.embedModel()
                };
                this.client?.onProgress(requestId, ev);
            });
            this.client?.onProgress(requestId, {
                phase: 'done',
                filesTotal: s.fileCount,
                filesScanned: s.fileCount,
                filesToIndex: s.fileCount,
                chunksEmbedded: s.chunkCount,
                chunksTotal: s.chunkCount,
                message: `${s.embedModel} · dim ${s.dimension}`
            });
            return { ...s, building: this.store.busy() };
        } catch (err) {
            if (isAbortError(err)) {
                const s = this.store.status(root);
                return { ...s, building: this.store.busy() };
            }
            const message = err instanceof Error ? err.message : String(err);
            this.logger.error(`[zeuide-tools] index ${path.resolve(root)} failed: ${message}`);
            this.client?.onProgress(requestId, {
                phase: 'error',
                filesTotal: 0,
                filesScanned: 0,
                filesToIndex: 0,
                chunksEmbedded: 0,
                chunksTotal: 0,
                message
            });
            throw new Error(message);
        }
    }

    async cancel(requestId: string): Promise<void> {
        this.store.cancel(requestId);
    }

    async search(root: string, query: string, k: number): Promise<SearchHit[]> {
        const abs = path.resolve(root);
        const results = await this.store.search(abs, query, k);
        return results.map(r => {
            const c = r.chunk;
            const absFile = path.isAbsolute(c.filePath) ? c.filePath : path.join(abs, c.filePath);
            return {
                path: absFile,
                relPath: path.relative(abs, absFile) || c.filePath,
                startLine: c.startLine,
                endLine: c.endLine,
                score: r.score,
                snippet: c.text,
                language: c.language
            };
        });
    }
}
