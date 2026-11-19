import { describe, it, expect } from 'vitest';
import {
  buildTestGenerationRequest,
  parseTestGenerationResult,
  runTestGeneration,
  defaultFrameworkFor,
  detectFramework,
  MockChatRunner,
  TEST_GENERATION_PROMPT,
} from '../src/index.js';
import { TEST_GEN_REPLY, TEST_GEN_PYTEST_REPLY } from './fixtures/replies.js';

describe('defaultFrameworkFor', () => {
  it('maps common languages', () => {
    expect(defaultFrameworkFor('typescript')).toBe('vitest');
    expect(defaultFrameworkFor('JavaScript')).toBe('jest');
    expect(defaultFrameworkFor('python')).toBe('pytest');
    expect(defaultFrameworkFor('go')).toBe('go test');
    expect(defaultFrameworkFor('cobol')).toBe('unknown');
    expect(defaultFrameworkFor(undefined)).toBe('unknown');
  });
});

describe('buildTestGenerationRequest', () => {
  it('names the requested framework and includes the code', () => {
    const req = buildTestGenerationRequest({
      code: 'export const add=(a,b)=>a+b;',
      language: 'typescript',
      framework: 'vitest',
    });
    expect(req.messages[0]!.content).toBe(TEST_GENERATION_PROMPT.system);
    expect(req.messages[1]!.content).toContain('Use the vitest test framework.');
    expect(req.messages[1]!.content).toContain('export const add');
    expect(req.temperature).toBe(0.2);
  });

  it('falls back to language-default framework wording when none requested', () => {
    const req = buildTestGenerationRequest({ code: 'x', language: 'python' });
    expect(req.messages[1]!.content).toContain('Use the pytest test framework.');
  });

  it('asks the model to choose when framework and language are unknown', () => {
    const req = buildTestGenerationRequest({ code: 'x' });
    expect(req.messages[1]!.content).toContain('most idiomatic unit-test framework');
  });

  it('includes a module path hint when supplied', () => {
    const req = buildTestGenerationRequest({ code: 'x', modulePath: './math' });
    expect(req.messages[1]!.content).toContain('./math');
  });
});

describe('parseTestGenerationResult', () => {
  it('extracts the fenced test source and the framework', () => {
    const result = parseTestGenerationResult(TEST_GEN_REPLY, 'vitest');
    expect(result.parseError).toBe(false);
    expect(result.framework).toBe('vitest');
    expect(result.language).toBe('ts');
    expect(result.testCode).toContain("describe('add'");
    expect(result.testCode).not.toContain('```');
  });

  it('detects the framework heuristically when none requested', () => {
    const result = parseTestGenerationResult(TEST_GEN_PYTEST_REPLY);
    expect(result.framework).toBe('pytest');
    expect(result.testCode).toContain('def test_add');
  });

  it('treats a fence-less reply as raw code', () => {
    const result = parseTestGenerationResult('def test_x():\n    assert True');
    expect(result.parseError).toBe(false);
    expect(result.testCode).toContain('assert True');
  });

  it('flags a parse error for an empty reply', () => {
    const result = parseTestGenerationResult('   ');
    expect(result.parseError).toBe(true);
    expect(result.testCode).toBe('');
  });
});

describe('detectFramework', () => {
  it('recognizes go test signatures', () => {
    expect(detectFramework('func TestAdd(t *testing.T) {}')).toBe('go test');
  });
  it('recognizes junit', () => {
    expect(detectFramework('import org.junit.Test;\n@Test\nvoid t(){}')).toBe('junit');
  });
});

describe('runTestGeneration (end to end)', () => {
  it('builds, streams and parses, passing the requested framework through', async () => {
    const runner = new MockChatRunner(TEST_GEN_REPLY);
    const result = await runTestGeneration(runner, {
      code: 'export const add=(a,b)=>a+b;',
      language: 'typescript',
      framework: 'vitest',
    });
    expect(result.framework).toBe('vitest');
    expect(result.testCode).toContain('expect(add(2, 3)).toBe(5)');
  });
});
