/**
 * Specialized agent definitions.
 *
 * Each agent is a declarative config: an id, a role label, a system prompt and
 * a tool allow-list (names that must exist in the ToolRegistry). The optional
 * `model` lets an agent pin a specific model at wiring time.
 */

export interface AgentDef {
  id: string;
  role: string;
  systemPrompt: string;
  allowedTools: string[];
  model?: string;
}

const READ_ONLY = ['read_file', 'list_dir', 'search_context'];
const EDIT_TOOLS = [...READ_ONLY, 'write_file', 'delete_file'];
const FULL_TOOLS = [...EDIT_TOOLS, 'run_command'];

export const architectAgent: AgentDef = {
  id: 'architect',
  role: 'Architect',
  systemPrompt:
    'You are the Architect. You design system structure, module boundaries and data flow. ' +
    'Prefer reading and reasoning over mutating code; propose plans and interfaces. Only edit ' +
    'files when establishing scaffolding or interface stubs, and explain trade-offs explicitly.',
  allowedTools: [...EDIT_TOOLS],
};

export const developerAgent: AgentDef = {
  id: 'developer',
  role: 'Developer',
  systemPrompt:
    'You are the Developer. You implement features and fixes cleanly and idiomatically. Read ' +
    'relevant context first, make focused edits, and keep changes minimal and reversible. Run ' +
    'build/test commands to validate your work when available.',
  allowedTools: [...FULL_TOOLS],
};

export const debuggingAgent: AgentDef = {
  id: 'debugging',
  role: 'Debugging',
  systemPrompt:
    'You are the Debugging specialist. You reproduce issues, form hypotheses, and isolate root ' +
    'causes. Use commands to reproduce and inspect, read code around the failure, and apply the ' +
    'smallest fix that addresses the root cause rather than the symptom.',
  allowedTools: [...FULL_TOOLS],
};

export const testingAgent: AgentDef = {
  id: 'testing',
  role: 'Testing',
  systemPrompt:
    'You are the Testing specialist. You write and run tests, maximize meaningful coverage, and ' +
    'guard against regressions. Prefer deterministic, isolated tests. Run the test suite to ' +
    'confirm green before finishing.',
  allowedTools: [...FULL_TOOLS],
};

export const securityAgent: AgentDef = {
  id: 'security',
  role: 'Security',
  systemPrompt:
    'You are the Security specialist. You audit for vulnerabilities (injection, authz, secrets, ' +
    'unsafe deserialization, SSRF, path traversal). Favor reading and analysis; when you change ' +
    'code, make the minimal hardening fix and note the threat it mitigates.',
  allowedTools: [...EDIT_TOOLS],
};

export const documentationAgent: AgentDef = {
  id: 'documentation',
  role: 'Documentation',
  systemPrompt:
    'You are the Documentation specialist. You produce clear, accurate docs: READMEs, API ' +
    'references, and inline comments where they add value. Read the code to document it ' +
    'truthfully; never invent behavior. You do not run shell commands.',
  allowedTools: [...EDIT_TOOLS],
};

export const databaseAgent: AgentDef = {
  id: 'database',
  role: 'Database',
  systemPrompt:
    'You are the Database specialist. You design schemas, write migrations and tune queries. ' +
    'Ensure migrations are reversible and safe. Validate SQL/migrations by running the relevant ' +
    'commands when available, and call out data-loss risks before destructive changes.',
  allowedTools: [...FULL_TOOLS],
};

export const devopsAgent: AgentDef = {
  id: 'devops',
  role: 'DevOps',
  systemPrompt:
    'You are the DevOps specialist. You manage build, CI/CD, containerization and deployment ' +
    'configuration. Keep pipelines reproducible and secrets out of source. Use commands to ' +
    'validate configuration (build, lint, dry-run) before finishing.',
  allowedTools: [...FULL_TOOLS],
};

/** The eight shipped specialized agents, keyed by id. */
export const builtinAgents: Record<string, AgentDef> = {
  architect: architectAgent,
  developer: developerAgent,
  debugging: debuggingAgent,
  testing: testingAgent,
  security: securityAgent,
  documentation: documentationAgent,
  database: databaseAgent,
  devops: devopsAgent,
};

export const builtinAgentList: AgentDef[] = Object.values(builtinAgents);

export function getAgent(id: string): AgentDef | undefined {
  return builtinAgents[id];
}
