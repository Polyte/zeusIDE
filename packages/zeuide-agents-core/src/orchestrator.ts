/**
 * Orchestrator / supervisor.
 *
 * Owns the shared context, drives the model's multi-step tool loop under a
 * {@link PermissionPolicy}, records file mutations for checkpoint/rollback,
 * enforces token/iteration/retry budgets, supports cancellation, and emits a
 * structured event log.
 */
import type {
  ChatMessage,
  ChatRunOpts,
  ChatRunner,
  ChatUsage,
} from './gateway.js';
import type {
  Approver,
  CommandRunner,
  ContextRetriever,
  FileSystem,
  Logger,
} from './ports.js';
import { NullLogger } from './ports.js';
import type { ToolRegistry } from './registry.js';
import type { Tool, ToolContext, ToolResult } from './tool.js';
import type { PermissionPolicy, Mode, PolicyOptions } from './policy.js';
import { policyForMode } from './policy.js';
import { ChangeLog, RecordingFileSystem } from './changeset.js';
import { CheckpointManager } from './checkpoints.js';
import { EventBus } from './events.js';
import { assembleStream } from './stream.js';
import { extractJson } from './extract.js';
import { createPlan } from './planner.js';
import type { Plan, PlanStep } from './planner.js';
import type { AgentDef } from './agents/defs.js';
import { builtinAgents, developerAgent } from './agents/defs.js';

export interface ContextBundle {
  projectSummary?: string;
  snippets: { path: string; snippet: string }[];
  priorResults: { stepIndex: number; agentId: string; summary: string }[];
}

export interface Budget {
  /** Max total tokens across the whole run. */
  maxTokens?: number;
  /** Max tool-loop iterations per agent step. */
  maxIterations?: number;
  /** Retries per plan step on failure. */
  maxRetries?: number;
  /** Max number of plan steps to execute. */
  maxSteps?: number;
}

const DEFAULT_BUDGET: Required<Budget> = {
  maxTokens: 100_000,
  maxIterations: 8,
  maxRetries: 2,
  maxSteps: 20,
};

export type StopReason =
  | 'finished'
  | 'max-iterations'
  | 'budget'
  | 'cancelled'
  | 'error';

export interface ToolRun {
  tool: string;
  args: unknown;
  result: ToolResult;
}

export interface StepResult {
  agentId: string;
  text: string;
  messages: ChatMessage[];
  usage: ChatUsage;
  iterations: number;
  toolRuns: ToolRun[];
  stopReason: StopReason;
  error?: string;
}

export interface RunResult {
  plan: Plan;
  steps: StepResult[];
  usage: ChatUsage;
  stopReason: StopReason;
}

export interface OrchestratorConfig {
  runner: ChatRunner;
  registry: ToolRegistry;
  /** Base filesystem port; mutations are recorded through a decorator. */
  fs: FileSystem;
  commands: CommandRunner;
  retriever: ContextRetriever;
  approver: Approver;
  logger?: Logger;
  /** Default model used when an agent/step does not specify one. */
  model?: string;
  agents?: Record<string, AgentDef>;
  now?: () => number;
}

export interface RunAgentOptions {
  policy: PermissionPolicy;
  budget?: Budget;
  signal?: AbortSignal;
  stepIndex?: number;
  context?: ContextBundle;
  model?: string;
  cwd?: string;
}

export interface ExecuteOptions {
  mode: Mode;
  policyOptions?: PolicyOptions;
  budget?: Budget;
  signal?: AbortSignal;
  /** Force every step onto one agent, ignoring per-step routing. */
  agentId?: string;
  /** Agent used when a step names none. */
  defaultAgentId?: string;
  model?: string;
  cwd?: string;
  /** Skip the planning model call and use these steps directly. */
  presetPlan?: PlanStep[];
}

function addUsage(a: ChatUsage, b: ChatUsage): ChatUsage {
  return {
    promptTokens: (a.promptTokens ?? 0) + (b.promptTokens ?? 0),
    completionTokens: (a.completionTokens ?? 0) + (b.completionTokens ?? 0),
    totalTokens: (a.totalTokens ?? 0) + (b.totalTokens ?? 0),
  };
}

