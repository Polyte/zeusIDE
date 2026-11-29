/**
 * ZeuIDE AI chat panel — a Theia ReactWidget in the right side panel.
 *
 * It shows the user/assistant transcript, a prompt box, Send and Stop controls,
 * a live-streaming assistant reply (tokens appended as they arrive over RPC),
 * and a provider/model/health indicator. All model work happens in the backend;
 * this widget only speaks the RPC protocol.
 */

import * as React from '@theia/core/shared/react';
import { injectable, inject, postConstruct } from '@theia/core/shared/inversify';
import { ReactWidget, Message } from '@theia/core/lib/browser/widgets';
import { ConfirmDialog } from '@theia/core/lib/browser';
import { MessageService, Disposable } from '@theia/core/lib/common';
import {
    ZeuAIService,
    ZeuAIStatus,
    ZeuChatMessage,
    ZeuChatResult,
    ZeuSecretWarning,
    ZeuSecurityStatus
} from '../common/protocol';
import { ZeuAIClientImpl } from './ai-chat-client';
import { PREF_LOCAL_ONLY, PREF_MODEL, PREF_PROVIDER, PREF_SECRET_SCAN, ZeuAIConfigReader } from './ai-chat-preferences';
import { PreferenceService } from '@theia/core/lib/common/preferences/preference-service';
import { WorkspaceService } from '@theia/workspace/lib/browser';
import { EditorManager } from '@theia/editor/lib/browser';

export const AI_CHAT_WIDGET_ID = 'zeuide-ai-chat';

interface TranscriptEntry {
    role: 'user' | 'assistant';
    content: string;
    /** True while this assistant entry is still streaming. */
    streaming?: boolean;
    /** True if this assistant entry ended in an error. */
    error?: boolean;
}

@injectable()
export class AIChatWidget extends ReactWidget {

    @inject(ZeuAIService)
    protected readonly aiService: ZeuAIService;

    @inject(ZeuAIClientImpl)
    protected readonly client: ZeuAIClientImpl;

    @inject(MessageService)
    protected readonly messageService: MessageService;

    @inject(ZeuAIConfigReader)
    protected readonly configReader: ZeuAIConfigReader;

    @inject(PreferenceService)
    protected readonly preferences: PreferenceService;

    @inject(WorkspaceService)
    protected readonly workspaceService: WorkspaceService;

    @inject(EditorManager)
    protected readonly editorManager: EditorManager;

    protected transcript: TranscriptEntry[] = [];
    protected inputValue = '';
    protected attachedContext = '';
    protected busy = false;
    protected status: ZeuAIStatus | undefined;
    protected securityStatus: ZeuSecurityStatus | undefined;
    /** User-picked model id (persisted via the `zeuide.ai.model` preference). */
    protected selectedModelId: string | undefined;
    protected activeRequestId: string | undefined;
    protected disposeStream: (() => void) | undefined;
    /** Latest non-blocking secret-exposure warning (dismissible banner). */
    protected secretWarning: ZeuSecretWarning | undefined;

    @postConstruct()
    protected init(): void {
        this.id = AI_CHAT_WIDGET_ID;
        this.title.label = 'AI Chat';
        this.title.caption = 'ZeuIDE AI Chat';
        this.title.iconClass = 'codicon codicon-hubot';
        this.title.closable = false;
        this.node.tabIndex = 0;
        this.addClass('zeuide-ai-chat-widget');
        // Restore the user's saved model immediately so the dropdown never
        // flashes the backend's auto-pick (which can be a different provider).
        this.selectedModelId = this.preferences.get<string>(PREF_MODEL, '') || undefined;
        // Model/provider changes made elsewhere (e.g. Model Manager verifying
        // a custom endpoint) must update this dropdown too, not just the status.
        const disposePrefs = this.preferences.onPreferenceChanged(change => {
            if (change.preferenceName === PREF_MODEL) {
                this.selectedModelId = this.preferences.get<string>(PREF_MODEL, '') || undefined;
                this.update();
                void this.refreshStatus();
            } else if (change.preferenceName === PREF_PROVIDER) {
                this.selectedModelId = undefined;
                this.update();
                void this.refreshStatus();
            }
        });
        this.toDispose.push(Disposable.create(() => disposePrefs.dispose()));
        // Panel-level secret-warning banner (fired by the backend when a
        // cloud-bound payload contained secrets and was sent under 'warn').
        const disposeWarnings = this.client.onSecretWarningEvent(warning => {
            this.secretWarning = warning;
            this.update();
        });
        this.toDispose.push(Disposable.create(disposeWarnings));
        this.update();
        void this.refreshStatus();
    }

