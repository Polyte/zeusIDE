/**
 * ZeuIDE AI dev-tool commands (Phase 7 UI).
 *
 * Registers editor commands (also in the editor context menu and the command
 * palette) that act on the current selection, or the whole file when nothing is
 * selected: Review, Generate Tests, Generate Docs, Security Scan, Explain, SQL
 * Assistant and Explain Error. Results stream into the "ZeuIDE AI Tools" output
 * channel; Review and Security findings are additionally published as Theia
 * problem markers (clickable in the Problems view, each revealing its line).
 *
 * No gateway/indexer/tools-core code runs here — the frontend only speaks RPC.
 * Retrieved project context is requested from the backend when an index exists.
 */

import { injectable, inject } from '@theia/core/shared/inversify';
import {
    Command,
    CommandContribution,
    CommandRegistry,
    MenuContribution,
    MenuModelRegistry,
    MessageService
} from '@theia/core/lib/common';
import { QuickInputService } from '@theia/core/lib/browser';
import URI from '@theia/core/lib/common/uri';
import { Diagnostic, DiagnosticSeverity, Range } from '@theia/core/shared/vscode-languageserver-protocol';
import { EditorManager, EDITOR_CONTEXT_MENU } from '@theia/editor/lib/browser';
import { OutputChannelManager, OutputChannel } from '@theia/output/lib/browser/output-channel';
import { ProblemManager } from '@theia/markers/lib/browser/problem/problem-manager';
import { WorkspaceService } from '@theia/workspace/lib/browser';
import {
    ToolsService,
    ToolKind,
    ToolRequest,
    ToolResult,
    ReviewFindingDTO,
    SecurityFindingDTO
} from '../common/protocol';
import { ToolsClientImpl } from './ai-tools-client';

const OUTPUT_CHANNEL = 'ZeuIDE AI Tools';
const MARKER_OWNER = 'zeuide-ai-tools';

export const ZeuToolsCommands = {
    REVIEW: { id: 'zeuide.tools.review', label: 'ZeuIDE: Review Selection' } as Command,
    TESTS: { id: 'zeuide.tools.tests', label: 'ZeuIDE: Generate Tests' } as Command,
    DOCS: { id: 'zeuide.tools.docs', label: 'ZeuIDE: Generate Docs' } as Command,
    SECURITY: { id: 'zeuide.tools.security', label: 'ZeuIDE: Security Scan' } as Command,
    EXPLAIN: { id: 'zeuide.tools.explain', label: 'ZeuIDE: Explain' } as Command,
    SQL: { id: 'zeuide.tools.sql', label: 'ZeuIDE: SQL Assistant (Explain Selection)' } as Command,
    DEBUG: { id: 'zeuide.tools.debug', label: 'ZeuIDE: Explain Error…' } as Command
};

interface ActiveCode {
    code: string;
    language: string;
    filePath: string;
    uri: URI;
    baseLine: number;
    hasSelection: boolean;
}

@injectable()
export class AIToolsContribution implements CommandContribution, MenuContribution {

    @inject(ToolsService)
    protected readonly toolsService: ToolsService;

    @inject(ToolsClientImpl)
    protected readonly client: ToolsClientImpl;

    @inject(EditorManager)
    protected readonly editorManager: EditorManager;

    @inject(OutputChannelManager)
    protected readonly outputChannels: OutputChannelManager;

    @inject(ProblemManager)
    protected readonly problemManager: ProblemManager;

    @inject(WorkspaceService)
    protected readonly workspaceService: WorkspaceService;

    @inject(MessageService)
    protected readonly messageService: MessageService;

    @inject(QuickInputService)
    protected readonly quickInput: QuickInputService;

