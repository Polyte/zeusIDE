/**
 * Backend implementation of {@link ZeuAgentService}.
 *
 * This is the ONLY place where `@zeuide/agents-core` (the orchestration engine,
 * tool execution, checkpoints) and `@zeuide/ai-gateway` (providers, egress,
 * keys) are imported. It runs in the Theia backend (node) process. The frontend
 * talks to it exclusively over JSON-RPC and never sees engine/provider code,
 * API keys, the real filesystem or the command runner.
 *
 * Wiring, per task:
 *   - a REAL FileSystem rooted at the open workspace (WorkspaceFileSystem),
 *   - a REAL CommandRunner (NodeCommandRunner, child_process),
 *   - an Approver bridged to the frontend over RPC (round-trip + default-deny),
 *   - a ChatRunner over the gateway's Ollama/OpenAI-compatible provider,
 *   - a (currently no-op) ContextRetriever for `search_context`.
 *
 * Safety: nothing side-effecting runs unless the policy + Approver allow it.
 * Ask mode executes no tools; Edit asks for writes/deletes and denies commands;
 * Agent asks for writes/deletes/commands. This is enforced entirely by the
 * engine's PermissionPolicy — see @zeuide/agents-core policy.ts.
 */

import { injectable, inject } from '@theia/core/shared/inversify';
import { ILogger } from '@theia/core/lib/common/logger';
import { FileUri } from '@theia/core/lib/common/file-uri';
import {
    Gateway,
    createOllama,
    createLMStudio,
    createLlamaCpp,
    createVLLM,
    createGemini,
    createGroq,
    createOpenRouter,
    createVeniceFromEnv,
    createOpenCode,
    createNvidia,
    createUnified,
    UnifiedProvider,
    OllamaProvider,
    OpenAICompatibleProvider,
    MockProvider,
    EnvSecretStore,
    secretKeyProvider,
    DEFAULT_BASES,
    isAbortError,
    type LLMProvider,
} from '@zeuide/ai-gateway';
import { getCustomModelStore } from '@zeuide/ai-gateway/node';
import {
    Orchestrator,
    createBuiltinRegistry,
    createPlan,
    builtinAgentList,
    getAgent,
    developerAgent,
    type Approver,
    type PendingAction,
    type ContextRetriever,
    type OrchestratorEvent,
    type PlanStep,
    type Mode,
} from '@zeuide/agents-core';
import {
    ZeuAgentService,
    ZeuAgentClient,
    ZeuAgentConfig,
    ZeuAgentStatus,
    ZeuAgentInfo,
    ZeuAgentTaskParams,
    ZeuAgentRunResult,
    ZeuAgentEvent,
    ZeuPendingAction,
    ZeuCheckpoint,
    ZeuToolResult,
} from '../common/agent-protocol';
import { EgressDeniedError, getSharedSecurity, getModelAvailability, hasProviderKey } from '@zeuide/security';
import { MAX_REVIEW_BYTES, WorkspaceFileSystem } from './workspace-fs';
import { NodeCommandRunner } from './command-runner';
import { GatewayChatRunner } from './gateway-chat-runner';

const FALLBACK_MODEL = 'qwen3.5:9b';

/** Cloud providers that cannot dispatch without a backend key. */
const KEY_REQUIRED_PROVIDERS: ReadonlySet<string> = new Set([
    'gemini', 'groq', 'openrouter', 'venice', 'opencode', 'nvidia'
]);
const APPROVAL_TIMEOUT_MS = 5 * 60_000;

/** A no-op context retriever. Wiring `search_context` to @zeuide/indexer is a
 * documented TODO; returning [] keeps the tool honest (no fabricated context)
 * until an index is built for the workspace. */
class NoopContextRetriever implements ContextRetriever {
    async retrieveContext(): Promise<{ path: string; snippet: string }[]> {
        return [];
    }
}

