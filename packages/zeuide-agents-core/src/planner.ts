/**
 * Planning.
 *
 * Asks the model to produce a structured plan (an ordered list of steps) and
 * parses it robustly, tolerating prose and ```json fences via the shared JSON
 * extractor.
 */
import type { ChatMessage, ChatRunOpts, ChatRunner } from './gateway.js';
import { assembleStream } from './stream.js';
import { extractJson } from './extract.js';

export interface PlanStep {
  /** Short imperative title of the step. */
  title: string;
  /** Optional longer description / acceptance criteria. */
  detail?: string;
  /** Optional agent id this step should be routed to. */
  agentId?: string;
}

export interface Plan {
  steps: PlanStep[];
  /** The raw model text the plan was parsed from. */
  raw: string;
}

export interface PlanOptions {
  model: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  temperature?: number;
}

const PLAN_SYSTEM = `You are a planning assistant. Break the user's task into a short, ordered list of concrete steps.
Each step may be routed to a specialized agent. Available agent ids:
  architect, developer, debugging, testing, security, documentation, database, devops.
Choose the best agent for each step and set "agentId" accordingly (e.g. architect for design,
developer for implementation, testing for tests, debugging for root-cause work, security for audits).
Respond ONLY with JSON of the form:
{"steps":[{"title":"...","detail":"...","agentId":"..."}]}
"detail" and "agentId" are optional. Do not include any prose outside the JSON.`;

interface RawPlan {
  steps?: Array<{ title?: unknown; detail?: unknown; agentId?: unknown }>;
}

/** Normalize loosely-typed parsed JSON into validated PlanSteps. */
export function normalizePlan(value: unknown): PlanStep[] {
  const obj = value as RawPlan | null;
  const rawSteps = Array.isArray(obj?.steps)
    ? obj!.steps
    : Array.isArray(value)
      ? (value as RawPlan['steps'])
      : undefined;
  if (!rawSteps) return [];
  const steps: PlanStep[] = [];
  for (const s of rawSteps) {
    const title =
      typeof s?.title === 'string' && s.title.trim()
        ? s.title.trim()
        : typeof s === 'string'
          ? (s as string)
          : undefined;
    if (!title) continue;
    const step: PlanStep = { title };
    if (typeof s?.detail === 'string') step.detail = s.detail;
    if (typeof s?.agentId === 'string') step.agentId = s.agentId;
    steps.push(step);
  }
  return steps;
}

export async function createPlan(
  runner: ChatRunner,
  task: string,
  opts: PlanOptions,
): Promise<Plan> {
  const messages: ChatMessage[] = [
    { role: 'system', content: PLAN_SYSTEM },
    { role: 'user', content: task },
  ];
  const runOpts: ChatRunOpts = {};
  if (opts.signal !== undefined) runOpts.signal = opts.signal;
  if (opts.timeoutMs !== undefined) runOpts.timeoutMs = opts.timeoutMs;

  const response = await assembleStream(
    runner.run(
      {
        model: opts.model,
        messages,
        ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
      },
      runOpts,
    ),
  );

  const extracted = extractJson(response.text);
  const steps = extracted.ok ? normalizePlan(extracted.value) : [];
  return { steps, raw: response.text };
}
