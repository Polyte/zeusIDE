/**
 * REAL end-to-end Agent Mode proof (headless).
 *
 * Constructs the SAME Orchestrator wiring the Theia backend AgentModeService
 * uses — a workspace-confined FileSystem (node fs), a node CommandRunner, an
 * Ollama tool-calling ChatRunner over @zeuide/ai-gateway, the `developer` agent
 * in Agent mode — against a throwaway temp workspace and the local Ollama model
 * qwen2.5:0.5b. The ONLY difference from the IDE is the Approver: here we use
 * AutoApprove so the run is non-interactive; the UI uses an interactive
 * RPC-bridged approver (nothing executes until the user clicks Approve).
 *
 * Proves: the model drives a real write_file tool call -> the file is actually
 * created on disk -> the event log + token usage populate -> a checkpoint
 * rollback removes the file again.
 *
 * The three port impls below are copied verbatim from
 * packages/zeuide-agent-mode/src/node/{workspace-fs,command-runner,gateway-chat-runner}.ts
 * (the compiled lib uses extensionless ESM imports that bare `node` can't load,
 * so we inline the identical logic here to run standalone).
 */
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawn } from 'child_process';
import {
    Orchestrator,
    createBuiltinRegistry,
    createPlan,
    developerAgent,
    AutoApprove,
} from '@zeuide/agents-core';
import { createOllama } from '@zeuide/ai-gateway';

// --- WorkspaceFileSystem (workspace-confined, rejects path escapes) ---
class WorkspaceFileSystem {
    constructor(root) { this.root = path.resolve(root); }
    resolve(p) {
        const normalized = path.isAbsolute(p) ? path.normalize(p) : path.normalize(path.join(this.root, p));
        const rel = path.relative(this.root, normalized);
        if (rel === '') return normalized;
        if (rel.startsWith('..') || path.isAbsolute(rel)) {
            throw new Error(`Path escapes the workspace root: "${p}"`);
        }
        return normalized;
    }
    async read(p) { return fs.readFile(this.resolve(p), 'utf8'); }
    async write(p, content) { const abs = this.resolve(p); await fs.mkdir(path.dirname(abs), { recursive: true }); await fs.writeFile(abs, content, 'utf8'); }
    async delete(p) { await fs.rm(this.resolve(p), { recursive: true, force: true }); }
    async list(dir) { const es = await fs.readdir(this.resolve(dir), { withFileTypes: true }); return es.map(e => e.isDirectory() ? `${e.name}/` : e.name); }
    async exists(p) { try { await fs.access(this.resolve(p)); return true; } catch { return false; } }
}

// --- NodeCommandRunner ---
class NodeCommandRunner {
    constructor(cwd) { this.defaultCwd = cwd; }
    run(cmd, opts = {}) {
        const cwd = opts.cwd ?? this.defaultCwd;
        return new Promise((resolve, reject) => {
            const child = spawn(cmd, { cwd, shell: true, env: { ...process.env, ...(opts.env ?? {}) } });
            let stdout = '', stderr = '';
            child.stdout?.on('data', d => stdout += d);
            child.stderr?.on('data', d => stderr += d);
            child.on('error', reject);
            child.on('close', code => resolve({ stdout, stderr, exitCode: code ?? -1 }));
        });
    }
}

