/**
 * ZeuIDE Agent Mode panel — a Theia ReactWidget.
 *
 * Controls: an agent picker (the 8 specialized agents), a mode picker
 * (Ask / Edit / Agent), a task prompt, and Run / Stop. Below: a live execution
 * log (plan steps, tool calls with args, streamed assistant text, tool results),
 * inline approval prompts (file write/delete show a diff; commands show the
 * command text) with Approve / Reject, a checkpoint list with Rollback, and a
 * token/step usage indicator.
 *
 * All model work, tool execution and file I/O happen in the backend; this widget
 * only speaks the RPC protocol. Nothing side-effecting runs until the user
 * approves it (per the active mode's policy).
 */

import * as React from '@theia/core/shared/react';
import { structuredPatch, type ParsedDiff } from 'diff';
import { injectable, inject, postConstruct } from '@theia/core/shared/inversify';
import { ReactWidget, Message } from '@theia/core/lib/browser/widgets';
import { CommandService, MessageService } from '@theia/core/lib/common';
import {
    ZeuAgentService,
    ZeuAgentStatus,
    ZeuAgentInfo,
    ZeuAgentMode,
    ZeuAgentEvent,
    ZeuPendingAction,
    ZeuCheckpoint,
    ZeuAgentUsage,
    ZeuAgentRunResult,
} from '../common/agent-protocol';
import { ZeuAgentClientImpl } from './agent-mode-client';
import { ZeuAgentConfigReader } from './agent-mode-preferences';

export const AGENT_MODE_WIDGET_ID = 'zeuide-agent-mode';

interface LogEntry {
    kind: 'plan' | 'step' | 'tool-call' | 'tool-result' | 'assistant' | 'approval' | 'info' | 'error';
    text: string;
    detail?: string;
    denied?: boolean;
    ok?: boolean;
}

interface PendingApproval {
    actionId: string;
    action: ZeuPendingAction;
    patch?: ParsedDiff;
}

@injectable()
export class AgentModeWidget extends ReactWidget {

    @inject(ZeuAgentService)
    protected readonly agentService: ZeuAgentService;

    @inject(ZeuAgentClientImpl)
    protected readonly client: ZeuAgentClientImpl;

    @inject(MessageService)
    protected readonly messageService: MessageService;

    @inject(CommandService)
    protected readonly commands: CommandService;

    @inject(ZeuAgentConfigReader)
    protected readonly configReader: ZeuAgentConfigReader;

    protected agents: ZeuAgentInfo[] = [];
    protected selectedAgent = 'developer';
    protected selectedMode: ZeuAgentMode = 'agent';
    protected multiAgent = false;
    protected prompt = '';
    protected planDraft: string | undefined;
    protected status: ZeuAgentStatus | undefined;

    protected running = false;
    protected activeTaskId: string | undefined;
    protected disposeStream: (() => void) | undefined;

    protected log: LogEntry[] = [];
    protected pending: PendingApproval[] = [];
    protected checkpoints: ZeuCheckpoint[] = [];
    protected usage: ZeuAgentUsage = {};
    protected currentStep = 0;

    @postConstruct()
    protected init(): void {
        this.id = AGENT_MODE_WIDGET_ID;
        this.title.label = 'Agent Mode';
        this.title.caption = 'ZeuIDE Agent Mode';
        this.title.iconClass = 'codicon codicon-robot';
        this.title.closable = true;
        this.node.tabIndex = 0;
        this.addClass('zeuide-agent-widget');
        this.selectedMode = this.configReader.defaultMode;
        this.update();
        void this.refreshStatus();
        void this.refreshAgents();
    }

    protected onActivateRequest(msg: Message): void {
        super.onActivateRequest(msg);
        this.node.focus();
    }

    async refreshStatus(): Promise<void> {
        try {
            this.status = await this.agentService.getStatus();
        } catch {
            this.status = undefined;
        }
        this.update();
    }

    async refreshAgents(): Promise<void> {
        try {
            this.agents = await this.agentService.listAgents();
            if (this.agents.length && !this.agents.some(a => a.id === this.selectedAgent)) {
                this.selectedAgent = this.agents[0].id;
            }
        } catch {
            this.agents = [];
        }
        this.update();
    }

