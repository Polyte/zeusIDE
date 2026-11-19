/**
 * Phase 9 — REAL end-to-end security + privacy smoke test (headless).
 *
 * Three stages, each asserted; any failure exits non-zero.
 *
 *  STAGE 1 — Browser app serves.
 *    Builds (if needed) + starts the Theia browser backend, asserts it answers
 *    HTTP 200 with `<title>ZeuIDE</title>`, then shuts it down cleanly.
 *
 *  STAGE 2 — LOCAL Ollama chat streams real text.
 *    Drives the SAME wiring the ai-chat backend uses — the real
 *    `@zeuide/ai-gateway` Gateway over a local Ollama provider, gated by the real
 *    `@zeuide/security` EgressPolicy — and asserts real streamed tokens come back
 *    for a local model (qwen2.5:0.5b). Local egress is allowed with no consent.
 *
 *  STAGE 3 — CLOUD call blocked, then allowed by consent.
 *    Same EgressPolicy + a REAL Gemini provider, but pointed at a LOCAL mock
 *    "cloud" HTTP server (no paid endpoint is ever touched). With no consent the
 *    fail-closed gate throws BEFORE any socket opens (mock server sees 0 hits).
 *    After `consent.grant('gemini')` the gate passes, the provider POSTs to the
 *    mock endpoint, and real streamed text comes back (mock server sees 1 hit).
 *
 * Why this mirrors the wired service rather than importing it: the compiled
 * `zeuide-ai-chat/lib` uses extensionless ESM relative imports that bare Node
 * cannot resolve (same reason scripts/agent-run-proof.mjs inlines its ports).
 * The guard logic here is a line-for-line mirror of
 * `packages/zeuide-ai-chat/src/node/zeu-ai-service.ts#enforceEgress`; that the
 * REAL service is wired is proven separately by the build + the security-split
 * grep (the enforcement symbols live only in the backend, never the frontend).
 */
import { spawn } from 'node:child_process';
import * as http from 'node:http';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  Gateway,
  collect,
  createOllama,
  createGemini,
  DEFAULT_BASES,
} from '@zeuide/ai-gateway';
import {
  EgressPolicy,
  InMemoryConsentStore,
  AuditLog,
  SecretScanner,
  isLocalProvider,
  EgressDeniedError,
} from '@zeuide/security';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3000;
const OLLAMA_MODEL = 'qwen2.5:0.5b';

let failures = 0;
function ok(msg) { console.log(`  ✓ ${msg}`); }
function fail(msg) { console.log(`  ✗ ${msg}`); failures++; }
function assert(cond, msg) { cond ? ok(msg) : fail(msg); }
function section(t) { console.log(`\n=== ${t} ===`); }

const sleep = ms => new Promise(r => setTimeout(r, ms));

/**
 * Mirror of ZeuAIServiceImpl#enforceEgress (fail-closed). Returns nothing;
 * THROWS EgressDeniedError for a denied cloud target. Local passes freely.
 */
function enforceEgress(policy, scanner, providerId, baseUrl, messages, task, scanPolicy = 'warn') {
  const isLocal = isLocalProvider(providerId, baseUrl);
  const outbound = messages.map(m => m.content).join('\n');
  // 1) fail-closed egress gate (throws before any I/O for cloud + no consent)
  policy.requireEgressAllowed(providerId, isLocal, {
    task,
    messageCount: messages.length,
    byteLength: Buffer.byteLength(outbound, 'utf8'),
  });
  // 2) secret scan (local: audit only; cloud: block/warn per policy)
  if (scanPolicy === 'off') return;
  const findings = scanner.scan(outbound);
  if (findings.length && !isLocal && scanPolicy === 'block') {
    const e = new Error(`outbound payload contains ${findings.length} secret(s)`);
    e.name = 'SecretExposureError';
    throw e;
  }
}