    registerCommands(commands: CommandRegistry): void {
        commands.registerCommand(ZeuToolsCommands.REVIEW, { execute: () => this.runOnEditor('review') });
        commands.registerCommand(ZeuToolsCommands.TESTS, { execute: () => this.runOnEditor('tests') });
        commands.registerCommand(ZeuToolsCommands.DOCS, { execute: () => this.runOnEditor('docs') });
        commands.registerCommand(ZeuToolsCommands.SECURITY, { execute: () => this.runOnEditor('security') });
        commands.registerCommand(ZeuToolsCommands.EXPLAIN, { execute: () => this.runOnEditor('explain') });
        commands.registerCommand(ZeuToolsCommands.SQL, { execute: () => this.runOnEditor('sql') });
        commands.registerCommand(ZeuToolsCommands.DEBUG, { execute: () => this.runDebug() });
    }

    registerMenus(menus: MenuModelRegistry): void {
        const submenu = [...EDITOR_CONTEXT_MENU, 'zeuide-ai-tools'];
        menus.registerSubmenu(submenu, 'ZeuIDE AI');
        for (const cmd of [
            ZeuToolsCommands.REVIEW,
            ZeuToolsCommands.TESTS,
            ZeuToolsCommands.DOCS,
            ZeuToolsCommands.SECURITY,
            ZeuToolsCommands.EXPLAIN,
            ZeuToolsCommands.SQL,
            ZeuToolsCommands.DEBUG
        ]) {
            menus.registerMenuAction(submenu, { commandId: cmd.id, label: (cmd.label ?? cmd.id).replace(/^ZeuIDE:\s*/, '') });
        }
    }

    protected activeCode(): ActiveCode | undefined {
        const widget = this.editorManager.currentEditor;
        if (!widget) {
            return undefined;
        }
        const editor = widget.editor;
        const sel = editor.selection;
        const hasSelection = !!sel &&
            !(sel.start.line === sel.end.line && sel.start.character === sel.end.character);
        const code = hasSelection
            ? editor.document.getText({ start: sel.start, end: sel.end })
            : editor.document.getText();
        return {
            code,
            language: editor.document.languageId,
            filePath: editor.uri.path.toString(),
            uri: editor.uri,
            baseLine: hasSelection ? sel.start.line + 1 : 1,
            hasSelection
        };
    }

    protected root(): string | undefined {
        const roots = this.workspaceService.tryGetRoots();
        return roots && roots.length > 0 ? roots[0].resource.path.toString() : undefined;
    }

    protected channel(): OutputChannel {
        return this.outputChannels.getChannel(OUTPUT_CHANNEL);
    }

