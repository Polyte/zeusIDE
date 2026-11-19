/**
 * Typed orchestration events + structured execution log.
 */
import type { ChatUsage } from './gateway.js';
import type { PendingAction } from './ports.js';
import type { ToolResult } from './tool.js';
import type { PlanStep } from './planner.js';

export type OrchestratorEvent =
  | { type: 'plan-created'; at: number; steps: PlanStep[] }
  | { type: 'step-started'; at: number; stepIndex: number; title: string; agentId: string }
  | { type: 'model-chunk'; at: number; stepIndex: number; delta: string }
  | { type: 'tool-called'; at: number; stepIndex: number; tool: string; args: unknown }
  | {
      type: 'tool-result';
      at: number;
      stepIndex: number;
      tool: string;
      result: ToolResult;
    }
  | { type: 'approval-requested'; at: number; stepIndex: number; action: PendingAction }
  | { type: 'approval-decided'; at: number; stepIndex: number; action: PendingAction; approved: boolean }
  | { type: 'step-finished'; at: number; stepIndex: number; title: string; usage: ChatUsage }
  | { type: 'retry'; at: number; stepIndex: number; attempt: number; error: string }
  | { type: 'error'; at: number; stepIndex?: number; error: string }
  | { type: 'budget-exceeded'; at: number; reason: string }
  | { type: 'cancelled'; at: number; reason: string }
  | { type: 'done'; at: number; usage: ChatUsage };

export type EventListener = (event: OrchestratorEvent) => void;

/** Distributive Omit so `at` can be dropped from each member of the union. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** An event minus its auto-filled `at` timestamp. */
export type EmittableEvent = DistributiveOmit<OrchestratorEvent, 'at'> & { at?: number };

/** Fan-out event bus that also retains an ordered execution log. */
export class EventBus {
  readonly log: OrchestratorEvent[] = [];
  private readonly listeners = new Set<EventListener>();
  private now: () => number;

  constructor(now: () => number = () => Date.now()) {
    this.now = now;
  }

  on(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Emit an event; `at` is filled automatically if omitted. */
  emit(event: EmittableEvent): void {
    const full = { ...event, at: event.at ?? this.now() } as OrchestratorEvent;
    this.log.push(full);
    for (const l of this.listeners) l(full);
  }

  /** Filter the log by event type. */
  ofType<T extends OrchestratorEvent['type']>(
    type: T,
  ): Extract<OrchestratorEvent, { type: T }>[] {
    return this.log.filter((e) => e.type === type) as Extract<
      OrchestratorEvent,
      { type: T }
    >[];
  }
}
