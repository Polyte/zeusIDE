import { describe, it, expect } from 'vitest';
import {
  buildDebuggerExplainRequest,
  parseDebuggerExplainResult,
  runDebuggerExplain,
  MockChatRunner,
  DEBUGGER_EXPLAIN_PROMPT,
} from '../src/index.js';
import { DEBUG_REPLY } from './fixtures/replies.js';

const error =
  "TypeError: Cannot read properties of undefined (reading 'map')\n    at render (App.tsx:42:18)\n    at renderWithHooks (react-dom.js:14985:18)";

describe('buildDebuggerExplainRequest', () => {
  it('builds a request containing the error text', () => {
    const req = buildDebuggerExplainRequest({ error });
    expect(req.messages[0]!.content).toBe(DEBUGGER_EXPLAIN_PROMPT.system);
    expect(req.messages[1]!.content).toContain("reading 'map'");
    expect(req.messages[1]!.content).toContain('Error / stack trace:');
    expect(req.temperature).toBe(0.2);
  });

  it('includes optional code when provided', () => {
    const req = buildDebuggerExplainRequest({
      error,
      code: 'const rows = data.map(r => r.id);',
      language: 'typescript',
    });
    expect(req.messages[1]!.content).toContain('data.map');
    expect(req.messages[1]!.content).toContain('```typescript');
  });

  it('keeps the tail of a very long stack trace', () => {
    const longError = 'HEAD_FRAME\n' + 'frame\n'.repeat(5000) + 'ROOT_CAUSE_FRAME';
    const req = buildDebuggerExplainRequest({ error: longError }, { errorBudget: 500 });
    expect(req.messages[1]!.content).toContain('ROOT_CAUSE_FRAME');
    expect(req.messages[1]!.content).not.toContain('HEAD_FRAME');
  });
});

describe('parseDebuggerExplainResult', () => {
  it('parses cause, steps and fix', () => {
    const result = parseDebuggerExplainResult(DEBUG_REPLY);
    expect(result.parseError).toBe(false);
    expect(result.probableCause).toMatch(/undefined/);
    expect(result.steps).toHaveLength(3);
    expect(result.suggestedFix).toContain('data ?? []');
  });

  it('falls back to raw text with a parse error when no JSON', () => {
    const result = parseDebuggerExplainResult('It is probably a null pointer.');
    expect(result.parseError).toBe(true);
    expect(result.probableCause).toContain('null pointer');
    expect(result.steps).toEqual([]);
    expect(result.suggestedFix).toBeNull();
  });

  it('coerces non-string steps away', () => {
    const reply =
      '```json\n{"probableCause":"c","steps":["a", 2, "", "b"],"suggestedFix":null}\n```';
    const result = parseDebuggerExplainResult(reply);
    expect(result.steps).toEqual(['a', 'b']);
    expect(result.suggestedFix).toBeNull();
  });
});

describe('runDebuggerExplain (end to end)', () => {
  it('builds, streams and parses', async () => {
    const runner = new MockChatRunner(DEBUG_REPLY);
    const result = await runDebuggerExplain(runner, { error });
    expect(result.steps.length).toBeGreaterThan(0);
  });
});
