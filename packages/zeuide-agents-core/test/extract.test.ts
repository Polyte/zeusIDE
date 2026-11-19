import { describe, it, expect } from 'vitest';
import {
  extractJson,
  extractJsonOrThrow,
  stripCodeFences,
  findFirstJsonSpan,
} from '../src/index.js';

describe('extractJson', () => {
  it('parses raw JSON', () => {
    const r = extractJson('{"a":1}');
    expect(r.ok).toBe(true);
    expect(r.value).toEqual({ a: 1 });
  });

  it('extracts JSON wrapped in prose', () => {
    const r = extractJson('Sure! Here it is: {"steps":[{"title":"x"}]} — done.');
    expect(r.ok).toBe(true);
    expect(r.value).toEqual({ steps: [{ title: 'x' }] });
  });

  it('extracts JSON from ```json fences', () => {
    const text = 'Plan:\n```json\n{"steps":[{"title":"a"},{"title":"b"}]}\n```\nThanks';
    const r = extractJson<{ steps: unknown[] }>(text);
    expect(r.ok).toBe(true);
    expect(r.value?.steps).toHaveLength(2);
  });

  it('tolerates trailing commas', () => {
    const r = extractJson('{"a":1,"b":[1,2,],}');
    expect(r.ok).toBe(true);
    expect(r.value).toEqual({ a: 1, b: [1, 2] });
  });

  it('ignores braces inside strings', () => {
    const span = findFirstJsonSpan('x {"msg":"a } b","n":2} y');
    expect(span).toBe('{"msg":"a } b","n":2}');
  });

  it('returns ok:false when no JSON present', () => {
    const r = extractJson('no json here');
    expect(r.ok).toBe(false);
  });

  it('stripCodeFences unwraps fenced content', () => {
    expect(stripCodeFences('```json\n{"a":1}\n```')).toBe('{"a":1}');
  });

  it('extractJsonOrThrow throws on failure', () => {
    expect(() => extractJsonOrThrow('nope')).toThrow();
  });
});
