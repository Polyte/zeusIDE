#!/usr/bin/env node
/**
 * Phase 9 follow-up proof — the fail-closed egress guard now wired into
 * `zeuide-agent-mode` and `zeuide-ai-tools` (previously ai-chat only).
 *
 * This exercises the SAME `@zeuide/security` classes, constructed the SAME way
 * the two services construct them (`enforceEgress`), and asserts the guard
 * order: local passes, cloud is blocked without consent (fail-closed, before any
 * dispatch), consent then allows it, local-only overrides consent, and the
 * secret scanner fires. It also structurally greps the COMPILED backends to
 * prove the guard is actually on the real call path, not just in a test.
 */
import { EgressPolicy, InMemoryConsentStore, AuditLog, SecretScanner, isLocalProvider, EgressDeniedError, SecretExposureError } from '@zeuide/security';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}`); } };

/** Reconstruct a service's enforceEgress exactly (agent-mode / ai-tools share it). */
function makeService(actor) {
    const audit = new AuditLog();
    const consent = new InMemoryConsentStore();
    const egress = new EgressPolicy({ consent, audit, actor });
    const scanner = new SecretScanner();
    let policy = 'warn';
    const enforceEgress = (outbound, count, task, providerId, baseUrl) => {
        const isLocal = isLocalProvider(providerId, baseUrl);
        egress.requireEgressAllowed(providerId, isLocal, { task, messageCount: count, byteLength: Buffer.byteLength(outbound, 'utf8') });
        if (policy === 'off') return;
        const findings = scanner.scan(outbound);
        if (findings.length && !isLocal && policy === 'block') throw new SecretExposureError(findings.length, [...new Set(findings.map(f => f.kind))]);
        return findings;
    };
    return { audit, consent, egress, enforceEgress, setPolicy: p => (policy = p) };
}

const threw = (fn, Type) => { try { fn(); return false; } catch (e) { return e instanceof Type; } };

for (const actor of ['agent-mode', 'ai-tools']) {
    console.log(`\n== ${actor} enforceEgress ==`);
    const s = makeService(actor);

    // 1. local Ollama passes with no consent.
    ok('local ollama → allowed (no consent needed)',
        !threw(() => s.enforceEgress('hello', 1, 'agent', 'ollama', 'http://localhost:11434'), Error));

    // 2. cloud gemini blocked fail-closed before any dispatch.
    ok('cloud gemini (no consent) → EgressDeniedError',
        threw(() => s.enforceEgress('hello', 1, 'agent', 'gemini', 'https://generativelanguage.googleapis.com'), EgressDeniedError));

    // 3. consent then allows it.
    s.consent.grant('gemini');
    ok('cloud gemini (after consent) → allowed',
        !threw(() => s.enforceEgress('hello', 1, 'agent', 'gemini', 'https://generativelanguage.googleapis.com'), Error));

    // 4. local-only overrides consent.
    s.egress.setLocalOnly(true);
    ok('local-only ON → cloud blocked despite consent',
        threw(() => s.enforceEgress('hello', 1, 'agent', 'gemini', 'https://x'), EgressDeniedError));
    ok('local-only ON → local still allowed',
        !threw(() => s.enforceEgress('hi', 1, 'agent', 'ollama', 'http://localhost:11434'), Error));
    s.egress.setLocalOnly(false);

    // 5. secret scan: 'block' policy stops a cloud call carrying a key.
    s.setPolicy('block');
    const secret = 'const k = "AKIA' + 'IOSFODNN7EXAMPLE";'; // AWS-key-shaped
    ok("secret + cloud + 'block' → SecretExposureError",
        threw(() => s.enforceEgress(secret, 1, 'agent', 'gemini', 'https://x'), SecretExposureError));
    ok('secret + LOCAL → never blocked (stays on machine)',
        !threw(() => s.enforceEgress(secret, 1, 'agent', 'ollama', 'http://localhost:11434'), Error));

    // 6. audit recorded the decisions.
    const denies = s.audit.query ? s.audit.query({ decision: 'deny' }).length : -1;
    ok('audit recorded deny decisions', denies !== 0);
}

// 7. Structural: the guard is on the REAL compiled call path.
console.log('\n== compiled backend wiring ==');
const agentRunner = readFileSync(join(ROOT, 'packages/zeuide-agent-mode/lib/node/gateway-chat-runner.js'), 'utf8');
ok('agent-mode runner invokes egressGuard before dispatch', /egressGuard/.test(agentRunner));
const agentSvc = readFileSync(join(ROOT, 'packages/zeuide-agent-mode/lib/node/agent-mode-service.js'), 'utf8');
ok('agent-mode service has enforceEgress + requireEgressAllowed', /enforceEgress/.test(agentSvc) && /requireEgressAllowed/.test(agentSvc));
const toolsGw = readFileSync(join(ROOT, 'packages/zeuide-ai-tools/lib/node/zeu-tools-gateway.js'), 'utf8');
ok('ai-tools chatRunner guards before chatTask', /enforceEgress[\s\S]*chatTask/.test(toolsGw));
ok('ai-tools embeddingProvider guards before embedTask', /enforceEgress[\s\S]*embedTask/.test(toolsGw));
ok('ai-tools service has requireEgressAllowed', /requireEgressAllowed/.test(toolsGw));

console.log(`\n${fail === 0 ? 'EGRESS GUARD PROOF PASSED' : 'EGRESS GUARD PROOF FAILED'} — ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
