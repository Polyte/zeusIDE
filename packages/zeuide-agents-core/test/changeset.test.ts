import { describe, it, expect } from 'vitest';
import { createBuiltinRegistry, agentPolicy } from '../src/index.js';
import { makeHarness } from './helpers.js';

describe('change-set / checkpoint / rollback', () => {
  it('records reversible write ops with prior content', async () => {
    const h = makeHarness({ policy: agentPolicy(), seed: { 'a.txt': 'v1' } });
    const reg = createBuiltinRegistry();
    await reg.require('write_file').execute({ path: 'a.txt', content: 'v2' }, h.ctx);

    const ops = h.log.all();
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ kind: 'write', path: 'a.txt', before: 'v1', after: 'v2' });
  });

  it('records delete ops capturing prior content', async () => {
    const h = makeHarness({ policy: agentPolicy(), seed: { 'a.txt': 'data' } });
    const reg = createBuiltinRegistry();
    await reg.require('delete_file').execute({ path: 'a.txt' }, h.ctx);
    const ops = h.log.all();
    expect(ops[0]).toMatchObject({ kind: 'delete', path: 'a.txt', before: 'data', after: null });
    expect(await h.fs.exists('a.txt')).toBe(false);
  });

  it('checkpoint + rollback restores exact prior state', async () => {
    const h = makeHarness({
      policy: agentPolicy(),
      seed: { 'keep.txt': 'orig', 'edit.txt': 'before' },
    });
    const reg = createBuiltinRegistry();
    const cp = h.checkpoints.checkpoint('baseline');

    await reg.require('write_file').execute({ path: 'edit.txt', content: 'after' }, h.ctx);
    await reg.require('write_file').execute({ path: 'new.txt', content: 'created' }, h.ctx);
    await reg.require('delete_file').execute({ path: 'keep.txt' }, h.ctx);

    // Mutations applied.
    expect(await h.fs.read('edit.txt')).toBe('after');
    expect(await h.fs.exists('new.txt')).toBe(true);
    expect(await h.fs.exists('keep.txt')).toBe(false);

    const undone = await h.checkpoints.rollback(cp.id);
    expect(undone).toHaveLength(3);

    // Exact prior state restored.
    expect(await h.fs.read('edit.txt')).toBe('before');
    expect(await h.fs.exists('new.txt')).toBe(false);
    expect(await h.fs.read('keep.txt')).toBe('orig');
    expect(h.fs.snapshot()).toEqual({ 'keep.txt': 'orig', 'edit.txt': 'before' });
  });

  it('exposes before/after diffs per file', async () => {
    const h = makeHarness({ policy: agentPolicy(), seed: { 'a.txt': 'x' } });
    const reg = createBuiltinRegistry();
    const cp = h.checkpoints.checkpoint();
    await reg.require('write_file').execute({ path: 'a.txt', content: 'y' }, h.ctx);
    await reg.require('write_file').execute({ path: 'a.txt', content: 'z' }, h.ctx);
    await reg.require('write_file').execute({ path: 'b.txt', content: 'new' }, h.ctx);

    const diffs = h.checkpoints.diffsSince(cp.id);
    const a = diffs.find((d) => d.path === 'a.txt');
    const b = diffs.find((d) => d.path === 'b.txt');
    expect(a).toMatchObject({ before: 'x', after: 'z', changed: true });
    expect(b).toMatchObject({ before: null, after: 'new', changed: true });
  });

  it('rollback only undoes ops after the checkpoint', async () => {
    const h = makeHarness({ policy: agentPolicy(), seed: {} });
    const reg = createBuiltinRegistry();
    await reg.require('write_file').execute({ path: 'first.txt', content: '1' }, h.ctx);
    const cp = h.checkpoints.checkpoint();
    await reg.require('write_file').execute({ path: 'second.txt', content: '2' }, h.ctx);

    await h.checkpoints.rollback(cp.id);
    expect(await h.fs.read('first.txt')).toBe('1');
    expect(await h.fs.exists('second.txt')).toBe(false);
  });
});
