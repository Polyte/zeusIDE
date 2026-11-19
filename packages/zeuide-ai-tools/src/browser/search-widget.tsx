/**
 * ZeuIDE Semantic Search panel (Phase 5 UI) — a Theia ReactWidget.
 *
 * A query box, a "Build / Refresh index" control with live progress, a status
 * line (indexed file/chunk count + embed model + dimension), and a ranked
 * results list. Clicking a result opens the file at the chunk's line. All index
 * and embedding work happens in the backend; this widget only speaks RPC.
 */

import * as React from '@theia/core/shared/react';
import { injectable, inject, postConstruct } from '@theia/core/shared/inversify';
import { ReactWidget, Message } from '@theia/core/lib/browser/widgets';
import { MessageService } from '@theia/core/lib/common';
import URI from '@theia/core/lib/common/uri';
import { EditorManager } from '@theia/editor/lib/browser';
import { WorkspaceService } from '@theia/workspace/lib/browser';
import {
    IndexService,
    IndexStatus,
    IndexProgressEvent,
    SearchHit
} from '../common/protocol';
import { IndexClientImpl } from './ai-tools-client';

export const SEARCH_WIDGET_ID = 'zeuide-semantic-search';

@injectable()
export class SemanticSearchWidget extends ReactWidget {

    @inject(IndexService)
    protected readonly indexService: IndexService;

    @inject(IndexClientImpl)
    protected readonly client: IndexClientImpl;

    @inject(MessageService)
    protected readonly messageService: MessageService;

    @inject(EditorManager)
    protected readonly editorManager: EditorManager;

    @inject(WorkspaceService)
    protected readonly workspaceService: WorkspaceService;

    protected query = '';
    protected k = 8;
    protected results: SearchHit[] = [];
    protected status: IndexStatus | undefined;
    protected progress: IndexProgressEvent | undefined;
    protected building = false;
    protected searching = false;
    protected errorMsg: string | undefined;

    @postConstruct()
    protected init(): void {
        this.id = SEARCH_WIDGET_ID;
        this.title.label = 'Semantic Search';
        this.title.caption = 'ZeuIDE Semantic Search';
        this.title.iconClass = 'codicon codicon-search-fuzzy';
        this.title.closable = true;
        this.node.tabIndex = 0;
        this.addClass('zeuide-semantic-search');
        this.update();
        void this.refreshStatus();
    }

    protected onActivateRequest(msg: Message): void {
        super.onActivateRequest(msg);
        this.node.focus();
    }

    protected currentRoot(): string | undefined {
        const roots = this.workspaceService.tryGetRoots();
        if (!roots || roots.length === 0) {
            return undefined;
        }
        // Theia Path.toString() is the posix absolute fs path on Linux/macOS.
        return roots[0].resource.path.toString();
    }

    async refreshStatus(): Promise<void> {
        const root = this.currentRoot();
        if (!root) {
            this.status = undefined;
            this.update();
            return;
        }
        try {
            this.status = await this.indexService.getStatus(root);
        } catch {
            this.status = undefined;
        }
        this.update();
    }

