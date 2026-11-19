/**
 * Execution modes & permission policy.
 *
 * Three modes shape what the engine may do:
 *  - **Ask**   : no tools execute at all; the model answers from context only.
 *  - **Edit**  : file-mutating tools are allowed, but every write/delete asks
 *                for approval; non-mutating tools run freely; commands denied.
 *  - **Agent** : full multi-step tool loop; each tool's disposition
 *                (allow | ask | deny) comes from the {@link PermissionPolicy}.
 *
 * A {@link PermissionPolicy} maps tool name -> disposition, with a default.
 */

export type Mode = 'ask' | 'edit' | 'agent';

export type Disposition = 'allow' | 'ask' | 'deny';

export interface PermissionPolicy {
  /** Disposition for a given tool name. */
  decide(toolName: string): Disposition;
  /** Whether any tool may execute at all in this policy's mode. */
  readonly toolsEnabled: boolean;
  readonly mode: Mode;
}

export interface PolicyOptions {
  /** Explicit per-tool overrides. */
  rules?: Record<string, Disposition>;
  /** Fallback when no rule matches. */
  default?: Disposition;
}

/** Tools classified as file-mutating / side-effecting. */
export const MUTATING_TOOLS = new Set(['write_file', 'delete_file']);
export const COMMAND_TOOLS = new Set(['run_command']);

class BasePolicy implements PermissionPolicy {
  constructor(
    readonly mode: Mode,
    readonly toolsEnabled: boolean,
    private readonly resolver: (toolName: string) => Disposition,
  ) {}

  decide(toolName: string): Disposition {
    if (!this.toolsEnabled) return 'deny';
    return this.resolver(toolName);
  }
}

/** Ask mode: nothing executes. */
export function askPolicy(): PermissionPolicy {
  return new BasePolicy('ask', false, () => 'deny');
}

/**
 * Edit mode: mutating tools require approval, commands are denied, everything
 * else is allowed. Explicit rules override these defaults.
 */
export function editPolicy(opts: PolicyOptions = {}): PermissionPolicy {
  const rules = opts.rules ?? {};
  return new BasePolicy('edit', true, (name) => {
    if (name in rules) return rules[name] as Disposition;
    if (COMMAND_TOOLS.has(name)) return 'deny';
    if (MUTATING_TOOLS.has(name)) return 'ask';
    return 'allow';
  });
}

/**
 * Agent mode: driven by the policy's rules. By default mutating tools and
 * commands require approval; read-only tools are allowed.
 */
export function agentPolicy(opts: PolicyOptions = {}): PermissionPolicy {
  const rules = opts.rules ?? {};
  const fallback = opts.default ?? 'allow';
  return new BasePolicy('agent', true, (name) => {
    if (name in rules) return rules[name] as Disposition;
    if (MUTATING_TOOLS.has(name) || COMMAND_TOOLS.has(name)) return 'ask';
    return fallback;
  });
}

/** Construct a policy for a mode with optional overrides. */
export function policyForMode(mode: Mode, opts: PolicyOptions = {}): PermissionPolicy {
  switch (mode) {
    case 'ask':
      return askPolicy();
    case 'edit':
      return editPolicy(opts);
    case 'agent':
      return agentPolicy(opts);
  }
}
