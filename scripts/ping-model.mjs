/**
 * Ping one model with a real chat request and print the request + reply.
 *
 * This is the CLI twin of the Model Manager's per-model "Ping" button: it uses
 * the compiled gateway adapters and the SAME shared egress gate the IDE uses.
 * Nothing is mocked. Use it to prove a model works before selecting it.
 *
 * Usage:
 *   node scripts/ping-model.mjs                              # local default
 *   node scripts/ping-model.mjs ollama/qwen3.5:9b unified
 *   node scripts/ping-model.mjs qwen2.5:0.5b ollama
 *   node scripts/ping-model.mjs opencode/big-pickle unified
 *   node scripts/ping-model.mjs nvidia/mistralai/mistral-large-latest unified
 *   node scripts/ping-model.mjs --list                       # show all models
 *   node scripts/ping-model.mjs --list ollama
 *
 * Cloud providers need consent (see ~/.zeuide/consent.json) and, for Venice,
 * a key in ZEUIDE_VENICE or the backend secret store.
 */
import {
  collect,
  createOllama,
  createOpenCode,
  createNvidia,
  createUnified,
  createVeniceFromEnv,
  DEFAULT_BASES,
} from '../packages/zeuide-ai-gateway/dist/index.js';
import { getSharedSecurity } from '../packages/zeuide-security/dist/index.js';
import { enableSharedSecurityPersistence } from '../packages/zeuide-security/dist/node/index.js';

// Load the same global consent grants the running IDE uses.
enableSharedSecurityPersistence();

const args = process.argv.slice(2);
const listOnly = args.includes('--list');
const positional = args.filter(a => a !== '--list');
const model = positional[0] || 'ollama/qwen2.5:0.5b';
const provider = positional[1] || 'unified';

const PING_MESSAGES = [
  { role: 'system', content: 'You are a connectivity probe. Reply with exactly PONG and nothing else.' },
  { role: 'user', content: 'ping' },
];

function buildProvider(id) {
  switch (id) {
    case 'unified': return createUnified();
    case 'opencode': return createOpenCode();
    case 'nvidia': return createNvidia();
    case 'venice': return createVeniceFromEnv();
    case 'ollama':
    default: return createOllama({ baseURL: DEFAULT_BASES.ollama });
  }
}

function baseUrlFor(id) {
  switch (id) {
    case 'opencode': return DEFAULT_BASES.opencode;
    case 'nvidia': return DEFAULT_BASES.nvidia;
    case 'venice': return DEFAULT_BASES.venice;
    // `unified` is classified as cloud by id even though this base is local.
    case 'unified':
    case 'ollama':
    default: return DEFAULT_BASES.ollama;
  }
}

const providerImpl = buildProvider(provider);

if (listOnly) {
  const models = await providerImpl.listModels();
  console.log(`\n${models.length} model(s) from ${provider}:\n`);
  for (const m of models) { console.log(`  ${m.id}`); }
  process.exit(models.length > 0 ? 0 : 1);
}

const request = {
  provider,
  model,
  messages: PING_MESSAGES,
  temperature: 0,
  maxTokens: 64,
};
console.log('\n--- ping request ---');
console.log(JSON.stringify(request, null, 2));
console.log('--------------------');

const started = Date.now();
let result;
try {
  // Same fail-closed gate as chat / agent / tools / the Model Manager Ping button.
  getSharedSecurity().enforceEgress({
    providerId: provider,
    baseUrl: baseUrlFor(provider),
    outbound: PING_MESSAGES.map(m => m.content).join('\n'),
    task: 'chat',
    messageCount: PING_MESSAGES.length,
    actor: 'ping-model-script',
  });
  const reply = await collect(providerImpl.chat({
    model,
    messages: PING_MESSAGES,
    temperature: 0,
    maxTokens: 64,
  }));
  const text = reply.text.trim();
  result = {
    ok: text.length > 0,
    text: text.slice(0, 400) || '(empty response)',
    latencyMs: Date.now() - started,
    model,
    provider,
  };
} catch (err) {
  result = {
    ok: false,
    text: err instanceof Error ? err.message : String(err),
    latencyMs: Date.now() - started,
    model,
    provider,
  };
}

console.log(`\nreply:   ${result.text}`);
console.log(`status:  ${result.ok ? 'OK' : 'FAILED'}`);
console.log(`model:   ${result.model} (${result.provider})`);
console.log(`latency: ${result.latencyMs}ms`);
process.exit(result.ok ? 0 : 1);