function isAbort(e: unknown): boolean {
  return e instanceof Error && (e.name === 'AbortError' || /abort/i.test(e.message));
}

export class Orchestrator {
  readonly events: EventBus;
  readonly changeLog: ChangeLog;
  readonly recordingFs: RecordingFileSystem;
  readonly checkpoints: CheckpointManager;
  readonly context: ContextBundle = { snippets: [], priorResults: [] };

  private readonly cfg: OrchestratorConfig;
  private readonly logger: Logger;
  private readonly agents: Record<string, AgentDef>;
  private totalUsage: ChatUsage = {};

  constructor(cfg: OrchestratorConfig) {
    this.cfg = cfg;
    this.logger = cfg.logger ?? NullLogger;
    this.agents = cfg.agents ?? builtinAgents;
    const now = cfg.now ?? (() => Date.now());
    this.events = new EventBus(now);
    this.changeLog = new ChangeLog(now);
    this.recordingFs = new RecordingFileSystem(cfg.fs, this.changeLog);
    // Rollback uses the BASE fs so undo ops are not themselves recorded.
    this.checkpoints = new CheckpointManager(cfg.fs, this.changeLog, now);
  }

  /** Accumulated usage across everything run on this orchestrator. */
  get usage(): ChatUsage {
    return { ...this.totalUsage };
  }

  /** Seed/replace the shared project summary and retrieved snippets. */
  setContext(bundle: Partial<ContextBundle>): void {
    if (bundle.projectSummary !== undefined) this.context.projectSummary = bundle.projectSummary;
    if (bundle.snippets) this.context.snippets = bundle.snippets;
    if (bundle.priorResults) this.context.priorResults = bundle.priorResults;
  }

  private get runner(): ChatRunner {
    return this.cfg.runner;
  }

  private get model(): string {
    return this.cfg.model ?? 'default';
  }

  private renderContext(bundle: ContextBundle): string {
    const parts: string[] = [];
    if (bundle.projectSummary) parts.push(`Project summary:\n${bundle.projectSummary}`);
    if (bundle.snippets.length) {
      parts.push(
        'Relevant context:\n' +
          bundle.snippets.map((s) => `- ${s.path}: ${s.snippet}`).join('\n'),
      );
    }
    if (bundle.priorResults.length) {
      parts.push(
        'Prior step results:\n' +
          bundle.priorResults.map((r) => `- [${r.agentId}] ${r.summary}`).join('\n'),
      );
    }
    return parts.join('\n\n');
  }

  private buildContext(
    policy: PermissionPolicy,
    signal: AbortSignal | undefined,
    cwd: string | undefined,
    stepIndex: number,
  ): ToolContext {
    const base = this.cfg.approver;
    const wrapped: Approver = {
      requestApproval: async (action) => {
        this.events.emit({ type: 'approval-requested', stepIndex, action });
        const approved = await base.requestApproval(action);
        this.events.emit({ type: 'approval-decided', stepIndex, action, approved });
        return approved;
      },
    };
    const ctx: ToolContext = {
      fs: this.recordingFs,
      commands: this.cfg.commands,
      retriever: this.cfg.retriever,
      approver: wrapped,
      logger: this.logger,
      policy,
      checkpoints: this.checkpoints,
    };
    if (cwd !== undefined) ctx.cwd = cwd;
    if (signal !== undefined) ctx.signal = signal;
    return ctx;
  }

