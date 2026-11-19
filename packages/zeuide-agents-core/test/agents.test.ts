import { describe, it, expect } from 'vitest';
import {
  builtinAgents,
  builtinAgentList,
  getAgent,
  createBuiltinRegistry,
} from '../src/index.js';

describe('agent definitions', () => {
  it('ships exactly the 8 specialized agents', () => {
    expect(builtinAgentList).toHaveLength(8);
    expect(Object.keys(builtinAgents).sort()).toEqual(
      [
        'architect',
        'database',
        'debugging',
        'developer',
        'devops',
        'documentation',
        'security',
        'testing',
      ].sort(),
    );
  });

  it('each agent has a role, non-empty prompt and valid allow-list', () => {
    const reg = createBuiltinRegistry();
    for (const agent of builtinAgentList) {
      expect(agent.id).toBeTruthy();
      expect(agent.role).toBeTruthy();
      expect(agent.systemPrompt.length).toBeGreaterThan(20);
      expect(agent.allowedTools.length).toBeGreaterThan(0);
      for (const tool of agent.allowedTools) {
        expect(reg.has(tool)).toBe(true);
      }
    }
  });

  it('getAgent resolves by id', () => {
    expect(getAgent('developer')?.role).toBe('Developer');
    expect(getAgent('nope')).toBeUndefined();
  });

  it('documentation agent cannot run commands', () => {
    expect(getAgent('documentation')?.allowedTools).not.toContain('run_command');
  });
});
