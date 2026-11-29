/**
 * ZeuIDE Developer Dashboard — a Theia ReactWidget (opens in the main area).
 *
 * Shows REAL data assembled by the backend DashboardService:
 *   - Recent projects (WorkspaceService) + open files (EditorManager).
 *   - AI providers + model status (live health probes) and local models.
 *   - Active AI tasks + token consumption (UsageTracker).
 *   - Workspace statistics (backend file walk) + git status (real `git status`).
 *   - Quick actions (open AI Chat, Agent Mode, Model Manager, Semantic Search,
 *     new file/terminal) wired to real commands.
 *
 * The frontend contributes the recent-project/open-file lists (those come from
 * frontend-only Theia services); everything else is computed in the backend.
 */

import * as React from '@theia/core/shared/react';
import { injectable, inject, postConstruct } from '@theia/core/shared/inversify';
import { ReactWidget, Message } from '@theia/core/lib/browser/widgets';
import { CommandRegistry, MessageService } from '@theia/core/lib/common';
import { PreferenceService } from '@theia/core/lib/common/preferences/preference-service';
import { WorkspaceService } from '@theia/workspace/lib/browser';
import { EditorManager } from '@theia/editor/lib/browser';
import URI from '@theia/core/lib/common/uri';
import {
    DashboardService,
    DashboardData,
    RecentProject,
    RecentFile,
} from '../common/dashboard-protocol';
import { ZeuModelConfigReader } from './dashboard-preferences';

export const DASHBOARD_WIDGET_ID = 'zeuide-dashboard';