/** Per-task runtime state kept alive after completion so checkpoints survive
 * for rollback from the UI. */
interface TaskSession {
    taskId: string;
    orch: Orchestrator;
    fs: WorkspaceFileSystem;
    controller: AbortController;
    /** Most recent tool-call args, used to enrich approval diffs. */
    lastToolArgs: Record<string, unknown> | undefined;
    rootCheckpointId: string;
}

@injectable()
export class ZeuAgentModeServiceImpl implements ZeuAgentService {

    @inject(ILogger)
    protected readonly logger: ILogger;

    protected client: ZeuAgentClient | undefined;

    protected config: ZeuAgentConfig = {
        provider: 'ollama',
        model: 'qwen3.5:9b',
        baseUrl: '',
        workspaceRoot: '',
        defaultMode: 'agent',
        maxSteps: 8,
        maxTokens: 100_000,
    };

    protected gateway: Gateway | undefined;
    protected primaryProvider: LLMProvider | undefined;
    protected usingMock = false;

    protected readonly secrets = new EnvSecretStore({ prefix: 'ZEUIDE_' });

    // --- security: the PROCESS-SHARED fail-closed spine (one consent pool /
    //     audit / policy across ai-chat, agent-mode, ai-tools). ---
    protected readonly security = getSharedSecurity();

    /** Shared with Model Manager and chat: failed models are never auto-picked. */
    protected readonly availability = getModelAvailability();

    /** Changes when a custom endpoint is added/removed. */
    protected customSourcesKey = '';

    /** Live + recently-finished task sessions (for rollback). */
    protected readonly sessions = new Map<string, TaskSession>();
    /** Pending approvals awaiting a frontend decision. */
    protected readonly pendingApprovals = new Map<string, {
        resolve: (approved: boolean) => void;
        timer: ReturnType<typeof setTimeout>;
        validate?: () => Promise<boolean>;
    }>();

    protected approvalSeq = 0;

    setClient(client: ZeuAgentClient | undefined): void {
        this.client = client;
    }

    dispose(): void {
        for (const s of this.sessions.values()) {
            s.controller.abort();
        }
        for (const p of this.pendingApprovals.values()) {
            clearTimeout(p.timer);
            p.resolve(false);
        }
        this.pendingApprovals.clear();
        this.client = undefined;
    }

    // --- configuration / provider construction (mirrors zeu-ai-service) ---

    async configure(config: ZeuAgentConfig): Promise<void> {
        this.config = config;
        // Only override the shared policy when explicitly provided, so a config
        // push without security fields doesn't clobber what ai-chat set.
        if (config.localOnly !== undefined) {
            this.security.setLocalOnly(config.localOnly);
        }
        if (config.secretScanPolicy !== undefined) {
            this.security.setSecretScanPolicy(config.secretScanPolicy);
        }
        this.rebuildGateway();
        this.logger.info(
            `[zeuide-agent] configured provider=${config.provider} model=${config.model || '(auto)'} ` +
            `baseUrl=${config.baseUrl || '(default)'} root=${config.workspaceRoot || '(none)'} ` +
            `defaultMode=${config.defaultMode} maxSteps=${config.maxSteps} maxTokens=${config.maxTokens} ` +
            `localOnly=${this.security.isLocalOnly()} secretScan=${this.security.secretScanPolicy()}`,
        );
    }

