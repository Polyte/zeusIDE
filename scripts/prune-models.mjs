/**
 * Remove non-working endpoints/models from ZeuIDE's shared availability registry.
 *
 * - Marks every key-gated cloud provider with no backend key as unavailable.
 * - Pings every local Ollama model with the SAME minimal chat request the Model
 *   Manager Ping button uses, and records failures. Success clears a failure.
 *
 * The IDE reads ~/.zeuide/availability.json on startup, so hidden entries stay
 * hidden across restarts. "Reset hidden" in Model Manager clears the file.
 *
 * Usage: node scripts/prune-models.mjs
 */
import { collect, createOllama, DEFAULT_BASES } from '../packages/zeuide-ai-gateway/dist/index.js';
import {
  getSharedSecurity,
  getModelAvailability,
  hasProviderKey,
} from '../packages/zeuide-security/dist/index.js';
import { enableSharedSecurityPersistence } from '../packages/zeuide-security/dist/node/index.js';

enableSharedSecurityPersistence();

const security = getSharedSecurity();
const availability = getModelAvailability();

const CLOUD_PROVIDERS = ['gemini', 'groq', 'openrouter', 'venice', 'opencode', 'nvidia'];
const PING_MESSAGES = [
  { role: 'system', content: 'You are a connectivity probe. Reply with exactly PONG and nothing else.' },
  { role: 'user', content: 'ping' },
];

async function pingModel(provider, modelId) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    security.enforceEgress({
      providerId: 'ollama',
      baseUrl: DEFAULT_BASES.ollama,
      outbound: PING_MESSAGES.map(m => m.content).join('\n'),
      task: 'chat',
      messageCount: PING_MESSAGES.length,
      actor: 'prune-models-script',
    });
    const reply = await collect(provider.chat({
      model: modelId,
      messages: PING_MESSAGES,
      temperature: 0,
      maxTokens: 64,
    }, { signal: controller.signal }));
    const ok = reply.text.trim().length > 0;
    availability.markModel({
      providerId: 'ollama',
      modelId,
      ok,
      ...(ok ? {} : { reason: 'empty response' }),
    });
    return ok;
  } catch (err) {
    availability.markModel({
      providerId: 'ollama',
      modelId,
      ok: false,
      reason: err instanceof Error ? err.message : String(err),
    });
    return false;
  } finally {
    clearTimeout(timer);
  }
}

console.log('--- cloud endpoints without a key (hidden) ---');
for (const id of CLOUD_PROVIDERS) {
  if (hasProviderKey(id, process.env)) {
    console.log(`  ${id}: key found, leaving as-is`);
    continue;
  }
  availability.markProvider({ providerId: id, ok: false, reason: 'no API key configured' });
  console.log(`  ${id}: no key -> hidden`);
}

console.log('\n--- local Ollama models (real chat ping) ---');
const ollama = createOllama({ baseURL: DEFAULT_BASES.ollama });
let models = [];
try {
  models = await ollama.listModels();
} catch (err) {
  console.log(`  could not list models: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}

let working = 0;
for (const m of models) {
  const ok = await pingModel(ollama, m.id);
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} ${m.id}`);
  if (ok) working++;
}

console.log(`\n${working}/${models.length} local model(s) working; hidden failures saved to ~/.zeuide/availability.json`);
process.exit(0);