function humanBytes(n?: number): string {
    if (!n || n <= 0) { return '0 B'; }
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let v = n;
    let i = 0;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

interface QuickAction {
    label: string;
    icon: string;
    /** Candidate command ids, tried in order; first existing one runs. */
    commands: string[];
}

const QUICK_ACTIONS: QuickAction[] = [
    { label: 'AI Chat', icon: 'comment-discussion', commands: ['zeuide.ai.chat.toggle'] },
    { label: 'Agent Mode', icon: 'robot', commands: ['zeuide.agent.toggle'] },
    { label: 'Model Manager', icon: 'chip', commands: ['zeuide.modelManager.toggle'] },
    { label: 'Semantic Search', icon: 'search', commands: ['zeuide.search.toggle'] },
    { label: 'Run Project', icon: 'play', commands: ['zeuide.runProject'] },
    { label: 'Start Debugging', icon: 'debug-alt', commands: ['zeuide.runDebug', 'workbench.action.debug.start'] },
    { label: 'Review Code', icon: 'eye', commands: ['zeuide.tools.review'] },
    { label: 'Generate Tests', icon: 'beaker', commands: ['zeuide.tools.tests'] },
    { label: 'Security Scan', icon: 'shield', commands: ['zeuide.tools.security'] },
    { label: 'New File', icon: 'new-file', commands: ['workspace:newFile', 'file.newFile', 'core.newUntitledFile'] },
    { label: 'New Terminal', icon: 'terminal', commands: ['terminal:new', 'terminal:new:profile'] },
];

@injectable()
export class DashboardWidget extends ReactWidget {

    @inject(DashboardService)
    protected readonly service: DashboardService;

    @inject(WorkspaceService)
    protected readonly workspaceService: WorkspaceService;

    @inject(EditorManager)
    protected readonly editorManager: EditorManager;

    @inject(CommandRegistry)
    protected readonly commands: CommandRegistry;

    @inject(MessageService)
    protected readonly messageService: MessageService;

    @inject(ZeuModelConfigReader)
    protected readonly configReader: ZeuModelConfigReader;

    @inject(PreferenceService)
    protected readonly preferences: PreferenceService;

    protected data: DashboardData | undefined;
    protected loading = false;

    @postConstruct()
    protected init(): void {
        this.id = DASHBOARD_WIDGET_ID;
        this.title.label = 'Dashboard';
        this.title.caption = 'ZeuIDE Developer Dashboard';
        this.title.iconClass = 'codicon codicon-dashboard';
        this.title.closable = true;
        this.node.tabIndex = 0;
        this.addClass('zeuide-dash-widget');
        this.update();
        void this.refresh();
    }

    protected onActivateRequest(msg: Message): void {
        super.onActivateRequest(msg);
        this.node.focus();
    }

    protected workspaceRoot(): string {
        const roots = this.workspaceService.tryGetRoots();
        return roots.length > 0 ? roots[0].resource.toString() : '';
    }

    protected async recentProjects(): Promise<RecentProject[]> {
        try {
            const uris = await this.workspaceService.recentWorkspaces();
            return uris.slice(0, 10).map(u => ({ uri: u, label: new URI(u).path.base || u }));
        } catch {
            return [];
        }
    }

    protected openFiles(): RecentFile[] {
        try {
            return this.editorManager.all
                .map(w => w.editor.uri)
                .map(u => ({ uri: u.toString(), label: u.path.base }))
                .slice(0, 20);
        } catch {
            return [];
        }
    }

    async refresh(): Promise<void> {
        this.loading = true;
        this.update();
        try {
            const recentProjects = await this.recentProjects();
            this.data = await this.service.getDashboard({
                workspaceRoot: this.workspaceRoot(),
                recentProjects,
                recentFiles: this.openFiles(),
                config: this.configReader.read(),
            });
        } catch (err) {
            this.messageService.error(`Dashboard refresh failed: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
            this.loading = false;
            this.update();
        }
    }

    protected async runAction(action: QuickAction): Promise<void> {
        for (const id of action.commands) {
            if (this.commands.getCommand(id)) {
                try {
                    await this.commands.executeCommand(id);
                    return;
                } catch (err) {
                    this.messageService.error(`"${action.label}" failed: ${err instanceof Error ? err.message : String(err)}`);
                    return;
                }
            }
        }
        this.messageService.warn(`No command available for "${action.label}".`);
    }

    protected async openFile(uri: string): Promise<void> {
        try {
            await this.editorManager.open(new URI(uri));
        } catch {
            this.messageService.warn(`Could not open ${uri}`);
        }
    }

    // ---------- render ----------

    protected render(): React.ReactNode {
        const d = this.data;
        return (
            <div className='zeuide-dash'>
                <div className='zeuide-dash-header'>
                    <span className='zeuide-dash-title'>Developer Dashboard</span>
                    <button className='theia-button secondary' disabled={this.loading}
                        onClick={() => void this.refresh()}>
                        {this.loading ? 'Refreshing…' : 'Refresh'}
                    </button>
                </div>
                {this.renderQuickActions()}
                {!d && <div className='zeuide-dash-muted'>Loading dashboard…</div>}
                {d &&
                    <div className='zeuide-dash-grid'>
                        {this.renderProviders(d)}
                        {this.renderModels(d)}
                        {this.renderUsage(d)}
                        {this.renderEditorControls()}
                        {this.renderGit(d)}
                        {this.renderStats(d)}
                        {this.renderRecent(d)}
                    </div>}
            </div>
        );
    }

    protected renderQuickActions(): React.ReactNode {
        return (
            <div className='zeuide-dash-actions'>
                {QUICK_ACTIONS.map(a => (
                    <button className='theia-button zeuide-dash-action' key={a.label}
                        onClick={() => void this.runAction(a)}>
                        <span className={`codicon codicon-${a.icon}`} /> {a.label}
                    </button>
                ))}
            </div>
        );
    }

    protected async setEditorPreference(key: string, value: boolean | number | string): Promise<void> {
        try {
            await this.preferences.updateValue(key, value);
            this.update();
        } catch (error) {
            this.messageService.error(`Could not update ${key}: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    protected async resetEditorControls(): Promise<void> {
        try {
            await Promise.all([
                this.preferences.updateValue('editor.minimap.enabled', true),
                this.preferences.updateValue('editor.wordWrap', 'off'),
                this.preferences.updateValue('editor.fontSize', 14)
            ]);
            this.update();
        } catch (error) {
            this.messageService.error(`Could not reset editor controls: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    protected renderEditorControls(): React.ReactNode {
        const minimap = this.preferences.get<boolean>('editor.minimap.enabled', true);
        const wordWrap = this.preferences.get<string>('editor.wordWrap', 'off');
        const fontSize = this.preferences.get<number>('editor.fontSize', 14);
        return <section className='zeuide-dash-card zeuide-dash-editor-controls'>
            <h3>Editor Controls</h3>
            <div className='zeuide-dash-control-row'>
                <span>Minimap</span>
                <button className={`theia-button secondary ${minimap ? 'is-on' : ''}`} aria-pressed={minimap}
                    onClick={() => void this.setEditorPreference('editor.minimap.enabled', !minimap)}>
                    <i className={`codicon codicon-${minimap ? 'check' : 'circle-slash'}`} /> {minimap ? 'On' : 'Off'}
                </button>
            </div>
            <div className='zeuide-dash-control-row'>
                <span>Word wrap</span>
                <button className={`theia-button secondary ${wordWrap !== 'off' ? 'is-on' : ''}`} aria-pressed={wordWrap !== 'off'}
                    onClick={() => void this.setEditorPreference('editor.wordWrap', wordWrap === 'off' ? 'on' : 'off')}>
                    <i className={`codicon codicon-${wordWrap === 'off' ? 'wrap' : 'check'}`} /> {wordWrap === 'off' ? 'Off' : 'On'}
                </button>
            </div>
            <div className='zeuide-dash-control-row'>
                <span>Editor text</span>
                <div className='zeuide-dash-font-controls'>
                    <button className='theia-button secondary' aria-label='Decrease editor text size' disabled={fontSize <= 10}
                        onClick={() => void this.setEditorPreference('editor.fontSize', Math.max(10, fontSize - 1))}>A−</button>
                    <output>{fontSize}px</output>
                    <button className='theia-button secondary' aria-label='Increase editor text size' disabled={fontSize >= 24}
                        onClick={() => void this.setEditorPreference('editor.fontSize', Math.min(24, fontSize + 1))}>A+</button>
                </div>
            </div>
            <button className='theia-button secondary zeuide-dash-reset-editor' onClick={() => void this.resetEditorControls()}>Reset editor layout</button>
        </section>;
    }

    protected renderProviders(d: DashboardData): React.ReactNode {
        return (
            <section className='zeuide-dash-card'>
                <h3>AI Providers</h3>
                {d.providers.length === 0 && <div className='zeuide-dash-muted'>No providers probed.</div>}
                {d.providers.map(p => (
                    <div className='zeuide-dash-line' key={p.id}>
                        <span className={`zeuide-dash-dot ${p.reachable ? 'ok' : 'down'}`} />
                        <span className='zeuide-dash-k'>{p.id}{p.active ? ' ●' : ''}</span>
                        <span className='zeuide-dash-v'>
                            {p.reachable ? `${p.latencyMs ?? '?'}ms · ${p.modelCount ?? 0} models` : 'unreachable'}
                        </span>
                    </div>
                ))}
            </section>
        );
    }

    protected renderModels(d: DashboardData): React.ReactNode {
        return (
            <section className='zeuide-dash-card'>
                <h3>Local Models <span className='zeuide-dash-muted'>({d.models.length})</span></h3>
                {d.models.length === 0 && <div className='zeuide-dash-muted'>No local models.</div>}
                {d.models.slice(0, 12).map(m => (
                    <div className='zeuide-dash-line' key={m.id}>
                        <span className='zeuide-dash-k'>{m.id}</span>
                        <span className='zeuide-dash-v'>
                            {humanBytes(m.sizeBytes)}{m.contextLength ? ` · ctx ${Math.round(m.contextLength / 1000)}K` : ''}
                            {m.capabilities && m.capabilities.length ? ` · ${m.capabilities.join('/')}` : ''}
                        </span>
                    </div>
                ))}
            </section>
        );
    }

    protected renderUsage(d: DashboardData): React.ReactNode {
        const u = d.usage;
        return (
            <section className='zeuide-dash-card'>
                <h3>AI Tasks &amp; Tokens</h3>
                <div className='zeuide-dash-line'>
                    <span className='zeuide-dash-k'>Active</span>
                    <span className='zeuide-dash-v'>{u.activeTasks.length}</span>
                </div>
                {u.activeTasks.map(t => (
                    <div className='zeuide-dash-line' key={t.id}>
                        <span className='zeuide-dash-k'>▶ {t.label}</span>
                        <span className='zeuide-dash-v'>{t.percent !== undefined ? `${t.percent}%` : 'running'}</span>
                    </div>
                ))}
                <div className='zeuide-dash-line'>
                    <span className='zeuide-dash-k'>Total tasks</span>
                    <span className='zeuide-dash-v'>{u.taskCount}</span>
                </div>
                <div className='zeuide-dash-line'>
                    <span className='zeuide-dash-k'>Tokens (p/c/total)</span>
                    <span className='zeuide-dash-v'>
                        {u.totalPromptTokens}/{u.totalCompletionTokens}/{u.totalTokens}
                    </span>
                </div>
                {u.recentTasks.slice(0, 4).map(t => (
                    <div className='zeuide-dash-line' key={t.id}>
                        <span className='zeuide-dash-k'>{t.ok ? '✓' : '✗'} {t.label}</span>
                        <span className='zeuide-dash-v'>{t.totalTokens ? `${t.totalTokens} tok` : t.kind}</span>
                    </div>
                ))}
            </section>
        );
    }

    protected renderGit(d: DashboardData): React.ReactNode {
        const g = d.git;
        return (
            <section className='zeuide-dash-card'>
                <h3>Git</h3>
                {!g.isRepo && <div className='zeuide-dash-muted'>{g.detail ?? 'Not a git repository.'}</div>}
                {g.isRepo &&
                    <>
                        <div className='zeuide-dash-line'>
                            <span className='zeuide-dash-k'>Branch</span>
                            <span className='zeuide-dash-v'>{g.branch ?? '—'}{g.head ? ` @ ${g.head}` : ''}</span>
                        </div>
                        <div className='zeuide-dash-line'>
                            <span className='zeuide-dash-k'>State</span>
                            <span className='zeuide-dash-v'>
                                {g.dirty ? `${g.changedFiles} changed` : 'clean'}
                                {(g.ahead || g.behind) ? ` · ↑${g.ahead ?? 0} ↓${g.behind ?? 0}` : ''}
                            </span>
                        </div>
                    </>}
            </section>
        );
    }

    protected renderStats(d: DashboardData): React.ReactNode {
        const s = d.stats;
        return (
            <section className='zeuide-dash-card'>
                <h3>Workspace</h3>
                {!s.hasWorkspace && <div className='zeuide-dash-muted'>No folder open.</div>}
                {s.hasWorkspace &&
                    <>
                        <div className='zeuide-dash-line'>
                            <span className='zeuide-dash-k'>Files</span>
                            <span className='zeuide-dash-v'>{s.fileCount}{s.truncated ? '+' : ''} · {humanBytes(s.totalSizeBytes)}</span>
                        </div>
                        <div className='zeuide-dash-line'>
                            <span className='zeuide-dash-k'>Folders</span>
                            <span className='zeuide-dash-v'>{s.dirCount}</span>
                        </div>
                        {s.languages.slice(0, 6).map(l => (
                            <div className='zeuide-dash-line' key={l.language}>
                                <span className='zeuide-dash-k'>{l.language}</span>
                                <span className='zeuide-dash-v'>{l.files}</span>
                            </div>
                        ))}
                    </>}
            </section>
        );
    }

    protected renderRecent(d: DashboardData): React.ReactNode {
        return (
            <section className='zeuide-dash-card'>
                <h3>Recent</h3>
                <div className='zeuide-dash-sub'>Projects</div>
                {d.recentProjects.length === 0 && <div className='zeuide-dash-muted'>None.</div>}
                {d.recentProjects.slice(0, 6).map(p => (
                    <div className='zeuide-dash-line' key={p.uri} title={p.uri}>
                        <span className='zeuide-dash-k'>{p.label}</span>
                    </div>
                ))}
                <div className='zeuide-dash-sub'>Open files</div>
                {d.recentFiles.length === 0 && <div className='zeuide-dash-muted'>None.</div>}
                {d.recentFiles.slice(0, 8).map(f => (
                    <div className='zeuide-dash-line zeuide-dash-clickable' key={f.uri} title={f.uri}
                        onClick={() => void this.openFile(f.uri)}>
                        <span className='zeuide-dash-k'>{f.label}</span>
                    </div>
                ))}
            </section>
        );
    }
}