    /**
     * Fail-closed security pre-flight for an outbound model call. Mirrors
     * `zeu-ai-service.enforceEgress`: the egress gate throws `EgressDeniedError`
     * for cloud-without-consent or local-only mode (local providers pass), then
     * the secret scanner blocks/warns per policy on cloud calls. Invoked by the
     * `GatewayChatRunner` immediately before any socket is opened.
     */
    protected enforceEgress(
        messages: ReadonlyArray<{ content: string }>,
        providerId: string,
        workspace: string,
        baseUrl?: string,
    ): void {
        const res = this.security.enforceEgress({
            providerId,
            baseUrl,
            workspace,
            outbound: messages.map(m => m.content).join('\n'),
            task: 'agent',
            messageCount: messages.length,
            actor: 'agent-mode',
        });
        if (res.findings.length > 0) {
            const kinds = [...new Set(res.findings.map(f => f.kind))].join(', ');
            if (res.isLocal) {
                this.logger.info(`[zeuide-agent] secret scan (local ${providerId}): ${res.findings.length} finding(s) [${kinds}] — not blocked (local).`);
            } else if (res.warned) {
                this.logger.warn(`[zeuide-agent] secret scan (cloud ${providerId}): ${res.findings.length} finding(s) [${kinds}] — sending per 'warn' policy.`);
            }
        }
    }

    protected rebuildGateway(): void {
        this.usingMock = false;
        const { provider, baseUrl } = this.config;
        let p: LLMProvider;
        try {
            p = this.createProvider(provider, baseUrl);
        } catch (err) {
            this.logger.warn(`[zeuide-agent] provider '${provider}' init failed, using MockProvider: ${String(err)}`);
            p = this.createMock();
            this.usingMock = true;
        }
        this.primaryProvider = p;
        this.gateway = new Gateway({ providers: [p], tasks: {}, defaultTimeoutMs: 120_000 });
        this.customSourcesKey = this.customSourcesSignature();
    }

    protected customSourcesSignature(): string {
        return getCustomModelStore().list()
            .map(c => `${c.id}:${c.models.join(',')}`)
            .join('|');
    }

    protected ensureProvider(): LLMProvider {
        const signature = this.customSourcesSignature();
        if (!this.primaryProvider || signature !== this.customSourcesKey) {
            this.rebuildGateway();
        }
        return this.primaryProvider!;
    }

    protected createProvider(id: string, baseUrl: string): LLMProvider {
        switch (id) {
            case 'ollama':
                return createOllama({ baseURL: baseUrl || DEFAULT_BASES.ollama });
            case 'lmstudio':
                return createLMStudio({ baseURL: baseUrl || DEFAULT_BASES.lmstudio });
            case 'llamacpp':
                return createLlamaCpp({ baseURL: baseUrl || DEFAULT_BASES.llamacpp });
            case 'vllm':
                return createVLLM({ baseURL: baseUrl || DEFAULT_BASES.vllm });
            case 'openai-compatible':
                return new OpenAICompatibleProvider({
                    id: 'openai-compatible',
                    baseURL: baseUrl || DEFAULT_BASES.lmstudio,
                    apiKey: secretKeyProvider(this.secrets, 'openai'),
                });
            case 'gemini':
                return createGemini({
                    apiKey: secretKeyProvider(this.secrets, 'gemini'),
                    baseURL: baseUrl || DEFAULT_BASES.gemini,
                });
            case 'groq':
                return createGroq({
                    apiKey: secretKeyProvider(this.secrets, 'groq'),
                    baseURL: baseUrl || DEFAULT_BASES.groq,
                });
            case 'openrouter':
                return createOpenRouter({
                    apiKey: secretKeyProvider(this.secrets, 'openrouter'),
                    baseURL: baseUrl || DEFAULT_BASES.openrouter,
                });
            case 'venice':
                // Official OpenAI-compatible Venice API; key from the backend
                // secret store or env (browser endpoint forbids programmatic use).
                return createVeniceFromEnv({
                    apiKey: secretKeyProvider(this.secrets, 'venice'),
                    baseURL: baseUrl || DEFAULT_BASES.venice,
                });
            case 'opencode':
                return createOpenCode({
                    apiKey: secretKeyProvider(this.secrets, 'opencode'),
                    baseURL: baseUrl || DEFAULT_BASES.opencode,
                });
            case 'nvidia':
                return createNvidia({
                    apiKey: secretKeyProvider(this.secrets, 'nvidia'),
                    baseURL: baseUrl || DEFAULT_BASES.nvidia,
                });
            case 'unified':
                return createUnified({
                    apiKeys: {
                        opencode: secretKeyProvider(this.secrets, 'opencode'),
                        nvidia: secretKeyProvider(this.secrets, 'nvidia'),
                        venice: secretKeyProvider(this.secrets, 'venice'),
                    },
                    extraSources: getCustomModelStore().unifiedSources(),
                });
            default:
                return createOllama({ baseURL: baseUrl || DEFAULT_BASES.ollama });
        }
    }

