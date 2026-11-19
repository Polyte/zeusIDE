/**
 * REAL backend proof for Phase 7 (AI dev tools).
 *
 * Replicates the ToolsService wiring: a Gateway over the real Ollama provider
 * and a ChatRunner adapter over `gateway.chatTask` (the same adapter
 * ZeuToolsGateway.chatRunner() builds). It runs the tools-core Review tool (and
 * Explain) over a short snippet against qwen2.5:0.5b and prints the REAL parsed
 * result. Nothing here is mocked.
 *
 * Run: node scripts/tools-proof.mjs
 */
import { Gateway, createOllama, DEFAULT_BASES } from '@zeuide/ai-gateway';
import { runCodeReview, runDocumentation } from '@zeuide/tools-core';

const CHAT_MODEL = process.env.ZEU_CHAT_MODEL || 'qwen2.5:0.5b';
const BASE = process.env.OLLAMA_HOST || DEFAULT_BASES.ollama;

const provider = createOllama({ baseURL: BASE });
const gateway = new Gateway({
    providers: [provider],
    tasks: {
        review: { provider: provider.id, model: CHAT_MODEL },
        chat: { provider: provider.id, model: CHAT_MODEL }
    },
    defaultTimeoutMs: 120_000
});
// Same adapter as ZeuToolsGateway.chatRunner(task): pins the real chat model so
// the builder's advisory `model: 'default'` never reaches the provider.
const runner = task => ({
    run: (req, opts) => gateway.chatTask(task, { ...req, model: CHAT_MODEL }, opts)
});

const code =
    `function getUser(id) {\n` +
    `  const q = "SELECT * FROM users WHERE id = " + id;\n` +
    `  return db.query(q);\n` +
    `}\n`;

console.log(`[proof] chat model = ${CHAT_MODEL}`);
console.log(`[proof] running Review tool over a SQL-injection-prone snippet…\n`);

const review = await runCodeReview(runner('review'), { code, language: 'javascript' });
console.log(`[proof] review.parseError = ${review.parseError}`);
console.log(`[proof] review.findings = ${review.findings.length}`);
for (const f of review.findings) {
    console.log(`   [${f.severity}] ${f.category} @${f.line ?? '?'}: ${f.message}` +
        (f.suggestion ? `\n        ↳ ${f.suggestion}` : ''));
}
console.log(`\n[proof] --- raw model reply (first 500 chars) ---\n${review.raw.slice(0, 500)}`);

console.log(`\n[proof] running Explain (documentation/inline-comments) over the same snippet…\n`);
const docs = await runDocumentation(runner('chat'),
    { code, language: 'javascript', kind: 'inline-comments', audience: 'a developer who wants the code explained in plain prose' });
console.log(`[proof] explain output (first 500 chars):\n${(docs.markdown || docs.raw).slice(0, 500)}`);

console.log('\n[proof] DONE — real gateway ChatRunner, real model, real parsed result.');
