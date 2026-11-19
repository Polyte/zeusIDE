import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

/** Create an isolated temp workspace and return its absolute path. */
export function makeTmpDir(prefix = 'zeuide-indexer-'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** Write a file, creating parent directories. Accepts forward-slash relPaths. */
export function writeFile(root: string, relPath: string, content: string): string {
  const abs = path.join(root, ...relPath.split('/'));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, 'utf8');
  return abs;
}

/** Recursively remove a temp dir. */
export function rm(root: string): void {
  fs.rmSync(root, { recursive: true, force: true });
}
