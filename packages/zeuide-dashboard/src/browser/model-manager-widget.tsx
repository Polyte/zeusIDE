/**
 * ZeuIDE AI Model Manager — a Theia ReactWidget.
 *
 * Panels:
 *   - Providers: one row per provider (ollama/lmstudio/llamacpp/vllm/
 *     openai-compatible/gemini) with a live status dot, latency, model count and
 *     a "Test" button. The active provider is marked.
 *   - Models: the active provider's models with size / context / capabilities,
 *     a "Default" selector, "Details" (Ollama /api/show) and "Remove".
 *   - Download: a model-name input + Pull button with a live progress bar.
 *   - Per-task models: a selector per task kind (chat/completion/…).
 *   - Endpoint + key: base-URL field and a write-only API key field (the key is
 *     sent to the backend and never read back).
 *
 * All provider/model/network/key work happens in the backend; this widget only
 * speaks the RPC protocol. Pull progress arrives via the client callback.
 */

import * as React from '@theia/core/shared/react';
import { injectable, inject, postConstruct } from '@theia/core/shared/inversify';
import { ReactWidget, Message } from '@theia/core/lib/browser/widgets';
import { MessageService } from '@theia/core/lib/common';
import {
    ModelManagerService,
    ModelManagerConfig,
    ProviderStatus,
    ModelEntry,
    ModelDetails,
    PullProgress,
    PROVIDER_KINDS,
} from '../common/model-manager-protocol';
import { ModelManagerClientImpl } from './model-manager-client';
import { ZeuModelConfigReader, TASK_KINDS } from './dashboard-preferences';

export const MODEL_MANAGER_WIDGET_ID = 'zeuide-model-manager';