    protected createMock(): MockProvider {
        return new MockProvider({
            id: 'mock',
            models: [{ id: 'mock-model' }],
            script: [
                '[mock] No AI provider is reachable. ',
                'Configure zeuide.ai.provider / baseUrl and start a local model (e.g. Ollama).',
            ],
            delayMs: 10,
        });
    }

    protected providerBaseUrl(): string {
        const { provider, baseUrl } = this.config;
        if (baseUrl) return baseUrl;
        switch (provider) {
            case 'lmstudio': return DEFAULT_BASES.lmstudio;
            case 'llamacpp': return DEFAULT_BASES.llamacpp;
            case 'vllm': return DEFAULT_BASES.vllm;
            case 'gemini': return DEFAULT_BASES.gemini;
            case 'groq': return DEFAULT_BASES.groq;
            case 'openrouter': return DEFAULT_BASES.openrouter;
            case 'venice': return DEFAULT_BASES.venice;
            case 'opencode': return DEFAULT_BASES.opencode;
            case 'nvidia': return DEFAULT_BASES.nvidia;
            case 'unified': return DEFAULT_BASES.ollama;
            default: return DEFAULT_BASES.ollama;
        }
    }

    /** Model ids that have not failed a real dispatch (and whose cloud source
     * has a key). Never auto-pick a known-broken model. */
    protected async usableModelIds(provider: LLMProvider, providerId: string): Promise<string[]> {
        const listed = this.availability.filterModels(providerId, await provider.listModels())
            .filter(model => !model.id.toLowerCase().includes('dolphin'));
        if (providerId !== 'unified') {
            if (KEY_REQUIRED_PROVIDERS.has(providerId)
                && !(hasProviderKey(providerId, process.env) || await this.secrets.get(providerId))) {
                return [];
            }
            return listed.map(m => m.id);
        }
        const sourceHasKey = new Map<string, boolean>();
        const out: string[] = [];
        for (const model of listed) {
            const slash = model.id.indexOf('/');
            if (slash > 0) {
                const source = model.id.slice(0, slash);
                if (KEY_REQUIRED_PROVIDERS.has(source)) {
                    if (!sourceHasKey.has(source)) {
                        sourceHasKey.set(source, Boolean(
                            hasProviderKey(source, process.env) || await this.secrets.get(source)
                        ));
                    }
                    if (!sourceHasKey.get(source)) {
                        continue;
                    }
                }
            }
            out.push(model.id);
        }
        return out;
    }

    protected markModelOutcome(providerId: string, modelId: string, ok: boolean, reason?: string): void {
        this.availability.markModel({
            providerId,
            modelId,
            ok,
            ...(ok || !reason ? {} : { reason }),
        });
    }

    protected async resolveModel(provider: LLMProvider, config: ZeuAgentConfig): Promise<string> {
        let available: string[] = [];
        try {
            available = await this.usableModelIds(provider, config.provider);
        } catch {
            /* best-effort listing */
        }
        if (config.model && (available.length === 0 || available.includes(config.model))) {
            return config.model;
        }
        if (available.length > 0) {
            return available[0];
        }
        return FALLBACK_MODEL;
    }

