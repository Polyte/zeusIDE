/**
 * @zeuide/agents-core — framework-agnostic multi-agent orchestration engine.
 *
 * Public surface: ports, tool abstraction + registry, built-in tools,
 * change-set/checkpoints, policies/modes, agent definitions, planner,
 * orchestrator, events, structured-output helpers, and offline mocks.
 */

// Gateway port types
export type {
  Role,
  ChatMessage,
  ToolDef,
  ChatRequest,
  ToolCallDelta,
  ChatUsage,
  ChatChunk,
  ChatRunOpts,
  ChatRunner,
  AssembledToolCall,
  AssembledResponse,
} from './gateway.js';

// Effect ports
export type {
  ContextRetriever,
  FileSystem,
  CommandResult,
  CommandRunOpts,
  CommandRunner,
  PendingAction,
  Approver,
  LogLevel,
  Logger,
} from './ports.js';
export { NullLogger, MemoryLogger } from './ports.js';

// JSON schema + extraction
export type { JSONSchema } from './json-schema.js';
export {
  extractJson,
  extractJsonOrThrow,
  stripCodeFences,
  findFirstJsonSpan,
} from './extract.js';
export type { ExtractResult } from './extract.js';

// Tool abstraction + registry
export type { Tool, ToolContext, ToolResult } from './tool.js';
export { ok, fail, deniedResult } from './tool.js';
export { ToolRegistry } from './registry.js';

// Built-in tools
export {
  readFileTool,
  writeFileTool,
  deleteFileTool,
  listDirTool,
  runCommandTool,
  searchContextTool,
  builtinTools,
  createBuiltinRegistry,
} from './tools/index.js';

// Change-set / checkpoints
export { ChangeLog, RecordingFileSystem } from './changeset.js';
export type { FileOp, FileOpKind, FileDiff } from './changeset.js';
export { CheckpointManager } from './checkpoints.js';
export type { Checkpoint } from './checkpoints.js';

// Policy / modes
export {
  askPolicy,
  editPolicy,
  agentPolicy,
  policyForMode,
  MUTATING_TOOLS,
  COMMAND_TOOLS,
} from './policy.js';
export type { Mode, Disposition, PermissionPolicy, PolicyOptions } from './policy.js';

// Events
export { EventBus } from './events.js';
export type { OrchestratorEvent, EventListener } from './events.js';

// Stream assembly
export { assembleStream } from './stream.js';
export type { DrainHooks } from './stream.js';

// Planner
export { createPlan, normalizePlan } from './planner.js';
export type { Plan, PlanStep, PlanOptions } from './planner.js';

// Agents
export {
  builtinAgents,
  builtinAgentList,
  getAgent,
  architectAgent,
  developerAgent,
  debuggingAgent,
  testingAgent,
  securityAgent,
  documentationAgent,
  databaseAgent,
  devopsAgent,
} from './agents/defs.js';
export type { AgentDef } from './agents/defs.js';

// Orchestrator
export { Orchestrator } from './orchestrator.js';
export type {
  ContextBundle,
  Budget,
  StopReason,
  ToolRun,
  StepResult,
  RunResult,
  OrchestratorConfig,
  RunAgentOptions,
  ExecuteOptions,
} from './orchestrator.js';

// Mocks (offline test/wiring doubles)
export {
  InMemoryFileSystem,
  MockCommandRunner,
  AutoApprove,
  AlwaysDeny,
  ScriptedApprover,
  MockContextRetriever,
  MockChatRunner,
} from './mocks.js';
export type {
  ScriptedCommand,
  ScriptedToolCall,
  ScriptedTurn,
} from './mocks.js';
