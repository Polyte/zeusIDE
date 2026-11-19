import { describe, it, expect } from 'vitest';
import {
  truncateToBudget,
  truncate,
  assembleContext,
  DEFAULT_TRUNCATION_MARKER,
  type ProjectContext,
} from '../src/index.js';

describe('truncateToBudget', () => {
  it('leaves short text untouched', () => {
    const r = truncateToBudget('hello', 100);
    expect(r.truncated).toBe(false);
    expect(r.text).toBe('hello');
    expect(r.droppedChars).toBe(0);
  });

  it('truncates to the budget including the marker (head)', () => {
    const text = 'x'.repeat(1000);
    const r = truncateToBudget(text, 200);
    expect(r.truncated).toBe(true);
    expect(r.text.length).toBeLessThanOrEqual(200);
    expect(r.text).toContain('truncated');
    expect(r.text.endsWith(DEFAULT_TRUNCATION_MARKER)).toBe(true);
    expect(r.droppedChars).toBeGreaterThan(0);
  });

  it('keeps the tail when asked', () => {
    const text = 'START' + 'y'.repeat(1000) + 'END';
    const r = truncateToBudget(text, 100, { keep: 'tail' });
    expect(r.text.endsWith('END')).toBe(true);
    expect(r.text.startsWith(DEFAULT_TRUNCATION_MARKER)).toBe(true);
  });

  it('keeps head and tail in middle mode', () => {
    const text = 'HEAD' + 'm'.repeat(1000) + 'TAIL';
    const r = truncateToBudget(text, 120, { keep: 'middle' });
    expect(r.text.startsWith('HEAD')).toBe(true);
    expect(r.text.endsWith('TAIL')).toBe(true);
    expect(r.text).toContain(DEFAULT_TRUNCATION_MARKER);
  });

  it('uses a custom marker', () => {
    const r = truncateToBudget('z'.repeat(500), 50, { marker: '<<cut>>' });
    expect(r.text).toContain('<<cut>>');
    expect(r.text.length).toBeLessThanOrEqual(50);
  });

  it('treats non-positive / infinite budget as no limit', () => {
    expect(truncateToBudget('abc', 0).truncated).toBe(false);
    expect(truncateToBudget('abc', -5).truncated).toBe(false);
    expect(truncateToBudget('abc', Infinity).truncated).toBe(false);
  });

  it('hard-slices when the marker cannot fit', () => {
    const r = truncateToBudget('abcdefghij', 5, { marker: 'THIS_MARKER_IS_LONG' });
    expect(r.text).toBe('abcde');
    expect(r.truncated).toBe(true);
  });

  it('truncate() returns just the string', () => {
    expect(truncate('short', 100)).toBe('short');
  });
});

describe('assembleContext', () => {
  it('returns empty string for undefined / empty context', () => {
    expect(assembleContext(undefined)).toBe('');
    expect(assembleContext({})).toBe('');
    expect(assembleContext({ chunks: [] })).toBe('');
  });

  it('renders summary and labeled fenced snippets', () => {
    const ctx: ProjectContext = {
      summary: 'A payments module.',
      chunks: [
        { path: 'src/pay.ts', content: 'export function pay() {}', language: 'ts', score: 0.9, startLine: 10 },
      ],
    };
    const out = assembleContext(ctx);
    expect(out).toContain('Project summary:');
    expect(out).toContain('A payments module.');
    expect(out).toContain('From src/pay.ts:10 (score 0.900):');
    expect(out).toContain('```ts');
    expect(out).toContain('export function pay()');
  });

  it('drops lower-ranked snippets when the budget is exceeded', () => {
    const chunks = Array.from({ length: 20 }, (_, i) => ({
      path: `f${i}.ts`,
      content: 'A'.repeat(300),
    }));
    const out = assembleContext({ chunks }, { budget: 800 });
    expect(out.length).toBeLessThanOrEqual(900);
    expect(out).toContain('omitted for budget');
    expect(out).toContain('f0.ts'); // highest-ranked kept
  });

  it('truncates a single oversized snippet to the budget', () => {
    const out = assembleContext(
      { chunks: [{ path: 'big.ts', content: 'B'.repeat(5000) }] },
      { budget: 300 },
    );
    expect(out.length).toBeLessThanOrEqual(300);
  });
});
