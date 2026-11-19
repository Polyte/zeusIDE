import { describe, it, expect } from 'vitest';
import {
  createBuiltinRegistry,
  builtinTools,
  agentPolicy,
} from '../src/index.js';
import { makeHarness } from './helpers.js';

describe('ToolRegistry', () => {
  it('registers all built-in tools', () => {
    const reg = createBuiltinRegistry();
    expect(reg.names().sort()).toEqual(
      ['delete_file', 'list_dir', 'read_file', 'run_command', 'search_context', 'write_file'].sort(),
    );
  });

  it('exports correct ToolDef[] with JSON-schema parameters', () => {
    const reg = createBuiltinRegistry();
    const defs = reg.toToolDefs();
    expect(defs).toHaveLength(builtinTools.length);
    for (const d of defs) {
      expect(d.type).toBe('function');
      expect(typeof d.function.name).toBe('string');
      expect(d.function.parameters).toBeTypeOf('object');
    }
    const write = defs.find((d) => d.function.name === 'write_file');
    expect(write?.function.parameters).toMatchObject({
      type: 'object',
      required: ['path', 'content'],
    });
  });

  it('exports a filtered subset by allow-list', () => {
    const reg = createBuiltinRegistry();
    const defs = reg.toToolDefs(['read_file', 'list_dir']);
    expect(defs.map((d) => d.function.name)).toEqual(['read_file', 'list_dir']);
  });

  it('rejects duplicate registration', () => {
    const reg = createBuiltinRegistry();
    expect(() => reg.register(builtinTools[0]!)).toThrow(/already registered/);
  });

  it('read_file executes through the FileSystem port', async () => {
    const h = makeHarness({ policy: agentPolicy(), seed: { 'a.txt': 'hello' } });
    const reg = createBuiltinRegistry();
    const res = await reg.require('read_file').execute({ path: 'a.txt' }, h.ctx);
    expect(res.ok).toBe(true);
    expect(res.content).toBe('hello');
  });

  it('list_dir executes through the FileSystem port', async () => {
    const h = makeHarness({
      policy: agentPolicy(),
      seed: { 'src/a.ts': '', 'src/b.ts': '', 'README.md': '' },
    });
    const reg = createBuiltinRegistry();
    const res = await reg.require('list_dir').execute({ dir: 'src' }, h.ctx);
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({ entries: ['a.ts', 'b.ts'] });
  });

  it('search_context executes through the ContextRetriever port', async () => {
    const { MockContextRetriever } = await import('../src/mocks.js');
    const retriever = new MockContextRetriever([{ path: 'x.ts', snippet: 'foo' }]);
    const h = makeHarness({ policy: agentPolicy(), retriever });
    const reg = createBuiltinRegistry();
    const res = await reg.require('search_context').execute({ query: 'foo' }, h.ctx);
    expect(res.ok).toBe(true);
    expect(retriever.calls[0]).toMatchObject({ query: 'foo' });
    expect(res.content).toContain('x.ts');
  });
});