    protected newRequestId(): string {
        return `index-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    }

    protected async build(force: boolean): Promise<void> {
        const root = this.currentRoot();
        if (!root) {
            this.messageService.warn('Open a workspace folder first to build the semantic index.');
            return;
        }
        if (this.building) {
            return;
        }
        this.building = true;
        this.errorMsg = undefined;
        this.progress = undefined;
        this.update();

        const requestId = this.newRequestId();
        const dispose = this.client.register(requestId, (e: IndexProgressEvent) => {
            this.progress = e;
            if (e.phase === 'error') {
                this.errorMsg = e.message;
            }
            this.update();
        });
        try {
            this.status = await this.indexService.indexWorkspace(requestId, root, force);
        } catch (err) {
            this.errorMsg = err instanceof Error ? err.message : String(err);
        } finally {
            dispose();
            this.building = false;
            this.update();
        }
    }

    protected async runSearch(): Promise<void> {
        const root = this.currentRoot();
        if (!root) {
            this.messageService.warn('Open a workspace folder first.');
            return;
        }
        const q = this.query.trim();
        if (!q) {
            return;
        }
        this.searching = true;
        this.errorMsg = undefined;
        this.update();
        try {
            this.results = await this.indexService.search(root, q, this.k);
            if (this.results.length === 0) {
                this.errorMsg = this.status?.indexed
                    ? 'No matches.'
                    : 'No index yet — build the index first.';
            }
        } catch (err) {
            this.errorMsg = err instanceof Error ? err.message : String(err);
            this.results = [];
        } finally {
            this.searching = false;
            this.update();
        }
    }

    protected async openHit(hit: SearchHit): Promise<void> {
        try {
            const uri = new URI(hit.path).withScheme('file');
            const line = Math.max(0, hit.startLine - 1);
            await this.editorManager.open(uri, {
                mode: 'activate',
                selection: {
                    start: { line, character: 0 },
                    end: { line, character: 0 }
                }
            });
        } catch (err) {
            this.messageService.error(`Could not open ${hit.relPath}: ${err instanceof Error ? err.message : String(err)}`);
        }
    }

    protected renderStatus(): React.ReactNode {
        const s = this.status;
        if (!s) {
            return <div className="zeuide-ss-status">No workspace open.</div>;
        }
        return (
            <div className="zeuide-ss-status">
                {s.indexed
                    ? `Indexed: ${s.fileCount} files · ${s.chunkCount} chunks`
                    : 'Not indexed yet.'}
                {' · '}
                <span title="Embedding model">{s.embedModel}{s.dimension ? ` (dim ${s.dimension})` : ''}</span>
            </div>
        );
    }

    protected renderProgress(): React.ReactNode {
        if (!this.building && !this.progress) {
            return undefined;
        }
        const p = this.progress;
        let label = 'Starting…';
        if (p) {
            if (p.phase === 'walk') {
                label = `Walking workspace… (${p.filesTotal} files)`;
            } else if (p.phase === 'scan') {
                label = `Scanning ${p.filesScanned}/${p.filesTotal} · ${p.filesToIndex} to embed`;
            } else if (p.phase === 'embed') {
                label = `Embedding ${p.chunksEmbedded}/${p.chunksTotal} chunks`;
            } else if (p.phase === 'done') {
                label = `Done · ${p.chunksTotal} chunks`;
            } else if (p.phase === 'error') {
                label = `Error: ${p.message}`;
            }
        }
        const pct = p && p.chunksTotal > 0 ? Math.round((p.chunksEmbedded / p.chunksTotal) * 100) : 0;
        return (
            <div className="zeuide-ss-progress">
                <div className="zeuide-ss-progress-label">{label}</div>
                <div className="zeuide-ss-progress-bar">
                    <div className="zeuide-ss-progress-fill" style={{ width: `${pct}%` }} />
                </div>
            </div>
        );
    }

    protected renderResults(): React.ReactNode {
        if (this.results.length === 0) {
            return undefined;
        }
        return (
            <ul className="zeuide-ss-results">
                {this.results.map((hit, i) => (
                    <li
                        key={`${hit.path}:${hit.startLine}:${i}`}
                        className="zeuide-ss-result"
                        title={`${hit.relPath}:${hit.startLine}`}
                        onClick={() => void this.openHit(hit)}
                    >
                        <div className="zeuide-ss-result-head">
                            <span className="zeuide-ss-result-path">{hit.relPath}</span>
                            <span className="zeuide-ss-result-loc">:{hit.startLine}</span>
                            <span className="zeuide-ss-result-score">{hit.score.toFixed(3)}</span>
                        </div>
                        <pre className="zeuide-ss-result-snippet">{this.snippetPreview(hit.snippet)}</pre>
                    </li>
                ))}
            </ul>
        );
    }

    protected snippetPreview(text: string): string {
        const lines = text.split('\n').slice(0, 6);
        return lines.join('\n');
    }

    protected render(): React.ReactNode {
        return (
            <div className="zeuide-ss-root">
                <div className="zeuide-ss-header">
                    <input
                        className="zeuide-ss-query theia-input"
                        type="text"
                        placeholder="Search your project semantically…"
                        value={this.query}
                        onChange={e => { this.query = e.target.value; }}
                        onKeyDown={e => { if (e.key === 'Enter') { void this.runSearch(); } }}
                    />
                    <button
                        className="theia-button"
                        disabled={this.searching || this.building}
                        onClick={() => void this.runSearch()}
                    >
                        {this.searching ? 'Searching…' : 'Search'}
                    </button>
                </div>
                <div className="zeuide-ss-actions">
                    <button
                        className="theia-button secondary"
                        disabled={this.building}
                        onClick={() => void this.build(false)}
                    >
                        {this.building ? 'Building…' : (this.status?.indexed ? 'Refresh index' : 'Build index')}
                    </button>
                    <button
                        className="theia-button secondary"
                        disabled={this.building}
                        title="Full rebuild (drops existing vectors)"
                        onClick={() => void this.build(true)}
                    >
                        Rebuild
                    </button>
                </div>
                {this.renderStatus()}
                {this.renderProgress()}
                {this.errorMsg ? <div className="zeuide-ss-error">{this.errorMsg}</div> : undefined}
                {this.renderResults()}
            </div>
        );
    }
}
