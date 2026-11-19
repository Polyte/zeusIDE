import { describe, it, expect } from 'vitest';
import {
  extractJson,
  extractAllJson,
  extractJsonResult,
  repairJson,
} from '../src/index.js';
import {
  MESSY_PROSE_WRAPPED,
  MESSY_TRAILING_COMMAS,
  MESSY_WITH_COMMENTS,
  MESSY_MULTIPLE_BLOCKS,
  MESSY_BRACE_IN_STRING,
  MESSY_UNREPAIRABLE,
} from './fixtures/replies.js';

describe('extractJson', () => {
  it('extracts a plain object', () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
  });

  it('extracts JSON wrapped in prose', () => {
    expect(extractJson(MESSY_PROSE_WRAPPED)).toEqual({ a: 1, b: [1, 2, 3] });
  });

  it('extracts from a ```json fenced block', () => {
    const reply = 'before\n```json\n{"ok": true}\n```\nafter';
    expect(extractJson(reply)).toEqual({ ok: true });
  });

  it('prefers the fenced block over surrounding prose braces', () => {
    const reply = 'noise { not json } more\n```json\n{"real": 1}\n```';
    expect(extractJson(reply)).toEqual({ real: 1 });
  });

  it('repairs trailing commas by default', () => {
    expect(extractJson(MESSY_TRAILING_COMMAS)).toEqual({ a: 1, b: [1, 2, 3] });
  });

  it('rejects trailing commas when repair is disabled (documented policy)', () => {
    expect(extractJson(MESSY_TRAILING_COMMAS, { repair: false })).toBeUndefined();
  });

  it('strips // and /* */ comments during repair', () => {
    expect(extractJson(MESSY_WITH_COMMENTS)).toEqual({ a: 1, b: 2 });
  });

  it('is not confused by braces inside string literals', () => {
    expect(extractJson(MESSY_BRACE_IN_STRING)).toEqual({
      text: 'a } b { c',
      ok: true,
    });
  });

  it('returns the FIRST valid block when several are present', () => {
    expect(extractJson(MESSY_MULTIPLE_BLOCKS)).toEqual({ which: 'first' });
  });

  it('returns undefined for unrepairable / absent JSON', () => {
    expect(extractJson(MESSY_UNREPAIRABLE)).toBeUndefined();
    expect(extractJson('no json here at all')).toBeUndefined();
  });

  it('honors the want:"array" filter', () => {
    const reply = 'object {"a":1} then array [1,2,3]';
    expect(extractJson(reply, { want: 'array' })).toEqual([1, 2, 3]);
    expect(extractJson(reply, { want: 'object' })).toEqual({ a: 1 });
  });

  it('extracts a top-level array', () => {
    expect(extractJson('[{"x":1},{"x":2}]')).toEqual([{ x: 1 }, { x: 2 }]);
  });
});

describe('extractAllJson', () => {
  it('returns every valid block in order', () => {
    expect(extractAllJson(MESSY_MULTIPLE_BLOCKS)).toEqual([
      { which: 'first' },
      { which: 'second' },
    ]);
  });
});

describe('extractJsonResult', () => {
  it('reports success with the value', () => {
    expect(extractJsonResult('{"a":1}')).toEqual({ ok: true, value: { a: 1 } });
  });
  it('reports failure with a reason', () => {
    const r = extractJsonResult('nope');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/no valid JSON/i);
  });
});

describe('repairJson', () => {
  it('removes trailing commas', () => {
    expect(JSON.parse(repairJson('{"a":1,}'))).toEqual({ a: 1 });
    expect(JSON.parse(repairJson('[1,2,]'))).toEqual([1, 2]);
  });
  it('preserves commas inside strings', () => {
    expect(JSON.parse(repairJson('{"a":"x,}"}'))).toEqual({ a: 'x,}' });
  });
});
