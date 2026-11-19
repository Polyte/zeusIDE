/**
 * UsageTracker — a lightweight, process-wide record of AI task activity and
 * token consumption (BACKEND ONLY).
 *
 * This is a plain module-level singleton (not a Theia DI binding) so that other
 * backend packages (zeuide-ai-chat, zeuide-agent-mode, zeuide-ai-tools) could
 * `import { usageTracker } from 'zeuide-dashboard/lib/node/usage-tracker'` and
 * report their chat/agent/tool runs into it without any DI wiring. The Dashboard
 * reads a snapshot from it.
 *
 * WIRED TODAY: the Model Manager reports model pulls as tasks (with live
 * progress). That makes "Active AI tasks" show real in-flight pulls and
 * "recent tasks" show real completed operations.
 *
 * NOT YET WIRED (honest TODO): chat/agent/tool token aggregation. Those services
 * live in sibling packages and would need a one-line `usageTracker.start/finish`
 * call added to each to feed real token counts here. The structure already
 * carries promptTokens/completionTokens/totalTokens so that wiring is additive.
 */

export interface UsageTaskInit {
    kind: string;
    label: string;
    model?: string;
    provider?: string;
}

export interface UsageActiveTask {
    id: string;
    kind: string;
    label: string;
    model?: string;
    provider?: string;
    startedAt: number;
    percent?: number;
}

export interface UsageCompletedTask {
    id: string;
    kind: string;
    label: string;
    model?: string;
    provider?: string;
    startedAt: number;
    endedAt: number;
    ok: boolean;
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
}

export interface UsageTotals {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
}

export interface UsageDone {
    ok: boolean;
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
}

/** A handle returned by {@link UsageTracker.start}. */
export interface UsageHandle {
    readonly id: string;
    /** Update live progress (0..100) for an active task. */
    progress(percent: number): void;
    /** Mark the task finished and move it into the recent/aggregate history. */
    finish(done: UsageDone): void;
}

const MAX_RECENT = 50;

export class UsageTracker {
    private seq = 0;
    private readonly active = new Map<string, UsageActiveTask>();
    private readonly recent: UsageCompletedTask[] = [];
    private readonly totals: UsageTotals = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
    private taskCount = 0;

    /** Begin tracking a task; returns a handle to update/finish it. */
    start(init: UsageTaskInit): UsageHandle {
        const id = `task-${++this.seq}-${Date.now()}`;
        const task: UsageActiveTask = {
            id,
            kind: init.kind,
            label: init.label,
            model: init.model,
            provider: init.provider,
            startedAt: Date.now(),
        };
        this.active.set(id, task);
        this.taskCount++;

        const self = this;
        return {
            id,
            progress(percent: number): void {
                const t = self.active.get(id);
                if (t) {
                    t.percent = Math.max(0, Math.min(100, Math.round(percent)));
                }
            },
            finish(done: UsageDone): void {
                self.complete(id, done);
            },
        };
    }

    private complete(id: string, done: UsageDone): void {
        const task = this.active.get(id);
        if (!task) {
            return;
        }
        this.active.delete(id);
        const completed: UsageCompletedTask = {
            id: task.id,
            kind: task.kind,
            label: task.label,
            model: task.model,
            provider: task.provider,
            startedAt: task.startedAt,
            endedAt: Date.now(),
            ok: done.ok,
            promptTokens: done.promptTokens,
            completionTokens: done.completionTokens,
            totalTokens: done.totalTokens,
        };
        this.recent.unshift(completed);
        if (this.recent.length > MAX_RECENT) {
            this.recent.length = MAX_RECENT;
        }
        if (done.promptTokens) { this.totals.promptTokens += done.promptTokens; }
        if (done.completionTokens) { this.totals.completionTokens += done.completionTokens; }
        if (done.totalTokens) { this.totals.totalTokens += done.totalTokens; }
    }

    /** Record an already-finished task in one call (for synchronous ops). */
    record(init: UsageTaskInit, done: UsageDone): void {
        const h = this.start(init);
        h.finish(done);
    }

    getActive(): UsageActiveTask[] {
        return [...this.active.values()].sort((a, b) => a.startedAt - b.startedAt);
    }

    getRecent(): UsageCompletedTask[] {
        return [...this.recent];
    }

    getTotals(): UsageTotals {
        return { ...this.totals };
    }

    getTaskCount(): number {
        return this.taskCount;
    }

    /** Per-model token totals, most tokens first. */
    getByModel(): Array<{ model: string; totalTokens: number; tasks: number }> {
        const map = new Map<string, { totalTokens: number; tasks: number }>();
        for (const t of this.recent) {
            const key = t.model ?? '(unknown)';
            const cur = map.get(key) ?? { totalTokens: 0, tasks: 0 };
            cur.totalTokens += t.totalTokens ?? 0;
            cur.tasks += 1;
            map.set(key, cur);
        }
        return [...map.entries()]
            .map(([model, v]) => ({ model, ...v }))
            .sort((a, b) => b.totalTokens - a.totalTokens);
    }
}

/** The process-wide singleton. */
export const usageTracker = new UsageTracker();
