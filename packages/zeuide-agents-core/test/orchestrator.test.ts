import { describe, it, expect } from 'vitest';
import {
  Orchestrator,
  createBuiltinRegistry,
  agentPolicy,
  askPolicy,
  developerAgent,
  type ChatChunk,
  type ChatRequest,
  type ChatRunOpts,
  type ChatRunner,
} from '../src/index.js';
import {
  InMemoryFileSystem,
  MockCommandRunner,
  MockContextRetriever,
  AutoApprove,
  AlwaysDeny,
  MockChatRunner,
  type ScriptedTurn,
} from '../src/mocks.js';

function makeOrchestrator(runner: ChatRunner, seed: Record<string, string> = {}) {
  const fs = new InMemoryFileSystem(seed);
  const orch = new Orchestrator({
    runner,
    registry: createBuiltinRegistry(),
    fs,
    commands: new MockCommandRunner([{ match: /.*/, result: { stdout: 'done', exitCode: 0 } }]),
    retriever: new MockContextRetriever(),
    approver: new AutoApprove(),
    model: 'test-model',
  });
  return { orch, fs };
}

describe('Orchestrator multi-step tool loop', () => {
  it('runs "call write_file, then finish", feeds result back, terminates', async () => {
    const turns: ScriptedTurn[] = [
      { toolCalls: [{ name: 'write_file', arguments: { path: 'out.txt', content: 'generated' } }] },
      { text: 'All done.' },
    ];
    const runner = new MockChatRunner(turns);
    const { orch, fs } = makeOrchestrator(runner);

    const result = await orch.runAgentStep(developerAgent, 'create out.txt', {
      policy: agentPolicy(),
    });

    expect(result.stopReason).toBe('finished');
    expect(await fs.read('out.txt')).toBe('generated');
    expect(result.text).toBe('All done.');

    // Tool result was fed back as a role:'tool' message.
    const toolMsg = result.messages.find((m) => m.role === 'tool');
    expect(toolMsg?.name).toBe('write_file');
    expect(toolMsg?.content).toContain('Created out.txt');

    // Execution log + usage populated.
    expect(orch.events.ofType('tool-called')).toHaveLength(1);
    expect(orch.events.ofType('tool-result')).toHaveLength(1);
    expect(result.usage.totalTokens).toBeGreaterThan(0);
    expect(orch.usage.totalTokens).toBeGreaterThan(0);

    // Change recorded + reversible.
    expect(orch.changeLog.length).toBe(1);
  });

  it('emits approval-requested / approval-decided around a gated write', async () => {
    const runner = new MockChatRunner([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content: 'x' } }] },
      { text: 'done' },
    ]);
    const { orch } = makeOrchestrator(runner);
    await orch.runAgentStep(developerAgent, 'go', { policy: agentPolicy() });
    expect(orch.events.ofType('approval-requested')).toHaveLength(1);
    const decided = orch.events.ofType('approval-decided');
    expect(decided[0]?.approved).toBe(true);
  });

  it('Ask mode executes NO tools even if the model emits tool calls', async () => {
    const runner = new MockChatRunner([
      { text: 'Answer.', toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content: 'x' } }] },
    ]);
    const { orch, fs } = makeOrchestrator(runner);
    const result = await orch.runAgentStep(developerAgent, 'explain', { policy: askPolicy() });
    expect(result.toolRuns).toHaveLength(0);
    expect(await fs.exists('a.txt')).toBe(false);
    // No tools were offered to the model.
    expect(runner.requests[0]?.tools).toBeUndefined();
  });

  it('a denied approval surfaces as a denied tool result fed back to the model', async () => {
    const runner = new MockChatRunner([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content: 'x' } }] },
      { text: 'ok, skipped' },
    ]);
    const fs = new InMemoryFileSystem();
    const orch = new Orchestrator({
      runner,
      registry: createBuiltinRegistry(),
      fs,
      commands: new MockCommandRunner(),
      retriever: new MockContextRetriever(),
      approver: new AlwaysDeny(),
      model: 'm',
    });
    const result = await orch.runAgentStep(developerAgent, 'go', { policy: agentPolicy() });
    expect(result.toolRuns[0]?.result.denied).toBe(true);
    expect(await fs.exists('a.txt')).toBe(false);
    const toolMsg = result.messages.find((m) => m.role === 'tool');
    expect(toolMsg?.content).toMatch(/denied/i);
  });

  it('blocks tools outside the agent allow-list', async () => {
    const runner = new MockChatRunner([
      { toolCalls: [{ name: 'run_command', arguments: { command: 'rm -rf /' } }] },
      { text: 'stopped' },
    ]);
    const { orch } = makeOrchestrator(runner);
    // security agent has no run_command in its allow-list
    const { securityAgent } = await import('../src/index.js');
    const result = await orch.runAgentStep(securityAgent, 'audit', { policy: agentPolicy() });
    expect(result.toolRuns[0]?.result.ok).toBe(false);
    expect(result.toolRuns[0]?.result.error).toMatch(/allow-list/);
  });
});

