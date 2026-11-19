/**
 * Tool 2 — Test generation.
 *
 * Input: code + target framework (jest/vitest/pytest/junit/go test/...).
 * Output: generated test source (string) + detected framework. The prompt
 * adapts per language/framework.
 */

import type { ChatRequest, ChatRunner, ChatRunnerOptions } from '../ports.js';
import { collectText } from '../ports.js';
import type { ProjectContext } from '../budget.js';
import {
  TEST_GENERATION_PROMPT,
  renderCodeBlock,
  renderContextSection,
  joinSections,
  DEFAULT_CODE_BUDGET,
  DEFAULT_CONTEXT_BUDGET,
} from '../prompt/index.js';

export type TestFramework =
  | 'jest'
  | 'vitest'
  | 'mocha'
  | 'pytest'
  | 'unittest'
  | 'junit'
  | 'go test'
  | 'rspec'
  | 'xunit'
  | 'unknown';

export interface TestGenerationInput {
  code: string;
  language?: string;
  /** Desired framework; if omitted we infer a default from the language. */
  framework?: TestFramework;
  context?: ProjectContext;
  /** Optional module path the tests should import the code under test from. */
  modulePath?: string;
}

export interface TestGenerationOptions {
  model?: string;
  temperature?: number;
  codeBudget?: number;
  contextBudget?: number;
}

export interface TestGenerationResult {
  /** The generated test source code (fences stripped), or '' on failure. */
  testCode: string;
  framework: TestFramework;
  /** Code fence language tag the model used, if any. */
  language?: string;
  raw: string;
  parseError: boolean;
}

export const DEFAULT_MODEL = 'default';

const LANGUAGE_DEFAULT_FRAMEWORK: Record<string, TestFramework> = {
  typescript: 'vitest',
  ts: 'vitest',
  javascript: 'jest',
  js: 'jest',
  python: 'pytest',
  py: 'pytest',
  java: 'junit',
  go: 'go test',
  ruby: 'rspec',
  csharp: 'xunit',
  'c#': 'xunit',
};

export function defaultFrameworkFor(language?: string): TestFramework {
  if (!language) return 'unknown';
  return LANGUAGE_DEFAULT_FRAMEWORK[language.toLowerCase()] ?? 'unknown';
}

export function buildTestGenerationRequest(
  input: TestGenerationInput,
  opts: TestGenerationOptions = {},
): ChatRequest {
  const framework = input.framework ?? defaultFrameworkFor(input.language);
  const frameworkLine =
    framework === 'unknown'
      ? 'Choose the most idiomatic unit-test framework for this language.'
      : `Use the ${framework} test framework.`;

  const user = joinSections(
    renderContextSection(input.context, { budget: opts.contextBudget ?? DEFAULT_CONTEXT_BUDGET }),
    `Generate unit tests for the following ${input.language ?? 'code'}.`,
    frameworkLine,
    input.modulePath
      ? `Import the code under test from the module path: ${input.modulePath}`
      : undefined,
    renderCodeBlock(input.code, input.language, opts.codeBudget ?? DEFAULT_CODE_BUDGET),
  );

  return {
    model: opts.model ?? DEFAULT_MODEL,
    temperature: opts.temperature ?? 0.2,
    messages: [
      { role: 'system', content: TEST_GENERATION_PROMPT.system },
      { role: 'user', content: user },
    ],
  };
}

export function parseTestGenerationResult(
  reply: string,
  requestedFramework?: TestFramework,
): TestGenerationResult {
  const block = firstCodeBlock(reply);
  if (!block) {
    // No fence: treat the whole trimmed reply as code if it looks like code.
    const trimmed = reply.trim();
    if (!trimmed) {
      return {
        testCode: '',
        framework: requestedFramework ?? 'unknown',
        raw: reply,
        parseError: true,
      };
    }
    return {
      testCode: trimmed,
      framework: requestedFramework ?? detectFramework(trimmed) ?? 'unknown',
      raw: reply,
      parseError: false,
    };
  }
  const detected =
    requestedFramework ??
    frameworkFromLangTag(block.lang) ??
    detectFramework(block.body) ??
    'unknown';
  const result: TestGenerationResult = {
    testCode: block.body.trim(),
    framework: detected,
    raw: reply,
    parseError: block.body.trim().length === 0,
  };
  if (block.lang) result.language = block.lang;
  return result;
}

export async function runTestGeneration(
  runner: ChatRunner,
  input: TestGenerationInput,
  opts: TestGenerationOptions = {},
  runOpts?: ChatRunnerOptions,
): Promise<TestGenerationResult> {
  const framework = input.framework ?? defaultFrameworkFor(input.language);
  const req = buildTestGenerationRequest(input, opts);
  const { text } = await collectText(runner.run(req, runOpts));
  return parseTestGenerationResult(
    text,
    framework === 'unknown' ? undefined : framework,
  );
}

// --- internals -------------------------------------------------------------

function firstCodeBlock(text: string): { lang: string; body: string } | undefined {
  const re = /```[ \t]*([A-Za-z0-9_+#-]*)[ \t]*\r?\n([\s\S]*?)```/;
  const m = re.exec(text);
  if (!m) return undefined;
  return { lang: (m[1] ?? '').trim(), body: m[2] ?? '' };
}

function frameworkFromLangTag(lang: string): TestFramework | undefined {
  // Language tag alone cannot name a framework; left as a hook for future use.
  void lang;
  return undefined;
}

/** Heuristic framework detection from generated source (best-effort only). */
export function detectFramework(code: string): TestFramework | undefined {
  if (/\bfrom\s+['"]vitest['"]/.test(code) || /vi\.(fn|mock|spyOn)/.test(code))
    return 'vitest';
  if (/@jest\/globals|jest\.(fn|mock|spyOn)/.test(code)) return 'jest';
  if (/\bimport\s+pytest\b|def\s+test_|@pytest\./.test(code)) return 'pytest';
  if (/\bimport\s+unittest\b|unittest\.TestCase/.test(code)) return 'unittest';
  if (/org\.junit|@Test\b/.test(code)) return 'junit';
  if (/func\s+Test[A-Z]\w*\s*\(\s*t\s+\*testing\.T\s*\)/.test(code)) return 'go test';
  if (/\bdescribe\b|\bit\(/.test(code)) return 'mocha';
  if (/\bRSpec\.|\bdescribe\s+/.test(code)) return 'rspec';
  if (/\[Fact\]|\[Theory\]|Xunit/.test(code)) return 'xunit';
  return undefined;
}
