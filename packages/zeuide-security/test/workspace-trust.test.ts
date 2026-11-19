import { describe, it, expect } from 'vitest';
import {
  WorkspaceTrust,
  InMemoryWorkspaceTrustStore,
  normalizeRoot,
} from '../src/index.js';

describe('WorkspaceTrust — fail-closed by default', () => {
  it('an unknown workspace is not trusted', () => {
    const t = new WorkspaceTrust();
    expect(t.getState('/w')).toBe('unknown');
    expect(t.isTrusted('/w')).toBe(false);
  });
  it('grant makes it trusted, revoke makes it untrusted', () => {
    const t = new WorkspaceTrust();
    t.grant('/w');
    expect(t.isTrusted('/w')).toBe(true);
    expect(t.getState('/w')).toBe('trusted');
    t.revoke('/w');
    expect(t.isTrusted('/w')).toBe(false);
    expect(t.getState('/w')).toBe('untrusted');
  });
  it('reset forgets the decision', () => {
    const t = new WorkspaceTrust();
    t.grant('/w');
    t.reset('/w');
    expect(t.getState('/w')).toBe('unknown');
  });
  it('normalizes trailing slashes', () => {
    const t = new WorkspaceTrust();
    t.grant('/w/');
    expect(t.isTrusted('/w')).toBe(true);
    expect(normalizeRoot('/w/')).toBe('/w');
    expect(normalizeRoot('/')).toBe('/');
  });
  it('list reflects decisions', () => {
    const t = new WorkspaceTrust();
    t.grant('/a');
    t.revoke('/b');
    const states = Object.fromEntries(t.list().map(r => [r.root, r.state]));
    expect(states['/a']).toBe('trusted');
    expect(states['/b']).toBe('untrusted');
  });
});

describe('WorkspaceTrust — configurable default', () => {
  it('can default unknown to trusted when asked', () => {
    const t = new WorkspaceTrust({ defaultState: 'trusted' });
    expect(t.isTrusted('/never-seen')).toBe(true);
  });
});

describe('InMemoryWorkspaceTrustStore', () => {
  it('seeds from initial records', () => {
    const store = new InMemoryWorkspaceTrustStore([
      { root: '/seed', state: 'trusted', updatedAt: 1 },
    ]);
    const t = new WorkspaceTrust({ store });
    expect(t.isTrusted('/seed')).toBe(true);
  });
});