// --- GatewayChatRunner (recovers Ollama tool_calls from chunk.raw) ---
function toolCallsFromRaw(raw, base) {
    const calls = raw?.message?.tool_calls;
    if (!Array.isArray(calls) || calls.length === 0) return undefined;
    const out = [];
    calls.forEach((c, i) => {
        const fn = c.function;
        if (!fn || typeof fn.name !== 'string') return;
        const argsStr = typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(fn.arguments ?? {});
        const d = { index: typeof fn.index === 'number' ? fn.index : base + i, name: fn.name, argumentsDelta: argsStr };
        if (typeof c.id === 'string') d.id = c.id;
        out.push(d);
    });
    return out.length ? out : undefined;
}
class GatewayChatRunner {
    constructor(provider, baseUrl) { this.provider = provider; this.baseUrl = baseUrl; }
    async *run(req, opts) {
        const hasTools = Array.isArray(req.tools) && req.tools.length > 0;
        if (hasTools && this.baseUrl) { yield* this.runOllamaNonStreaming(req, opts); return; }
        const chatOpts = opts?.signal ? { signal: opts.signal } : undefined;
        const gwReq = { ...req, temperature: req.temperature ?? 0 };
        let base = 0;
        for await (const gw of this.provider.chat(gwReq, chatOpts)) {
            const chunk = { delta: gw.delta ?? '' };
            if (gw.finishReason !== undefined) chunk.finishReason = gw.finishReason;
            if (gw.usage !== undefined) chunk.usage = gw.usage;
            if (gw.toolCalls && gw.toolCalls.length > 0) { chunk.toolCalls = gw.toolCalls; base += gw.toolCalls.length; }
            else { const r = toolCallsFromRaw(gw.raw, base); if (r) { chunk.toolCalls = r; base += r.length; } }
            yield chunk;
        }
    }
    // Non-streaming Ollama path: reliable tool-call emission for small models.
    async *runOllamaNonStreaming(req, opts) {
        const base = this.baseUrl.replace(/\/+$/, '');
        const body = {
            model: req.model, stream: false, options: { temperature: req.temperature ?? 0 },
            messages: req.messages.map(m => m.name ? { role: m.role, content: m.content, name: m.name } : { role: m.role, content: m.content }),
            tools: req.tools,
        };
        const res = await fetch(`${base}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: opts?.signal });
        if (!res.ok) throw new Error(`Ollama /api/chat failed: HTTP ${res.status}`);
        const data = await res.json();
        const chunk = { delta: data.message?.content ?? '' };
        const tc = toolCallsFromRaw(data, 0);
        if (tc) chunk.toolCalls = tc;
        chunk.finishReason = tc ? 'tool_calls' : 'stop';
        const pt = data.prompt_eval_count ?? 0, ct = data.eval_count ?? 0;
        chunk.usage = { promptTokens: pt, completionTokens: ct, totalTokens: pt + ct };
        yield chunk;
    }
}

const NoopRetriever = { async retrieveContext() { return []; } };

async function main() {
    const MODEL = process.env.ZEU_PROOF_MODEL || 'qwen2.5:0.5b';
    const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'zeu-agent-proof-'));
    console.log(`\n=== ZeuIDE Agent Mode — REAL end-to-end proof ===`);
    console.log(`Model:          ${MODEL} (local Ollama)`);
    console.log(`Temp workspace: ${workspace}`);
    console.log(`Approver:       AutoApprove (headless). The UI uses the interactive RPC-bridged approver — nothing executes until the user clicks Approve.\n`);

    const provider = createOllama({ baseURL: 'http://localhost:11434' });
    const runner = new GatewayChatRunner(provider, 'http://localhost:11434');
    const fsPort = new WorkspaceFileSystem(workspace);

    const orch = new Orchestrator({
        runner,
        registry: createBuiltinRegistry(),
        fs: fsPort,
        commands: new NodeCommandRunner(workspace),
        retriever: NoopRetriever,
        approver: new AutoApprove(),
        model: MODEL,
    });

    // Checkpoint at the start so one rollback undoes the whole run.
    const startCp = orch.checkpoints.checkpoint('task-start');

    const events = [];
    orch.events.on(e => {
        events.push(e.type);
        if (e.type === 'tool-called') console.log(`  [event] tool-called: ${e.tool}  args=${JSON.stringify(e.args)}`);
        else if (e.type === 'tool-result') console.log(`  [event] tool-result: ${e.tool}  ok=${e.result.ok}  "${e.result.content}"`);
        else if (e.type === 'approval-decided') console.log(`  [event] approval-decided: ${e.action.tool} -> ${e.approved ? 'APPROVED' : 'REJECTED'}`);
        else if (e.type === 'step-started') console.log(`  [event] step-started: [${e.agentId}] ${e.title}`);
        else if (e.type === 'plan-created') console.log(`  [event] plan-created: ${e.steps.length} step(s)`);
    });

    const task = 'Create a file named hello.txt with the exact content HELLO. You must call the write_file tool.';
    console.log(`Task: "${task}"\n--- running (developer agent, Agent mode) ---`);

    // Small-model note: the LLM planner rephrases the task into its own step
    // titles, which drops the imperative ("call write_file") and makes a 0.5b
    // model answer in prose instead of tool-calling. So for reliability we run
    // the task as a single focused step whose content is the ORIGINAL prompt.
    // A larger model (e.g. qwen2.5-coder:1.5b) plans multi-step reliably; set
    // ZEU_PROOF_PLAN=1 to exercise the real createPlan path instead.
    let steps = [{ title: task }];
    if (process.env.ZEU_PROOF_PLAN === '1') {
        try {
            const plan = await createPlan(runner, task, { model: MODEL });
            if (plan.steps.length) steps = plan.steps;
        } catch (err) { console.log(`  (planning failed, single-step fallback: ${err})`); }
    }

    const result = await orch.execute(task, {
        mode: 'agent',
        agentId: 'developer',
        defaultAgentId: 'developer',
        presetPlan: steps,
        budget: { maxSteps: 4, maxIterations: 4, maxTokens: 100000 },
    });

    console.log(`\n--- run finished: stopReason=${result.stopReason}, steps=${result.steps.length} ---`);
    console.log(`Token usage: ${JSON.stringify(orch.usage)}`);
    console.log(`Event types emitted: ${[...new Set(events)].join(', ')}`);

    // --- PROOF 1: file actually on disk ---
    const target = path.join(workspace, 'hello.txt');
    let created = false, contents = '';
    try { contents = await fs.readFile(target, 'utf8'); created = true; } catch { /* not created */ }
    console.log(`\n[PROOF] hello.txt exists on disk: ${created}`);
    if (created) console.log(`[PROOF] cat ${target}:\n${contents}`);

    const toolCalled = events.includes('tool-called');
    const writeHappened = orch.changeLog.length > 0;
    console.log(`[PROOF] model drove a tool call: ${toolCalled}`);
    console.log(`[PROOF] change-log recorded ${orch.changeLog.length} file op(s)`);

    // --- PROOF 2: checkpoint rollback removes the file ---
    console.log(`\n--- rolling back to checkpoint "${startCp.id}" ---`);
    const undone = await orch.checkpoints.rollback(startCp.id);
    console.log(`[PROOF] rollback undid ${undone.length} op(s): ${undone.map(o => `${o.kind} ${o.path}`).join(', ')}`);
    let existsAfter = true;
    try { await fs.access(target); } catch { existsAfter = false; }
    console.log(`[PROOF] hello.txt exists after rollback: ${existsAfter}`);

    // --- verdict ---
    const pass = created && toolCalled && writeHappened && !existsAfter;
    console.log(`\n=== VERDICT: ${pass ? 'PASS — real model drove a real write_file -> real file on disk -> rollback removed it' : 'FAIL'} ===`);

    await fs.rm(workspace, { recursive: true, force: true });
    process.exit(pass ? 0 : 1);
}

main().catch(err => { console.error('PROOF ERROR:', err); process.exit(1); });
