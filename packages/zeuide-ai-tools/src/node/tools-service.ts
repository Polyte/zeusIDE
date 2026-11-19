/**
 * Backend implementation of {@link ToolsService} (Phase 7 — AI dev tools).
 *
 * Per-connection RPC facade. Each tool runs through `@zeuide/tools-core`'s
 * `run*` helpers over a {@link ChatRunner} backed by the gateway (the only place
 * the model is called). Raw model text streams to the frontend via `onToken`;
 * the structured, parsed result resolves the promise and is pushed via `onDone`.
 *
 * When a request asks for project context and an index exists, relevant chunks
 * are retrieved from the shared {@link WorkspaceIndexStore} and fed into the
 * prompt through tools-core's budget/context assembly — the payoff of pairing
 * the indexer with the tools.
 */

import * as path from 'path';
import { injectable, inject } from '@theia/core/shared/inversify';
import { ILogger } from '@theia/core/lib/common/logger';
import { isAbortError } from '@zeuide/ai-gateway';
import {
    runCodeReview,
    runSecurityScan,
    runDocumentation,
    runTestGeneration,
    runSqlAssistant,
    runDebuggerExplain,
    type ChatRunner,
    type ChatChunk,
    type ChatRequest,
    type ProjectContext,
    type CodeReviewResult,
    type SecurityScanResult
} from '@zeuide/tools-core';
import {
    ToolsService,
    ToolsClient,
    ToolRequest,
    ToolResult,
    ToolKind,
    AIToolsConfig,
    ReviewFindingDTO,
    SecurityFindingDTO
} from '../common/protocol';
import { ZeuToolsGateway } from './zeu-tools-gateway';
import { WorkspaceIndexStore } from './workspace-index-store';

/** Gateway task kind each tool routes on. */
const TASK_FOR: Record<ToolKind, 'review' | 'codegen' | 'chat' | 'debug'> = {
    review: 'review',
    security: 'review',
    tests: 'codegen',
    docs: 'chat',
    explain: 'chat',
    sql: 'chat',
    debug: 'debug'
};

@injectable()
export class ToolsServiceImpl implements ToolsService {

    @inject(ILogger)
    protected readonly logger: ILogger;

    @inject(ZeuToolsGateway)
    protected readonly gw: ZeuToolsGateway;

    @inject(WorkspaceIndexStore)
    protected readonly store: WorkspaceIndexStore;

    protected client: ToolsClient | undefined;

    protected readonly inflight = new Map<string, AbortController>();

    setClient(client: ToolsClient | undefined): void {
        this.client = client;
    }

    dispose(): void {
        for (const c of this.inflight.values()) {
            c.abort();
        }
        this.inflight.clear();
        this.client = undefined;
    }

    async configure(config: AIToolsConfig): Promise<void> {
        this.gw.configure(config);
    }

    async cancel(requestId: string): Promise<void> {
        const c = this.inflight.get(requestId);
        if (c) {
            c.abort();
            this.inflight.delete(requestId);
        }
    }

    /** A ChatRunner that streams raw tokens to the frontend as they arrive. */
    protected tappingRunner(task: 'review' | 'codegen' | 'chat' | 'debug', requestId: string): ChatRunner {
        const inner = this.gw.chatRunner(task);
        const client = this.client;
        return {
            run: (req: ChatRequest, opts): AsyncIterable<ChatChunk> => {
                const stream = inner.run(req, opts);
                return (async function* () {
                    for await (const chunk of stream) {
                        if (chunk.delta) {
                            client?.onToken(requestId, chunk.delta);
                        }
                        yield chunk;
                    }
                })();
            }
        };
    }

    /** Retrieve project context for the query when requested and available. */
    protected async buildContext(req: ToolRequest): Promise<ProjectContext | undefined> {
        if (!req.useContext || !req.root) {
            return undefined;
        }
        const query = req.code || req.error || req.sql?.request || req.sql?.query || '';
        if (!query.trim()) {
            return undefined;
        }
        try {
            const root = path.resolve(req.root);
            const hits = await this.store.search(root, query, 6);
            if (hits.length === 0) {
                return undefined;
            }
            return {
                chunks: hits.map(h => ({
                    path: path.relative(root, path.isAbsolute(h.chunk.filePath)
                        ? h.chunk.filePath
                        : path.join(root, h.chunk.filePath)) || h.chunk.filePath,
                    content: h.chunk.text,
                    score: h.score,
                    language: h.chunk.language,
                    startLine: h.chunk.startLine
                }))
            };
        } catch (err) {
            this.logger.warn(`[zeuide-tools] context retrieval failed: ${err instanceof Error ? err.message : String(err)}`);
            return undefined;
        }
    }