    async getStatus(): Promise<ZeuAgentStatus> {
        const provider = this.ensureProvider();
        const baseUrl = this.providerBaseUrl();
        let healthy = false;
        let detail: string | undefined;
        let availableModels: string[] | undefined;
        let resolvedModel = this.config.model || FALLBACK_MODEL;
        try {
            const h = await provider.health();
            healthy = h.ok;
            detail = h.detail;
            try {
                availableModels = await this.usableModelIds(provider, this.config.provider);
                if (availableModels.length > 0 && !availableModels.includes(resolvedModel)) {
                    resolvedModel = availableModels[0];
                }
            } catch { /* best-effort */ }
        } catch (err) {
            healthy = false;
            detail = err instanceof Error ? err.message : String(err);
        }
        return {
            provider: this.usingMock ? 'mock' : this.config.provider,
            model: resolvedModel,
            baseUrl,
            healthy,
            detail,
            availableModels,
            usingMock: this.usingMock,
            workspaceRoot: this.config.workspaceRoot,
        };
    }

    async listAgents(): Promise<ZeuAgentInfo[]> {
        return builtinAgentList.map(a => ({ id: a.id, role: a.role }));
    }

    // --- approval bridge (RPC round-trip + default-deny timeout) ---

    protected makeApprover(session: TaskSession): Approver {
        return {
            requestApproval: async (action: PendingAction): Promise<boolean> => {
                const actionId = `appr-${Date.now()}-${this.approvalSeq++}`;
                const client = this.client;
                if (!client) {
                    // No UI attached: default-deny (never auto-execute).
                    this.logger.warn('[zeuide-agent] no client for approval; default-deny');
                    return Promise.resolve(false);
                }
                const { dto, validate } = await this.enrichAction(action, session);
                if (session.controller.signal.aborted || this.client !== client) {
                    return false;
                }
                return new Promise<boolean>(resolve => {
                    const timer = setTimeout(() => {
                        if (this.pendingApprovals.delete(actionId)) {
                            this.logger.warn(`[zeuide-agent] approval ${actionId} timed out; default-deny`);
                            resolve(false);
                        }
                    }, APPROVAL_TIMEOUT_MS);
                    this.pendingApprovals.set(actionId, { resolve, timer, validate });
                    client.onApprovalRequest(session.taskId, actionId, dto);
                });
            },
        };
    }

    async approve(actionId: string, approved: boolean): Promise<void> {
        const p = this.pendingApprovals.get(actionId);
        if (p) {
            this.pendingApprovals.delete(actionId);
            clearTimeout(p.timer);
            if (approved && p.validate) {
                const unchanged = await p.validate().catch(() => false);
                if (!unchanged) {
                    p.resolve(false);
                    throw new Error('The file changed after the preview was generated. Run the step again to review the updated diff.');
                }
            }
            p.resolve(approved);
        }
    }

    /** Add a file diff (write/delete) or command string to the approval DTO so
     * the UI can show exactly what will happen before the user decides. */
    protected async enrichAction(action: PendingAction, session: TaskSession): Promise<{
        dto: ZeuPendingAction;
        validate?: () => Promise<boolean>;
    }> {
        const dto: ZeuPendingAction = {
            tool: action.tool,
            summary: action.summary,
            kind: action.kind,
            details: action.details,
        };
        const args = session.lastToolArgs ?? {};
        if (action.kind === 'write' || action.kind === 'delete') {
            const path = String((action.details?.['path'] ?? args['path']) ?? '');
            dto.path = path;
            const after = action.kind === 'delete' ? '' : args['content'];
            try {
                if (typeof after !== 'string' || Buffer.byteLength(after) > MAX_REVIEW_BYTES || after.includes('\0')) {
                    throw new Error('The proposed contents are unavailable as a text preview.');
                }
                const original = await session.fs.readForReview(path);
                dto.before = original?.text ?? '';
                dto.after = after;
                return {
                    dto,
                    validate: async () => {
                        const current = await session.fs.readForReview(path);
                        return !session.controller.signal.aborted
                            && current?.resolved === original?.resolved
                            && current?.text === original?.text;
                    },
                };
            } catch (error) {
                dto.previewError = error instanceof Error ? error.message : String(error);
            }
        } else if (action.kind === 'command') {
            dto.command = String((action.details?.['command'] ?? args['command']) ?? '');
        }
        return { dto };
    }

