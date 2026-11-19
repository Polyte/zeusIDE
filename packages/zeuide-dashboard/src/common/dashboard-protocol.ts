/**
 * Shared RPC contract for the ZeuIDE Developer Dashboard.
 *
 * SECURITY SPLIT: imported by BOTH frontend and backend, so NO gateway/provider/
 * git/fs imports here — plain data only. Workspace walking, git invocation and
 * provider health all happen in the node layer.
 *
 * Recent projects / open files are supplied BY the frontend (they come from
 * Theia's WorkspaceService / EditorManager, which are frontend services) and
 * echoed back in the assembled overview, so the whole dashboard renders from a
 * single round-trip.
 */

import { ModelManagerConfig } from './model-manager-protocol';

export const ZEU_DASHBOARD_SERVICE_PATH = '/services/zeuide-dashboard';

export const DashboardService = Symbol('DashboardService');

/** Provider + local-model status, projected from the Model Manager. */
export interface DashboardProviderStatus {
    id: string;
    tier: 'local' | 'cloud';
    reachable: boolean;
    latencyMs?: number;
    modelCount?: number;
    active: boolean;
}

/** One locally-available model, summarised for the dashboard. */
export interface DashboardModel {
    id: string;
    sizeBytes?: number;
    parameterSize?: string;
    contextLength?: number;
    capabilities?: string[];
}

/** A snapshot of AI task activity + token consumption from the UsageTracker. */
export interface UsageSnapshot {
    /** Tasks currently in flight (e.g. an active model pull). */
    activeTasks: ActiveTask[];
    /** The most recent completed tasks (newest first, capped). */
    recentTasks: CompletedTask[];
    /** Aggregate token counts across all recorded tasks. */
    totalPromptTokens: number;
    totalCompletionTokens: number;
    totalTokens: number;
    /** Per-model token totals. */
    byModel: Array<{ model: string; totalTokens: number; tasks: number }>;
    /** Total number of tasks recorded since start. */
    taskCount: number;
}

export interface ActiveTask {
    id: string;
    kind: string;
    label: string;
    model?: string;
    provider?: string;
    startedAt: number;
    /** 0..100 when the task reports progress (e.g. a pull), else undefined. */
    percent?: number;
}

export interface CompletedTask {
    id: string;
    kind: string;
    label: string;
    model?: string;
    provider?: string;
    startedAt: number;
    endedAt: number;
    ok: boolean;
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
}

/** Workspace statistics from a quick backend walk. */
export interface WorkspaceStats {
    /** Whether a workspace is open. */
    hasWorkspace: boolean;
    /** Absolute fs path of the workspace root, when open. */
    rootPath?: string;
    /** Total files counted (excluding node_modules/.git/lib/dist etc.). */
    fileCount: number;
    /** Total directories counted. */
    dirCount: number;
    /** Sum of file sizes in bytes. */
    totalSizeBytes: number;
    /** Language breakdown (by detected language), most files first. */
    languages: Array<{ language: string; files: number }>;
    /** True when the walk stopped early at the file cap. */
    truncated: boolean;
}

/** Git repository status from `git status`. */
export interface GitStatus {
    /** Whether the workspace root is inside a git repo. */
    isRepo: boolean;
    branch?: string;
    /** Commits ahead of / behind the upstream, when an upstream is set. */
    ahead?: number;
    behind?: number;
    /** Whether there are uncommitted changes. */
    dirty?: boolean;
    /** Count of changed (staged + unstaged + untracked) entries. */
    changedFiles?: number;
    /** Short SHA of HEAD, when present. */
    head?: string;
    detail?: string;
}

/** Recent project (workspace) the user opened. */
export interface RecentProject {
    /** file:// URI string. */
    uri: string;
    /** Display label (last path segment). */
    label: string;
}

/** A currently-open / recently-opened file. */
export interface RecentFile {
    uri: string;
    label: string;
}

/** Input the frontend provides so the backend can assemble everything. */
export interface DashboardRequest {
    /** file:// URI of the workspace root, or '' when none is open. */
    workspaceRoot: string;
    /** Recent projects, read from WorkspaceService on the frontend. */
    recentProjects: RecentProject[];
    /** Open / recent files, read from EditorManager on the frontend. */
    recentFiles: RecentFile[];
    /** Non-secret AI config (from `zeuide.ai.*` prefs) so the backend's Model
     * Manager probes the provider/baseUrl the user actually configured. */
    config: ModelManagerConfig;
}

/** The full assembled dashboard payload. */
export interface DashboardData {
    providers: DashboardProviderStatus[];
    models: DashboardModel[];
    usage: UsageSnapshot;
    stats: WorkspaceStats;
    git: GitStatus;
    recentProjects: RecentProject[];
    recentFiles: RecentFile[];
    /** When this snapshot was assembled (epoch ms). */
    generatedAt: number;
}

/** The backend Dashboard service, exposed over JSON-RPC. */
export interface DashboardService {
    /** Assemble the full dashboard: providers, models, usage, stats, git. */
    getDashboard(request: DashboardRequest): Promise<DashboardData>;
}