    protected dismissSecretWarning(): void {
        this.secretWarning = undefined;
        this.update();
    }

    protected onActivateRequest(msg: Message): void {
        super.onActivateRequest(msg);
        this.node.focus();
        // The backend may still have been starting when init() first probed it.
        // Re-read status when the panel is actually opened so a persisted
        // provider/model selection is reflected in the dropdown immediately.
        void this.refreshStatus();
    }

    async refreshStatus(): Promise<void> {
        try {
            [this.status, this.securityStatus] = await Promise.all([
                this.aiService.getStatus(), this.aiService.getSecurityStatus()
            ]);
        } catch (err) {
            this.status = undefined;
            this.securityStatus = undefined;
        }
        this.update();
    }

    /** The model to use: user selection, else the backend's (auto-picked) model. */
    protected currentModel(): string | undefined {
        return this.selectedModelId ?? this.status?.model;
    }

    /** Persist a chosen model id; the backend is updated via the preference pipeline. */
    protected async selectModel(modelId: string): Promise<void> {
        if (this.busy) {
            return;
        }
        await this.preferences.updateValue(PREF_MODEL, modelId);
        this.selectedModelId = modelId;
        this.update();
        void this.refreshStatus();
    }

    protected newRequestId(): string {
        return `chat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    }

    protected async send(): Promise<void> {
        const prompt = this.inputValue.trim();
        const text = prompt ? `${prompt}${this.attachedContext}` : this.attachedContext.trim();
        if (!text || this.busy) {
            return;
        }
        this.transcript.push({ role: 'user', content: text });
        const assistant: TranscriptEntry = { role: 'assistant', content: '', streaming: true };
        this.transcript.push(assistant);
        this.inputValue = '';
        this.attachedContext = '';
        this.busy = true;
        // Clear any prior warning; a fresh one fires if this payload warrants it.
        this.secretWarning = undefined;
        this.update();

        const requestId = this.newRequestId();
        this.activeRequestId = requestId;

        // Build the message history sent to the model from the transcript so far
        // (excluding the empty streaming assistant turn we just pushed).
        const messages: ZeuChatMessage[] = this.transcript
            .filter(e => !(e.streaming))
            .map(e => ({ role: e.role, content: e.content }));

        let finished = false;
        const finalize = (fn: () => void) => {
            if (finished) {
                return;
            }
            finished = true;
            this.disposeStream?.();
            this.disposeStream = undefined;
            this.activeRequestId = undefined;
            this.busy = false;
            fn();
            this.update();
        };

        this.disposeStream = this.client.register(requestId, {
            onToken: token => {
                assistant.content += token;
                this.update();
            },
            onDone: (result: ZeuChatResult) => {
                finalize(() => {
                    assistant.content = result.text || assistant.content;
                    assistant.streaming = false;
                });
            },
            onError: message => {
                finalize(() => {
                    assistant.streaming = false;
                    assistant.error = true;
                    assistant.content = assistant.content
                        ? `${assistant.content}\n\n[error] ${message}`
                        : `[error] ${message}`;
                });
            }
        });

        try {
            await this.aiService.chat(requestId, {
                task: 'chat',
                messages,
                model: this.selectedModelId,
                temperature: this.configReader.temperature
            });
            // onDone will have fired via the client callback; ensure finalized.
            finalize(() => { assistant.streaming = false; });
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            finalize(() => {
                assistant.streaming = false;
                assistant.error = true;
                assistant.content = assistant.content
                    ? `${assistant.content}\n\n[error] ${message}`
                    : `[error] ${message}`;
            });
        }
    }

    protected async stop(): Promise<void> {
        const id = this.activeRequestId;
        if (id) {
            try {
                await this.aiService.cancel(id);
            } catch {
                /* ignore */
            }
        }
    }

    protected attachEditorContext(selectionOnly: boolean): void {
        const widget = this.editorManager.currentEditor;
        if (!widget) {
            this.messageService.info('Open a source file in the editor first.');
            return;
        }
        const editor = widget.editor;
        const selection = editor.selection;
        const hasSelection = !!selection && !(selection.start.line === selection.end.line && selection.start.character === selection.end.character);
        if (selectionOnly && !hasSelection) {
            this.messageService.info('Select some code first, then attach the selection.');
            return;
        }
        const code = selectionOnly && selection
            ? editor.document.getText({ start: selection.start, end: selection.end })
            : editor.document.getText();
        if (!code.trim()) {
            this.messageService.info('The active editor is empty.');
            return;
        }
        const clipped = code.length > 16000 ? `${code.slice(0, 16000)}\n… [truncated]` : code;
        const label = selectionOnly ? 'selection' : editor.document.languageId;
        this.attachedContext = `\n\nContext from ${editor.uri.path.toString()} (${label}):\n\`\`\`${editor.document.languageId}\n${clipped}\n\`\`\``;
        this.update();
    }