    // --- task execution ---

    protected resolveRoot(override?: string): string {
        const uri = override || this.config.workspaceRoot;
        if (!uri) {
            throw new Error('No workspace is open. Open a folder before running an agent task.');
        }
        try {
            return FileUri.fsPath(uri);
        } catch {
            // Already a plain path.
            return uri;
        }
    }

    async startTask(taskId: string, params: ZeuAgentTaskParams): Promise<ZeuAgentRunResult> {
        const root = this.resolveRoot(params.workspaceRoot);
        const workspace = FileUri.create(root).toString();
        const catalog = this.ensureProvider();
        const config = this.config;
        const configuredBaseUrl = this.providerBaseUrl();
        const modelId = await this.resolveModel(catalog, config);
        const route = catalog instanceof UnifiedProvider ? catalog.resolveModel(modelId) : undefined;
        const provider = route?.source.provider ?? catalog;
        const providerId = route?.source.id ?? provider.id;
        const model = route?.model ?? modelId;
        const ollamaBaseUrl = provider instanceof OllamaProvider ? provider.baseURL : undefined;
        const egressBaseUrl = route ? ollamaBaseUrl : configuredBaseUrl;
        let consentRequested = false;
        const runner = new GatewayChatRunner(provider, {
            ollama: Boolean(ollamaBaseUrl),
            ollamaBaseUrl,
            onTextOnlyModel: model => this.client?.onEvent(taskId, { type: 'text-only-model', model }),
            // Fail-closed egress gate + secret scan before any model dispatch.
            egressGuard: req => {
                try {
                    this.enforceEgress(req.messages, providerId, workspace, egressBaseUrl);
                } catch (error) {
                    if (error instanceof EgressDeniedError && error.reason === 'no-consent' && !consentRequested) {
                        consentRequested = true;
                        this.client?.onEvent(taskId, { type: 'cloud-consent-required', providerId, workspace });
                    }
                    throw error;
                }
            },
        });
        const fs = new WorkspaceFileSystem(root);
        const commands = new NodeCommandRunner(root);
        const controller = new AbortController();

        const registry = createBuiltinRegistry();
        const session: TaskSession = {
            taskId,
            orch: undefined as unknown as Orchestrator,
            fs,
            controller,
            lastToolArgs: undefined,
            rootCheckpointId: '',
        };

        const orch = new Orchestrator({
            runner,
            registry,
            fs,
            commands,
            retriever: new NoopContextRetriever(),
            approver: this.makeApprover(session),
            model,
        });
        session.orch = orch;
        this.sessions.set(taskId, session);

        // Checkpoint at task start so a single rollback undoes the whole run.
        const rootCp = orch.checkpoints.checkpoint('task-start');
        session.rootCheckpointId = rootCp.id;

        // Stream engine events to the UI; track tool-call args for approval diffs.
        orch.events.on((ev: OrchestratorEvent) => {
            if (ev.type === 'tool-called' && ev.args && typeof ev.args === 'object') {
                session.lastToolArgs = ev.args as Record<string, unknown>;
            }
            const mapped = this.mapEvent(ev);
            if (mapped) {
                this.client?.onEvent(taskId, mapped);
            }
        });

        const agent = getAgent(params.agentId) ?? developerAgent;

        try {
            if (params.mode === 'plan') {
                try {
                    const plan = await createPlan(runner, params.prompt, { model, signal: controller.signal });
                    if (!plan.steps.length) {
                        throw new Error('The model did not return a usable plan. Try a more specific task or a different model.');
                    }
                    const result: ZeuAgentRunResult = {
                        stopReason: 'planned',
                        usage: {},
                        stepCount: plan.steps.length,
                        checkpoints: [],
                        reviewPlan: plan.steps.map(step => [step.title, step.detail].filter(Boolean).join(' — ').replace(/\s+/g, ' ')),
                    };
                    this.client?.onDone(taskId, result);
                    return result;
                } finally {
                    this.sessions.delete(taskId);
                }
            }
            const mode: Mode = params.mode;
            // Real planning (model → JSON steps). We execute the planner's steps
            // only when it produces a genuine MULTI-step plan; otherwise we run
            // the ORIGINAL prompt as a single focused step. Rationale: the LLM
            // planner rephrases the task into its own step titles, which drops
            // imperative detail and makes small local models (qwen2.5:0.5b)
            // answer in prose instead of tool-calling. Running the user's exact
            // prompt preserves intent and keeps tool-calling reliable. Capable
            // models that emit a real multi-step plan still get it.
            const approvedSteps = mode === 'agent' ? params.approvedSteps?.map(title => title.trim()).filter(Boolean) : undefined;
            let steps: PlanStep[] = approvedSteps?.length ? approvedSteps.map(title => ({ title })) : [{ title: params.prompt }];
            if (mode !== 'ask' && !approvedSteps?.length) {
                try {
                    const plan = await createPlan(runner, params.prompt, {
                        model,
                        signal: controller.signal,
                    });
                    if (plan.steps.length >= 2) {
                        steps = plan.steps;
                    }
                } catch (err) {
                    this.logger.warn(`[zeuide-agent] planning failed, using single-step prompt: ${String(err)}`);
                }
            }

            const executeOpts: {
                mode: Mode;
                defaultAgentId: string;
                presetPlan: PlanStep[];
                signal: AbortSignal;
                budget: { maxSteps: number; maxTokens: number };
                agentId?: string;
                model?: string;
                cwd?: string;
            } = {
                mode,
                defaultAgentId: agent.id,
                presetPlan: steps,
                signal: controller.signal,
                budget: {
                    maxSteps: this.config.maxSteps,
                    maxTokens: this.config.maxTokens,
                },
                model,
            };
            // Multi-agent team run: leave agentId unset so each plan step is
            // routed by its own `agentId` (assigned by the planner) instead of
            // forcing every step onto the single selected agent.
            if (!params.multiAgent) {
                executeOpts.agentId = agent.id;
            }

            const result = await orch.execute(params.prompt, executeOpts);

            orch.events.emit({ type: 'done', usage: orch.usage });

            const runResult: ZeuAgentRunResult = {
                stopReason: result.stopReason,
                usage: orch.usage,
                stepCount: result.steps.length,
                checkpoints: this.checkpointDtos(session),
            };
            this.markModelOutcome(config.provider, modelId, true);
            this.client?.onDone(taskId, runResult);
            return runResult;
        } catch (err) {
            if (isAbortError(err)) {
                const runResult: ZeuAgentRunResult = {
                    stopReason: 'cancelled',
                    usage: orch.usage,
                    stepCount: 0,
                    checkpoints: this.checkpointDtos(session),
                };
                this.client?.onDone(taskId, runResult);
                return runResult;
            }
            const message = err instanceof Error ? err.message : String(err);
            if (!(err instanceof EgressDeniedError)) {
                this.markModelOutcome(config.provider, modelId, false, message);
            }
            this.logger.error(`[zeuide-agent] task ${taskId} failed: ${message}`);
            this.client?.onError(taskId, message);
            throw new Error(message);
        }
    }

