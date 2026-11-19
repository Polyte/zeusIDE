/**
 * Secret scanner.
 *
 * Detects common secret material in outbound text so the egress path can warn or
 * block before code is sent to a cloud provider, and so an "exposed secrets"
 * tool can flag findings in the workspace. Detection combines a rule set (regex
 * for well-known key/token shapes) with a high-entropy heuristic for opaque
 * tokens that match no specific vendor pattern.
 *
 * Findings carry a character `index` plus 1-based `line`/`column`, the matched
 * text, and a `redacted` form. {@link SecretScanner.redact} rewrites the text
 * with every finding masked.
 *
 * This runs on the backend only and never logs the matched secret values.
 */

export type SecretKind =
  | 'aws-access-key-id'
  | 'aws-secret-access-key'
  | 'github-token'
  | 'gitlab-token'
  | 'slack-token'
  | 'openai-key'
  | 'anthropic-key'
  | 'google-api-key'
  | 'private-key-block'
  | 'jwt'
  | 'generic-assignment'
  | 'high-entropy';

export type SecretSeverity = 'high' | 'medium' | 'low';

export interface SecretFinding {
  kind: SecretKind;
  description: string;
  /** The matched secret text (the sensitive portion). */
  match: string;
  /** A masked version of `match` (first/last few chars kept). */
  redacted: string;
  /** 0-based character offset of `match` within the scanned text. */
  index: number;
  /** 1-based line number. */
  line: number;
  /** 1-based column number. */
  column: number;
  severity: SecretSeverity;
}

interface Rule {
  kind: SecretKind;
  description: string;
  severity: SecretSeverity;
  regex: RegExp;
  /** Which capture group holds the sensitive value. Default 0 (whole match). */
  group?: number;
}

/** Mask a secret, preserving a short prefix/suffix for recognisability. */
export function maskSecret(value: string): string {
  if (value.length <= 8) {
    return '*'.repeat(value.length);
  }
  const keep = Math.min(4, Math.floor(value.length / 4));
  return `${value.slice(0, keep)}${'*'.repeat(value.length - keep * 2)}${value.slice(-keep)}`;
}

/**
 * Shannon entropy (bits per char) of a string. Used to flag opaque high-entropy
 * tokens (random-looking keys) that match no vendor-specific rule.
 */
