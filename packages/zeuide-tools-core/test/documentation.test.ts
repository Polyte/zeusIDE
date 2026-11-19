import { describe, it, expect } from 'vitest';
import {
  buildDocumentationRequest,
  parseDocumentationResult,
  runDocumentation,
  MockChatRunner,
  DOCUMENTATION_PROMPT,
} from '../src/index.js';
import { DOC_REPLY, DOC_WHOLE_FENCE_REPLY } from './fixtures/replies.js';

describe('buildDocumentationRequest', () => {
  it('builds a README request from code', () => {
    const req = buildDocumentationRequest({
      code: 'export const add=(a,b)=>a+b;',
      language: 'typescript',
      kind: 'readme',
    });
    expect(req.messages[0]!.content).toBe(DOCUMENTATION_PROMPT.system);
    expect(req.messages[1]!.content).toContain('README');
    expect(req.messages[1]!.content).toContain('export const add');
    expect(req.temperature).toBe(0.3);
  });

  it('switches instruction per doc kind', () => {
    const api = buildDocumentationRequest({ code: 'x', kind: 'api-docs' });
    expect(api.messages[1]!.content).toContain('reference API documentation');
    const fn = buildDocumentationRequest({ code: 'x', kind: 'function-docs' });
    expect(fn.messages[1]!.content).toContain('Document each public function');
  });

  it('works from a project summary without code', () => {
    const req = buildDocumentationRequest({
      projectSummary: 'A CLI that resizes images.',
      kind: 'readme',
    });
    expect(req.messages[1]!.content).toContain('A CLI that resizes images.');
  });

  it('passes an audience hint through', () => {
    const req = buildDocumentationRequest({ code: 'x', audience: 'for end users' });
    expect(req.messages[1]!.content).toContain('for end users');
  });
});

describe('parseDocumentationResult', () => {
  it('returns markdown as-is', () => {
    const result = parseDocumentationResult(DOC_REPLY, 'readme');
    expect(result.kind).toBe('readme');
    expect(result.markdown).toContain('# math');
    expect(result.markdown).toContain('## Usage');
  });

  it('unwraps a reply fully wrapped in a ```markdown fence', () => {
    const result = parseDocumentationResult(DOC_WHOLE_FENCE_REPLY);
    expect(result.markdown.startsWith('# Title')).toBe(true);
    expect(result.markdown).not.toContain('```');
  });
});

describe('runDocumentation (end to end)', () => {
  it('builds, streams and parses', async () => {
    const runner = new MockChatRunner(DOC_REPLY);
    const result = await runDocumentation(runner, { code: 'x', kind: 'readme' });
    expect(result.markdown).toContain('# math');
  });
});