    async cancel(taskId: string): Promise<void> {
        this.sessions.get(taskId)?.controller.abort();
    }

    async listCheckpoints(taskId: string): Promise<ZeuCheckpoint[]> {
        const session = this.sessions.get(taskId);
        return session ? this.checkpointDtos(session) : [];
    }

    async rollback(taskId: string, checkpointId: string): Promise<string[]> {
        const session = this.sessions.get(taskId);
        if (!session) {
            throw new Error(`Unknown task session: ${taskId}`);
        }
        const undone = await session.orch.checkpoints.rollback(checkpointId);
        const paths = undone.map(op => op.path);
        this.logger.info(`[zeuide-agent] rolled back ${paths.length} file op(s) for ${taskId}`);
        return paths;
    }

    protected checkpointDtos(session: TaskSession): ZeuCheckpoint[] {
        const cps = session.orch.checkpoints.list();
        return cps.map(cp => {
            let changeCount = 0;
            try {
                changeCount = session.orch.checkpoints.diffsSince(cp.id).length;
            } catch { /* checkpoint may have been invalidated */ }
            const dto: ZeuCheckpoint = {
                id: cp.id,
                index: cp.index,
                createdAt: cp.createdAt,
                changeCount,
            };
            if (cp.label !== undefined) dto.label = cp.label;
            return dto;
        });
    }