describe('Orchestrator budgets and cancellation', () => {
  it('enforces the max-iterations budget', async () => {
    // Model keeps asking to call a tool; iteration cap stops the loop.
    const turns: ScriptedTurn[] = [
      { toolCalls: [{ name: 'list_dir', arguments: { dir: '.' } }] },
      { toolCalls: [{ name: 'list_dir', arguments: { dir: '.' } }] },
      { toolCalls: [{ name: 'list_dir', arguments: { dir: '.' } }] },
    ];
    const runner = new MockChatRunner(turns);
    const { orch } = makeOrchestrator(runner);
    const result = await orch.runAgentStep(developerAgent, 'loop', {
      policy: agentPolicy(),
      budget: { maxIterations: 1 },
    });
    expect(result.stopReason).toBe('max-iterations');
    expect(result.iterations).toBe(1);
    expect(orch.events.ofType('budget-exceeded')).toHaveLength(1);
  });

  it('enforces the token budget', async () => {
    const turns: ScriptedTurn[] = [
      { toolCalls: [{ name: 'list_dir', arguments: {} }], usage: { totalTokens: 1000 } },
      { toolCalls: [{ name: 'list_dir', arguments: {} }], usage: { totalTokens: 1000 } },
    ];
    const runner = new MockChatRunner(turns);
    const { orch } = makeOrchestrator(runner);
    const result = await orch.runAgentStep(developerAgent, 'loop', {
      policy: agentPolicy(),
      budget: { maxTokens: 500, maxIterations: 10 },
    });
    expect(result.stopReason).toBe('budget');
    expect(orch.events.ofType('budget-exceeded')[0]?.reason).toMatch(/token/);
  });

  it('cancellation via AbortSignal stops the loop promptly', async () => {
    const controller = new AbortController();
    const runner = new MockChatRunner([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content: 'x' } }] },
      { text: 'SHOULD NOT REACH' },
    ]);
    const fs = new InMemoryFileSystem();
    // Approver aborts mid-step (right as the write is approved).
    const approver = {
      requestApproval: async () => {
        controller.abort();
        return true;
      },
    };
    const orch = new Orchestrator({
      runner,
      registry: createBuiltinRegistry(),
      fs,
      commands: new MockCommandRunner(),
      retriever: new MockContextRetriever(),
      approver,
      model: 'm',
    });
    const result = await orch.runAgentStep(developerAgent, 'go', {
      policy: agentPolicy(),
      signal: controller.signal,
    });
    expect(result.stopReason).toBe('cancelled');
    // The second turn must not have been consumed.
    expect(runner.remaining).toBe(1);
    expect(orch.events.ofType('cancelled').length).toBeGreaterThan(0);
  });
});

/** A runner that throws a transient error N times, then delegates. */
class FlakyRunner implements ChatRunner {
  calls = 0;
  constructor(
    private readonly failTimes: number,
    private readonly inner: MockChatRunner,
  ) {}
  async *run(req: ChatRequest, opts?: ChatRunOpts): AsyncIterable<ChatChunk> {
    this.calls++;
    if (this.calls <= this.failTimes) throw new Error('transient model error');
    yield* this.inner.run(req, opts);
  }
}

describe('Orchestrator planning + retry/recovery via execute()', () => {
  it('executes a preset plan step and records results into shared context', async () => {
    const runner = new MockChatRunner([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'f.txt', content: 'hi' } }] },
      { text: 'step complete' },
    ]);
    const { orch, fs } = makeOrchestrator(runner);
    const run = await orch.execute('do a thing', {
      mode: 'agent',
      presetPlan: [{ title: 'Create f.txt', agentId: 'developer' }],
    });
    expect(run.stopReason).toBe('finished');
    expect(await fs.read('f.txt')).toBe('hi');
    expect(orch.context.priorResults).toHaveLength(1);
    expect(orch.events.ofType('plan-created')).toHaveLength(1);
    expect(orch.events.ofType('step-finished')).toHaveLength(1);
    expect(orch.events.ofType('done')).toHaveLength(1);
  });

  it('plans from the model then executes the parsed steps', async () => {
    const runner = new MockChatRunner([
      { text: '```json\n{"steps":[{"title":"Say hi","agentId":"developer"}]}\n```' },
      { text: 'hi there' },
    ]);
    const { orch } = makeOrchestrator(runner);
    const run = await orch.execute('greet', { mode: 'agent' });
    expect(run.plan.steps).toHaveLength(1);
    expect(run.steps).toHaveLength(1);
    expect(run.steps[0]?.text).toBe('hi there');
  });

  it('retries a failing step then succeeds', async () => {
    const inner = new MockChatRunner([{ text: 'recovered' }]);
    const runner = new FlakyRunner(1, inner);
    const { orch } = makeOrchestrator(runner);
    const run = await orch.execute('x', {
      mode: 'agent',
      presetPlan: [{ title: 'flaky step', agentId: 'developer' }],
      budget: { maxRetries: 2 },
    });
    expect(run.stopReason).toBe('finished');
    expect(orch.events.ofType('retry').length).toBeGreaterThanOrEqual(1);
    expect(run.steps[0]?.text).toBe('recovered');
  });

  it('retries then fails, surfacing the error', async () => {
    const inner = new MockChatRunner([{ text: 'never' }]);
    const runner = new FlakyRunner(10, inner);
    const { orch } = makeOrchestrator(runner);
    const run = await orch.execute('x', {
      mode: 'agent',
      presetPlan: [{ title: 'always fails', agentId: 'developer' }],
      budget: { maxRetries: 2 },
    });
    expect(run.stopReason).toBe('error');
    expect(run.steps[0]?.error).toMatch(/transient/);
    // 1 initial attempt + 2 retries = 3 attempts; 2 retry events.
    expect(orch.events.ofType('retry')).toHaveLength(2);
    expect(orch.events.ofType('error').length).toBeGreaterThanOrEqual(1);
  });
});
