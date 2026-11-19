/**
 * `@zeuide/tools-core` — framework-agnostic AI dev-tools core (Phase 7).
 *
 * A library of six AI dev tools, each a pure (prompt builder + result parser)
 * pair that streams through the `@zeuide/ai-gateway` {@link ChatRunner} contract.
 * No Theia, no Electron, no live model: offline-testable via {@link MockChatRunner}.
 */

// --- Gateway contract (local copy) + mock runner ---------------------------
export type {
  Role,
  ChatMessage,
  ToolDef,
  ChatRequest,
  ChatChunk,
  Usage,
  ChatRunner,
  ChatRunnerOptions,
  MockScript,
} from './ports.js';
export { MockChatRunner, collectText, chunkText } from './ports.js';

// --- Shared helpers --------------------------------------------------------
export {
  extractJson,
  extractAllJson,
  extractJsonResult,
  repairJson,
  type ExtractOptions,
} from './extract.js';

export {
  truncateToBudget,
  truncate,
  assembleContext,
  DEFAULT_TRUNCATION_MARKER,
  type TruncateOptions,
  type TruncateResult,
  type RetrievedChunk,
  type ProjectContext,
  type AssembleContextOptions,
} from './budget.js';

// --- Prompts ---------------------------------------------------------------
export {
  PROMPTS,
  JSON_BLOCK_CONTRACT,
  CODE_REVIEW_PROMPT,
  TEST_GENERATION_PROMPT,
  DOCUMENTATION_PROMPT,
  SECURITY_SCAN_PROMPT,
  SQL_ASSISTANT_PROMPT,
  DEBUGGER_EXPLAIN_PROMPT,
  renderCodeBlock,
  renderContextSection,
  joinSections,
  DEFAULT_CODE_BUDGET,
  DEFAULT_CONTEXT_BUDGET,
  type VersionedPrompt,
} from './prompt/index.js';

// --- Tools -----------------------------------------------------------------
export {
  buildCodeReviewRequest,
  parseCodeReviewResult,
  runCodeReview,
  coerceLine,
  type Severity,
  type ReviewCategory,
  type ReviewFinding,
  type CodeReviewInput,
  type CodeReviewOptions,
  type CodeReviewResult,
} from './tools/code-review.js';

export {
  buildTestGenerationRequest,
  parseTestGenerationResult,
  runTestGeneration,
  defaultFrameworkFor,
  detectFramework,
  type TestFramework,
  type TestGenerationInput,
  type TestGenerationOptions,
  type TestGenerationResult,
} from './tools/test-generation.js';

export {
  buildDocumentationRequest,
  parseDocumentationResult,
  runDocumentation,
  type DocKind,
  type DocumentationInput,
  type DocumentationOptions,
  type DocumentationResult,
} from './tools/documentation.js';

export {
  buildSecurityScanRequest,
  parseSecurityScanResult,
  runSecurityScan,
  type VulnerabilityType,
  type SecurityFinding,
  type SecurityScanInput,
  type SecurityScanOptions,
  type SecurityScanResult,
} from './tools/security-scan.js';

export {
  buildSqlAssistantRequest,
  parseSqlAssistantResult,
  runSqlAssistant,
  type SqlMode,
  type SqlDialect,
  type SqlAssistantInput,
  type SqlAssistantOptions,
  type SqlAssistantResult,
} from './tools/sql-assistant.js';

export {
  buildDebuggerExplainRequest,
  parseDebuggerExplainResult,
  runDebuggerExplain,
  type DebuggerExplainInput,
  type DebuggerExplainOptions,
  type DebuggerExplainResult,
} from './tools/debugger-explain.js';