function humanBytes(n?: number): string {
    if (!n || n <= 0) { return '—'; }
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let v = n;
    let i = 0;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

function humanCtx(n?: number): string {
    if (!n) { return '—'; }
    if (n >= 1000) { return `${Math.round(n / 1000)}K`; }
    return String(n);
}

@injectable()
export class ModelManagerWidget extends ReactWidget {

    @inject(ModelManagerService)
    protected readonly service: ModelManagerService;

    @inject(ModelManagerClientImpl)
    protected readonly client: ModelManagerClientImpl;

    @inject(MessageService)
    protected readonly messageService: MessageService;

    @inject(ZeuModelConfigReader)
    protected readonly configReader: ZeuModelConfigReader;

    protected providers: ProviderStatus[] = [];
    protected models: ModelEntry[] = [];
    protected loading = false;
    protected config: ModelManagerConfig = { provider: 'ollama', model: '', baseUrl: '' };

    protected pullName = '';
    protected pulling = false;
    protected pullPercent: number | undefined;
    protected pullStatus = '';
    protected pullRequestId: string | undefined;

    protected details: ModelDetails | undefined;
    protected detailsFor = '';

    protected baseUrlInput = '';
    protected keyProviderInput = 'gemini';
    protected keyInput = '';

    @postConstruct()
    protected init(): void {
        this.id = MODEL_MANAGER_WIDGET_ID;
        this.title.label = 'Model Manager';
        this.title.caption = 'ZeuIDE AI Model Manager';
        this.title.iconClass = 'codicon codicon-chip';
        this.title.closable = true;
        this.node.tabIndex = 0;
        this.addClass('zeuide-mm-widget');
        this.config = this.configReader.read();
        this.baseUrlInput = this.config.baseUrl;
        this.update();
        void this.pushConfig();
        void this.refresh();
    }

    protected onActivateRequest(msg: Message): void {
        super.onActivateRequest(msg);
        this.node.focus();
    }

    protected async pushConfig(): Promise<void> {
        try {
            this.config = this.configReader.read();
            await this.service.configure(this.config);
        } catch {
            /* backend may not be ready; refresh retries */
        }
    }

    async refresh(): Promise<void> {
        this.loading = true;
        this.update();
        try {
            await this.service.configure(this.configReader.read());
            const [providers, models] = await Promise.all([
                this.service.getProviders(),
                this.service.listModels().catch(() => [] as ModelEntry[]),
            ]);
            this.providers = providers;
            this.models = models;
            this.config = this.configReader.read();
        } catch (err) {
            this.messageService.error(`Model Manager refresh failed: ${this.errMsg(err)}`);
        } finally {
            this.loading = false;
            this.update();
        }
    }

    protected errMsg(err: unknown): string {
        return err instanceof Error ? err.message : String(err);
    }

    protected newRequestId(): string {
        return `pull-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    }

    // ---------- actions ----------

    protected async testProvider(id: string): Promise<void> {
        try {
            const r = await this.service.testProvider(id);
            if (r.ok) {
                this.messageService.info(`${id}: reachable in ${r.latencyMs}ms, ${r.modelCount ?? 0} models.`);
            } else {
                this.messageService.warn(`${id}: not reachable — ${r.detail ?? 'no detail'}`);
            }
            await this.refresh();
        } catch (err) {
            this.messageService.error(`Test failed: ${this.errMsg(err)}`);
        }
    }

    protected async setDefaultModel(model: string): Promise<void> {
        await this.configReader.setModel(model);
        await this.pushConfig();
        this.messageService.info(`Default model set to ${model}.`);
        this.update();
    }

    protected async setProvider(provider: string): Promise<void> {
        await this.configReader.setProvider(provider);
        await this.pushConfig();
        await this.refresh();
    }

    protected async setTaskModel(task: string, model: string): Promise<void> {
        await this.configReader.setTaskModel(task, model);
        await this.pushConfig();
        this.update();
    }

    protected async saveBaseUrl(): Promise<void> {
        await this.configReader.setBaseUrl(this.baseUrlInput.trim());
        await this.pushConfig();
        this.messageService.info('Base URL saved.');
        await this.refresh();
    }

    protected async saveKey(): Promise<void> {
        const provider = this.keyProviderInput.trim();
        const key = this.keyInput;
        if (!provider || !key) {
            this.messageService.warn('Enter a provider and a key.');
            return;
        }
        try {
            await this.service.setApiKey(provider, key);
            this.keyInput = '';
            this.messageService.info(`API key for '${provider}' stored (backend-only, write-only).`);
            await this.refresh();
        } catch (err) {
            this.messageService.error(`Could not store key: ${this.errMsg(err)}`);
        }
    }

    protected async showDetails(model: string): Promise<void> {
        if (this.detailsFor === model && this.details) {
            this.details = undefined;
            this.detailsFor = '';
            this.update();
            return;
        }
        this.detailsFor = model;
        this.details = undefined;
        this.update();
        try {
            this.details = await this.service.showModel(model);
        } catch (err) {
            this.messageService.warn(`Details unavailable: ${this.errMsg(err)}`);
            this.detailsFor = '';
        }
        this.update();
    }

    protected async removeModel(model: string): Promise<void> {
        try {
            await this.service.deleteModel(model);
            this.messageService.info(`Removed ${model}.`);
            await this.refresh();
        } catch (err) {
            this.messageService.error(`Remove failed: ${this.errMsg(err)}`);
        }
    }

    protected async startPull(): Promise<void> {
        const name = this.pullName.trim();
        if (!name || this.pulling) { return; }
        this.pulling = true;
        this.pullPercent = undefined;
        this.pullStatus = 'starting…';
        const requestId = this.newRequestId();
        this.pullRequestId = requestId;
        this.update();

        const dispose = this.client.register(requestId, (p: PullProgress) => {
            this.pullStatus = p.status;
            this.pullPercent = p.percent;
            this.update();
        });

        try {
            const result = await this.service.pullModel(requestId, name);
            if (result.ok) {
                this.messageService.info(
                    `Pull '${name}' finished: ${result.finalStatus} (${result.lineCount} progress lines).`
                );
            } else {
                this.messageService.error(`Pull '${name}' failed: ${result.detail ?? result.finalStatus}`);
            }
            await this.refresh();
        } catch (err) {
            this.messageService.error(`Pull failed: ${this.errMsg(err)}`);
        } finally {
            dispose();
            this.pulling = false;
            this.pullRequestId = undefined;
            this.update();
        }
    }

    protected async cancelPull(): Promise<void> {
        if (this.pullRequestId) {
            await this.service.cancelPull(this.pullRequestId);
        }
    }

    // ---------- render ----------

    protected render(): React.ReactNode {
        return (
            <div className='zeuide-mm'>
                <div className='zeuide-mm-header'>
                    <span className='zeuide-mm-title'>AI Model Manager</span>
                    <button className='theia-button secondary' disabled={this.loading}
                        onClick={() => void this.refresh()}>
                        {this.loading ? 'Refreshing…' : 'Refresh'}
                    </button>
                </div>
                {this.renderProviders()}
                {this.renderPull()}
                {this.renderModels()}
                {this.renderTasks()}
                {this.renderEndpointAndKey()}
            </div>
        );
    }

    protected renderProviders(): React.ReactNode {
        return (
            <section className='zeuide-mm-section'>
                <h3>Providers</h3>
                <div className='zeuide-mm-providers'>
                    {this.providers.length === 0 && <div className='zeuide-mm-muted'>No probe results yet.</div>}
                    {this.providers.map(p => (
                        <div className={`zeuide-mm-prov${p.active ? ' active' : ''}`} key={p.id}>
                            <span className={`zeuide-mm-dot ${p.reachable ? 'ok' : 'down'}`} />
                            <span className='zeuide-mm-prov-name'>
                                {p.id}{p.active ? ' ●' : ''} <span className='zeuide-mm-tier'>{p.tier}</span>
                            </span>
                            <span className='zeuide-mm-prov-meta'>
                                {p.reachable
                                    ? `${p.latencyMs ?? '?'}ms · ${p.modelCount ?? 0} models`
                                    : (p.detail ? `down — ${p.detail.slice(0, 40)}` : 'unreachable')}
                                {p.tier === 'cloud' && (p.hasKey ? ' · key ✓' : ' · no key')}
                            </span>
                            <span className='zeuide-mm-prov-actions'>
                                {!p.active &&
                                    <button className='theia-button secondary' title='Make active'
                                        onClick={() => void this.setProvider(p.id)}>Use</button>}
                                <button className='theia-button secondary'
                                    onClick={() => void this.testProvider(p.id)}>Test</button>
                            </span>
                        </div>
                    ))}
                </div>
            </section>
        );
    }

    protected renderPull(): React.ReactNode {
        return (
            <section className='zeuide-mm-section'>
                <h3>Download model (Ollama)</h3>
                <div className='zeuide-mm-row'>
                    <input className='theia-input' placeholder='e.g. qwen2.5:0.5b'
                        value={this.pullName} disabled={this.pulling}
                        onChange={e => { this.pullName = e.target.value; }} />
                    <button className='theia-button' disabled={this.pulling || !this.pullName.trim()}
                        onClick={() => void this.startPull()}>Pull</button>
                    {this.pulling &&
                        <button className='theia-button secondary' onClick={() => void this.cancelPull()}>Cancel</button>}
                </div>
                {(this.pulling || this.pullStatus) &&
                    <div className='zeuide-mm-pull'>
                        <div className='zeuide-mm-progress'>
                            <div className='zeuide-mm-progress-bar'
                                style={{ width: `${this.pullPercent ?? (this.pulling ? 8 : 0)}%` }} />
                        </div>
                        <span className='zeuide-mm-pull-status'>
                            {this.pullStatus}{this.pullPercent !== undefined ? ` · ${this.pullPercent}%` : ''}
                        </span>
                    </div>}
            </section>
        );
    }

    protected renderModels(): React.ReactNode {
        return (
            <section className='zeuide-mm-section'>
                <h3>Models <span className='zeuide-mm-muted'>({this.models.length} · {this.config.provider})</span></h3>
                {this.models.length === 0 &&
                    <div className='zeuide-mm-muted'>No models listed for the active provider.</div>}
                <div className='zeuide-mm-models'>
                    {this.models.map(m => {
                        const isDefault = this.config.model === m.id;
                        return (
                            <div className='zeuide-mm-model' key={m.id}>
                                <div className='zeuide-mm-model-main'>
                                    <span className='zeuide-mm-model-id'>{m.id}{isDefault ? ' ★' : ''}</span>
                                    <span className='zeuide-mm-model-meta'>
                                        {humanBytes(m.sizeBytes)} · ctx {humanCtx(m.contextLength)}
                                        {m.parameterSize ? ` · ${m.parameterSize}` : ''}
                                        {m.quantization ? ` · ${m.quantization}` : ''}
                                        {m.capabilities && m.capabilities.length
                                            ? ` · ${m.capabilities.join('/')}` : ''}
                                    </span>
                                </div>
                                <div className='zeuide-mm-model-actions'>
                                    <button className='theia-button secondary' disabled={isDefault}
                                        onClick={() => void this.setDefaultModel(m.id)}>
                                        {isDefault ? 'Default' : 'Set default'}
                                    </button>
                                    <button className='theia-button secondary'
                                        onClick={() => void this.showDetails(m.id)}>Details</button>
                                    <button className='theia-button secondary'
                                        onClick={() => void this.removeModel(m.id)}>Remove</button>
                                </div>
                                {this.detailsFor === m.id &&
                                    <pre className='zeuide-mm-details'>{this.renderDetailsText()}</pre>}
                            </div>
                        );
                    })}
                </div>
            </section>
        );
    }

    protected renderDetailsText(): string {
        if (!this.details) { return 'loading details…'; }
        const d = this.details;
        const lines = [
            `id:          ${d.id}`,
            `size:        ${humanBytes(d.sizeBytes)}`,
            `params:      ${d.parameterSize ?? '—'}`,
            `quant:       ${d.quantization ?? '—'}`,
            `context:     ${d.contextLength ?? '—'}`,
            `embedding:   ${d.embeddingLength ?? '—'}`,
            `family:      ${d.family ?? '—'}${d.families ? ` (${d.families.join(', ')})` : ''}`,
            `arch:        ${d.architecture ?? '—'}`,
            `capabilities:${d.capabilities ? ' ' + d.capabilities.join(', ') : ' —'}`,
        ];
        if (d.parameters) { lines.push('', 'parameters:', d.parameters.trim()); }
        return lines.join('\n');
    }

    protected renderTasks(): React.ReactNode {
        const tasks = this.configReader.readTasks();
        const options = ['', ...this.models.map(m => m.id)];
        return (
            <section className='zeuide-mm-section'>
                <h3>Per-task models</h3>
                <div className='zeuide-mm-tasks'>
                    {TASK_KINDS.map(task => (
                        <label className='zeuide-mm-task' key={task}>
                            <span>{task}</span>
                            <select className='theia-select' value={tasks[task] ?? ''}
                                onChange={e => void this.setTaskModel(task, e.target.value)}>
                                {options.map(o => (
                                    <option key={o || '(default)'} value={o}>{o || '(use default)'}</option>
                                ))}
                            </select>
                        </label>
                    ))}
                </div>
            </section>
        );
    }

    protected renderEndpointAndKey(): React.ReactNode {
        return (
            <section className='zeuide-mm-section'>
                <h3>Custom endpoint &amp; API key</h3>
                <div className='zeuide-mm-row'>
                    <input className='theia-input' placeholder='Base URL (empty = provider default)'
                        value={this.baseUrlInput}
                        onChange={e => { this.baseUrlInput = e.target.value; }} />
                    <button className='theia-button secondary' onClick={() => void this.saveBaseUrl()}>Save URL</button>
                </div>
                <div className='zeuide-mm-row'>
                    <select className='theia-select' value={this.keyProviderInput}
                        onChange={e => { this.keyProviderInput = e.target.value; }}>
                        {['gemini', 'openai', ...PROVIDER_KINDS.filter(k => k === 'openai-compatible')].map(p =>
                            <option key={p} value={p === 'openai-compatible' ? 'openai' : p}>{p}</option>)}
                    </select>
                    <input className='theia-input' type='password' placeholder='API key (write-only)'
                        value={this.keyInput}
                        onChange={e => { this.keyInput = e.target.value; }} />
                    <button className='theia-button secondary' onClick={() => void this.saveKey()}>Save key</button>
                </div>
                <div className='zeuide-mm-muted'>
                    Keys are sent to the backend only and never read back into the browser.
                    Local providers (ollama/lmstudio/llamacpp/vllm) need no key.
                </div>
            </section>
        );
    }
}