    async run(requestId: string, req: ToolRequest): Promise<ToolResult> {
        const controller = new AbortController();
        this.inflight.set(requestId, controller);
        const runOpts = { signal: controller.signal };
        try {
            const context = await this.buildContext(req);
            const contextUsed = context?.chunks?.length ?? 0;
            const task = TASK_FOR[req.kind];
            const runner = this.tappingRunner(task, requestId);
            const model = this.gw.chatModel();
            const language = req.language;

            let result: ToolResult;
            switch (req.kind) {
                case 'review': {
                    const r = await runCodeReview(runner, { code: req.code ?? '', language, context }, {}, runOpts);
                    result = this.fromReview(r, req, model, contextUsed);
                    break;
                }
                case 'security': {
                    const r = await runSecurityScan(runner, { code: req.code ?? '', language, context }, {}, runOpts);
                    result = this.fromSecurity(r, req, model, contextUsed);
                    break;
                }
                case 'tests': {
                    const r = await runTestGeneration(runner, { code: req.code ?? '', language, context, modulePath: req.filePath }, {}, runOpts);
                    result = {
                        kind: req.kind, ok: true, parseError: r.parseError, model, contextUsed,
                        text: r.testCode ? r.testCode : `(no test code parsed)\n\n${r.raw}`
                    };
                    break;
                }
                case 'docs': {
                    const r = await runDocumentation(runner, { code: req.code ?? '', language, context, kind: 'function-docs' }, {}, runOpts);
                    result = { kind: req.kind, ok: true, model, contextUsed, text: r.markdown || r.raw };
                    break;
                }
                case 'explain': {
                    // "Explain" is documentation prose about the selection.
                    const r = await runDocumentation(
                        runner,
                        { code: req.code ?? '', language, context, kind: 'inline-comments', audience: 'a developer who wants the code explained in plain prose' },
                        {}, runOpts
                    );
                    result = { kind: req.kind, ok: true, model, contextUsed, text: r.markdown || r.raw };
                    break;
                }
                case 'debug': {
                    const r = await runDebuggerExplain(runner, { error: req.error ?? req.code ?? '', code: req.code, language, context }, {}, runOpts);
                    const steps = r.steps.map((s, i) => `  ${i + 1}. ${s}`).join('\n');
                    result = {
                        kind: req.kind, ok: true, parseError: r.parseError, model, contextUsed,
                        text: r.parseError
                            ? r.raw
                            : `Probable cause:\n  ${r.probableCause}\n\nInvestigation steps:\n${steps}` +
                              (r.suggestedFix ? `\n\nSuggested fix:\n${r.suggestedFix}` : '')
                    };
                    break;
                }
                case 'sql': {
                    const sql = req.sql ?? { mode: 'generate' as const };
                    const r = await runSqlAssistant(runner, {
                        mode: sql.mode, schema: sql.schema, request: sql.request, query: sql.query,
                        dialect: sql.dialect as never
                    }, {}, runOpts);
                    result = {
                        kind: req.kind, ok: true, parseError: r.parseError, model, contextUsed,
                        text: (r.sql ? `-- SQL\n${r.sql}\n\n` : '') + (r.explanation || r.raw)
                    };
                    break;
                }
                default:
                    throw new Error(`unknown tool: ${req.kind}`);
            }
            this.client?.onDone(requestId, result);
            return result;
        } catch (err) {
            if (isAbortError(err)) {
                const result: ToolResult = { kind: req.kind, ok: false, text: '', error: 'cancelled' };
                this.client?.onDone(requestId, result);
                return result;
            }
            const message = err instanceof Error ? err.message : String(err);
            this.logger.error(`[zeuide-tools] tool ${req.kind} ${requestId} failed: ${message}`);
            this.client?.onError(requestId, message);
            const result: ToolResult = { kind: req.kind, ok: false, text: '', error: message };
            return result;
        } finally {
            this.inflight.delete(requestId);
        }
    }

    protected fromReview(r: CodeReviewResult, req: ToolRequest, model: string, contextUsed: number): ToolResult {
        const base = req.baseLine ?? 1;
        const findings: ReviewFindingDTO[] = r.findings.map(f => ({
            severity: f.severity,
            category: f.category,
            line: f.line == null ? null : f.line + base - 1,
            message: f.message,
            suggestion: f.suggestion ?? null
        }));
        const text = r.parseError
            ? `(could not parse structured findings)\n\n${r.raw}`
            : findings.length === 0
                ? 'No issues found.'
                : findings.map(f =>
                    `[${f.severity}] ${f.category} @${f.line ?? '?'}: ${f.message}` +
                    (f.suggestion ? `\n    ↳ ${f.suggestion}` : '')
                ).join('\n');
        return { kind: 'review', ok: true, parseError: r.parseError, model, contextUsed, text, reviewFindings: findings };
    }

    protected fromSecurity(r: SecurityScanResult, req: ToolRequest, model: string, contextUsed: number): ToolResult {
        const base = req.baseLine ?? 1;
        const findings: SecurityFindingDTO[] = r.findings.map(f => ({
            type: f.type,
            severity: f.severity,
            line: f.line == null ? null : f.line + base - 1,
            message: f.message,
            remediation: f.remediation ?? null
        }));
        const text = r.parseError
            ? `(could not parse structured findings)\n\n${r.raw}`
            : findings.length === 0
                ? 'No vulnerabilities found.'
                : findings.map(f =>
                    `[${f.severity}] ${f.type} @${f.line ?? '?'}: ${f.message}` +
                    (f.remediation ? `\n    ↳ ${f.remediation}` : '')
                ).join('\n');
        return { kind: 'security', ok: true, parseError: r.parseError, model, contextUsed, text, securityFindings: findings };
    }
}
