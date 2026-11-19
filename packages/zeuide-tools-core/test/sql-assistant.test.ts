import { describe, it, expect } from 'vitest';
import {
  buildSqlAssistantRequest,
  parseSqlAssistantResult,
  runSqlAssistant,
  MockChatRunner,
  SQL_ASSISTANT_PROMPT,
} from '../src/index.js';
import { SQL_GENERATE_REPLY, SQL_EXPLAIN_REPLY } from './fixtures/replies.js';

const schema =
  'CREATE TABLE users(id INT PRIMARY KEY, email TEXT);\nCREATE TABLE orders(id INT, user_id INT, total NUMERIC);';

describe('buildSqlAssistantRequest', () => {
  it('builds a generate request with schema, dialect and NL request', () => {
    const req = buildSqlAssistantRequest({
      mode: 'generate',
      schema,
      request: 'list users with orders over 100',
      dialect: 'postgres',
    });
    expect(req.messages[0]!.content).toBe(SQL_ASSISTANT_PROMPT.system);
    expect(req.messages[1]!.content).toContain('postgres SQL query');
    expect(req.messages[1]!.content).toContain('CREATE TABLE users');
    expect(req.messages[1]!.content).toContain('list users with orders over 100');
  });

  it('builds an explain request', () => {
    const req = buildSqlAssistantRequest({ mode: 'explain', schema });
    expect(req.messages[1]!.content).toContain('Explain this ansi schema');
  });

  it('builds a suggest-index request including the query', () => {
    const req = buildSqlAssistantRequest({
      mode: 'suggest-index',
      schema,
      query: 'SELECT * FROM orders WHERE user_id = 1',
    });
    expect(req.messages[1]!.content).toContain('Suggest ansi indexes');
    expect(req.messages[1]!.content).toContain('SELECT * FROM orders');
  });
});

describe('parseSqlAssistantResult', () => {
  it('parses sql + explanation for generate', () => {
    const result = parseSqlAssistantResult(SQL_GENERATE_REPLY);
    expect(result.parseError).toBe(false);
    expect(result.sql).toContain('SELECT u.id');
    expect(result.explanation).toMatch(/Joins users/);
  });

  it('parses explanation with null sql for explain', () => {
    const result = parseSqlAssistantResult(SQL_EXPLAIN_REPLY);
    expect(result.sql).toBeNull();
    expect(result.explanation).toMatch(/one-to-many/);
  });

  it('salvages a fenced SQL block when the model returns no JSON', () => {
    const reply = 'Here you go:\n```sql\nSELECT 1;\n```\nThat selects a constant.';
    const result = parseSqlAssistantResult(reply);
    expect(result.parseError).toBe(true);
    expect(result.sql).toBe('SELECT 1;');
    expect(result.explanation).toContain('selects a constant');
  });
});

describe('runSqlAssistant (end to end)', () => {
  it('builds, streams and parses', async () => {
    const runner = new MockChatRunner(SQL_GENERATE_REPLY);
    const result = await runSqlAssistant(runner, {
      mode: 'generate',
      schema,
      request: 'list users with orders over 100',
      dialect: 'postgres',
    });
    expect(result.sql).toContain('JOIN orders');
  });
});