    protected clear(): void {
        if (this.busy) {
            return;
        }
        this.transcript = [];
        this.secretWarning = undefined;
        this.attachedContext = '';
        this.update();
    }

    protected render(): React.ReactNode {
        return (
            <div className='zeuide-ai-chat'>
                {this.renderHeader()}
                {this.renderSecretWarning()}
                <div className='zeuide-ai-chat-messages'>
                    {this.transcript.length === 0 && (
                        <div className='zeuide-ai-chat-empty'>
                            Ask the model anything. Responses stream live from the ZeuIDE backend.
                        </div>
                    )}
                    {this.transcript.map((entry, i) => (
                        <div
                            key={i}
                            className={`zeuide-ai-msg zeuide-ai-msg-${entry.role}${entry.error ? ' zeuide-ai-msg-error' : ''}`}
                        >
                            <div className='zeuide-ai-msg-role'>{entry.role === 'user' ? 'You' : 'Assistant'}</div>
                            <div className='zeuide-ai-msg-content'>
                                {entry.content}
                                {entry.streaming && <span className='zeuide-ai-cursor'>▋</span>}
                            </div>
                        </div>
                    ))}
                </div>
                {this.renderInput()}
            </div>
        );
    }

    protected renderSecretWarning(): React.ReactNode {
        const w = this.secretWarning;
        if (!w) {
            return undefined;
        }
        const plural = w.count === 1 ? 'secret' : 'secrets';
        return (
            <div className='zeuide-ai-secret-warning' role='alert'>
                <span className='zeuide-ai-secret-warning-icon' aria-hidden='true'>⚠</span>
                <span className='zeuide-ai-secret-warning-text'>
                    {`${w.count} possible ${plural} [${w.kinds.join(', ')}] ${w.count === 1 ? 'was' : 'were'} sent to ${w.provider} (warn policy).`}
                </span>
                <button
                    className='zeuide-ai-secret-warning-dismiss'
                    title='Dismiss'
                    aria-label='Dismiss secret warning'
                    onClick={() => this.dismissSecretWarning()}
                >
                    ✕
                </button>
            </div>
        );
    }

    protected renderHeader(): React.ReactNode {
        const s = this.status;
        const dot = s ? (s.healthy ? '🟢' : '🔴') : '⚪';
        const label = s
            ? `${s.provider} · ${s.model}${s.usingMock ? ' (mock)' : ''}`
            : 'provider: unknown';
        return (
            <div className='zeuide-ai-chat-header'>
                <span className='zeuide-ai-status' title={s?.detail || s?.baseUrl || ''}>
                    {dot} {label}
                </span>
                <span className='zeuide-ai-header-actions'>
                    {this.renderPrivacyControls()}
                    {this.renderModelSelect()}
                    <button className='theia-button secondary' title='Refresh provider status' onClick={() => void this.refreshStatus()}>⟳</button>
                    <button className='theia-button secondary' title='Clear conversation' disabled={this.busy} onClick={() => this.clear()}>Clear</button>
                </span>
            </div>
        );
    }