    /** Project an engine event onto the plain-data protocol event. Returns
     * undefined for events the UI does not need. */
    protected mapEvent(ev: OrchestratorEvent): ZeuAgentEvent | undefined {
        switch (ev.type) {
            case 'plan-created':
                return { type: 'plan-created', steps: ev.steps.map(s => {
                    const o: { title: string; detail?: string; agentId?: string } = { title: s.title };
                    if (s.detail !== undefined) o.detail = s.detail;
                    if (s.agentId !== undefined) o.agentId = s.agentId;
                    return o;
                }) };
            case 'step-started':
                return { type: 'step-started', stepIndex: ev.stepIndex, title: ev.title, agentId: ev.agentId };
            case 'model-chunk':
                return { type: 'model-chunk', stepIndex: ev.stepIndex, delta: ev.delta };
            case 'tool-called':
                return { type: 'tool-called', stepIndex: ev.stepIndex, tool: ev.tool, args: ev.args };
            case 'tool-result':
                return { type: 'tool-result', stepIndex: ev.stepIndex, tool: ev.tool, result: this.toolResultDto(ev.result) };
            case 'approval-requested':
                return { type: 'approval-requested', stepIndex: ev.stepIndex, action: {
                    tool: ev.action.tool, summary: ev.action.summary, kind: ev.action.kind, details: ev.action.details,
                } };
            case 'approval-decided':
                return { type: 'approval-decided', stepIndex: ev.stepIndex, approved: ev.approved, action: {
                    tool: ev.action.tool, summary: ev.action.summary, kind: ev.action.kind, details: ev.action.details,
                } };
            case 'step-finished':
                return { type: 'step-finished', stepIndex: ev.stepIndex, title: ev.title, usage: ev.usage };
            case 'retry':
                return { type: 'retry', stepIndex: ev.stepIndex, attempt: ev.attempt, error: ev.error };
            case 'error':
                return ev.stepIndex !== undefined
                    ? { type: 'error', stepIndex: ev.stepIndex, error: ev.error }
                    : { type: 'error', error: ev.error };
            case 'budget-exceeded':
                return { type: 'budget-exceeded', reason: ev.reason };
            case 'cancelled':
                return { type: 'cancelled', reason: ev.reason };
            case 'done':
                return { type: 'done', usage: ev.usage };
            default:
                return undefined;
        }
    }

    protected toolResultDto(r: { ok: boolean; content: string; error?: string; denied?: boolean; data?: unknown }): ZeuToolResult {
        const dto: ZeuToolResult = { ok: r.ok, content: r.content };
        if (r.error !== undefined) dto.error = r.error;
        if (r.denied !== undefined) dto.denied = r.denied;
        if (r.data !== undefined) dto.data = r.data;
        return dto;
    }
}
