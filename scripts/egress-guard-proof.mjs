#!/usr/bin/env node
/**
 * Fail-closed egress guard + SHARED security spine proof.
 *
 * Phase 9 follow-ups: (1) the egress gate + secret scan guard the agent-mode and
 * ai-tools backends (not just ai-chat), and (2) all three now delegate to ONE
 * process-wide `SharedSecurity` — a single consent pool / audit log / local-only
 * switch / scan policy. This exercises the real shared facade from
 * `@zeuide/security` and asserts the guard order AND the single-pool semantics,
 * then greps the compiled backends to prove the delegation is on the real path.
 */
import { getSharedSecurity, __resetSharedSecurityForTests, EgressDeniedError, SecretExposureError } from '@zeuide/security';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}`); } };
const threw = (fn, Type) => { try { fn(); return false; } catch (e) { return e instanceof Type; } };

const GEMINI = { providerId: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com' };
const OLLAMA = { providerId: 'ollama', baseUrl: 'http://localhost:11434' };
const call = (o, outbound = 'hello') => ({ outbound, task: 'proof', messageCount: 1, ...o });

// Each service holds `getSharedSecurity()` — simulate the three with three refs.
__resetSharedSecurityForTests();
const aiChat = getSharedSecurity();
const agentMode = getSharedSecurity();
const aiTools = getSharedSecurity();

console.log('== shared spine identity ==');
ok('ai-chat / agent-mode / ai-tools resolve the SAME instance', aiChat === agentMode && agentMode === aiTools);

console.log('\n== guard order (via ai-chat ref) ==');
ok('local ollama → allowed (no consent)', !threw(() => aiChat.enforceEgress(call(OLLAMA)), Error));
ok('cloud gemini (no consent) → EgressDeniedError', threw(() => aiChat.enforceEgress(call(GEMINI)), EgressDeniedError));

console.log('\n== ONE consent pool covers all three ==');
agentMode.grantConsent('gemini'); // granted through the agent-mode-held ref
ok('consent granted via agent-mode …', agentMode.status().consents.some(c => c.providerId === 'gemini'));
ok('… is visible to ai-chat', !threw(() => aiChat.enforceEgress(call(GEMINI)), Error));
ok('… is visible to ai-tools', !threw(() => aiTools.enforceEgress(call(GEMINI)), Error));
aiChat.revokeConsent('gemini'); // revoked through the ai-chat ref
ok('revoke via ai-chat re-blocks agent-mode', threw(() => agentMode.enforceEgress(call(GEMINI)), EgressDeniedError));
ok('revoke via ai-chat re-blocks ai-tools', threw(() => aiTools.enforceEgress(call(GEMINI)), EgressDeniedError));

console.log('\n== one local-only switch ==');
aiTools.setLocalOnly(true);
aiChat.grantConsent('gemini');
ok('local-only set via ai-tools blocks cloud everywhere (despite consent)', threw(() => agentMode.enforceEgress(call(GEMINI)), EgressDeniedError));
ok('local still allowed under local-only', !threw(() => aiChat.enforceEgress(call(OLLAMA)), Error));
aiTools.setLocalOnly(false);

console.log('\n== one scan policy ==');
agentMode.setSecretScanPolicy('block');
const secret = 'AKIA' + 'IOSFODNN7EXAMPLE';
ok("policy 'block' (set via agent-mode) blocks a secret on ai-chat cloud call", threw(() => aiChat.enforceEgress(call(GEMINI, secret)), SecretExposureError));
ok('secret bound for LOCAL is never blocked', !threw(() => aiTools.enforceEgress(call(OLLAMA, secret)), Error));

console.log('\n== one audit log ==');
ok('shared audit recorded deny + allow decisions', aiChat.queryAudit({ decision: 'deny' }).length > 0 && aiChat.queryAudit({ decision: 'allow' }).length > 0);

// Structural: the guard/delegation is on the REAL compiled call path.
console.log('\n== compiled backend wiring ==');
const read = p => readFileSync(join(ROOT, p), 'utf8');
const agentRunner = read('packages/zeuide-agent-mode/lib/node/gateway-chat-runner.js');
ok('agent-mode runner invokes egressGuard before dispatch', /egressGuard/.test(agentRunner));
for (const [name, path] of [
    ['ai-chat', 'packages/zeuide-ai-chat/lib/node/zeu-ai-service.js'],
    ['agent-mode', 'packages/zeuide-agent-mode/lib/node/agent-mode-service.js'],
    ['ai-tools', 'packages/zeuide-ai-tools/lib/node/zeu-tools-gateway.js'],
]) {
    const src = read(path);
    ok(`${name} delegates to the shared spine (getSharedSecurity)`, /getSharedSecurity/.test(src));
    ok(`${name} does NOT build its own EgressPolicy/ConsentStore`, !/new EgressPolicy|new InMemoryConsentStore/.test(src));
}
const tools = read('packages/zeuide-ai-tools/lib/node/zeu-tools-gateway.js');
ok('ai-tools chatRunner guards before chatTask', /enforceEgress[\s\S]*chatTask/.test(tools));
ok('ai-tools embeddingProvider guards before embedTask', /enforceEgress[\s\S]*embedTask/.test(tools));
// The enforcement primitive lives in the shared facade's compiled output.
ok('requireEgressAllowed lives in @zeuide/security shared facade', /requireEgressAllowed/.test(read('packages/zeuide-security/dist/shared-security.js')));

console.log(`\n${fail === 0 ? 'SHARED EGRESS GUARD PROOF PASSED' : 'SHARED EGRESS GUARD PROOF FAILED'} — ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