    protected newTaskId(): string {
        return `task-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    }

    protected addLog(entry: LogEntry): void {
        this.log.push(entry);
        this.update();
    }

    protected async run(approvedSteps?: string[]): Promise<void> {
        const text = this.prompt.trim();
        if (!text || this.running) {
            return;
        }
        if (!this.status?.workspaceRoot) {
            this.messageService.warn('Open a folder/workspace before running an agent task.');
        }
        const mode = approvedSteps ? 'agent' : this.selectedMode;
        this.planDraft = undefined;
        this.log = [];
        this.pending = [];
        this.checkpoints = [];
        this.usage = {};
        this.currentStep = 0;
        this.running = true;
        this.addLog({ kind: 'info', text: `▶ Running "${this.selectedAgent}" agent in ${mode} mode` });

        const taskId = this.newTaskId();
        this.activeTaskId = taskId;

        let assistantBuf: LogEntry | undefined;

        this.disposeStream = this.client.register(taskId, {
            onEvent: (event: ZeuAgentEvent) => {
                this.handleEvent(event, buf => { assistantBuf = buf; }, () => assistantBuf);
            },
            onApprovalRequest: (actionId, action) => {
                const patch = action.before !== undefined && action.after !== undefined
                    ? structuredPatch('', '', action.before, action.after, undefined, undefined, { context: 3, maxEditLength: 1200 })
                    : undefined;
                this.pending.push({ actionId, action, patch });
                this.addLog({ kind: 'approval', text: `⏸ Approval needed: ${action.summary}` });
            },
            onDone: (result: ZeuAgentRunResult) => this.finishTask(result),
            onError: (message: string) => {
                this.addLog({ kind: 'error', text: `Error: ${message}` });
                this.finishTask(undefined);
            },
        });

        try {
            await this.agentService.startTask(taskId, {
                agentId: this.selectedAgent,
                mode,
                prompt: text,
                multiAgent: this.multiAgent,
                approvedSteps,
            });
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            this.addLog({ kind: 'error', text: `Error: ${message}` });
            this.finishTask(undefined);
        }
    }

    protected handleEvent(
        event: ZeuAgentEvent,
        setBuf: (buf: LogEntry | undefined) => void,
        getBuf: () => LogEntry | undefined,
    ): void {
        switch (event.type) {
            case 'plan-created':
                this.addLog({
                    kind: 'plan',
                    text: `Plan (${event.steps.length} step${event.steps.length === 1 ? '' : 's'})`,
                    detail: event.steps.map((s, i) => `${i + 1}. ${s.title}${s.agentId ? `  [${s.agentId}]` : ''}`).join('\n'),
                });
                break;
            case 'step-started':
                this.currentStep = event.stepIndex;
                setBuf(undefined);
                this.addLog({ kind: 'step', text: `Step ${event.stepIndex + 1} · [${event.agentId}] ${event.title}` });
                break;
            case 'model-chunk': {
                let buf = getBuf();
                if (!buf) {
                    buf = { kind: 'assistant', text: '' };
                    this.log.push(buf);
                    setBuf(buf);
                }
                buf.text += event.delta;
                this.update();
                break;
            }
            case 'tool-called':
                setBuf(undefined);
                this.addLog({
                    kind: 'tool-call',
                    text: `→ ${event.tool}`,
                    detail: this.formatArgs(event.args),
                });
                break;
            case 'tool-result':
                this.addLog({
                    kind: 'tool-result',
                    text: `${event.result.ok ? '✓' : (event.result.denied ? '⛔' : '✗')} ${event.tool}`,
                    detail: event.result.content,
                    ok: event.result.ok,
                    denied: event.result.denied,
                });
                break;
            case 'approval-decided':
                this.addLog({ kind: 'info', text: `${event.approved ? '✓ Approved' : '⛔ Rejected'}: ${event.action.summary}` });
                break;
            case 'step-finished':
                this.mergeUsage(event.usage);
                break;
            case 'retry':
                this.addLog({ kind: 'info', text: `↻ Retry step ${event.stepIndex + 1} (attempt ${event.attempt}): ${event.error}` });
                break;
            case 'budget-exceeded':
                this.addLog({ kind: 'info', text: `Budget: ${event.reason}` });
                break;
            case 'cancelled':
                this.addLog({ kind: 'info', text: `Cancelled: ${event.reason}` });
                break;
            case 'error':
                this.addLog({ kind: 'error', text: `Error${event.stepIndex !== undefined ? ` (step ${event.stepIndex + 1})` : ''}: ${event.error}` });
                break;
            case 'cloud-consent-required':
                void this.reviewCloudConsent(event.providerId, event.workspace);
                break;
            case 'text-only-model':
                this.addLog({ kind: 'info', text: `“${event.model}” does not support tools. This run can answer in text only. Select a tool-capable model for file edits or terminal commands.` });
                break;
            case 'done':
                this.mergeUsage(event.usage);
                break;
            default:
                break;
        }
    }

    protected async reviewCloudConsent(providerId: string, workspace: string): Promise<void> {
        const action = await this.messageService.warn(`Cloud provider “${providerId}” needs permission to receive data from this workspace.`, 'Review consent');
        if (action === 'Review consent') {
            await this.commands.executeCommand('zeuide.security.grantConsent', providerId, workspace);
        }
    }

    protected mergeUsage(u: ZeuAgentUsage): void {
        this.usage = {
            promptTokens: u.promptTokens ?? this.usage.promptTokens,
            completionTokens: u.completionTokens ?? this.usage.completionTokens,
            totalTokens: u.totalTokens ?? this.usage.totalTokens,
        };
        this.update();
    }

    protected formatArgs(args: unknown): string {
        try {
            return JSON.stringify(args, null, 2);
        } catch {
            return String(args);
        }
    }

    protected async finishTask(result: ZeuAgentRunResult | undefined): Promise<void> {
        this.running = false;
        this.disposeStream?.();
        this.disposeStream = undefined;
        if (result) {
            this.usage = result.usage ?? this.usage;
            this.checkpoints = result.checkpoints ?? [];
            if (result.reviewPlan) {
                this.planDraft = result.reviewPlan.join('\n');
                this.update();
                return;
            }
            this.addLog({ kind: 'info', text: `■ Done (${result.stopReason}) · ${result.stepCount} step(s)` });
        }
        // Refresh checkpoints for rollback regardless.
        const id = this.activeTaskId;
        if (id) {
            try {
                this.checkpoints = await this.agentService.listCheckpoints(id);
            } catch { /* ignore */ }
        }
        this.update();
    }

    protected async approve(actionId: string, approved: boolean): Promise<void> {
        this.pending = this.pending.filter(p => p.actionId !== actionId);
        this.update();
        try {
            await this.agentService.approve(actionId, approved);
        } catch (err) {
            this.messageService.error(`Approval failed: ${err instanceof Error ? err.message : String(err)}`);
        }
    }

    protected async stop(): Promise<void> {
        const id = this.activeTaskId;
        if (id) {
            try {
                await this.agentService.cancel(id);
            } catch { /* ignore */ }
        }
    }

    protected async rollback(checkpointId: string): Promise<void> {
        const id = this.activeTaskId;
        if (!id) {
            return;
        }
        try {
            const paths = await this.agentService.rollback(id, checkpointId);
            this.addLog({ kind: 'info', text: `↺ Rolled back ${paths.length} file op(s): ${paths.join(', ') || '(none)'}` });
            this.checkpoints = await this.agentService.listCheckpoints(id);
            this.update();
        } catch (err) {
            this.messageService.error(`Rollback failed: ${err instanceof Error ? err.message : String(err)}`);
        }
    }

    // --- render ---

    protected render(): React.ReactNode {
        return (
            <div className='zeuide-agent'>
                {this.renderHeader()}
                {this.renderControls()}
                {this.renderApprovals()}
                {this.renderLog()}
                {this.renderCheckpoints()}
                {this.renderFooter()}
            </div>
        );
    }

    protected renderHeader(): React.ReactNode {
        const s = this.status;
        const dot = s ? (s.healthy ? '🟢' : '🔴') : '⚪';
        const label = s ? `${s.provider} · ${s.model}${s.usingMock ? ' (mock)' : ''}` : 'provider: unknown';
        const root = s?.workspaceRoot ? s.workspaceRoot.replace(/^file:\/\//, '') : '(no workspace)';
        return (
            <div className='zeuide-agent-header'>
                <span className='zeuide-agent-status' title={s?.detail || ''}>{dot} {label}</span>
                <span className='zeuide-agent-root' title={root}>📁 {root}</span>
                <button className='theia-button secondary' title='Refresh status' onClick={() => void this.refreshStatus()}>⟳</button>
            </div>
        );
    }

    protected renderControls(): React.ReactNode {
        return (
            <div className='zeuide-agent-controls'>
                <div className='zeuide-agent-row'>
                    <label>Agent
                        <select
                            className='theia-select'
                            value={this.selectedAgent}
                            disabled={this.running}
                            onChange={e => { this.selectedAgent = e.target.value; this.update(); }}
                        >
                            {this.agents.map(a => <option key={a.id} value={a.id}>{a.role}</option>)}
                        </select>
                    </label>
                    <label>Mode
                        <select
                            className='theia-select'
                            value={this.selectedMode}
                            disabled={this.running}
                            onChange={e => { this.selectedMode = e.target.value as ZeuAgentMode; this.update(); }}
                        >
                            <option value='ask'>Ask (no tools)</option>
                            <option value='plan'>Plan (review first)</option>
                            <option value='edit'>Edit (approve writes)</option>
                            <option value='agent'>Agent (approve all)</option>
                        </select>
                    </label>
                </div>
                <textarea
                    className='theia-input zeuide-agent-prompt'
                    placeholder='Describe the task for the agent…  (e.g. "create a file hello.txt containing the text HELLO")'
                    rows={3}
                    value={this.prompt}
                    disabled={this.running}
                    onChange={e => { this.prompt = e.target.value; this.planDraft = undefined; this.update(); }}
                    onKeyDown={e => {
                        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                            e.preventDefault();
                            void this.run();
                        }
                    }}
                />
                <div className='zeuide-agent-row'>
                    <label>
                        <input
                            type='checkbox'
                            checked={this.multiAgent}
                            disabled={this.running}
                            onChange={e => { this.multiAgent = e.target.checked; this.update(); }}
                        />
                        {' '}Multi-agent team (route each step to a specialized agent)
                    </label>
                </div>
                <div className='zeuide-agent-buttons'>
                    {this.running
                        ? <button className='theia-button' onClick={() => void this.stop()}>Stop</button>
                        : <button className='theia-button' onClick={() => void this.run()}>{this.selectedMode === 'plan' ? 'Generate plan' : 'Run'}</button>}
                </div>
                {this.selectedMode === 'plan' && this.planDraft !== undefined && this.renderPlanReview(this.planDraft)}
            </div>
        );
    }

    protected renderPlanReview(draft: string): React.ReactNode {
        const steps = draft.split('\n').map(step => step.trim()).filter(Boolean);
        return <div className='zeuide-agent-approval'>
            <label className='zeuide-agent-approval-title' htmlFor='zeuide-agent-plan-review'>Review plan</label>
            <textarea
                id='zeuide-agent-plan-review'
                className='theia-input zeuide-agent-prompt'
                rows={6}
                value={draft}
                onChange={event => { this.planDraft = event.target.value; this.update(); }}
            />
            <button className='theia-button' disabled={this.running || !steps.length} onClick={() => void this.run(steps)}>Run reviewed plan</button>
        </div>;
    }

    protected renderApprovals(): React.ReactNode {
        if (this.pending.length === 0) {
            return null;
        }
        return (
            <div className='zeuide-agent-approvals'>
                {this.pending.map(p => (
                    <div key={p.actionId} className='zeuide-agent-approval'>
                        <div className='zeuide-agent-approval-title'>Approve {p.action.kind}: {p.action.summary}</div>
                        {this.renderActionBody(p)}
                        <div className='zeuide-agent-approval-buttons'>
                            <button className='theia-button' onClick={() => void this.approve(p.actionId, true)}>Approve</button>
                            <button className='theia-button secondary' onClick={() => void this.approve(p.actionId, false)}>Reject</button>
                        </div>
                    </div>
                ))}
            </div>
        );
    }

    protected renderActionBody({ action, patch }: PendingApproval): React.ReactNode {
        if (action.kind === 'command') {
            return <pre className='zeuide-agent-cmd'>$ {action.command}</pre>;
        }
        if (action.kind === 'write' || action.kind === 'delete') {
            return (
                <div className='zeuide-agent-diff'>
                    <div className='zeuide-agent-diff-path'>{action.path}</div>
                    {!patch
                        ? <div>{action.previewError ?? 'This change is too large to display as a diff.'}</div>
                        : patch.hunks.length === 0
                            ? <div>No text changes.</div>
                            : <pre aria-label='Proposed file diff'>
                                {patch.hunks.map(hunk => <React.Fragment key={`${hunk.oldStart}:${hunk.newStart}`}>
                                    <span className='zeuide-diff-hunk'>@@ -{hunk.oldStart},{hunk.oldLines} +{hunk.newStart},{hunk.newLines} @@{'\n'}</span>
                                    {hunk.lines.map((line, index) => <span
                                        key={index}
                                        className={line.startsWith('+') ? 'zeuide-diff-add' : line.startsWith('-') ? 'zeuide-diff-del' : undefined}
                                    >{line}{'\n'}</span>)}
                                </React.Fragment>)}
                            </pre>}
                </div>
            );
        }
        return null;
    }

    protected renderLog(): React.ReactNode {
        return (
            <div className='zeuide-agent-log'>
                {this.log.length === 0 && <div className='zeuide-agent-empty'>Pick an agent and mode, describe a task, and press Run. The execution log streams here.</div>}
                {this.log.map((e, i) => (
                    <div key={i} className={`zeuide-agent-logentry zeuide-agent-${e.kind}${e.denied ? ' denied' : ''}${e.ok === false && e.kind === 'tool-result' ? ' failed' : ''}`}>
                        <div className='zeuide-agent-logtext'>{e.text}</div>
                        {e.detail && <pre className='zeuide-agent-logdetail'>{e.detail}</pre>}
                    </div>
                ))}
            </div>
        );
    }

    protected renderCheckpoints(): React.ReactNode {
        const rollbackable = this.checkpoints.filter(c => c.changeCount > 0);
        if (this.checkpoints.length === 0) {
            return null;
        }
        return (
            <div className='zeuide-agent-checkpoints'>
                <div className='zeuide-agent-section-title'>Checkpoints</div>
                {this.checkpoints.map(c => (
                    <div key={c.id} className='zeuide-agent-checkpoint'>
                        <span>{c.label || c.id} · {c.changeCount} change(s)</span>
                        <button
                            className='theia-button secondary'
                            disabled={c.changeCount === 0}
                            title={c.changeCount === 0 ? 'Nothing to roll back' : 'Restore files to this checkpoint'}
                            onClick={() => void this.rollback(c.id)}
                        >Rollback</button>
                    </div>
                ))}
                {rollbackable.length === 0 && <div className='zeuide-agent-hint'>No file changes to roll back.</div>}
            </div>
        );
    }

    protected renderFooter(): React.ReactNode {
        const u = this.usage;
        const total = u.totalTokens ?? ((u.promptTokens ?? 0) + (u.completionTokens ?? 0));
        return (
            <div className='zeuide-agent-footer'>
                <span>Steps: {this.currentStep + (this.running ? 1 : (this.log.some(e => e.kind === 'step') ? 1 : 0))}</span>
                <span>Tokens: {total} (prompt {u.promptTokens ?? 0} / completion {u.completionTokens ?? 0})</span>
            </div>
        );
    }
}