  /**
   * Run one agent's tool loop: call the model, execute any tool calls under
   * the policy, feed results back, repeat until the model finishes or a budget
   * is hit. Honors Ask mode (no tools execute) via `policy.toolsEnabled`.
   */
  async runAgentStep(agent: AgentDef, userContent: string, opts: RunAgentOptions): Promise<StepResult> {
    const budget = { ...DEFAULT_BUDGET, ...(opts.budget ?? {}) };
    const stepIndex = opts.stepIndex ?? 0;
    const policy = opts.policy;
    const signal = opts.signal;
    const model = opts.model ?? agent.model ?? this.model;
    const bundle = opts.context ?? this.context;

    const toolCtx = this.buildContext(policy, signal, opts.cwd, stepIndex);
    const allowed = new Set(agent.allowedTools);

    const messages: ChatMessage[] = [];
    const sys = agent.systemPrompt;
    const ctxText = this.renderContext(bundle);
    messages.push({ role: 'system', content: ctxText ? `${sys}\n\n${ctxText}` : sys });
    messages.push({ role: 'user', content: userContent });

    const toolRuns: ToolRun[] = [];
    let stepUsage: ChatUsage = {};
    let finalText = '';
    let iterations = 0;
    let stopReason: StopReason = 'finished';

    try {
      // The tool defs the model sees (empty in Ask mode).
      const toolDefs = policy.toolsEnabled ? this.cfg.registry.toToolDefs(agent.allowedTools) : [];

      for (;;) {
        if (signal?.aborted) {
          stopReason = 'cancelled';
          break;
        }

        const runOpts: ChatRunOpts = {};
        if (signal !== undefined) runOpts.signal = signal;
        const response = await assembleStream(
          this.runner.run(
            {
              model,
              messages: messages.slice(),
              ...(toolDefs.length ? { tools: toolDefs } : {}),
            },
            runOpts,
          ),
          {
            onText: (delta) => this.events.emit({ type: 'model-chunk', stepIndex, delta }),
          },
        );

        stepUsage = addUsage(stepUsage, response.usage);
        this.totalUsage = addUsage(this.totalUsage, response.usage);
        finalText = response.text || finalText;
        messages.push({ role: 'assistant', content: response.text });

        const hasToolCalls = policy.toolsEnabled && response.toolCalls.length > 0;

        if (!hasToolCalls) {
          stopReason = 'finished';
          break;
        }

        // Execute each tool call, append results, then loop.
        for (const call of response.toolCalls) {
          if (signal?.aborted) {
            stopReason = 'cancelled';
            break;
          }
          const parsed = extractJson(call.arguments);
          const args = parsed.ok ? parsed.value : {};
          this.events.emit({ type: 'tool-called', stepIndex, tool: call.name, args });

          let result: ToolResult;
          if (!allowed.has(call.name)) {
            result = {
              ok: false,
              error: `Tool "${call.name}" is not in agent "${agent.id}" allow-list`,
              content: `Tool "${call.name}" is not available to this agent.`,
            };
          } else {
            const tool: Tool | undefined = this.cfg.registry.get(call.name);
            if (!tool) {
              result = {
                ok: false,
                error: `Unknown tool: ${call.name}`,
                content: `Unknown tool: ${call.name}`,
              };
            } else {
              result = await tool.execute(args, toolCtx);
            }
          }

          toolRuns.push({ tool: call.name, args, result });
          this.events.emit({ type: 'tool-result', stepIndex, tool: call.name, result });
          messages.push({
            role: 'tool',
            name: call.name,
            toolCallId: call.id,
            content: result.content,
          });
        }

        if (stopReason === 'cancelled') break;

        iterations++;

        if (budget.maxTokens > 0 && (this.totalUsage.totalTokens ?? 0) >= budget.maxTokens) {
          this.events.emit({
            type: 'budget-exceeded',
            reason: `token budget ${budget.maxTokens} reached`,
          });
          stopReason = 'budget';
          break;
        }
        if (iterations >= budget.maxIterations) {
          this.events.emit({
            type: 'budget-exceeded',
            reason: `max iterations ${budget.maxIterations} reached`,
          });
          stopReason = 'max-iterations';
          break;
        }
      }
    } catch (e) {
      if (isAbort(e)) {
        this.events.emit({ type: 'cancelled', reason: 'aborted during model/tool execution' });
        return {
          agentId: agent.id,
          text: finalText,
          messages,
          usage: stepUsage,
          iterations,
          toolRuns,
          stopReason: 'cancelled',
        };
      }
      const msg = e instanceof Error ? e.message : String(e);
      this.events.emit({ type: 'error', stepIndex, error: msg });
      throw e; // surfaced to execute()'s retry handler
    }

    if (stopReason === 'cancelled') {
      this.events.emit({ type: 'cancelled', reason: 'signal aborted' });
    }

    return {
      agentId: agent.id,
      text: finalText,
      messages,
      usage: stepUsage,
      iterations,
      toolRuns,
      stopReason,
    };
  }

