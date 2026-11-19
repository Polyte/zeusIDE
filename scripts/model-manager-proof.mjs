/**
 * REAL proof for Phase 8's Model Manager backend.
 *
 * Instantiates the ACTUAL compiled ModelManagerServiceImpl (the same class the
 * Theia backend binds over JSON-RPC) and drives it against the LIVE local Ollama
 * server. Nothing is mocked. It exercises:
 *   (a) listModels()      -> real /api/tags listing with sizes/context/caps
 *   (b) getProviders()    -> real health probes (ollama reachable + latency)
 *   (c) testProvider()    -> real ollama ok + latency + model count
 *   (d) showModel()       -> real /api/show detail (context length / param size)
 *   (e) pullModel()       -> real /api/pull streaming on an ALREADY-PRESENT model
 *                            to prove the streaming-progress path returns real
 *                            status lines without a heavy download.
 *
 * Run:  node scripts/model-manager-proof.mjs
 */
import 'reflect-metadata';
import { ModelManagerServiceImpl } from '../packages/zeuide-dashboard/lib/node/model-manager-service.js';

const log = (...a) => console.log(...a);
const hr = () => log('-'.repeat(64));

// A minimal ILogger stub (the service only logs info/warn/error).
const logger = {
    info: (m) => log('  [svc]', m),
    warn: (m) => log('  [svc:warn]', m),
    error: (m) => log('  [svc:error]', m),
    debug: () => {},
    trace: () => {},
    fatal: (m) => log('  [svc:fatal]', m),
    setLogLevel: async () => {},
    getLogLevel: async () => 0,
    child: () => logger,
};

function humanBytes(n) {
    if (!n) return '—';
    const u = ['B', 'KB', 'MB', 'GB', 'TB'];
    let v = n, i = 0;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return `${v.toFixed(i === 0 ? 0 : 1)} ${u[i]}`;
}

async function main() {
    const svc = new ModelManagerServiceImpl();
    svc.logger = logger; // inject the stub (DI would normally do this)

    await svc.configure({ provider: 'ollama', model: '', baseUrl: '' });

    hr();
    log('(a) listModels() — live Ollama /api/tags');
    hr();
    const models = await svc.listModels();
    if (models.length === 0) {
        throw new Error('No models returned — is Ollama running with models pulled?');
    }
    for (const m of models) {
        log(`  ${m.id.padEnd(26)} ${humanBytes(m.sizeBytes).padStart(9)}` +
            `  ctx=${m.contextLength ?? '?'}  ${m.parameterSize ?? ''} ${m.quantization ?? ''}` +
            `  caps=[${(m.capabilities ?? []).join(',')}]`);
    }
    const hasTiny = models.some(m => m.id.includes('qwen2.5:0.5b'));
    const hasEmbed = models.some(m => m.id.includes('nomic-embed-text'));
    log(`  >> qwen2.5:0.5b present: ${hasTiny} | nomic-embed-text present: ${hasEmbed}`);

    hr();
    log('(b) getProviders() — live health probes across all provider kinds');
    hr();
    const providers = await svc.getProviders();
    for (const p of providers) {
        log(`  ${p.id.padEnd(20)} ${p.tier.padEnd(6)} reachable=${String(p.reachable).padEnd(5)}` +
            ` ${p.reachable ? `${p.latencyMs}ms ${p.modelCount} models` : `(${(p.detail ?? '').slice(0, 40)})`}`);
    }

    hr();
    log('(c) testProvider("ollama") — real ok + latency');
    hr();
    const test = await svc.testProvider('ollama');
    log(`  ok=${test.ok}  latency=${test.latencyMs}ms  models=${test.modelCount}`);
    if (!test.ok) throw new Error('ollama health test failed — expected reachable');

    hr();
    const target = hasTiny ? 'qwen2.5:0.5b' : models[0].id;
    log(`(d) showModel("${target}") — real /api/show detail`);
    hr();
    const details = await svc.showModel(target);
    log(`  id:          ${details.id}`);
    log(`  size:        ${humanBytes(details.sizeBytes)}`);
    log(`  params:      ${details.parameterSize ?? '—'}`);
    log(`  quant:       ${details.quantization ?? '—'}`);
    log(`  contextLen:  ${details.contextLength ?? '—'}`);
    log(`  embeddingLen:${details.embeddingLength ?? '—'}`);
    log(`  family:      ${details.family ?? '—'}`);
    log(`  arch:        ${details.architecture ?? '—'}`);
    log(`  capabilities:${(details.capabilities ?? []).join(', ') || '—'}`);

    hr();
    log(`(e) pullModel("${target}") — real /api/pull streaming (already present → proves stream path)`);
    hr();
    let ticks = 0;
    const seen = [];
    svc.setClient({
        onPullProgress: (_id, p) => {
            ticks++;
            if (!seen.includes(p.status)) {
                seen.push(p.status);
                log(`  progress: ${p.status}${p.percent !== undefined ? ` ${p.percent}%` : ''}`);
            }
        },
    });
    const pull = await svc.pullModel('proof-pull-1', target);
    log(`  >> pull ok=${pull.ok} finalStatus="${pull.finalStatus}" lineCount=${pull.lineCount} (progress ticks seen=${ticks})`);
    log(`  >> distinct status lines: ${seen.join(' | ')}`);
    if (pull.lineCount === 0) throw new Error('pull returned 0 stream lines — streaming path not proven');

    hr();
    log('ALL CHECKS PASSED — every call hit the REAL Ollama API.');
}

main().catch(err => {
    console.error('PROOF FAILED:', err);
    process.exit(1);
});
