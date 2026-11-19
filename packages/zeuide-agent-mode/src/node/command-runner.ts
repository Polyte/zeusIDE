/**
 * Real {@link CommandRunner} port for agents-core, backed by node
 * `child_process`. Runs ONLY in the Theia backend (node) process, and ONLY ever
 * when the Approver has already allowed the command under the active policy
 * (the engine gates `run_command` before calling this). Commands execute with
 * the workspace root as the default cwd.
 */
import { spawn } from 'child_process';
import type { CommandRunner, CommandResult, CommandRunOpts } from '@zeuide/agents-core';

export class NodeCommandRunner implements CommandRunner {
    constructor(private readonly defaultCwd: string) {}

    run(cmd: string, opts?: CommandRunOpts): Promise<CommandResult> {
        const cwd = opts?.cwd ?? this.defaultCwd;
        const timeoutMs = opts?.timeoutMs ?? 120_000;
        return new Promise<CommandResult>((resolve, reject) => {
            const child = spawn(cmd, {
                cwd,
                shell: true,
                env: { ...process.env, ...(opts?.env ?? {}) },
            });
            let stdout = '';
            let stderr = '';
            let settled = false;

            const timer = setTimeout(() => {
                if (!settled) {
                    child.kill('SIGKILL');
                }
            }, timeoutMs);

            const onAbort = () => {
                if (!settled) {
                    child.kill('SIGKILL');
                }
            };
            opts?.signal?.addEventListener('abort', onAbort, { once: true });

            child.stdout?.on('data', d => { stdout += d.toString(); });
            child.stderr?.on('data', d => { stderr += d.toString(); });

            child.on('error', err => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                opts?.signal?.removeEventListener('abort', onAbort);
                reject(err);
            });

            child.on('close', code => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                opts?.signal?.removeEventListener('abort', onAbort);
                resolve({ stdout, stderr, exitCode: code ?? -1 });
            });
        });
    }
}
