/**
 * Scripted model replies used across the offline tests. These stand in for what
 * a real model would stream back; the MockChatRunner replays them as chunks.
 */

export const CODE_REVIEW_REPLY = `Here is my review of the snippet:

\`\`\`json
{
  "findings": [
    {
      "severity": "high",
      "category": "bug",
      "line": 3,
      "message": "Off-by-one: loop uses <= and reads past the end of the array.",
      "suggestion": "Use < arr.length instead of <= arr.length."
    },
    {
      "severity": "low",
      "category": "style",
      "line": null,
      "message": "Prefer const over let for values that are never reassigned.",
      "suggestion": null
    }
  ]
}
\`\`\`

Let me know if you want deeper analysis.`;

export const CODE_REVIEW_CLEAN_REPLY =
  'Looks good to me.\n```json\n{"findings": []}\n```';

export const SECURITY_SCAN_REPLY = `Security review complete.

\`\`\`json
{
  "findings": [
    {
      "type": "sqli",
      "severity": "critical",
      "line": 5,
      "message": "User input is concatenated directly into the SQL query string.",
      "remediation": "Use a parameterized query / prepared statement."
    },
    {
      "type": "secret",
      "severity": "high",
      "line": 1,
      "message": "Hardcoded API key committed in source.",
      "remediation": "Load the key from an environment variable or secret store."
    }
  ]
}
\`\`\``;

export const TEST_GEN_REPLY = `Here are the tests:

\`\`\`ts
import { describe, it, expect } from 'vitest';
import { add } from './math';

describe('add', () => {
  it('adds two numbers', () => {
    expect(add(2, 3)).toBe(5);
  });
  it('handles negatives', () => {
    expect(add(-1, -1)).toBe(-2);
  });
});
\`\`\``;

export const TEST_GEN_PYTEST_REPLY = `\`\`\`python
import pytest
from mymod import add

def test_add():
    assert add(2, 3) == 5
\`\`\``;

export const DOC_REPLY = `# math

A tiny arithmetic helper.

## Usage

\`\`\`ts
import { add } from './math';
add(2, 3); // => 5
\`\`\`
`;

export const DOC_WHOLE_FENCE_REPLY = `\`\`\`markdown
# Title

Body paragraph.
\`\`\``;

export const SQL_GENERATE_REPLY = `\`\`\`json
{
  "sql": "SELECT u.id, u.email FROM users u JOIN orders o ON o.user_id = u.id WHERE o.total > 100;",
  "explanation": "Joins users to their orders and filters to orders above 100."
}
\`\`\``;

export const SQL_EXPLAIN_REPLY = `\`\`\`json
{
  "sql": null,
  "explanation": "The schema has a users table and an orders table in a one-to-many relationship."
}
\`\`\``;

export const DEBUG_REPLY = `\`\`\`json
{
  "probableCause": "Calling .map on a value that is undefined at runtime.",
  "steps": [
    "Log the value just before the .map call to confirm it is undefined.",
    "Trace where the value is assigned and ensure the fetch resolved.",
    "Add a default of [] when the data is not yet loaded."
  ],
  "suggestedFix": "const rows = data ?? []; rows.map(...)"
}
\`\`\``;

// --- Messy JSON for the extractor tests ------------------------------------

export const MESSY_PROSE_WRAPPED =
  'Sure! The result is: {"a": 1, "b": [1, 2, 3]} — hope that helps!';

export const MESSY_TRAILING_COMMAS =
  '```json\n{\n  "a": 1,\n  "b": [1, 2, 3,],\n}\n```';

export const MESSY_WITH_COMMENTS =
  '```json\n{\n  // the answer\n  "a": 1, /* note */ "b": 2\n}\n```';

export const MESSY_MULTIPLE_BLOCKS =
  'First:\n```json\n{"which": "first"}\n```\nThen:\n```json\n{"which": "second"}\n```';

export const MESSY_BRACE_IN_STRING =
  'Value: {"text": "a } b { c", "ok": true}';

export const MESSY_UNREPAIRABLE =
  'here is some text with a { but no closing and "unterminated';