    protected newRequestId(kind: ToolKind): string {
        return `tool-${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    }

    protected async runOnEditor(kind: ToolKind): Promise<void> {
        const active = this.activeCode();
        if (!active) {
            this.messageService.warn('Open a file in the editor first.');
            return;
        }
        if (!active.code.trim()) {
            this.messageService.warn('Nothing to analyze (empty file/selection).');
            return;
        }
        const req: ToolRequest = {
            kind,
            code: active.code,
            language: active.language,
            filePath: active.filePath,
            baseLine: active.baseLine,
            useContext: true,
            root: this.root()
        };
        if (kind === 'sql') {
            req.sql = { mode: 'explain', query: active.code, request: active.code };
        }
        await this.execute(kind, req, active);
    }

    protected async runDebug(): Promise<void> {
        const error = await this.quickInput.input({
            prompt: 'Paste the error message or stack trace to explain',
            placeHolder: 'TypeError: cannot read properties of undefined…'
        });
        if (!error) {
            return;
        }
        const active = this.activeCode();
        const req: ToolRequest = {
            kind: 'debug',
            error,
            code: active?.code,
            language: active?.language,
            filePath: active?.filePath,
            useContext: true,
            root: this.root()
        };
        await this.execute('debug', req, active);
    }

    protected async execute(kind: ToolKind, req: ToolRequest, active: ActiveCode | undefined): Promise<void> {
        const channel = this.channel();
        channel.show({ preserveFocus: true });
        const header = (ZeuToolsCommands[kindToKey(kind)].label ?? kind).replace(/^ZeuIDE:\s*/, '');
        channel.appendLine('');
        channel.appendLine(`──────── ${header} ────────`);
        if (active) {
            channel.appendLine(`${active.hasSelection ? 'Selection of ' : 'File '}${active.filePath}${active.hasSelection ? ` @${active.baseLine}` : ''}`);
        }

        const requestId = this.newRequestId(kind);
        let streamed = false;
        const dispose = this.client.register(requestId, {
            onToken: (t: string) => { streamed = true; channel.append(t); },
            onDone: () => { /* handled by promise */ },
            onError: (m: string) => channel.appendLine(`\n[error] ${m}`)
        });
        if (streamed) {
            channel.appendLine('');
        }
        try {
            const result = await this.toolsService.run(requestId, req);
            this.renderResult(channel, result);
            if (active && (result.kind === 'review' || result.kind === 'security')) {
                this.publishMarkers(active.uri, result);
            }
        } catch (err) {
            channel.appendLine(`\n[error] ${err instanceof Error ? err.message : String(err)}`);
        } finally {
            dispose();
        }
    }

    protected renderResult(channel: OutputChannel, result: ToolResult): void {
        channel.appendLine('');
        if (!result.ok) {
            channel.appendLine(`[failed] ${result.error ?? 'unknown error'}`);
            return;
        }
        if (result.contextUsed && result.contextUsed > 0) {
            channel.appendLine(`(used ${result.contextUsed} project-context chunk${result.contextUsed === 1 ? '' : 's'})`);
        }
        channel.appendLine('── result ──');
        channel.appendLine(result.text.trim() || '(empty)');
        if (result.model) {
            channel.appendLine(`\n[model: ${result.model}${result.parseError ? ' · unparsed reply' : ''}]`);
        }
        if (result.reviewFindings || result.securityFindings) {
            const n = (result.reviewFindings ?? result.securityFindings ?? []).length;
            channel.appendLine(`[${n} finding${n === 1 ? '' : 's'} published to the Problems view]`);
        }
    }

    protected publishMarkers(uri: URI, result: ToolResult): void {
        const diagnostics: Diagnostic[] = [];
        const push = (line: number | null, severity: string, message: string, source: string) => {
            const l = Math.max(0, (line ?? 1) - 1);
            const range: Range = { start: { line: l, character: 0 }, end: { line: l, character: 200 } };
            diagnostics.push({
                range,
                severity: mapSeverity(severity),
                message,
                source
            });
        };
        if (result.reviewFindings) {
            for (const f of result.reviewFindings as ReviewFindingDTO[]) {
                push(f.line, f.severity, `[${f.category}] ${f.message}${f.suggestion ? ` — ${f.suggestion}` : ''}`, 'ZeuIDE Review');
            }
        }
        if (result.securityFindings) {
            for (const f of result.securityFindings as SecurityFindingDTO[]) {
                push(f.line, f.severity, `[${f.type}] ${f.message}${f.remediation ? ` — ${f.remediation}` : ''}`, 'ZeuIDE Security');
            }
        }
        this.problemManager.setMarkers(uri, MARKER_OWNER, diagnostics);
    }
}

function kindToKey(kind: ToolKind): keyof typeof ZeuToolsCommands {
    switch (kind) {
        case 'review': return 'REVIEW';
        case 'tests': return 'TESTS';
        case 'docs': return 'DOCS';
        case 'security': return 'SECURITY';
        case 'explain': return 'EXPLAIN';
        case 'sql': return 'SQL';
        case 'debug': return 'DEBUG';
    }
}

function mapSeverity(s: string): DiagnosticSeverity {
    const v = s.toLowerCase();
    if (v === 'critical' || v === 'high' || v === 'error' || v === 'blocker') {
        return DiagnosticSeverity.Error;
    }
    if (v === 'medium' || v === 'warning' || v === 'moderate') {
        return DiagnosticSeverity.Warning;
    }
    if (v === 'info' || v === 'information' || v === 'hint') {
        return DiagnosticSeverity.Hint;
    }
    return DiagnosticSeverity.Information;
}