// ---------------------------------------------------------------------------
// STAGE 1 — serve
// ---------------------------------------------------------------------------
async function stageServe() {
  section('STAGE 1 — browser app serves (HTTP 200 + title ZeuIDE)');

  const genIndex = path.join(REPO, 'zeuide-app/browser-app/src-gen/frontend/index.js');
  if (!fs.existsSync(genIndex)) {
    console.log('  (building browser app — src-gen missing)');
    await run('yarn', ['--cwd', 'zeuide-app/browser-app', 'build'], REPO, 600_000);
  } else {
    ok('browser app already built (src-gen present)');
  }

  const child = spawn('yarn', ['--cwd', 'zeuide-app/browser-app', 'start'], {
    cwd: REPO,
    detached: true,
    env: { ...process.env },
  });

  let serverLog = '';
  const listening = new Promise((resolve, reject) => {
    const to = setTimeout(() => reject(new Error('timeout waiting for "listening" line')), 120_000);
    const onData = d => {
      serverLog += d.toString();
      if (/listening on http:\/\/127\.0\.0\.1:3000/i.test(serverLog)) {
        clearTimeout(to);
        resolve();
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', c => { clearTimeout(to); reject(new Error(`server exited early (code ${c})`)); });
  });

  try {
    await listening;
    ok('backend reported: Theia app listening on http://127.0.0.1:3000');
    await sleep(800);

    const res = await fetch(`http://127.0.0.1:${PORT}/`);
    assert(res.status === 200, `GET / -> HTTP ${res.status} (expected 200)`);
    const html = await res.text();
    const m = html.match(/<title>([^<]*)<\/title>/i);
    assert(m && m[1] === 'ZeuIDE', `served <title> = ${m ? m[1] : '(none)'} (expected ZeuIDE)`);
  } catch (err) {
    fail(`serve stage error: ${err.message}`);
  } finally {
    // Kill the whole process group so no theia/node orphan keeps the port.
    try { process.kill(-child.pid, 'SIGTERM'); } catch { /* */ }
    await sleep(1000);
    try { process.kill(-child.pid, 'SIGKILL'); } catch { /* */ }
    // Poll for the port to close (socket teardown is not instantaneous).
    let closed = false;
    for (let i = 0; i < 20 && !closed; i++) {
      await sleep(500);
      try { await fetch(`http://127.0.0.1:${PORT}/`, { signal: AbortSignal.timeout(1000) }); }
      catch { closed = true; }
    }
    assert(closed, 'server shut down cleanly (port closed)');
  }
}

// ---------------------------------------------------------------------------
// STAGE 2 — local Ollama chat streams real text (egress ALLOWS local)
// ---------------------------------------------------------------------------
async function stageLocalChat() {
  section('STAGE 2 — LOCAL Ollama chat streams real text (egress allows local)');

  const consent = new InMemoryConsentStore();
  const audit = new AuditLog();
  const policy = new EgressPolicy({ consent, audit });
  const scanner = new SecretScanner();

  const baseUrl = DEFAULT_BASES.ollama;
  const provider = createOllama({ baseURL: baseUrl });

  // Health gate: if Ollama is unreachable, report honestly (not a security fail).
  const health = await provider.health().catch(e => ({ ok: false, detail: String(e) }));
  if (!health.ok) {
    fail(`Ollama not reachable at ${baseUrl} (${health.detail ?? 'no detail'}) — cannot prove local stream`);
    return;
  }
  ok(`Ollama healthy at ${baseUrl} (${health.models ?? '?'} models)`);

  const gateway = new Gateway({
    providers: [provider],
    tasks: { chat: { provider: provider.id, model: OLLAMA_MODEL } },
    defaultTimeoutMs: 120_000,
  });

  const messages = [{ role: 'user', content: 'Reply with exactly: ZEUIDE_LOCAL_OK' }];

  // The wired guard: local must pass with NO consent.
  let blocked = false;
  try { enforceEgress(policy, scanner, provider.id, baseUrl, messages, 'chat'); }
  catch { blocked = true; }
  assert(!blocked, 'egress gate ALLOWED local provider with no consent');

  let text = '';
  const ac = new AbortController();
  try {
    const stream = gateway.chatTask('chat', { model: OLLAMA_MODEL, messages, maxTokens: 32 }, { signal: ac.signal });
    for await (const chunk of stream) {
      if (chunk.delta) text += chunk.delta;
    }
  } catch (e) {
    fail(`local chat failed: ${e.message}`);
    return;
  }
  assert(text.trim().length > 0, `local model streamed real text (${text.trim().length} chars): "${text.trim().slice(0, 60)}"`);
}

// ---------------------------------------------------------------------------
// STAGE 3 — cloud blocked, then allowed by consent (mock cloud server)
// ---------------------------------------------------------------------------
async function stageCloudGate() {
  section('STAGE 3 — CLOUD call blocked-then-consented (real gate, mock cloud server)');

  // A local server speaking the Gemini streamGenerateContent SSE shape. It
  // records every hit so we can PROVE no socket opened while blocked.
  let hits = 0;
  const server = http.createServer((req, res) => {
    hits++;
    if (/streamGenerateContent/.test(req.url)) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const ev = o => res.write(`data: ${JSON.stringify(o)}\n\n`);
      ev({ candidates: [{ content: { parts: [{ text: 'ZEUIDE_CLOUD' }] } }] });
      ev({ candidates: [{ content: { parts: [{ text: '_OK' }] }, finishReason: 'STOP' }], usageMetadata: { totalTokenCount: 3 } });
      res.end();
    } else {
      // listModels / health probe
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ models: [{ name: 'models/gemini-test' }] }));
    }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}/v1beta`;
  ok(`mock cloud endpoint up at ${baseUrl}`);

  const consent = new InMemoryConsentStore();
  const audit = new AuditLog();
  const policy = new EgressPolicy({ consent, audit });
  const scanner = new SecretScanner();

  const provider = createGemini({ apiKey: async () => 'test-key', baseURL: baseUrl });
  const gateway = new Gateway({
    providers: [provider],
    tasks: { chat: { provider: provider.id, model: 'gemini-test' } },
    defaultTimeoutMs: 30_000,
  });
  const messages = [{ role: 'user', content: 'hello cloud' }];

  // (a) classification
  assert(isLocalProvider('gemini', baseUrl) === false, 'gemini classified as CLOUD');

  // (b) BLOCKED before any network call
  const hitsBefore = hits;
  let deniedErr = null;
  try {
    enforceEgress(policy, scanner, provider.id, baseUrl, messages, 'chat');
    await collect(gateway.chatTask('chat', { model: 'gemini-test', messages }));
  } catch (e) {
    deniedErr = e;
  }
  assert(deniedErr instanceof EgressDeniedError, `cloud BLOCKED with no consent (threw ${deniedErr?.name})`);
  assert(hits === hitsBefore, `no socket opened while blocked (mock hits unchanged: ${hits})`);

  // (c) grant consent -> ALLOWED -> real streamed text from the mock cloud
  consent.grant('gemini');
  ok('user granted cloud egress consent for "gemini"');
  let text = '';
  let allowedErr = null;
  try {
    enforceEgress(policy, scanner, provider.id, baseUrl, messages, 'chat');
    const result = await collect(gateway.chatTask('chat', { model: 'gemini-test', messages }));
    text = result.text;
  } catch (e) {
    allowedErr = e;
  }
  assert(allowedErr === null, `cloud ALLOWED after consent (no gate error)`);
  assert(hits > hitsBefore, `socket opened to (mock) cloud after consent (mock hits: ${hits})`);
  assert(text.includes('ZEUIDE_CLOUD_OK'), `real streamed text returned after consent: "${text}"`);

  // (d) audit recorded both decisions
  const checks = audit.query({ action: 'egress.check' });
  const denies = checks.filter(c => c.decision === 'deny').length;
  const allows = checks.filter(c => c.decision === 'allow').length;
  assert(denies >= 1 && allows >= 1, `audit recorded egress decisions (deny=${denies}, allow=${allows})`);

  await new Promise(r => server.close(r));
}

function run(cmd, args, cwd, timeout) {
  return new Promise((resolve, reject) => {
    const c = spawn(cmd, args, { cwd, env: process.env });
    let out = '';
    const to = setTimeout(() => { c.kill('SIGKILL'); reject(new Error('build timeout')); }, timeout);
    c.stdout.on('data', d => { out += d; });
    c.stderr.on('data', d => { out += d; });
    c.on('exit', code => { clearTimeout(to); code === 0 ? resolve(out) : reject(new Error(`build exited ${code}`)); });
  });
}

async function main() {
  console.log('ZeuIDE Phase 9 — security + privacy e2e smoke test');
  await stageServe();
  await stageLocalChat();
  await stageCloudGate();

  section('RESULT');
  if (failures === 0) {
    console.log('  ALL CHECKS PASSED ✓');
    process.exit(0);
  } else {
    console.log(`  ${failures} CHECK(S) FAILED ✗`);
    process.exit(1);
  }
}

main().catch(err => { console.error('e2e fatal:', err); process.exit(1); });
