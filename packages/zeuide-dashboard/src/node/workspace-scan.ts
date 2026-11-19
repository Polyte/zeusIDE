/**
 * Workspace statistics + git status helpers (BACKEND ONLY).
 *
 * - {@link scanWorkspace}: a quick, bounded directory walk that counts files,
 *   sizes and languages (by extension). Skips the usual noise dirs so the number
 *   reflects source, not dependencies/build output.
 * - {@link gitStatus}: shells out to the real `git` to read branch, ahead/behind
 *   and dirty state. No fabricated data — if git is absent or the dir is not a
 *   repo, it reports that honestly.
 */

import { promises as fs } from 'fs';
import * as path from 'path';
import { exec } from 'child_process';
import type { WorkspaceStats, GitStatus } from '../common/dashboard-protocol';

const SKIP_DIRS = new Set([
    'node_modules', '.git', 'lib', 'dist', 'out', 'build', '.theia',
    'coverage', '.next', '.cache', 'plugins', '.tsbuildinfo', 'tmp', '.yarn',
]);

const FILE_CAP = 20000;

/** Extension -> language label. */
const LANG_BY_EXT: Record<string, string> = {
    '.ts': 'TypeScript', '.tsx': 'TypeScript', '.js': 'JavaScript', '.jsx': 'JavaScript',
    '.mjs': 'JavaScript', '.cjs': 'JavaScript', '.py': 'Python', '.rb': 'Ruby',
    '.go': 'Go', '.rs': 'Rust', '.java': 'Java', '.kt': 'Kotlin', '.c': 'C',
    '.h': 'C/C++ Header', '.cpp': 'C++', '.cc': 'C++', '.hpp': 'C++', '.cs': 'C#',
    '.php': 'PHP', '.swift': 'Swift', '.m': 'Objective-C', '.scala': 'Scala',
    '.sh': 'Shell', '.bash': 'Shell', '.zsh': 'Shell', '.html': 'HTML', '.css': 'CSS',
    '.scss': 'SCSS', '.less': 'Less', '.json': 'JSON', '.yaml': 'YAML', '.yml': 'YAML',
    '.toml': 'TOML', '.xml': 'XML', '.md': 'Markdown', '.sql': 'SQL', '.vue': 'Vue',
    '.svelte': 'Svelte', '.dart': 'Dart', '.lua': 'Lua', '.r': 'R', '.pl': 'Perl',
    '.ex': 'Elixir', '.exs': 'Elixir', '.clj': 'Clojure', '.hs': 'Haskell',
};

export async function scanWorkspace(rootPath: string): Promise<WorkspaceStats> {
    const stats: WorkspaceStats = {
        hasWorkspace: true,
        rootPath,
        fileCount: 0,
        dirCount: 0,
        totalSizeBytes: 0,
        languages: [],
        truncated: false,
    };
    const langCounts = new Map<string, number>();

    const walk = async (dir: string): Promise<void> => {
        if (stats.fileCount >= FILE_CAP) {
            stats.truncated = true;
            return;
        }
        let entries: import('fs').Dirent[];
        try {
            entries = await fs.readdir(dir, { withFileTypes: true });
        } catch {
            return;
        }
        for (const entry of entries) {
            if (stats.fileCount >= FILE_CAP) {
                stats.truncated = true;
                return;
            }
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) {
                    continue;
                }
                stats.dirCount++;
                await walk(full);
            } else if (entry.isFile()) {
                stats.fileCount++;
                try {
                    const st = await fs.stat(full);
                    stats.totalSizeBytes += st.size;
                } catch {
                    /* ignore */
                }
                const ext = path.extname(entry.name).toLowerCase();
                const lang = LANG_BY_EXT[ext];
                if (lang) {
                    langCounts.set(lang, (langCounts.get(lang) ?? 0) + 1);
                }
            }
        }
    };

    await walk(rootPath);
    stats.languages = [...langCounts.entries()]
        .map(([language, files]) => ({ language, files }))
        .sort((a, b) => b.files - a.files)
        .slice(0, 12);
    return stats;
}

function run(cmd: string, cwd: string): Promise<{ code: number; stdout: string; stderr: string }> {
    return new Promise(resolve => {
        exec(cmd, { cwd, timeout: 5000, windowsHide: true }, (err, stdout, stderr) => {
            resolve({ code: err && typeof (err as { code?: number }).code === 'number' ? (err as { code: number }).code : (err ? 1 : 0), stdout, stderr });
        });
    });
}

export async function gitStatus(rootPath: string): Promise<GitStatus> {
    // --porcelain=v2 --branch gives branch, upstream, ahead/behind, and entries.
    const res = await run('git status --porcelain=v2 --branch', rootPath);
    if (res.code !== 0) {
        const detail = res.stderr.trim();
        if (/not a git repository/i.test(detail)) {
            return { isRepo: false };
        }
        // git missing or other failure — report honestly, not as "clean".
        return { isRepo: false, detail: detail || 'git unavailable' };
    }
    const out: GitStatus = { isRepo: true, changedFiles: 0, dirty: false };
    let changed = 0;
    for (const line of res.stdout.split('\n')) {
        if (line.startsWith('# branch.head ')) {
            out.branch = line.slice('# branch.head '.length).trim();
        } else if (line.startsWith('# branch.oid ')) {
            const oid = line.slice('# branch.oid '.length).trim();
            if (oid && oid !== '(initial)') {
                out.head = oid.slice(0, 8);
            }
        } else if (line.startsWith('# branch.ab ')) {
            const m = line.match(/\+(\d+)\s+-(\d+)/);
            if (m) {
                out.ahead = Number(m[1]);
                out.behind = Number(m[2]);
            }
        } else if (line.startsWith('1 ') || line.startsWith('2 ') || line.startsWith('u ') || line.startsWith('? ')) {
            changed++;
        }
    }
    out.changedFiles = changed;
    out.dirty = changed > 0;
    return out;
}
