import { describe, it, expect } from 'vitest';
import {
  createBuiltinRegistry,
  editPolicy,
  agentPolicy,
  askPolicy,
} from '../src/index.js';
import {
  ScriptedApprover,
  MockCommandRunner,
} from '../src/mocks.js';
import { makeHarness } from './helpers.js';

describe('approval gates', () => {
  it('Edit mode: write requires approval — denied → no write', async () => {
    const approver = new ScriptedApprover([false]);
    const h = makeHarness({ policy: editPolicy(), approver, seed: { 'a.txt': 'orig' } });
    const reg = createBuiltinRegistry();
    const res = await reg.require('write_file').execute({ path: 'a.txt', content: 'new' }, h.ctx);
    expect(res.denied).toBe(true);
    expect(approver.requests).toHaveLength(1);
    expect(await h.fs.read('a.txt')).toBe('orig');
    expect(h.log.length).toBe(0);
  });

  it('Edit mode: write requires approval — approved → write happens', async () => {
    const approver = new ScriptedApprover([true]);
    const h = makeHarness({ policy: editPolicy(), approver, seed: { 'a.txt': 'orig' } });
    const reg = createBuiltinRegistry();
    const res = await reg.require('write_file').execute({ path: 'a.txt', content: 'new' }, h.ctx);
    expect(res.ok).toBe(true);
    expect(await h.fs.read('a.txt')).toBe('new');
    expect(h.log.length).toBe(1);
  });

  it('Edit mode: run_command is denied by policy (no approval even asked)', async () => {
    const approver = new ScriptedApprover([true]);
    const commands = new MockCommandRunner();
    const h = makeHarness({ policy: editPolicy(), approver, commands });
    const reg = createBuiltinRegistry();
    const res = await reg.require('run_command').execute({ command: 'ls' }, h.ctx);
    expect(res.denied).toBe(true);
    expect(approver.requests).toHaveLength(0);
    expect(commands.calls).toHaveLength(0);
  });

  it('Agent mode: run_command gated — denied → not executed', async () => {
    const approver = new ScriptedApprover([false]);
    const commands = new MockCommandRunner([{ match: /.*/, result: { stdout: 'ran' } }]);
    const h = makeHarness({ policy: agentPolicy(), approver, commands });
    const reg = createBuiltinRegistry();
    const res = await reg.require('run_command').execute({ command: 'make build' }, h.ctx);
    expect(res.denied).toBe(true);
    expect(commands.calls).toHaveLength(0);
  });

  it('Agent mode: run_command gated — approved → executed via port', async () => {
    const approver = new ScriptedApprover([true]);
    const commands = new MockCommandRunner([{ match: 'make build', result: { stdout: 'ok', exitCode: 0 } }]);
    const h = makeHarness({ policy: agentPolicy(), approver, commands });
    const reg = createBuiltinRegistry();
    const res = await reg.require('run_command').execute({ command: 'make build' }, h.ctx);
    expect(res.ok).toBe(true);
    expect(commands.calls[0]?.cmd).toBe('make build');
    expect(res.content).toContain('ok');
  });

  it('Ask mode: policy denies every tool (toolsEnabled=false)', async () => {
    const policy = askPolicy();
    expect(policy.toolsEnabled).toBe(false);
    const h = makeHarness({ policy, seed: { 'a.txt': 'x' } });
    const reg = createBuiltinRegistry();
    const res = await reg.require('write_file').execute({ path: 'a.txt', content: 'y' }, h.ctx);
    expect(res.denied).toBe(true);
    expect(await h.fs.read('a.txt')).toBe('x');
  });

  it('Agent mode: policy rule override can allow a mutating tool without asking', async () => {
    const approver = new ScriptedApprover([], () => false);
    const h = makeHarness({
      policy: agentPolicy({ rules: { write_file: 'allow' } }),
      approver,
      seed: {},
    });
    const reg = createBuiltinRegistry();
    const res = await reg.require('write_file').execute({ path: 'a.txt', content: 'v' }, h.ctx);
    expect(res.ok).toBe(true);
    expect(approver.requests).toHaveLength(0);
  });
});
