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
    OpenAICompatibleProvider,
    MockProvider,
    EnvSecretStore,
    secretKeyProvider,
    DEFAULT_BASES,
    isAbortError,
    type LLMProvider,
} from '@zeuide/ai-gateway';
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
    type FileSystem,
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
import {
    EgressPolicy,
    InMemoryConsentStore,
    AuditLog,
    SecretScanner,
    isLocalProvider,
    SecretExposureError,
} from '@zeuide/security';
import { WorkspaceFileSystem } from './workspace-fs';
import { NodeCommandRunner } from './command-runner';
import { GatewayChatRunner } from './gateway-chat-runner';

const FALLBACK_MODEL = 'qwen2.5:0.5b';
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
    fs: FileSystem;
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
        model: '',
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

    // --- security: fail-closed egress gate + secret scan (mirrors ai-chat) ---
    protected readonly audit = new AuditLog();
    protected readonly consent = new InMemoryConsentStore();
    protected readonly egress = new EgressPolicy({ consent: this.consent, audit: this.audit, actor: 'agent-mode' });
    protected readonly secretScanner = new SecretScanner();
    protected secretScanPolicy: 'off' | 'warn' | 'block' = 'warn';

    /** Live + recently-finished task sessions (for rollback). */
    protected readonly sessions = new Map<string, TaskSession>();
    /** Pending approvals awaiting a frontend decision. */
    protected readonly pendingApprovals = new Map<string, {
        resolve: (approved: boolean) => void;
        timer: ReturnType<typeof setTimeout>;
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
        this.egress.setLocalOnly(Boolean(config.localOnly));
        this.secretScanPolicy = config.secretScanPolicy ?? 'warn';
        this.rebuildGateway();
        this.logger.info(
            `[zeuide-agent] configured provider=${config.provider} model=${config.model || '(auto)'} ` +
            `baseUrl=${config.baseUrl || '(default)'} root=${config.workspaceRoot || '(none)'} ` +
            `defaultMode=${config.defaultMode} maxSteps=${config.maxSteps} maxTokens=${config.maxTokens} ` +
            `localOnly=${this.egress.isLocalOnly()} secretScan=${this.secretScanPolicy}`,
        );
    }

    /** Provider id as the egress gate sees it ('mock' is local when falling back). */
    protected activeProviderId(): string {
        return this.usingMock ? 'mock' : (this.primaryProvider?.id || this.config.provider);
    }

    /**
     * Fail-closed security pre-flight for an outbound model call. Mirrors
     * `zeu-ai-service.enforceEgress`: the egress gate throws `EgressDeniedError`
     * for cloud-without-consent or local-only mode (local providers pass), then
     * the secret scanner blocks/warns per policy on cloud calls. Invoked by the
     * `GatewayChatRunner` immediately before any socket is opened.
     */
    protected enforceEgress(messages: ReadonlyArray<{ content: string }>, task: string): void {
        const providerId = this.activeProviderId();
        const baseUrl = this.providerBaseUrl();
        const isLocal = isLocalProvider(providerId, baseUrl);
        const outbound = messages.map(m => m.content).join('\n');

        this.egress.requireEgressAllowed(providerId, isLocal, {
            task,
            messageCount: messages.length,
            byteLength: Buffer.byteLength(outbound, 'utf8'),
        });

        if (this.secretScanPolicy === 'off') {
            return;
        }
        const findings = this.secretScanner.scan(outbound);
        if (findings.length === 0) {
            return;
        }
        const kinds = [...new Set(findings.map(f => f.kind))];
        if (isLocal) {
            this.logger.info(`[zeuide-agent] secret scan (local ${providerId}): ${findings.length} finding(s) [${kinds.join(', ')}] — not blocked (local).`);
            return;
        }
        if (this.secretScanPolicy === 'block') {
            this.audit.record({ actor: 'agent-mode', action: 'secret.block', target: providerId, decision: 'block', detail: { count: findings.length, kinds } });
            throw new SecretExposureError(findings.length, kinds);
        }
        this.audit.record({ actor: 'agent-mode', action: 'secret.warn', target: providerId, decision: 'info', detail: { count: findings.length, kinds } });
        this.logger.warn(`[zeuide-agent] secret scan (cloud ${providerId}): ${findings.length} finding(s) [${kinds.join(', ')}] — sending per 'warn' policy.`);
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
    }

    protected ensureProvider(): LLMProvider {
        if (!this.primaryProvider) {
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
            default: return DEFAULT_BASES.ollama;
        }
    }

    protected async resolveModel(): Promise<string> {
        if (this.config.model) return this.config.model;
        try {
            const models = await this.ensureProvider().listModels();
            if (models.length > 0) return models[0].id;
        } catch {
            /* fall through */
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
                const models = await provider.listModels();
                availableModels = models.map(m => m.id);
                if (!this.config.model && availableModels.length > 0) {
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
            requestApproval: (action: PendingAction): Promise<boolean> => {
                const dto = this.enrichAction(action, session);
                const actionId = `appr-${Date.now()}-${this.approvalSeq++}`;
                if (!this.client) {
                    // No UI attached: default-deny (never auto-execute).
                    this.logger.warn('[zeuide-agent] no client for approval; default-deny');
                    return Promise.resolve(false);
                }
                return new Promise<boolean>(resolve => {
                    const timer = setTimeout(() => {
                        if (this.pendingApprovals.delete(actionId)) {
                            this.logger.warn(`[zeuide-agent] approval ${actionId} timed out; default-deny`);
                            resolve(false);
                        }
                    }, APPROVAL_TIMEOUT_MS);
                    this.pendingApprovals.set(actionId, { resolve, timer });
                    this.client!.onApprovalRequest(session.taskId, actionId, dto);
                });
            },
        };
    }

    async approve(actionId: string, approved: boolean): Promise<void> {
        const p = this.pendingApprovals.get(actionId);
        if (p) {
            this.pendingApprovals.delete(actionId);
            clearTimeout(p.timer);
            p.resolve(approved);
        }
    }

    /** Add a file diff (write/delete) or command string to the approval DTO so
     * the UI can show exactly what will happen before the user decides. */
    protected enrichAction(action: PendingAction, session: TaskSession): ZeuPendingAction {
        const dto: ZeuPendingAction = {
            tool: action.tool,
            summary: action.summary,
            kind: action.kind,
            details: action.details,
        };
        const args = session.lastToolArgs ?? {};
        if (action.kind === 'write') {
            const path = String((action.details?.['path'] ?? args['path']) ?? '');
            dto.path = path;
            dto.after = typeof args['content'] === 'string' ? (args['content'] as string) : '';
            // `before` filled asynchronously below would delay the prompt; we
            // keep it best-effort/synchronous-friendly via the recorded existed
            // flag and leave the read to the diff renderer when available.
            dto.before = '';
        } else if (action.kind === 'delete') {
            dto.path = String((action.details?.['path'] ?? args['path']) ?? '');
        } else if (action.kind === 'command') {
            dto.command = String((action.details?.['command'] ?? args['command']) ?? '');
        }
        return dto;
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
        const provider = this.ensureProvider();
        const isOllama = !this.usingMock && (this.config.provider === 'ollama' || provider.id === 'ollama');
        const runner = new GatewayChatRunner(provider, {
            ollama: isOllama,
            ollamaBaseUrl: this.providerBaseUrl(),
            // Fail-closed egress gate + secret scan before any model dispatch.
            egressGuard: req => this.enforceEgress(req.messages, 'agent'),
        });
        const fs = new WorkspaceFileSystem(root);
        const commands = new NodeCommandRunner(root);
        const controller = new AbortController();
        const model = await this.resolveModel();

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

        const mode = params.mode as Mode;
        const agent = getAgent(params.agentId) ?? developerAgent;

        try {
            // Real planning (model → JSON steps). We execute the planner's steps
            // only when it produces a genuine MULTI-step plan; otherwise we run
            // the ORIGINAL prompt as a single focused step. Rationale: the LLM
            // planner rephrases the task into its own step titles, which drops
            // imperative detail and makes small local models (qwen2.5:0.5b)
            // answer in prose instead of tool-calling. Running the user's exact
            // prompt preserves intent and keeps tool-calling reliable. Capable
            // models that emit a real multi-step plan still get it.
            let steps: PlanStep[] = [{ title: params.prompt }];
            if (mode !== 'ask') {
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

            const result = await orch.execute(params.prompt, {
                mode,
                agentId: agent.id,
                defaultAgentId: agent.id,
                presetPlan: steps,
                signal: controller.signal,
                budget: {
                    maxSteps: this.config.maxSteps,
                    maxTokens: this.config.maxTokens,
                },
            });

            orch.events.emit({ type: 'done', usage: orch.usage });

            const runResult: ZeuAgentRunResult = {
                stopReason: result.stopReason,
                usage: orch.usage,
                stepCount: result.steps.length,
                checkpoints: this.checkpointDtos(session),
            };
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