export function shannonEntropy(s: string): number {
  if (s.length === 0) return 0;
  const freq = new Map<string, number>();
  for (const ch of s) {
    freq.set(ch, (freq.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  for (const count of freq.values()) {
    const p = count / s.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

const RULES: Rule[] = [
  {
    kind: 'aws-access-key-id',
    description: 'AWS access key id',
    severity: 'high',
    regex: /\b((?:AKIA|ASIA|AGPA|AIDA|AROA|ANPA|ANVA)[0-9A-Z]{16})\b/g,
    group: 1,
  },
  {
    kind: 'aws-secret-access-key',
    description: 'AWS secret access key assignment',
    severity: 'high',
    regex: /aws_secret_access_key\s*[=:]\s*["']?([A-Za-z0-9/+]{40})["']?/gi,
    group: 1,
  },
  {
    kind: 'github-token',
    description: 'GitHub personal access / app token',
    severity: 'high',
    regex: /\b((?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{20,255})\b/g,
    group: 1,
  },
  {
    kind: 'gitlab-token',
    description: 'GitLab personal/project access token',
    severity: 'high',
    regex: /\b(glpat-[A-Za-z0-9_-]{20,})\b/g,
    group: 1,
  },
  {
    kind: 'slack-token',
    description: 'Slack token',
    severity: 'high',
    regex: /\b(xox[baprs]-[A-Za-z0-9-]{10,})\b/g,
    group: 1,
  },
  {
    kind: 'openai-key',
    description: 'OpenAI-style API key',
    severity: 'high',
    regex: /\b(sk-(?:proj-)?[A-Za-z0-9_-]{20,})\b/g,
    group: 1,
  },
  {
    kind: 'anthropic-key',
    description: 'Anthropic-style API key',
    severity: 'high',
    regex: /\b(sk-ant-[A-Za-z0-9_-]{20,})\b/g,
    group: 1,
  },
  {
    kind: 'google-api-key',
    description: 'Google API key',
    severity: 'high',
    regex: /\b(AIza[0-9A-Za-z_-]{35})\b/g,
    group: 1,
  },
  {
    kind: 'private-key-block',
    description: 'PEM private key block',
    severity: 'high',
    regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/g,
    group: 0,
  },
  {
    kind: 'jwt',
    description: 'JSON Web Token',
    severity: 'medium',
    regex: /\b(eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g,
    group: 1,
  },
  {
    kind: 'generic-assignment',
    description: 'Password / API-key assignment',
    severity: 'medium',
    // key words followed by = or : and a non-trivial value
    regex:
      /\b(?:password|passwd|pwd|secret|api[_-]?key|apikey|access[_-]?token|auth[_-]?token|client[_-]?secret)\s*[=:]\s*["']?([^\s"'`,;]{6,})["']?/gi,
    group: 1,
  },
];

/** Placeholder-looking values we should not flag as real secrets. */
const PLACEHOLDER_RE = /^(?:x+|\*+|\.+|<[^>]*>|\$\{[^}]*\}|your[_-].*|changeme|example|placeholder|null|none|true|false|undefined|[0-9]+)$/i;

export interface SecretScannerOptions {
  /** Minimum length for the high-entropy heuristic. Default 20. */
  entropyMinLength?: number;
  /** Minimum Shannon entropy (bits/char) to flag. Default 4.0. */
  entropyThreshold?: number;
  /** Enable the high-entropy heuristic. Default true. */
  enableEntropy?: boolean;
}

export class SecretScanner {
  private readonly entropyMinLength: number;
  private readonly entropyThreshold: number;
  private readonly enableEntropy: boolean;

  constructor(opts: SecretScannerOptions = {}) {
    this.entropyMinLength = opts.entropyMinLength ?? 20;
    this.entropyThreshold = opts.entropyThreshold ?? 4.0;
    this.enableEntropy = opts.enableEntropy ?? true;
  }

  /** Scan `text` for secrets. Returns findings ordered by position. */
  scan(text: string): SecretFinding[] {
    if (!text) return [];
    const lineStarts = computeLineStarts(text);
    const findings: SecretFinding[] = [];
    const covered: Array<[number, number]> = [];

    for (const rule of RULES) {
      rule.regex.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = rule.regex.exec(text)) !== null) {
        const groupIdx = rule.group ?? 0;
        const value = m[groupIdx] ?? m[0];
        if (!value) {
          if (m.index === rule.regex.lastIndex) rule.regex.lastIndex++;
          continue;
        }
        if (rule.kind === 'generic-assignment' && PLACEHOLDER_RE.test(value)) {
          continue;
        }
        // Offset of the captured value within the whole match.
        const valueOffset = groupIdx === 0 ? 0 : Math.max(0, m[0].indexOf(value));
        const index = m.index + valueOffset;
        covered.push([index, index + value.length]);
        findings.push(this.toFinding(rule.kind, rule.description, rule.severity, value, index, lineStarts));
      }
    }

    if (this.enableEntropy) {
      findings.push(...this.entropyFindings(text, lineStarts, covered));
    }

    findings.sort((a, b) => a.index - b.index);
    return findings;
  }

  /** True if the text contains at least one finding. */
  hasSecrets(text: string): boolean {
    return this.scan(text).length > 0;
  }

  /** Return `text` with every detected secret replaced by a mask. */
  redact(text: string): string {
    const findings = this.scan(text);
    if (findings.length === 0) return text;
    // Apply from the end so earlier indices stay valid.
    let out = text;
    for (const f of [...findings].sort((a, b) => b.index - a.index)) {
      out = out.slice(0, f.index) + `[REDACTED:${f.kind}]` + out.slice(f.index + f.match.length);
    }
    return out;
  }

  private entropyFindings(
    text: string,
    lineStarts: number[],
    covered: Array<[number, number]>,
  ): SecretFinding[] {
    const out: SecretFinding[] = [];
    const tokenRe = /[A-Za-z0-9+/=_-]{20,}/g;
    let m: RegExpExecArray | null;
    while ((m = tokenRe.exec(text)) !== null) {
      const token = m[0];
      const index = m.index;
      if (token.length < this.entropyMinLength) continue;
      // Skip if overlapping an already-covered rule finding.
      if (covered.some(([s, e]) => index < e && index + token.length > s)) continue;
      // Require a mix of character classes to avoid flagging plain words/hashes-of-text.
      const hasLower = /[a-z]/.test(token);
      const hasUpper = /[A-Z]/.test(token);
      const hasDigit = /[0-9]/.test(token);
      const classes = Number(hasLower) + Number(hasUpper) + Number(hasDigit);
      if (classes < 2) continue;
      if (shannonEntropy(token) < this.entropyThreshold) continue;
      out.push(
        this.toFinding(
          'high-entropy',
          'High-entropy string (possible secret/token)',
          'low',
          token,
          index,
          lineStarts,
        ),
      );
    }
    return out;
  }

  private toFinding(
    kind: SecretKind,
    description: string,
    severity: SecretSeverity,
    value: string,
    index: number,
    lineStarts: number[],
  ): SecretFinding {
    const { line, column } = positionAt(index, lineStarts);
    return {
      kind,
      description,
      match: value,
      redacted: maskSecret(value),
      index,
      line,
      column,
      severity,
    };
  }
}

function computeLineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10 /* \n */) {
      starts.push(i + 1);
    }
  }
  return starts;
}

function positionAt(index: number, lineStarts: number[]): { line: number; column: number } {
  // Binary search for the greatest lineStart <= index.
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lineStarts[mid]! <= index) lo = mid;
    else hi = mid - 1;
  }
  return { line: lo + 1, column: index - lineStarts[lo]! + 1 };
}
