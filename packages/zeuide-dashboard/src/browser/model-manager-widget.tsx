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
    ModelPingResult,
    PullProgress,
    CustomModelConfigDto,
    CustomModelTestResult,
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

    /** Per-model live ping: which row is busy and the last result. */
    protected pinging = '';
    protected pingResult: ModelPingResult | undefined;

    protected baseUrlInput = '';
    protected keyProviderInput = 'gemini';
    protected keyInput = '';

    /** Custom endpoint form. `keyEnv` is a backend env var NAME, not a key. */
    protected custom: CustomModelConfigDto = {
        id: '', label: '', baseUrl: '', keyEnv: '', keyHeader: 'Authorization', models: []
    };
    protected customModels: CustomModelConfigDto[] = [];
    protected customModelsText = '';
    protected customTesting = false;
    protected customTestResult: CustomModelTestResult | undefined;

    /** Set after a successful Test, so a second click persists verified models. */
    protected customVerified: CustomModelConfigDto | undefined;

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
            const [providers, models, customModels] = await Promise.all([
                this.service.getProviders(),
                this.service.listModels().catch(() => [] as ModelEntry[]),
                this.service.listCustomModels().catch(() => [] as CustomModelConfigDto[]),
            ]);
            this.providers = providers;
            this.models = models;
            this.customModels = customModels;
            this.config = this.configReader.read();
        } catch (err) {
            this.messageService.error(`Model Manager refresh failed: ${this.errMsg(err)}`);
        } finally {
            this.loading = false;
            this.update();
        }
    }

    protected async resetUnavailable(): Promise<void> {
        try {
            await this.service.resetUnavailable();
            this.messageService.info('Cleared hidden endpoint/model failures. Refresh will re-test them.');
            await this.refresh();
        } catch (err) {
            this.messageService.error(`Reset failed: ${this.errMsg(err)}`);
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

    // ---------- custom endpoint actions ----------

    protected customDto(): CustomModelConfigDto {
        return {
            ...this.custom,
            id: (this.custom.id || this.custom.label).trim(),
            label: this.custom.label.trim(),
            baseUrl: this.custom.baseUrl.trim(),
            keyEnv: this.custom.keyEnv?.trim() || undefined,
            keyHeader: this.custom.keyHeader?.trim() || undefined,
            models: this.customModelsText.split(/[,\n]/).map(s => s.trim()).filter(Boolean),
        };
    }

    /** Test without saving. On success enables "Add verified models". */
    protected async testCustom(): Promise<void> {
        if (this.customTesting) { return; }
        const dto = this.customDto();
        if (!dto.baseUrl) {
            this.messageService.warn('Enter the custom endpoint base URL (include /v1).');
            return;
        }
        this.customTesting = true;
        this.customTestResult = undefined;
        this.customVerified = undefined;
        this.update();
        try {
            const result = await this.service.testCustomModel(dto);
            this.customTestResult = result;
            if (result.ok) {
                this.customVerified = dto;
                this.messageService.info(
                    `Connection OK in ${result.latencyMs}ms — ${result.models.length} working model(s): ${result.models.join(', ')}`
                );
            } else {
                this.messageService.warn(`Connection failed: ${result.detail ?? 'no working models'}`);
            }
        } catch (err) {
            this.messageService.error(`Connection test failed: ${this.errMsg(err)}`);
        } finally {
            this.customTesting = false;
            this.update();
        }
    }

    /** Persist only after a successful real-chat test, then refresh every list. */
    protected async addCustomVerified(): Promise<void> {
        if (!this.customVerified || this.customTesting) { return; }
        this.customTesting = true;
        this.update();
        try {
            const result = await this.service.addCustomModel(this.customVerified);
            if (!result.ok) {
                this.messageService.warn(`Could not save endpoint: ${result.detail ?? 'test failed'}`);
                return;
            }
            this.messageService.info(
                `Added ${result.models.length} verified model(s): ${result.models.join(', ')}`
            );
            this.custom = { id: '', label: '', baseUrl: '', keyEnv: '', keyHeader: 'Authorization', models: [] };
            this.customModelsText = '';
            this.customVerified = undefined;
            // The chat/Agent model dropdowns list models for the active provider.
            // Switch to `unified` and preselect the first verified model so the
            // custom endpoint is immediately usable (otherwise the dropdown
            // keeps showing only the old provider's models).
            if (result.models.length > 0) {
                const namespaced = `${result.providerId}/${result.models[0]}`;
                await this.configReader.setProvider('unified');
                await this.configReader.setModel(namespaced);
                this.config = this.configReader.read();
            }
            // Refreshing updates Model Manager, the status call rebuilds the
            // unified provider so chat/Agent dropdowns see the new models.
            await this.refresh();
        } catch (err) {
            this.messageService.error(`Could not save endpoint: ${this.errMsg(err)}`);
        } finally {
            this.customTesting = false;
            this.update();
        }
    }

    protected async removeCustom(id: string): Promise<void> {
        try {
            await this.service.removeCustomModel(id);
            this.messageService.info(`Removed custom endpoint '${id}'.`);
            await this.refresh();
        } catch (err) {
            this.messageService.error(`Could not remove endpoint: ${this.errMsg(err)}`);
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

    /** Send a real minimal chat request to prove this exact model works. */
    protected async pingModel(model: string): Promise<void> {
        if (this.pinging) { return; }
        this.pinging = model;
        this.pingResult = undefined;
        this.update();
        try {
            const result = await this.service.pingModel(model);
            this.pingResult = result;
            if (result.ok) {
                this.messageService.info(
                    `Ping ${model}: OK in ${result.latencyMs}ms — reply: ${result.text}`
                );
            } else {
                this.messageService.warn(`Ping ${model}: failed — ${result.text}`);
                // A failed real dispatch removes the model from the catalog.
                await this.refresh();
            }
        } catch (err) {
            this.messageService.error(`Ping failed: ${this.errMsg(err)}`);
        } finally {
            this.pinging = '';
            this.update();
        }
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
                    <button className='theia-button secondary' disabled={this.loading}
                        title='Re-test endpoints and models that were hidden after a failure'
                        onClick={() => void this.resetUnavailable()}>
                        Reset hidden
                    </button>
                </div>
                <div className='zeuide-mm-muted'>
                    Endpoints that fail a health/key check and models that fail a real ping are hidden.
                    Refresh re-probes; Reset hidden re-tests removed entries.
                </div>
                {this.renderProviders()}
                {this.renderPull()}
                {this.renderModels()}
                {this.renderTasks()}
                {this.renderEndpointAndKey()}
                {this.renderCustomModels()}
            </div>
        );
    }

    protected renderCustomModels(): React.ReactNode {
        const r = this.customTestResult;
        return (
            <section className='zeuide-mm-section'>
                <h3>Custom models (OpenAI-compatible)</h3>
                <div className='zeuide-mm-muted'>
                    Add any OpenAI-compatible endpoint. Give it a name, base URL (including <code>/v1</code>),
                    optionally the NAME of a backend env var holding its API key, and model id(s).
                    Nothing is saved until a real chat ping succeeds; verified models then appear in
                    the chat and Agent Mode dropdowns with a <code>custom-&lt;name&gt;/</code> prefix.
                </div>
                {this.customModels.length > 0 &&
                    <div className='zeuide-mm-models'>
                        {this.customModels.map(c => (
                            <div className='zeuide-mm-model' key={c.id}>
                                <div className='zeuide-mm-model-main'>
                                    <span className='zeuide-mm-model-id'>{c.label || c.id}</span>
                                    <span className='zeuide-mm-model-meta'>
                                        {c.baseUrl} · {c.models.length} verified model(s)
                                        {c.keyEnv ? ` · key env ${c.keyEnv}` : ' · no key'}
                                    </span>
                                </div>
                                <div className='zeuide-mm-model-actions'>
                                    <button className='theia-button secondary'
                                        onClick={() => void this.removeCustom(c.id)}>Remove</button>
                                </div>
                            </div>
                        ))}
                    </div>}
                <div className='zeuide-mm-row'>
                    <input className='theia-input' placeholder='Name (e.g. My Provider)'
                        value={this.custom.label}
                        onChange={e => { this.custom.label = e.target.value; this.update(); }} />
                    <input className='theia-input' placeholder='Base URL (https://host/v1)'
                        value={this.custom.baseUrl}
                        onChange={e => { this.custom.baseUrl = e.target.value; this.update(); }} />
                </div>
                <div className='zeuide-mm-row'>
                    <input className='theia-input' placeholder='API key env var NAME (optional)'
                        value={this.custom.keyEnv ?? ''}
                        onChange={e => { this.custom.keyEnv = e.target.value; this.update(); }} />
                    <input className='theia-input' placeholder='Key header (default Authorization)'
                        value={this.custom.keyHeader ?? ''}
                        onChange={e => { this.custom.keyHeader = e.target.value; this.update(); }} />
                </div>
                <div className='zeuide-mm-row'>
                    <input className='theia-input' placeholder='Model id(s), comma-separated (empty = auto-detect first)'
                        value={this.customModelsText}
                        onChange={e => { this.customModelsText = e.target.value; this.update(); }} />
                    <button className='theia-button secondary' disabled={this.customTesting}
                        onClick={() => void this.testCustom()}>
                        {this.customTesting ? 'Testing…' : 'Test connection'}
                    </button>
                    <button className='theia-button' disabled={!this.customVerified || this.customTesting}
                        title='Save only the models that passed the real chat ping'
                        onClick={() => void this.addCustomVerified()}>
                        Add verified models
                    </button>
                </div>
                {r &&
                    <pre className={`zeuide-mm-details ${r.ok ? '' : 'zeuide-mm-ping-error'}`}>
{`${r.providerId} · ${r.latencyMs}ms · ${r.ok ? 'OK' : 'FAILED'}\n${r.ok
    ? `working models: ${r.models.join(', ')}`
    : (r.detail ?? 'no detail')}`}
                    </pre>}
            </section>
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
                        onChange={e => { this.pullName = e.target.value; this.update(); }} />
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
                                    <button className='theia-button secondary'
                                        disabled={this.pinging === m.id}
                                        title='Send a minimal live chat request to this model'
                                        onClick={() => void this.pingModel(m.id)}>
                                        {this.pinging === m.id ? 'Pinging…' : 'Ping'}
                                    </button>
                                    <button className='theia-button secondary' disabled={isDefault}
                                        onClick={() => void this.setDefaultModel(m.id)}>
                                        {isDefault ? 'Default' : 'Set default'}
                                    </button>
                                    <button className='theia-button secondary'
                                        onClick={() => void this.showDetails(m.id)}>Details</button>
                                    <button className='theia-button secondary'
                                        onClick={() => void this.removeModel(m.id)}>Remove</button>
                                </div>
                                {this.pingResult?.model === m.id &&
                                    <pre className={`zeuide-mm-details ${this.pingResult.ok ? '' : 'zeuide-mm-ping-error'}`}>
{`ping ${this.pingResult.model} · ${this.pingResult.provider} · ${this.pingResult.latencyMs}ms · ${this.pingResult.ok ? 'OK' : 'FAILED'}\n${this.pingResult.text}`}
                                    </pre>}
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
                        onChange={e => { this.baseUrlInput = e.target.value; this.update(); }} />
                    <button className='theia-button secondary' onClick={() => void this.saveBaseUrl()}>Save URL</button>
                </div>
                <div className='zeuide-mm-row'>
                    <select className='theia-select' value={this.keyProviderInput}
                        onChange={e => { this.keyProviderInput = e.target.value; this.update(); }}>
                        {['gemini', 'openai', 'venice', 'opencode', 'nvidia', 'groq', 'openrouter'].map(p =>
                            <option key={p} value={p}>{p}</option>)}
                    </select>
                    <input className='theia-input' type='password' placeholder='API key (write-only)'
                        value={this.keyInput}
                        onChange={e => { this.keyInput = e.target.value; this.update(); }} />
                    <button className='theia-button secondary' onClick={() => void this.saveKey()}>Save key</button>
                </div>
                <div className='zeuide-mm-muted'>
                    Keys are sent to the backend only and never read back into the browser.
                    Local providers (ollama/lmstudio/llamacpp/vllm) need no key. Venice uses
                    an API key from https://venice.ai/settings/api (see docs/VENICE.md).
                    NVIDIA uses an `nvapi-…` key from build.nvidia.com (env ZEUIDE_NVIDIA).
                </div>
            </section>
        );
    }
}