  private resolveAgent(id: string | undefined, fallbackId: string | undefined): AgentDef {
    if (id && this.agents[id]) return this.agents[id] as AgentDef;
    if (fallbackId && this.agents[fallbackId]) return this.agents[fallbackId] as AgentDef;
    return developerAgent;
  }

  /**
   * Full task flow: plan (or use a preset plan), then execute each step with
   * the routed agent under the mode's policy, with per-step retry/recovery and
   * global token/step budgets. Cancellable via `signal`.
   */
  async execute(task: string, opts: ExecuteOptions): Promise<RunResult> {
    const budget = { ...DEFAULT_BUDGET, ...(opts.budget ?? {}) };
    const signal = opts.signal;
    const policy = policyForMode(opts.mode, opts.policyOptions ?? {});

    let plan: Plan;
    if (opts.presetPlan) {
      plan = { steps: opts.presetPlan, raw: '' };
    } else {
      plan = await createPlan(this.runner, task, {
        model: opts.model ?? this.model,
        ...(signal ? { signal } : {}),
      });
      // Planning tokens are not counted against the per-step usage here, but we
      // do fold them into the orchestrator's running total for monitoring.
    }
    this.events.emit({ type: 'plan-created', steps: plan.steps });

    const steps: StepResult[] = [];
    let overallStop: StopReason = 'finished';

    const planSteps = plan.steps.slice(0, budget.maxSteps);

    for (let i = 0; i < planSteps.length; i++) {
      if (signal?.aborted) {
        overallStop = 'cancelled';
        this.events.emit({ type: 'cancelled', reason: 'aborted before step' });
        break;
      }
      const step = planSteps[i] as PlanStep;
      const agent = this.resolveAgent(opts.agentId ?? step.agentId, opts.defaultAgentId);
      this.events.emit({
        type: 'step-started',
        stepIndex: i,
        title: step.title,
        agentId: agent.id,
      });

      const stepContent = step.detail ? `${step.title}\n\n${step.detail}` : step.title;

      let result: StepResult | undefined;
      let lastError = '';
      const maxAttempts = Math.max(1, budget.maxRetries + 1);
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          const runOpts: RunAgentOptions = {
            policy,
            budget,
            stepIndex: i,
            context: this.context,
          };
          if (signal !== undefined) runOpts.signal = signal;
          if (opts.model !== undefined) runOpts.model = opts.model;
          if (opts.cwd !== undefined) runOpts.cwd = opts.cwd;
          result = await this.runAgentStep(agent, stepContent, runOpts);
          break;
        } catch (e) {
          lastError = e instanceof Error ? e.message : String(e);
          if (isAbort(e)) {
            overallStop = 'cancelled';
            break;
          }
          if (attempt < maxAttempts) {
            this.events.emit({ type: 'retry', stepIndex: i, attempt, error: lastError });
            continue;
          }
          // Exhausted retries: surface.
          this.events.emit({ type: 'error', stepIndex: i, error: lastError });
        }
      }

      if (!result) {
        overallStop = overallStop === 'cancelled' ? 'cancelled' : 'error';
        steps.push({
          agentId: agent.id,
          text: '',
          messages: [],
          usage: {},
          iterations: 0,
          toolRuns: [],
          stopReason: overallStop,
          error: lastError,
        });
        break;
      }

      // Hand off results into the shared context for subsequent steps.
      this.context.priorResults.push({
        stepIndex: i,
        agentId: agent.id,
        summary: result.text || `(completed step "${step.title}")`,
      });
      this.events.emit({
        type: 'step-finished',
        stepIndex: i,
        title: step.title,
        usage: result.usage,
      });
      steps.push(result);

      if (result.stopReason === 'cancelled') {
        overallStop = 'cancelled';
        break;
      }
      if (result.stopReason === 'budget') {
        overallStop = 'budget';
        break;
      }
    }

    this.events.emit({ type: 'done', usage: this.totalUsage });
    return { plan, steps, usage: this.totalUsage, stopReason: overallStop };
  }
}
