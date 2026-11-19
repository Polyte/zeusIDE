import { describe, it, expect, beforeEach } from 'vitest';
import {
  SharedSecurity,
  getSharedSecurity,
  __resetSharedSecurityForTests,
  EgressDeniedError,
  SecretExposureError,
} from '../src/index.js';

const GEMINI = { providerId: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com' };
const OLLAMA = { providerId: 'ollama', baseUrl: 'http://localhost:11434' };
const base = (o: Record<string, unknown>) => ({ outbound: 'hello', task: 't', messageCount: 1, ...o });

describe('SharedSecurity.enforceEgress', () => {
  let s: SharedSecurity;
  beforeEach(() => { s = new SharedSecurity(); });

  it('allows local providers with no consent', () => {
    expect(() => s.enforceEgress(base(OLLAMA))).not.toThrow();
    expect(s.enforceEgress(base(OLLAMA)).isLocal).toBe(true);
  });

  it('blocks cloud fail-closed without consent', () => {
    expect(() => s.enforceEgress(base(GEMINI))).toThrow(EgressDeniedError);
  });

  it('allows cloud after consent', () => {
    s.grantConsent('gemini');
    expect(() => s.enforceEgress(base(GEMINI))).not.toThrow();
  });

  it('local-only mode overrides consent', () => {
    s.grantConsent('gemini');
    s.setLocalOnly(true);
    expect(() => s.enforceEgress(base(GEMINI))).toThrow(EgressDeniedError);
    expect(() => s.enforceEgress(base(OLLAMA))).not.toThrow();
  });

  it("blocks a secret-bearing cloud payload under 'block'", () => {
    s.grantConsent('gemini');
    s.setSecretScanPolicy('block');
    const secret = 'AKIA' + 'IOSFODNN7EXAMPLE';
    expect(() => s.enforceEgress(base({ ...GEMINI, outbound: secret }))).toThrow(SecretExposureError);
  });

  it('never blocks a secret bound for a LOCAL provider', () => {
    s.setSecretScanPolicy('block');
    const secret = 'AKIA' + 'IOSFODNN7EXAMPLE';
    const r = s.enforceEgress(base({ ...OLLAMA, outbound: secret }));
    expect(r.warned).toBe(false);
    expect(r.findings.length).toBeGreaterThan(0); // scanned, but not blocked
  });

  it("warns (does not throw) on a secret under 'warn'", () => {
    s.grantConsent('gemini');
    s.setSecretScanPolicy('warn');
    const secret = 'AKIA' + 'IOSFODNN7EXAMPLE';
    const r = s.enforceEgress(base({ ...GEMINI, outbound: secret }));
    expect(r.warned).toBe(true);
  });

  it('records allow/deny in the shared audit log', () => {
    expect(() => s.enforceEgress(base(GEMINI))).toThrow();
    s.grantConsent('gemini');
    s.enforceEgress(base(GEMINI));
    expect(s.queryAudit({ decision: 'deny' }).length).toBeGreaterThan(0);
    expect(s.queryAudit({ decision: 'allow' }).length).toBeGreaterThan(0);
  });
});

describe('getSharedSecurity (process singleton)', () => {
  beforeEach(() => __resetSharedSecurityForTests());

  it('returns the same instance across calls', () => {
    expect(getSharedSecurity()).toBe(getSharedSecurity());
  });

  it('a consent granted once is visible everywhere (one pool)', () => {
    getSharedSecurity().grantConsent('gemini');
    // A second "service" reading the shared spine sees the grant.
    expect(() => getSharedSecurity().enforceEgress(base(GEMINI))).not.toThrow();
    expect(getSharedSecurity().status().consents.map(c => c.providerId)).toContain('gemini');
  });
});