    protected renderPrivacyControls(): React.ReactNode {
        const security = this.securityStatus;
        const provider = this.status?.provider;
        const localProviders = ['ollama', 'lmstudio', 'llamacpp', 'vllm'];
        const localProvider = !!provider && localProviders.includes(provider.toLowerCase());
        const workspace = this.workspaceService.tryGetRoots()[0]?.resource.toString();
        const consented = !!provider && !!security?.consents.some(c => c.providerId.toLowerCase() === provider.toLowerCase()
            && (!c.workspace || c.workspace === workspace));
        const cloudLabel = localProvider ? 'Local provider' : security?.localOnly ? 'Cloud blocked · local-only' : `Cloud ${consented ? 'consent recorded' : 'consent required'}`;
        return <div className='zeuide-ai-privacy-controls' title='AI privacy and outbound data controls'>
            <span className={`zeuide-ai-privacy-badge${localProvider ? ' is-local' : ''}`}>
                {security?.localOnly ? 'Local-only ON' : cloudLabel}
            </span>
            <label title='Block all cloud AI providers'>
                <input type='checkbox' checked={security?.localOnly ?? this.preferences.get<boolean>(PREF_LOCAL_ONLY, false)}
                    onChange={event => void this.preferences.updateValue(PREF_LOCAL_ONLY, event.currentTarget.checked).then(() => this.refreshStatus())} />
                Local only
            </label>
            <select className='theia-select' aria-label='Secret scanning policy' title='Secret scanning for outbound cloud requests'
                value={security?.secretScanPolicy ?? this.preferences.get<string>(PREF_SECRET_SCAN, 'warn')}
                onChange={event => void this.preferences.updateValue(PREF_SECRET_SCAN, event.currentTarget.value).then(() => this.refreshStatus())}>
                <option value='off'>Secret scan: off</option><option value='warn'>Secret scan: warn</option><option value='block'>Secret scan: block</option>
            </select>
            {!localProvider && provider && !security?.localOnly && !consented && <button className='theia-button secondary'
                onClick={() => void this.requestCloudConsent(provider)}>Allow cloud…</button>}
        </div>;
    }

    protected async requestCloudConsent(provider: string): Promise<void> {
        const accepted = await new ConfirmDialog({
            title: 'Allow this cloud provider?',
            msg: `Prompts and any workspace context sent by AI features may be processed by “${provider}”. Grant access for the current workspace?`,
            ok: 'Allow for this workspace'
        }).open();
        if (!accepted) { return; }
        const root = this.workspaceService.tryGetRoots()[0];
        await this.aiService.grantConsent(provider, root?.resource.toString());
        await this.refreshStatus();
        this.messageService.info(`Cloud consent recorded for ${provider}.`);
    }

    /** Model dropdown in the header: listed when the provider reports models. */
    protected renderModelSelect(): React.ReactNode {
        const s = this.status;
        if (!s || !s.availableModels || s.availableModels.length === 0) {
            return undefined;
        }
        const current = this.selectedModelId ?? s.model;
        return (
            <select
                className='zeuide-ai-model-select theia-select'
                title='Select model'
                aria-label='Select model'
                value={current}
                disabled={this.busy}
                onChange={e => void this.selectModel(e.target.value)}
            >
                {s.availableModels.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
        );
    }

    protected renderInput(): React.ReactNode {
        return (
            <div className='zeuide-ai-chat-input'>
                <div className='zeuide-ai-context-actions'>
                    <button className='theia-button secondary' title='Attach the active selection to your next AI request' onClick={() => this.attachEditorContext(true)}><i className='codicon codicon-selection' /> Add selection</button>
                    <button className='theia-button secondary' title='Attach the active file to your next AI request' onClick={() => this.attachEditorContext(false)}><i className='codicon codicon-file-code' /> Add active file</button>
                    {this.attachedContext && <><span title='Attached context is added to the next prompt'>Context attached</span><button className='theia-button secondary' title='Remove attached editor context' onClick={() => { this.attachedContext = ''; this.update(); }}>Remove</button></>}
                </div>
                <textarea
                    className='theia-input'
                    placeholder='Message Qwen3.5…  (Enter to send, Shift+Enter for newline)'
                    value={this.inputValue}
                    rows={3}
                    onChange={e => { this.inputValue = e.target.value; this.update(); }}
                    onKeyDown={e => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            void this.send();
                        }
                    }}
                />
                <div className='zeuide-ai-chat-buttons'>
                    {this.busy ? (
                        <button className='theia-button' onClick={() => void this.stop()}>Stop</button>
                    ) : (
                        <button className='theia-button' onClick={() => void this.send()}>Send</button>
                    )}
                </div>
            </div>
        );
    }
}
