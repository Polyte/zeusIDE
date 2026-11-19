import * as fs from 'node:fs';
import * as path from 'node:path';
import ignore, { type Ignore } from 'ignore';
import type { WalkedFile } from './types';

/** Directory/file name patterns excluded by default (gitignore syntax). */
export const DEFAULT_EXCLUDES: readonly string[] = [
  '.git',
  '.zeuide', // the indexer's own metadata/index directory
  'node_modules',
  'dist',
  'lib',
  'build',
  'out',
  'coverage',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.turbo',
  '.cache',
  'target', // rust/java
  'vendor', // php/go
  '__pycache__',
  '.venv',
  'venv',
];

/** File extensions treated as binary / non-indexable by default. */
export const DEFAULT_BINARY_EXTENSIONS: readonly string[] = [
  // images
  '.png', '.jpg', '.jpeg', '.gif', '.bmp', '.ico', '.webp', '.tiff', '.svg',
  // fonts
  '.woff', '.woff2', '.ttf', '.otf', '.eot',
  // media
  '.mp3', '.mp4', '.wav', '.ogg', '.flac', '.avi', '.mov', '.mkv', '.webm',
  // archives
  '.zip', '.tar', '.gz', '.tgz', '.bz2', '.xz', '.7z', '.rar', '.jar',
  // binaries / compiled
  '.exe', '.dll', '.so', '.dylib', '.bin', '.o', '.a', '.class', '.wasm',
  '.pyc', '.pyo', '.node',
  // docs / misc binary
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  // data / db
  '.db', '.sqlite', '.sqlite3', '.lock', '.pack', '.idx',
];

export interface WalkOptions {
  /** Absolute workspace root. */
  root: string;
  /** Extra gitignore-style exclude patterns (root-relative). */
  extraExcludes?: string[];
  /** Replace (instead of extend) the default exclude list. */
  overrideDefaultExcludes?: boolean;
  /** Binary extensions to skip (lowercase, with dot). Defaults to {@link DEFAULT_BINARY_EXTENSIONS}. */
  binaryExtensions?: string[];
  /** Skip files larger than this many bytes. Default: 1 MiB. */
  maxFileSizeBytes?: number;
  /** Honor .gitignore files (nested too). Default: true. */
  respectGitignore?: boolean;
  /** Follow symbolic links. Default: false. */
  followSymlinks?: boolean;
}

interface GitignoreMatcher {
  /** Directory (root-relative, posix) that the matcher's patterns are relative to. */
  baseRel: string;
  ig: Ignore;
}

const DEFAULT_MAX_FILE_SIZE = 1024 * 1024; // 1 MiB

/**
 * Recursively enumerate indexable files under `root`.
 *
 * - Honors nested `.gitignore` files (deeper negations override shallower rules).
 * - Applies a configurable extra-exclude list plus default excludes.
 * - Skips binaries by extension and files over a size cap.
 * - Returns results in a deterministic order (sorted by relPath).
 */
export function walkWorkspace(options: WalkOptions): WalkedFile[] {
  const root = path.resolve(options.root);
  const maxSize = options.maxFileSizeBytes ?? DEFAULT_MAX_FILE_SIZE;
  const respectGitignore = options.respectGitignore ?? true;
  const followSymlinks = options.followSymlinks ?? false;
  const binaryExts = new Set(
    (options.binaryExtensions ?? DEFAULT_BINARY_EXTENSIONS).map((e) => e.toLowerCase()),
  );

  const excludePatterns = options.overrideDefaultExcludes
    ? [...(options.extraExcludes ?? [])]
    : [...DEFAULT_EXCLUDES, ...(options.extraExcludes ?? [])];
  const excludeIg = ignore().add(excludePatterns);

  const results: WalkedFile[] = [];

  const walkDir = (absDir: string, relDir: string, inherited: GitignoreMatcher[]): void => {
    let matchers = inherited;
    if (respectGitignore) {
      const gitignorePath = path.join(absDir, '.gitignore');
      if (safeIsFile(gitignorePath)) {
        const content = fs.readFileSync(gitignorePath, 'utf8');
        matchers = [...inherited, { baseRel: relDir, ig: ignore().add(content) }];
      }
    }

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      return; // unreadable directory; skip deterministically
    }
    // Deterministic ordering by name.
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

    for (const entry of entries) {
      const name = entry.name;
      const relPath = relDir ? `${relDir}/${name}` : name;
      const absPath = path.join(absDir, name);

      let isDir = entry.isDirectory();
      let isFile = entry.isFile();
      if (entry.isSymbolicLink()) {
        if (!followSymlinks) continue;
        const st = safeStat(absPath);
        if (!st) continue;
        isDir = st.isDirectory();
        isFile = st.isFile();
      }

      if (isDir) {
        if (isIgnored(relPath, true, excludeIg, matchers)) continue;
        walkDir(absPath, relPath, matchers);
        continue;
      }
      if (!isFile) continue; // sockets, fifos, devices

      if (isIgnored(relPath, false, excludeIg, matchers)) continue;

      const ext = path.extname(name).toLowerCase();
      if (binaryExts.has(ext)) continue;

      const st = safeStat(absPath);
      if (!st) continue;
      if (st.size > maxSize) continue;

      results.push({
        relPath,
        absPath,
        size: st.size,
        mtimeMs: st.mtimeMs,
      });
    }
  };

  walkDir(root, '', []);

  results.sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));
  return results;
}

/**
 * Decide whether a root-relative path is ignored. Shallow matchers are applied
 * first; deeper matchers (including negations) override. Mirrors how git lets a
 * nested .gitignore re-include or further exclude paths beneath it.
 */
function isIgnored(
  relPath: string,
  isDir: boolean,
  excludeIg: Ignore,
  matchers: GitignoreMatcher[],
): boolean {
  let ignored = false;

  const apply = (ig: Ignore, testPath: string): void => {
    if (!testPath) return;
    const candidates = isDir ? [testPath, `${testPath}/`] : [testPath];
    for (const c of candidates) {
      const res = ig.test(c);
      if (res.ignored) ignored = true;
      else if (res.unignored) ignored = false;
    }
  };

  // Configured excludes are evaluated against the full root-relative path.
  apply(excludeIg, relPath);

  for (const m of matchers) {
    const rel = relativeTo(m.baseRel, relPath);
    if (rel === null) continue; // path not under this matcher's base
    apply(m.ig, rel);
  }

  return ignored;
}

/** Path of `relPath` relative to `baseRel`, or null if not contained. */
function relativeTo(baseRel: string, relPath: string): string | null {
  if (!baseRel) return relPath;
  if (relPath === baseRel) return '';
  if (relPath.startsWith(`${baseRel}/`)) return relPath.slice(baseRel.length + 1);
  return null;
}

function safeStat(p: string): fs.Stats | null {
  try {
    return fs.statSync(p);
  } catch {
    return null;
  }
}

function safeIsFile(p: string): boolean {
  const st = safeStat(p);
  return st ? st.isFile() : false;
}
