import { describe, it, expect } from 'vitest';
import { SecretScanner, shannonEntropy, maskSecret } from '../src/index.js';

const scanner = new SecretScanner();

function kinds(text: string): string[] {
  return scanner.scan(text).map(f => f.kind);
}

describe('SecretScanner — category detection', () => {
  it('detects AWS access key id', () => {
    expect(kinds('const k = "AKIAIOSFODNN7EXAMPLE";')).toContain('aws-access-key-id');
  });
  it('detects AWS secret access key assignment', () => {
    expect(kinds('aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'))
      .toContain('aws-secret-access-key');
  });
  it('detects GitHub tokens', () => {
    expect(kinds('token: ghp_1234567890abcdefghijklmnopqrstuvwxyz'))
      .toContain('github-token');
  });
  it('detects GitLab tokens', () => {
    expect(kinds('glpat-' + 'ABCDEF1234567890abcd')).toContain('gitlab-token');
  });
  it('detects OpenAI-style keys', () => {
    expect(kinds('OPENAI_API_KEY=sk-abcdefghijklmnopqrstuvwxyz0123456789'))
      .toContain('openai-key');
  });
  it('detects Anthropic-style keys', () => {
    expect(kinds('sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789'))
      .toContain('anthropic-key');
  });
  it('detects Google API keys', () => {
    expect(kinds('key=AIza' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r'))
      .toContain('google-api-key');
  });
  it('detects PEM private key blocks', () => {
    expect(kinds('-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA...'))
      .toContain('private-key-block');
  });
  it('detects JWTs', () => {
    const jwt =
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';
    expect(kinds(jwt)).toContain('jwt');
  });
  it('detects password / api_key assignments', () => {
    expect(kinds('password = "hunter2secret"')).toContain('generic-assignment');
    expect(kinds('api_key: s3cr3tValue123')).toContain('generic-assignment');
  });
  it('detects high-entropy strings not matching a specific rule', () => {
    const k = kinds('const blob = "Zx9Kq2Lm7Pw4Rt8Bv3Nc6Yd1Fg5Hj0";');
    expect(k).toContain('high-entropy');
  });
});

describe('SecretScanner — offsets and clean cases', () => {
  it('reports accurate line/column', () => {
    const text = 'line1\nline2 AKIAIOSFODNN7EXAMPLE end';
    const [f] = scanner.scan(text);
    expect(f).toBeDefined();
    expect(f!.line).toBe(2);
    expect(text.slice(f!.index, f!.index + f!.match.length)).toBe(f!.match);
  });
  it('does not flag ordinary prose or placeholders', () => {
    expect(scanner.scan('The quick brown fox jumps over the lazy dog.')).toHaveLength(0);
    expect(scanner.scan('password = "changeme"')).toHaveLength(0);
    expect(scanner.scan('api_key=<your-api-key-here>')).toHaveLength(0);
  });
});

describe('SecretScanner — redaction', () => {
  it('redacts all findings', () => {
    const text = 'k=AKIAIOSFODNN7EXAMPLE and token ghp_1234567890abcdefghijklmnopqrstuvwxyz';
    const red = scanner.redact(text);
    expect(red).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(red).not.toContain('ghp_1234567890abcdefghijklmnopqrstuvwxyz');
    expect(red).toContain('[REDACTED:aws-access-key-id]');
    expect(red).toContain('[REDACTED:github-token]');
  });
  it('leaves clean text unchanged', () => {
    const text = 'nothing secret here';
    expect(scanner.redact(text)).toBe(text);
  });
  it('maskSecret keeps prefix/suffix for longer values', () => {
    const masked = maskSecret('AKIAIOSFODNN7EXAMPLE');
    expect(masked.startsWith('AKIA')).toBe(true);
    expect(masked).toContain('*');
  });
});

describe('shannonEntropy', () => {
  it('is low for repetitive strings and high for random ones', () => {
    expect(shannonEntropy('aaaaaaaa')).toBeLessThan(1);
    expect(shannonEntropy('Zx9Kq2Lm7Pw4Rt8Bv3Nc6Yd1Fg5Hj0')).toBeGreaterThan(3.5);
  });
});
