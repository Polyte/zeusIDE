import { describe, it, expect } from 'vitest';
import {
  EgressPolicy,
  InMemoryConsentStore,
  AuditLog,
  InMemoryAuditSink,
  EgressDeniedError,
  isLocalProvider,
} from '../src/index.js';

function makePolicy(localOnly = false) {
  const consent = new InMemoryConsentStore();
  const sink = new InMemoryAuditSink();
  const audit = new AuditLog(sink);
  const policy = new EgressPolicy({ consent, audit, localOnly });
  return { policy, consent, sink, audit };
}

describe('provider classification', () => {
  it('treats ollama/lmstudio/llamacpp/vllm as local', () => {
    for (const id of ['ollama', 'lmstudio', 'llamacpp', 'vllm']) {
      expect(isLocalProvider(id)).toBe(true);
    }
  });
  it('treats cloud providers as not local', () => {
    for (const id of ['openrouter', 'groq', 'gemini', 'venice', 'opencode', 'nvidia', 'unified', 'github', 'hf', 'openai', 'anthropic']) {
      expect(isLocalProvider(id)).toBe(false);
    }
  });
  it('does not treat the unified catalog as local even with a localhost base URL', () => {
    expect(isLocalProvider('unified', 'http://localhost:11434')).toBe(false);
  });
  it('treats a custom localhost endpoint as local and a remote one as cloud', () => {
    expect(isLocalProvider('openai-compatible', 'http://localhost:1234/v1')).toBe(true);
    expect(isLocalProvider('openai-compatible', 'https://api.example.com/v1')).toBe(false);
  });
});

describe('EgressPolicy — local providers', () => {
  it('always allows local, no consent needed', () => {
    const { policy } = makePolicy();
    const d = policy.checkEgress('ollama', true);
    expect(d.allow).toBe(true);
    expect(d.reason).toBe('local-provider');
    expect(() => policy.requireEgressAllowed('ollama', true)).not.toThrow();
  });
});

describe('EgressPolicy — cloud deny-by-default (fail-closed)', () => {
  it('denies a cloud provider with no consent', () => {
    const { policy } = makePolicy();
    const d = policy.checkEgress('openrouter', false);
    expect(d.allow).toBe(false);
    expect(d.reason).toBe('no-consent');
  });
  it('requireEgressAllowed throws EgressDeniedError when not consented', () => {
    const { policy } = makePolicy();
    expect(() => policy.requireEgressAllowed('groq', false)).toThrowError(EgressDeniedError);
    try {
      policy.requireEgressAllowed('groq', false);
    } catch (e) {
      expect(e).toBeInstanceOf(EgressDeniedError);
      expect((e as EgressDeniedError).providerId).toBe('groq');
      expect((e as EgressDeniedError).reason).toBe('no-consent');
    }
  });
});

describe('EgressPolicy — consent grant -> allow, revoke -> deny', () => {
  it('grant then allow', () => {
    const { policy, consent } = makePolicy();
    expect(policy.checkEgress('gemini', false).allow).toBe(false);
    consent.grant('gemini');
    const d = policy.checkEgress('gemini', false);
    expect(d.allow).toBe(true);
    expect(d.reason).toBe('consented');
    expect(() => policy.requireEgressAllowed('gemini', false)).not.toThrow();
  });
  it('revoke then deny', () => {
    const { policy, consent } = makePolicy();
    consent.grant('gemini');
    expect(policy.checkEgress('gemini', false).allow).toBe(true);
    consent.revoke('gemini');
    expect(policy.checkEgress('gemini', false).allow).toBe(false);
  });
  it('workspace-scoped consent only applies to that workspace', () => {
    const { policy, consent } = makePolicy();
    consent.grant('gemini', { workspace: '/home/me/projA' });
    expect(policy.checkEgress('gemini', false, { workspace: '/home/me/projA' }).allow).toBe(true);
    expect(policy.checkEgress('gemini', false, { workspace: '/home/me/projB' }).allow).toBe(false);
    expect(policy.checkEgress('gemini', false).allow).toBe(false);
  });
  it('global consent applies to any workspace', () => {
    const { policy, consent } = makePolicy();
    consent.grant('gemini');
    expect(policy.checkEgress('gemini', false, { workspace: '/anything' }).allow).toBe(true);
  });
  it('list reflects grants and revoke removes them', () => {
    const consent = new InMemoryConsentStore();
    consent.grant('gemini');
    consent.grant('groq', { workspace: '/w' });
    expect(consent.list()).toHaveLength(2);
    consent.revoke('gemini');
    expect(consent.list()).toHaveLength(1);
  });
});

describe('EgressPolicy — local-only mode overrides consent', () => {
  it('denies cloud even when consented', () => {
    const { policy, consent } = makePolicy();
    consent.grant('gemini');
    expect(policy.checkEgress('gemini', false).allow).toBe(true);
    policy.setLocalOnly(true);
    const d = policy.checkEgress('gemini', false);
    expect(d.allow).toBe(false);
    expect(d.reason).toBe('local-only-mode');
    expect(() => policy.requireEgressAllowed('gemini', false)).toThrowError(EgressDeniedError);
  });
  it('still allows local providers in local-only mode', () => {
    const { policy } = makePolicy(true);
    expect(policy.checkEgress('ollama', true).allow).toBe(true);
  });
});

describe('EgressPolicy — audit', () => {
  it('records every egress decision', () => {
    const { policy, sink, consent } = makePolicy();
    policy.checkEgress('ollama', true);
    policy.checkEgress('gemini', false);
    consent.grant('gemini');
    policy.checkEgress('gemini', false);
    const checks = sink.query({ action: 'egress.check' });
    expect(checks).toHaveLength(3);
    expect(checks.filter(e => e.decision === 'allow')).toHaveLength(2);
    expect(checks.filter(e => e.decision === 'deny')).toHaveLength(1);
  });
});
