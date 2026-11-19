import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { walkWorkspace } from '../src/walker';
import { makeTmpDir, rm, writeFile } from './helpers';

describe('walkWorkspace', () => {
  let root: string;
  beforeEach(() => {
    root = makeTmpDir();
  });
  afterEach(() => rm(root));

  it('respects nested .gitignore plus default excludes, deterministically', () => {
    // Root-level files.
    writeFile(root, 'src/app.ts', 'export const a = 1;\n');
    writeFile(root, 'src/util.ts', 'export const b = 2;\n');
    writeFile(root, 'README.md', '# hi\n');

    // Root .gitignore ignores *.log and the secret/ dir.
    writeFile(root, '.gitignore', '*.log\nsecret/\n');
    writeFile(root, 'debug.log', 'noise');
    writeFile(root, 'secret/key.txt', 'shh');

    // Default excludes.
    writeFile(root, 'node_modules/dep/index.js', 'module.exports = {}');
    writeFile(root, 'dist/app.js', 'compiled');
    writeFile(root, '.git/config', '[core]');

    // Nested .gitignore in src/ ignores generated.ts, and re-includes keep.log.
    writeFile(root, 'src/.gitignore', 'generated.ts\n!keep.log\n');
    writeFile(root, 'src/generated.ts', '// generated');
    writeFile(root, 'src/keep.log', 'kept despite root *.log');

    // Binary by extension + an oversized file.
    writeFile(root, 'assets/logo.png', 'PNGDATA');

    const files = walkWorkspace({ root });
    const rels = files.map((f) => f.relPath);

    // .gitignore files are themselves tracked project files and are included.
    expect(rels).toEqual([
      '.gitignore',
      'README.md',
      'src/.gitignore',
      'src/app.ts',
      'src/keep.log',
      'src/util.ts',
    ]);

    // Deterministic: a second walk yields identical ordering.
    const rels2 = walkWorkspace({ root }).map((f) => f.relPath);
    expect(rels2).toEqual(rels);
  });

  it('skips files over the size cap and honors extra excludes', () => {
    writeFile(root, 'small.ts', 'x'.repeat(10));
    writeFile(root, 'big.ts', 'y'.repeat(5000));
    writeFile(root, 'keepme.ts', 'ok');
    writeFile(root, 'drop/me.ts', 'bye');

    const files = walkWorkspace({
      root,
      maxFileSizeBytes: 1000,
      extraExcludes: ['drop/'],
    });
    const rels = files.map((f) => f.relPath);
    expect(rels).toContain('small.ts');
    expect(rels).toContain('keepme.ts');
    expect(rels).not.toContain('big.ts');
    expect(rels).not.toContain('drop/me.ts');
  });

  it('can disable gitignore handling', () => {
    writeFile(root, '.gitignore', 'ignored.ts\n');
    writeFile(root, 'ignored.ts', 'x');
    writeFile(root, 'kept.ts', 'y');

    const withGitignore = walkWorkspace({ root }).map((f) => f.relPath);
    expect(withGitignore).not.toContain('ignored.ts');

    const without = walkWorkspace({ root, respectGitignore: false }).map((f) => f.relPath);
    expect(without).toContain('ignored.ts');
  });

  it('carries file metadata (size, mtime)', () => {
    const abs = writeFile(root, 'a.ts', 'hello');
    const files = walkWorkspace({ root });
    const found = files.find((f) => f.relPath === 'a.ts');
    expect(found).toBeDefined();
    expect(found!.absPath).toBe(abs);
    expect(found!.size).toBe(5);
    expect(found!.mtimeMs).toBeGreaterThan(0);
  });
});
