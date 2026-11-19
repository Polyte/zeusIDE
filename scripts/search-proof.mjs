/**
 * REAL backend proof for Phase 5 (semantic search).
 *
 * Replicates the IndexService wiring EXACTLY as zeuide-ai-tools does it:
 *   - a Gateway over the real Ollama provider,
 *   - an EmbeddingProvider adapter over `gateway.embedTask` (the same adapter
 *     ZeuToolsGateway.embeddingProvider() builds),
 *   - the @zeuide/indexer Indexer + InProcessVectorStore + Retriever.
 *
 * It indexes a small temp workspace and runs a real semantic search. The
 * embedding path hits a REAL model (nomic-embed-text) — we print the real
 * vector dimension — so nothing here is mocked.
 *
 * Run: node scripts/search-proof.mjs
 */
import { Gateway, createOllama, DEFAULT_BASES } from '@zeuide/ai-gateway';
import { InProcessVectorStore, Indexer, Retriever } from '@zeuide/indexer';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const EMBED_MODEL = process.env.ZEU_EMBED_MODEL || 'nomic-embed-text';
const BASE = process.env.OLLAMA_HOST || DEFAULT_BASES.ollama;

const provider = createOllama({ baseURL: BASE });
const gateway = new Gateway({
    providers: [provider],
    tasks: { embeddings: { provider: provider.id, model: EMBED_MODEL } },
    defaultTimeoutMs: 120_000
});
// Same adapter as ZeuToolsGateway.embeddingProvider().
const embeddingProvider = {
    embed: (req, opts) => gateway.embedTask({ model: req.model || EMBED_MODEL, input: req.input }, opts)
};

// --- a small temp workspace (a few .ts files) ---
const ws = mkdtempSync(join(tmpdir(), 'zeuide-search-'));
writeFileSync(join(ws, 'auth.ts'),
    `import { sha256 } from './crypto';\n` +
    `// Verifies a user's credentials against the user store.\n` +
    `export function authenticate(username: string, password: string) {\n` +
    `  const hash = hashPassword(password);\n` +
    `  return db.users.find(u => u.name === username && u.passwordHash === hash);\n` +
    `}\n` +
    `export function hashPassword(pw: string): string { return sha256(pw); }\n`);
writeFileSync(join(ws, 'cart.ts'),
    `// Shopping cart with line items and a running total.\n` +
    `export class ShoppingCart {\n` +
    `  items: { price: number }[] = [];\n` +
    `  addItem(p: { price: number }) { this.items.push(p); }\n` +
    `  total() { return this.items.reduce((s, i) => s + i.price, 0); }\n` +
    `}\n`);
writeFileSync(join(ws, 'logger.ts'),
    `export type Level = 'info' | 'warn' | 'error';\n` +
    `export function log(level: Level, msg: string) { console.log(\`[\${level}] \${msg}\`); }\n`);

// --- probe the real embedding dimension ---
const probe = await gateway.embedTask({ model: EMBED_MODEL, input: 'zeuide index probe' });
const dimension = probe.embeddings[0].length;
console.log(`[proof] embed model = ${EMBED_MODEL}  REAL vector dimension = ${dimension}`);
console.log(`[proof] probe vector[0..3] = ${probe.embeddings[0].slice(0, 3).map(n => n.toFixed(4)).join(', ')} …`);

// --- index the workspace (same pipeline as IndexService) ---
const dbPath = join(ws, '.zeuide', 'index.db');
mkdirSync(join(ws, '.zeuide'), { recursive: true });
const { store } = await InProcessVectorStore.open(dbPath, EMBED_MODEL, dimension);
const indexer = new Indexer({ provider: embeddingProvider, store });
const result = await indexer.index({
    root: ws,
    batchSize: 16,
    onProgress: p => { if (p.phase === 'embed') process.stdout.write(`\r[proof] embedding ${p.chunksEmbedded}/${p.chunksTotal} chunks`); }
});
await store.persist();
console.log(`\n[proof] indexed ${result.filesIndexed} files, ${result.chunksEmbedded} chunks → ${dbPath}`);

// --- real semantic search ---
const retriever = new Retriever({ provider: embeddingProvider, store });
for (const query of ['where is user authentication handled?', 'compute the price of items in the basket']) {
    const hits = await retriever.search(query, 3);
    console.log(`\n[proof] search(${JSON.stringify(query)}) → ${hits.length} ranked hits:`);
    for (const h of hits) {
        const snippet = h.chunk.text.replace(/\s+/g, ' ').slice(0, 70);
        console.log(`   ${h.score.toFixed(4)}  ${h.chunk.filePath}:${h.chunk.startLine}-${h.chunk.endLine}  ${snippet}`);
    }
}
console.log('\n[proof] DONE — real embeddings, real vector store, real ranked results.');
