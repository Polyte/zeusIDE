/**
 * Tool registry.
 *
 * Holds the set of available tools and exports them as gateway {@link ToolDef}s
 * for the model. Also provides a filtered view limited to an agent's
 * allow-list.
 */
import type { Tool } from './tool.js';
import type { ToolDef } from './gateway.js';

export class ToolRegistry {
  private readonly tools = new Map<string, Tool>();

  constructor(tools: Iterable<Tool> = []) {
    for (const t of tools) this.register(t);
  }

  register(tool: Tool): this {
    if (this.tools.has(tool.name)) {
      throw new Error(`Tool already registered: ${tool.name}`);
    }
    this.tools.set(tool.name, tool);
    return this;
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }

  get(name: string): Tool | undefined {
    return this.tools.get(name);
  }

  require(name: string): Tool {
    const t = this.tools.get(name);
    if (!t) throw new Error(`Unknown tool: ${name}`);
    return t;
  }

  list(): Tool[] {
    return [...this.tools.values()];
  }

  names(): string[] {
    return [...this.tools.keys()];
  }

  /** Export (optionally a subset of) tools as gateway ToolDef[]. */
  toToolDefs(allow?: readonly string[]): ToolDef[] {
    const chosen = allow
      ? allow.map((n) => this.tools.get(n)).filter((t): t is Tool => !!t)
      : this.list();
    return chosen.map((t) => ({
      type: 'function' as const,
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters as Record<string, unknown>,
      },
    }));
  }

  /** A registry view containing only the named tools (preserving instances). */
  subset(names: readonly string[]): ToolRegistry {
    const picked: Tool[] = [];
    for (const n of names) {
      const t = this.tools.get(n);
      if (t) picked.push(t);
    }
    return new ToolRegistry(picked);
  }
}
