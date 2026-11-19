import { describe, it, expect } from 'vitest';
import {
  AuditLog,
  InMemoryAuditSink,
  FileAuditSink,
} from '../src/index.js';

describe('AuditLog — append + query', () => {
  it('appends events with a timestamp and queries them back', () => {
    const sink = new InMemoryAuditSink();
    const log = new AuditLog(sink);
    const e = log.record({ actor: 'user', action: 'consent.grant', target: 'gemini', decision: 'grant' });
    expect(e.timestamp).toBeGreaterThan(0);
    expect(sink.size).toBe(1);
    expect(log.query({ action: 'consent.grant' })).toHaveLength(1);
    expect(log.query({ decision: 'deny' })).toHaveLength(0);
  });

  it('filters by actor/target/decision/since', () => {
    const log = new AuditLog();
    log.record({ actor: 'egress-policy', action: 'egress.check', target: 'ollama', decision: 'allow', timestamp: 100 });
    log.record({ actor: 'egress-policy', action: 'egress.check', target: 'gemini', decision: 'deny', timestamp: 200 });
    expect(log.query({ target: 'gemini' })).toHaveLength(1);
    expect(log.query({ decision: 'allow' })).toHaveLength(1);
    expect(log.query({ since: 150 })).toHaveLength(1);
  });

  it('is append-only: returned events cannot mutate stored history', () => {
    const sink = new InMemoryAuditSink();
    const log = new AuditLog(sink);
    log.record({ actor: 'a', action: 'x', target: 't', decision: 'info' });
    const [row] = log.query();
    expect(() => {
      // @ts-expect-error intentionally attempting mutation
      row.decision = 'deny';
    }).not.toThrow(); // mutating the copy is fine…
    // …but the stored event is unchanged.
    expect(log.query()[0]!.decision).toBe('info');
  });

  it('reports non-queryable sinks', () => {
    const lines: string[] = [];
    const fileSink = new FileAuditSink({ path: '/tmp/x.log', appendLine: (_p, l) => lines.push(l) });
    const log = new AuditLog(fileSink);
    log.record({ actor: 'a', action: 'x', target: 't', decision: 'info' });
    expect(log.queryable).toBe(false);
    expect(() => log.query()).toThrow();
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!).action).toBe('x');
    expect(lines[0]!.endsWith('\n')).toBe(true);
  });
});
