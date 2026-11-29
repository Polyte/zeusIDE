/**
 * Real {@link FileSystem} port for agents-core, backed by node `fs/promises`
 * and CONFINED to the open workspace root.
 *
 * Every path is resolved relative to the workspace root and then checked to be
 * inside it (after symlink-free normalization). Any attempt to escape the root
 * (absolute paths outside it, `..` traversal) is rejected before any I/O. This
 * runs only in the Theia backend (node) process.
 */
import { promises as fs } from 'fs';
import * as path from 'path';
import type { FileSystem } from '@zeuide/agents-core';

export const MAX_REVIEW_BYTES = 64 * 1024;

export class WorkspaceFileSystem implements FileSystem {
    constructor(private readonly root: string) {
        this.root = path.resolve(root);
    }

    /** Resolve a tool-supplied path against the root and reject escapes. */
    private resolve(p: string): string {
        const normalized = path.isAbsolute(p)
            ? path.normalize(p)
            : path.normalize(path.join(this.root, p));
        const rel = path.relative(this.root, normalized);
        if (rel === '' ) {
            return normalized; // the root itself (list)
        }
        if (rel.startsWith('..') || path.isAbsolute(rel)) {
            throw new Error(
                `Path escapes the workspace root: "${p}" resolves outside ${this.root}`,
            );
        }
        return normalized;
    }

    async read(p: string): Promise<string> {
        return fs.readFile(this.resolve(p), 'utf8');
    }

    /** Snapshot the proposed target without following links outside the workspace. */
    async readForReview(p: string): Promise<{ resolved: string; text: string } | undefined> {
        const target = this.resolve(p);
        const root = await fs.realpath(this.root);
        let resolved: string;
        try {
            resolved = await fs.realpath(target);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
                return undefined;
            }
            throw error;
        }
        const rel = path.relative(root, resolved);
        if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
            throw new Error('The file resolves outside the workspace.');
        }
        const stat = await fs.stat(resolved);
        if (!stat.isFile() || stat.size > MAX_REVIEW_BYTES) {
            throw new Error('Text previews are available for regular files up to 64 KB.');
        }
        const contents = await fs.readFile(resolved);
        if (contents.length > MAX_REVIEW_BYTES || contents.includes(0)) {
            throw new Error('The file is binary or too large for a text preview.');
        }
        const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(contents);
        return { resolved, text };
    }

    async write(p: string, content: string): Promise<void> {
        const abs = this.resolve(p);
        await fs.mkdir(path.dirname(abs), { recursive: true });
        await fs.writeFile(abs, content, 'utf8');
    }

    async delete(p: string): Promise<void> {
        const abs = this.resolve(p);
        await fs.rm(abs, { recursive: true, force: true });
    }

    async list(dir: string): Promise<string[]> {
        const abs = this.resolve(dir);
        const entries = await fs.readdir(abs, { withFileTypes: true });
        return entries.map(e => (e.isDirectory() ? `${e.name}/` : e.name));
    }

    async exists(p: string): Promise<boolean> {
        try {
            await fs.access(this.resolve(p));
            return true;
        } catch {
            return false;
        }
    }
}
