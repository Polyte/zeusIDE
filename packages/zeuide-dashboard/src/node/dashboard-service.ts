/**
 * Backend implementation of {@link DashboardService}.
 *
 * Assembles the developer dashboard from REAL sources:
 *   - providers + local models: delegated to {@link ModelManagerServiceImpl}
 *     (live gateway health probes + Ollama /api/tags).
 *   - usage: the shared {@link usageTracker} singleton.
 *   - workspace stats: a quick backend directory walk.
 *   - git status: a real `git status` invocation.
 *
 * Recent projects / open files are supplied by the frontend (they come from
 * frontend-only Theia services) and echoed back so the UI renders in one call.
 * All provider/network/fs/git work stays in the backend.
 */

import { injectable, inject } from '@theia/core/shared/inversify';
import { ILogger } from '@theia/core/lib/common/logger';
import { FileUri } from '@theia/core/lib/common/file-uri';
import {
    DashboardService,
    DashboardRequest,
    DashboardData,
    DashboardProviderStatus,
    DashboardModel,
    UsageSnapshot,
    WorkspaceStats,
    GitStatus,
} from '../common/dashboard-protocol';
import { ModelManagerServiceImpl } from './model-manager-service';
import { usageTracker } from './usage-tracker';
import { scanWorkspace, gitStatus } from './workspace-scan';

@injectable()
export class DashboardServiceImpl implements DashboardService {

    @inject(ILogger)
    protected readonly logger: ILogger;

    @inject(ModelManagerServiceImpl)
    protected readonly modelManager: ModelManagerServiceImpl;

    async getDashboard(request: DashboardRequest): Promise<DashboardData> {
        // Ensure this (connection-local) Model Manager probes the provider the
        // user configured, not just defaults.
        if (request.config) {
            await this.modelManager.configure(request.config);
        }
        const rootPath = this.toFsPath(request.workspaceRoot);

        const [providers, models, stats, git] = await Promise.all([
            this.providers(),
            this.models(),
            this.stats(rootPath),
            this.git(rootPath),
        ]);

        return {
            providers,
            models,
            usage: this.usage(),
            stats,
            git,
            recentProjects: request.recentProjects ?? [],
            recentFiles: request.recentFiles ?? [],
            generatedAt: Date.now(),
        };
    }

    protected toFsPath(uri: string): string | undefined {
        if (!uri) {
            return undefined;
        }
        try {
            return FileUri.fsPath(uri);
        } catch {
            return undefined;
        }
    }

    protected async providers(): Promise<DashboardProviderStatus[]> {
        try {
            const list = await this.modelManager.getProviders();
            return list.map(p => ({
                id: p.id,
                tier: p.tier,
                reachable: p.reachable,
                latencyMs: p.latencyMs,
                modelCount: p.modelCount,
                active: p.active,
            }));
        } catch (err) {
            this.logger.warn(`[zeuide-dashboard] provider probe failed: ${String(err)}`);
            return [];
        }
    }

    protected async models(): Promise<DashboardModel[]> {
        try {
            const list = await this.modelManager.listModels();
            return list.map(m => ({
                id: m.id,
                sizeBytes: m.sizeBytes,
                parameterSize: m.parameterSize,
                contextLength: m.contextLength,
                capabilities: m.capabilities,
            }));
        } catch (err) {
            this.logger.warn(`[zeuide-dashboard] model listing failed: ${String(err)}`);
            return [];
        }
    }

    protected usage(): UsageSnapshot {
        const totals = usageTracker.getTotals();
        return {
            activeTasks: usageTracker.getActive(),
            recentTasks: usageTracker.getRecent(),
            totalPromptTokens: totals.promptTokens,
            totalCompletionTokens: totals.completionTokens,
            totalTokens: totals.totalTokens,
            byModel: usageTracker.getByModel(),
            taskCount: usageTracker.getTaskCount(),
        };
    }

    protected async stats(rootPath: string | undefined): Promise<WorkspaceStats> {
        if (!rootPath) {
            return {
                hasWorkspace: false,
                fileCount: 0,
                dirCount: 0,
                totalSizeBytes: 0,
                languages: [],
                truncated: false,
            };
        }
        try {
            return await scanWorkspace(rootPath);
        } catch (err) {
            this.logger.warn(`[zeuide-dashboard] workspace scan failed: ${String(err)}`);
            return {
                hasWorkspace: true,
                rootPath,
                fileCount: 0,
                dirCount: 0,
                totalSizeBytes: 0,
                languages: [],
                truncated: false,
            };
        }
    }

    protected async git(rootPath: string | undefined): Promise<GitStatus> {
        if (!rootPath) {
            return { isRepo: false };
        }
        try {
            return await gitStatus(rootPath);
        } catch (err) {
            return { isRepo: false, detail: err instanceof Error ? err.message : String(err) };
        }
    }
}
