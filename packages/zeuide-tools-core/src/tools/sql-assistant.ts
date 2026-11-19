/**
 * Tool 5 — SQL / database assistant.
 *
 * Modes:
 *   - 'generate'      : NL request + schema -> SQL + explanation.
 *   - 'explain'       : schema (+ optional question) -> explanation only.
 *   - 'suggest-index' : query/workload + schema -> CREATE INDEX statements.
 *
 * Output: { sql?, explanation }.
 */

import type { ChatRequest, ChatRunner, ChatRunnerOptions } from '../ports.js';
import { collectText } from '../ports.js';
import {
  SQL_ASSISTANT_PROMPT,
  joinSections,
  DEFAULT_CODE_BUDGET,
} from '../prompt/index.js';
import { truncate } from '../budget.js';
import { extractJson } from '../extract.js';

export type SqlMode = 'generate' | 'explain' | 'suggest-index';
export type SqlDialect =
  | 'postgres'
  | 'mysql'
  | 'sqlite'
  | 'mssql'
  | 'oracle'
  | 'ansi';

export interface SqlAssistantInput {
  mode: SqlMode;
  /** The database schema (DDL or a textual description). */
  schema?: string;
  /** Natural-language request (for 'generate') or question (for 'explain'). */
  request?: string;
  /** The query to optimize (for 'suggest-index'). */
  query?: string;
  dialect?: SqlDialect;
}

export interface SqlAssistantOptions {
  model?: string;
  temperature?: number;
  schemaBudget?: number;
}

export interface SqlAssistantResult {
  /** Generated SQL (null for pure explanations). */
  sql: string | null;
  explanation: string;
  raw: string;
  parseError: boolean;
}

export const DEFAULT_MODEL = 'default';

export function buildSqlAssistantRequest(
  input: SqlAssistantInput,
  opts: SqlAssistantOptions = {},
): ChatRequest {
  const dialect = input.dialect ?? 'ansi';
  const budget = opts.schemaBudget ?? DEFAULT_CODE_BUDGET;
  const schemaBlock = input.schema
    ? `Schema:\n\`\`\`sql\n${truncate(input.schema, budget, { keep: 'head' })}\n\`\`\``
    : undefined;

  let task: string;
  switch (input.mode) {
    case 'generate':
      task = `Write a ${dialect} SQL query for this request:\n${input.request ?? ''}`;
      break;
    case 'explain':
      task = input.request
        ? `Explain this ${dialect} schema, focusing on: ${input.request}`
        : `Explain this ${dialect} schema: the tables, their columns, relationships and likely purpose.`;
      break;
    case 'suggest-index':
      task = joinSections(
        `Suggest ${dialect} indexes to improve the performance of the following query/workload. Return CREATE INDEX statements and explain the rationale and trade-offs.`,
        input.query ? `Query:\n\`\`\`sql\n${truncate(input.query, budget, { keep: 'head' })}\n\`\`\`` : undefined,
      );
      break;
    default:
      task = input.request ?? '';
  }

  const user = joinSections(schemaBlock, task);

  return {
    model: opts.model ?? DEFAULT_MODEL,
    temperature: opts.temperature ?? 0.1,
    messages: [
      { role: 'system', content: SQL_ASSISTANT_PROMPT.system },
      { role: 'user', content: user },
    ],
  };
}

export function parseSqlAssistantResult(reply: string): SqlAssistantResult {
  const parsed = extractJson<Record<string, unknown>>(reply, { want: 'object' });
  if (parsed && typeof parsed === 'object') {
    const sqlVal = parsed.sql;
    const explanationVal = parsed.explanation;
    return {
      sql: typeof sqlVal === 'string' && sqlVal.trim() ? sqlVal.trim() : null,
      explanation:
        typeof explanationVal === 'string' ? explanationVal.trim() : '',
      raw: reply,
      parseError: false,
    };
  }

  // Fallback: no JSON object. Try to salvage a fenced SQL block + prose.
  const sql = firstSqlBlock(reply);
  return {
    sql,
    explanation: sql ? stripFirstSqlBlock(reply).trim() : reply.trim(),
    raw: reply,
    parseError: true,
  };
}

export async function runSqlAssistant(
  runner: ChatRunner,
  input: SqlAssistantInput,
  opts: SqlAssistantOptions = {},
  runOpts?: ChatRunnerOptions,
): Promise<SqlAssistantResult> {
  const req = buildSqlAssistantRequest(input, opts);
  const { text } = await collectText(runner.run(req, runOpts));
  return parseSqlAssistantResult(text);
}

// --- internals -------------------------------------------------------------

function firstSqlBlock(text: string): string | null {
  const m = /```[ \t]*sql[ \t]*\r?\n([\s\S]*?)```/i.exec(text);
  return m && m[1]!.trim() ? m[1]!.trim() : null;
}

function stripFirstSqlBlock(text: string): string {
  return text.replace(/```[ \t]*sql[ \t]*\r?\n[\s\S]*?```/i, '');
}
