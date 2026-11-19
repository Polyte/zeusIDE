import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  resolveZeuideDir,
  createDiskPersistence,
  enableSharedSecurityPersistence,
  DiskConsentStore,
  DiskWorkspaceTrustStore,
} from '../src/node/index.js';
import { getSharedSecurity, __resetSharedSecurityForTests, EgressDeniedError } from '../src/index.js';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zeuide-'));
  __resetSharedSecurityForTests();
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('resolveZeuideDir', () => {
  it('creates the directory and returns it', () => {
    const sub = path.join(dir, 'nested', '.zeuide');
    expect(resolveZeuideDir(sub)).toBe(sub);
    expect(fs.existsSync(sub)).toBe(true);
  });
});

describe('DiskConsentStore', () => {
  it('persists a grant across a fresh store on the same dir', () => {
    const a = new DiskConsentStore(dir);
    a.grant('gemini');
    expect(fs.existsSync(path.join(dir, 'consent.json'))).toBe(true);

    const b = new DiskConsentStore(dir);
    expect(b.has('gemini')).toBe(true);
    expect(b.list().map(r => r.providerId)).toContain('gemini');
  });

  it('persists a revoke', () => {
    new DiskConsentStore(dir).grant('gemini');
    expect(new DiskConsentStore(dir).revoke('gemini')).toBe(1);
    expect(new DiskConsentStore(dir).has('gemini')).toBe(false);
  });

  it('tolerates a corrupt consent.json (starts empty)', () => {
    fs.writeFileSync(path.join(dir, 'consent.json'), '{not json');
    const store = new DiskConsentStore(dir); // must not throw
    expect(store.list()).toEqual([]);
    store.grant('gemini');
    expect(new DiskConsentStore(dir).has('gemini')).toBe(true);
  });

  it('tolerates a missing file', () => {
    expect(new DiskConsentStore(dir).list()).toEqual([]);
  });
});

describe('DiskWorkspaceTrustStore', () => {
  it('persists trust decisions across a fresh store', () => {
    const a = new DiskWorkspaceTrustStore(dir);
    a.set('/work/proj', 'trusted');
    expect(new DiskWorkspaceTrustStore(dir).get('/work/proj')).toBe('trusted');

    new DiskWorkspaceTrustStore(dir).delete('/work/proj');
    expect(new DiskWorkspaceTrustStore(dir).get('/work/proj')).toBe('unknown');
  });
});

describe('FileAuditSink via createDiskPersistence', () => {
  it('appends one JSON line per event to audit.log', () => {
    const { auditSink } = createDiskPersistence(dir);
    auditSink.append({ timestamp: 1, actor: 'test', action: 'a', target: 't', decision: 'allow' });
    auditSink.append({ timestamp: 2, actor: 'test', action: 'b', target: 't', decision: 'deny' });
    const lines = fs.readFileSync(path.join(dir, 'audit.log'), 'utf8').trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0]!).action).toBe('a');
    expect(JSON.parse(lines[1]!).decision).toBe('deny');
  });
});

describe('SharedSecurity.configurePersistence', () => {
  it('migrates existing in-memory grants and persists to disk', () => {
    const s = getSharedSecurity();
    s.grantConsent('gemini'); // granted BEFORE persistence is attached
    expect(s.isPersistent()).toBe(false);

    enableSharedSecurityPersistence(dir);
    expect(s.isPersistent()).toBe(true);
    expect(s.persistenceDirectory()).toBe(dir);

    // The pre-existing grant was migrated to disk.
    expect(new DiskConsentStore(dir).has('gemini')).toBe(true);
    // And the egress gate still honours it over the swapped store.
    expect(() =>
      s.enforceEgress({ providerId: 'gemini', baseUrl: 'https://x', outbound: 'hi', task: 't', messageCount: 1 }),
    ).not.toThrow();
  });

  it('writes subsequent grants and audit events to disk', () => {
    const s = getSharedSecurity();
    enableSharedSecurityPersistence(dir);
    s.grantConsent('openai');
    expect(new DiskConsentStore(dir).has('openai')).toBe(true);
    // Audit was teed to disk (persistence.enabled + consent.grant at least).
    const log = fs.readFileSync(path.join(dir, 'audit.log'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
    expect(log.some(e => e.action === 'persistence.enabled')).toBe(true);
    expect(log.some(e => e.action === 'consent.grant' && e.target === 'openai')).toBe(true);
    // queryAudit still works (tee stays queryable).
    expect(s.queryAudit({ action: 'consent.grant' }).length).toBeGreaterThan(0);
  });

  it('is idempotent (second call is a no-op, same dir)', () => {
    const s = getSharedSecurity();
    const d1 = enableSharedSecurityPersistence(dir);
    const otherDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zeuide-2-'));
    try {
      const d2 = s.configurePersistence({ persistence: createDiskPersistence(otherDir) });
      expect(d2).toBe(d1); // unchanged
      // The second dir was NOT adopted.
      expect(s.persistenceDirectory()).toBe(dir);
    } finally {
      fs.rmSync(otherDir, { recursive: true, force: true });
    }
  });

  it('restores consent from disk on a fresh process (new spine, same dir)', () => {
    enableSharedSecurityPersistence(dir);
    getSharedSecurity().grantConsent('gemini');

    // Simulate a restart: brand-new spine, re-attach the same dir.
    __resetSharedSecurityForTests();
    const s2 = getSharedSecurity();
    expect(() =>
      s2.enforceEgress({ providerId: 'gemini', baseUrl: 'https://x', outbound: 'hi', task: 't', messageCount: 1 }),
    ).toThrow(EgressDeniedError); // not yet loaded
    enableSharedSecurityPersistence(dir);
    expect(() =>
      s2.enforceEgress({ providerId: 'gemini', baseUrl: 'https://x', outbound: 'hi', task: 't', messageCount: 1 }),
    ).not.toThrow(); // loaded from disk
  });
});
