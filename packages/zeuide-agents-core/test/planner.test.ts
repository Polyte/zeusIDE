import { describe, it, expect } from 'vitest';
import { createPlan, normalizePlan } from '../src/index.js';
import { MockChatRunner } from '../src/mocks.js';

describe('planner', () => {
  it('parses a scripted plan reply into steps', async () => {
    const runner = new MockChatRunner([
      {
        text:
          'Here is the plan:\n```json\n' +
          '{"steps":[{"title":"Read code","agentId":"architect"},{"title":"Implement","detail":"do it"}]}' +
          '\n```',
      },
    ]);
    const plan = await createPlan(runner, 'Build a feature', { model: 'm' });
    expect(plan.steps).toHaveLength(2);
    expect(plan.steps[0]).toMatchObject({ title: 'Read code', agentId: 'architect' });
    expect(plan.steps[1]).toMatchObject({ title: 'Implement', detail: 'do it' });
    expect(runner.requests).toHaveLength(1);
  });

  it('normalizePlan tolerates string-only step arrays', () => {
    const steps = normalizePlan({ steps: [{ title: 'a' }, { title: '' }, { title: 'b' }] });
    expect(steps.map((s) => s.title)).toEqual(['a', 'b']);
  });

  it('returns empty steps when the model emits no JSON', async () => {
    const runner = new MockChatRunner([{ text: 'I cannot plan this.' }]);
    const plan = await createPlan(runner, 'x', { model: 'm' });
    expect(plan.steps).toEqual([]);
    expect(plan.raw).toContain('cannot plan');
  });
});
