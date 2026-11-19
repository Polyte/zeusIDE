import { describe, it, expect } from 'vitest';
import {
  buildSecurityScanRequest,
  parseSecurityScanResult,
  runSecurityScan,
  MockChatRunner,
  SECURITY_SCAN_PROMPT,
} from '../src/index.js';
import { SECURITY_SCAN_REPLY } from './fixtures/replies.js';

const code =
  'const key="sk-live-123";\napp.get("/u", (req,res)=>{\n  db.query("SELECT * FROM users WHERE id="+req.query.id);\n});';

describe('buildSecurityScanRequest', () => {
  it('builds a system+user request mentioning the vuln classes', () => {
    const req = buildSecurityScanRequest({ code, language: 'javascript' });
    expect(req.messages[0]!.content).toBe(SECURITY_SCAN_PROMPT.system);
    expect(req.messages[1]!.content).toContain('SQL injection');
    expect(req.messages[1]!.content).toContain('```javascript');
    expect(req.temperature).toBe(0.0);
  });
});

describe('parseSecurityScanResult', () => {
  it('parses typed findings with remediation', () => {
    const result = parseSecurityScanResult(SECURITY_SCAN_REPLY);
    expect(result.parseError).toBe(false);
    expect(result.findings).toHaveLength(2);
    expect(result.findings[0]).toMatchObject({
      type: 'sqli',
      severity: 'critical',
      line: 5,
    });
    expect(result.findings[0]!.remediation).toMatch(/parameterized/i);
    expect(result.findings[1]!.type).toBe('secret');
  });

  it('defaults invalid type to insecure-pattern and accepts "fix" alias', () => {
    const reply =
      '```json\n{"findings":[{"type":"bogus","severity":"nope","message":"m","fix":"do x"}]}\n```';
    const result = parseSecurityScanResult(reply);
    expect(result.findings[0]).toMatchObject({
      type: 'insecure-pattern',
      severity: 'medium',
      remediation: 'do x',
    });
  });

  it('flags a parse error when JSON is absent', () => {
    const result = parseSecurityScanResult('no issues, trust me');
    expect(result.parseError).toBe(true);
    expect(result.findings).toEqual([]);
  });
});

describe('runSecurityScan (end to end)', () => {
  it('builds, streams and parses', async () => {
    const runner = new MockChatRunner(SECURITY_SCAN_REPLY);
    const result = await runSecurityScan(runner, { code, language: 'javascript' });
    expect(result.findings.map((f) => f.type)).toEqual(['sqli', 'secret']);
  });
});
