/**
 * Tool 4 — Security scan.
 *
 * Input: code + language (+ optional context).
 * Output: findings { type, severity, line?, message, remediation }.
 */

import type { ChatRequest, ChatRunner, ChatRunnerOptions } from '../ports.js';
import { collectText } from '../ports.js';
import type { ProjectContext } from '../budget.js';
import {
  SECURITY_SCAN_PROMPT,
  renderCodeBlock,
  renderContextSection,
  joinSections,
  DEFAULT_CODE_BUDGET,
  DEFAULT_CONTEXT_BUDGET,
} from '../prompt/index.js';
import { extractJson } from '../extract.js';
import { coerceLine, type Severity } from './code-review.js';

export type { Severity } from './code-review.js';

export type VulnerabilityType =
  | 'sqli'
  | 'xss'
  | 'secret'
  | 'insecure-auth'
  | 'insecure-pattern';

export interface SecurityFinding {
  type: VulnerabilityType;
  severity: Severity;
  line: number | null;
  message: string;
  remediation: string | null;
}

export interface SecurityScanInput {
  code: string;
  language?: string;
  context?: ProjectContext;
}

export interface SecurityScanOptions {
  model?: string;
  temperature?: number;
  codeBudget?: number;
  contextBudget?: number;
}

export interface SecurityScanResult {
  findings: SecurityFinding[];
  raw: string;
  parseError: boolean;
}

export const DEFAULT_MODEL = 'default';

const VALID_TYPE = new Set<VulnerabilityType>([
  'sqli',
  'xss',
  'secret',
  'insecure-auth',
  'insecure-pattern',
]);
const VALID_SEVERITY = new Set<Severity>([
  'info',
  'low',
  'medium',
  'high',
  'critical',
]);

export function buildSecurityScanRequest(
  input: SecurityScanInput,
  opts: SecurityScanOptions = {},
): ChatRequest {
  const user = joinSections(
    renderContextSection(input.context, { budget: opts.contextBudget ?? DEFAULT_CONTEXT_BUDGET }),
    `Perform a security review of the following ${input.language ?? 'code'}. Look for SQL injection, XSS, hardcoded secrets, insecure authentication and other insecure patterns.`,
    renderCodeBlock(input.code, input.language, opts.codeBudget ?? DEFAULT_CODE_BUDGET),
  );

  return {
    model: opts.model ?? DEFAULT_MODEL,
    temperature: opts.temperature ?? 0.0,
    messages: [
      { role: 'system', content: SECURITY_SCAN_PROMPT.system },
      { role: 'user', content: user },
    ],
  };
}

export function parseSecurityScanResult(reply: string): SecurityScanResult {
  const parsed = extractJson<{ findings?: unknown } | unknown[]>(reply);
  const container = normalizeFindingsContainer(parsed);
  if (container === undefined) {
    return { findings: [], raw: reply, parseError: true };
  }
  const findings = container
    .map(coerceFinding)
    .filter((f): f is SecurityFinding => f !== undefined);
  return { findings, raw: reply, parseError: false };
}

export async function runSecurityScan(
  runner: ChatRunner,
  input: SecurityScanInput,
  opts: SecurityScanOptions = {},
  runOpts?: ChatRunnerOptions,
): Promise<SecurityScanResult> {
  const req = buildSecurityScanRequest(input, opts);
  const { text } = await collectText(runner.run(req, runOpts));
  return parseSecurityScanResult(text);
}

// --- internals -------------------------------------------------------------

function normalizeFindingsContainer(parsed: unknown): unknown[] | undefined {
  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === 'object') {
    const f = (parsed as any).findings;
    if (Array.isArray(f)) return f;
  }
  return undefined;
}

function coerceFinding(raw: unknown): SecurityFinding | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const message = typeof r.message === 'string' ? r.message.trim() : '';
  if (!message) return undefined;
  const type = VALID_TYPE.has(r.type as VulnerabilityType)
    ? (r.type as VulnerabilityType)
    : 'insecure-pattern';
  const severity = VALID_SEVERITY.has(r.severity as Severity)
    ? (r.severity as Severity)
    : 'medium';
  const remediationRaw =
    typeof r.remediation === 'string'
      ? r.remediation
      : typeof r.fix === 'string'
        ? r.fix
        : '';
  return {
    type,
    severity,
    line: coerceLine(r.line),
    message,
    remediation: remediationRaw.trim() ? remediationRaw.trim() : null,
  };
}
