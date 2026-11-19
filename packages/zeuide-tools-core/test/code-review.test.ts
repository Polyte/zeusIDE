import { describe, it, expect } from 'vitest';
import {
  buildCodeReviewRequest,
  parseCodeReviewResult,
  runCodeReview,
  MockChatRunner,
  CODE_REVIEW_PROMPT,
  type CodeReviewInput,
} from '../src/index.js';
import { CODE_REVIEW_REPLY, CODE_REVIEW_CLEAN_REPLY } from './fixtures/replies.js';

const input: CodeReviewInput = {
  code: 'function f(arr){\n  let s=0;\n  for(let i=0;i<=arr.length;i++) s+=arr[i];\n  return s;\n}',
  language: 'javascript',
};

describe('buildCodeReviewRequest', () => {
  it('builds a system+user request with the review prompt and code', () => {
    const req = buildCodeReviewRequest(input);
    expect(req.messages).toHaveLength(2);
    expect(req.messages[0]!.role).toBe('system');
    expect(req.messages[0]!.content).toBe(CODE_REVIEW_PROMPT.system);
    expect(req.messages[1]!.role).toBe('user');
    expect(req.messages[1]!.content).toContain('```javascript');
    expect(req.messages[1]!.content).toContain('arr.length');
    expect(req.temperature).toBe(0.1);
    expect(req.model).toBe('default');
  });

  it('includes retrieved project context when provided', () => {
    const req = buildCodeReviewRequest({
      ...input,
      context: { summary: 'util lib', chunks: [{ path: 'u.ts', content: 'export const z=1;' }] },
    });
    expect(req.messages[1]!.content).toContain('project context');
    expect(req.messages[1]!.content).toContain('u.ts');
  });

  it('honors options (model, temperature, focus)', () => {
    const req = buildCodeReviewRequest({ ...input, focus: 'bounds checking' }, {
      model: 'qwen2.5-coder',
      temperature: 0.4,
    });
    expect(req.model).toBe('qwen2.5-coder');
    expect(req.temperature).toBe(0.4);
    expect(req.messages[1]!.content).toContain('bounds checking');
  });
});

describe('parseCodeReviewResult', () => {
  it('parses findings from a prose-wrapped fenced reply', () => {
    const result = parseCodeReviewResult(CODE_REVIEW_REPLY);
    expect(result.parseError).toBe(false);
    expect(result.findings).toHaveLength(2);
    expect(result.findings[0]).toMatchObject({
      severity: 'high',
      category: 'bug',
      line: 3,
    });
    expect(result.findings[1]!.line).toBeNull();
    expect(result.findings[1]!.suggestion).toBeNull();
  });

  it('parses an empty findings list for clean code', () => {
    const result = parseCodeReviewResult(CODE_REVIEW_CLEAN_REPLY);
    expect(result.parseError).toBe(false);
    expect(result.findings).toEqual([]);
  });

  it('normalizes invalid severity/category and drops message-less entries', () => {
    const reply =
      '```json\n{"findings":[{"severity":"nope","category":"weird","message":"x"},{"category":"bug"}]}\n```';
    const result = parseCodeReviewResult(reply);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({ severity: 'info', category: 'smell' });
  });

  it('flags a parse error when no JSON is present', () => {
    const result = parseCodeReviewResult('I could not review this.');
    expect(result.parseError).toBe(true);
    expect(result.findings).toEqual([]);
  });
});

describe('runCodeReview (end to end via MockChatRunner)', () => {
  it('builds, streams and parses', async () => {
    const runner = new MockChatRunner(CODE_REVIEW_REPLY);
    const result = await runCodeReview(runner, input);
    expect(result.findings).toHaveLength(2);
    // The request actually sent carries the code.
    expect(runner.lastRequest!.messages[1]!.content).toContain('arr.length');
  });
});
