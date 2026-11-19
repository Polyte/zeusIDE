# ZeuIDE Technical Research

**Research date:** 2026-11-19
**Scope:** Technical foundation for ZeuIDE, an AI-native IDE built on Eclipse Theia. This document records verified findings only. Where a fact could not be confirmed from an authoritative source, it is marked as **UNVERIFIED** rather than guessed.

> Caveat on dated facts: Versions, free-tier quotas, API endpoints and registry policies change frequently. Every quota or version below is a **snapshot as of 2026-11-19** and must be re-checked against the primary source before being relied on in production.

---

## 1. Eclipse Theia version, Node/Yarn, native modules, Linux build packages

### 1.1 Is 1.58.x a sound pin for a new app in 2026?

**Short answer: No — 1.58.x is obsolete for a greenfield app. Pin to a current release instead.**

Verified facts (from the npm registry for `@theia/core` and the GitHub releases page):

| Fact | Value | Source |
|------|-------|--------|
| Theia 1.58.0 published | 2025-01-30 | npm registry `@theia/core` |
| **1.58.4 exists?** | **Yes** | npm registry (`1.58.0`–`1.58.5` all present) |
| Latest 1.58.x patch | **1.58.5**, published 2025-04-14 | npm registry |
| Current `latest` dist-tag | **1.77.0** (released 2025-11-05) | npm registry / GitHub releases |
| Release cadence | Roughly monthly | Theia release history |

So 1.58 is ~9 months and ~19 minor releases behind the current line (1.77.0). The original task framing ("confirm whether 1.58.x is a sound pin … check whether 1.58.4 exists") is answered: 1.58.4 **does** exist, and 1.58.5 is the final patch of that line — but pinning a **new** 2026 app to 1.58.x means starting ~19 releases behind, missing security fixes and VS Code API/extension-host updates. 

**Recommendation:** Pin to the latest stable minor at project start (1.77.x as of this writing, or whatever is `latest` when ZeuIDE scaffolds), and track Theia's monthly releases. Theia does not maintain long-term support branches for old minors, so staying close to `latest` is the supported path.

- npm: https://www.npmjs.com/package/@theia/core
- GitHub releases: https://github.com/eclipse-theia/theia/releases
- 1.58 release notes: https://eclipsesource.com/blogs/2025/02/06/eclipse-theia-1-58-release-news-and-noteworthy/
- Theia releases page: https://theia-ide.org/releases/

### 1.2 Node version Theia officially supports

Per the **current** official build doc (`Developing.md`, next/1.77 line):
- **Node.js 24 recommended; Node 26 also supported.** For VS Code extension support, use a version compatible with the Electron version VS Code ships.
- Note: this is the requirement for the *current* Theia line. If you were (against the advice above) to build 1.58.x from early 2025, it predates the Node 24 requirement and expected Node 20. Another reason to use a current Theia: the toolchain requirements track the release.

Source: https://eclipse-theia.github.io/theia/docs/next/documents/Developing.html

### 1.3 Yarn 1 vs Yarn 2+ — **this is now moot: Theia uses npm**

- **Theia switched its own build from Yarn to npm in version 1.58.0** (PR #14481). The official current `Developing.md` uses `npm install` / `npm run` exclusively and does not mention Yarn.
- Historical context: Theia *before* 1.58 required **Yarn 1.x (>= 1.7.0 and < 2.x)** and did **not** support Yarn 2+ (Berry). That constraint is why older guides insist on "Yarn 1 classic."
- **Implication for ZeuIDE:** since you should target a current Theia (>= 1.58), use **npm**. Do not adopt the old Yarn 1 requirement.

Sources: https://eclipse-theia.github.io/theia/docs/next/documents/Developing.html ; PR reference https://github.com/eclipse-theia/theia/pull/14481 (switch to npm, landed in 1.58.0)

### 1.4 Native-module pitfalls

Theia pulls in several native (C/C++) node modules that must compile against your Node ABI and be **rebuilt for Electron** (`theia rebuild` / `@theia/cli`) when building the Electron target:

| Module | Purpose | Linux build dependency | Notes |
|--------|---------|------------------------|-------|
| `node-pty` | Terminal / pseudo-terminal | build toolchain (`build-essential`, `python3`) | Needs rebuild per Electron version; a frequent source of install failures if the compiler/Python/Node combo is wrong. |
| `native-keymap` | Keyboard layout mapping | `libx11-dev`, `libxkbfile-dev` | Confirmed in official docs. |
| `nsfw` | Native filesystem watcher | build toolchain | Used by the file watcher backend; compiles from source. |
| `keytar` / `libsecret` | OS credential storage | `libsecret-1-dev` (runtime: `libsecret-1-0`, and a Secret Service provider such as `gnome-keyring`) | `keytar` is deprecated/archived upstream; newer Theia uses alternatives, but `libsecret` is still the Linux secret backend. Without a running keyring/Secret Service, secret storage fails at runtime even if the build succeeds. |

General native-module gotchas:
- All native modules must be **rebuilt for Electron** (ABI differs from plain Node). Theia's CLI provides `theia rebuild`.
- Python 3 is required (node-gyp). A C/C++ toolchain (gcc/g++, make) and `pkg-config` are required. The Electron build example calls for **GCC 13+ or Clang**.

Source: https://eclipse-theia.github.io/theia/docs/next/documents/Developing.html

### 1.5 apt packages for a full Theia build on Debian / Parrot Linux

Parrot OS is Debian-based, so apt names match Debian/Ubuntu. Minimum set confirmed from official docs plus the native-module table above:

```
build-essential        # gcc, g++, make — compiler toolchain (node-gyp, node-pty, nsfw)
python3                # node-gyp
pkg-config             # native builds
git                    # >= 2.11.0 for the Git extension
libx11-dev             # native-keymap
libxkbfile-dev         # native-keymap
libsecret-1-dev        # keytar / libsecret credential storage (build)
```

Runtime extras often needed on a desktop Linux box: `libsecret-1-0` and a Secret Service provider (e.g. `gnome-keyring`), plus the usual Electron runtime libs (`libgtk-3-0`, `libnss3`, `libasound2`, `libgbm1`, `libxss1`) for the Electron shell. Node.js itself (v24 recommended) is best installed via nodesource or nvm rather than Parrot's apt (which may lag).

Source: https://eclipse-theia.github.io/theia/docs/next/documents/Developing.html

---

## 2. Open VSX vs Microsoft Marketplace

### 2.1 Why Theia/VSCodium cannot use Microsoft's Marketplace (the licensing reason)

- Microsoft's Visual Studio Marketplace **Terms of Use restrict use of the Marketplace and its extensions (including the VSIX downloads) to Microsoft's own products** — i.e. Visual Studio and official VS Code builds. Using the Marketplace from a non-Microsoft product (Theia, VSCodium, Cursor, etc.) is a terms violation. This is a **legal/ToS restriction, not a technical one**; Microsoft has blocked non-MS clients in the past.
- Consequence: Theia, VSCodium, Gitpod, Eclipse Che and similar tools use the **Open VSX Registry** (open-vsx.org), an Eclipse Foundation–hosted, vendor-neutral open registry, as their default extension source.

Sources:
- Open VSX FAQ: https://eclipse.org/legal/open-vsx-registry-faq
- Eclipse newsletter (Open VSX background): https://www.eclipse.org/community/eclipse_newsletter/2020/march/1.php
- Eclipse blog (sovereignty/background): https://blogs.eclipse.org/post/thomas-froment/open-vsx-and-software-sovereignty-era-ai-driven-developer-tools

### 2.2 Pointing a Theia app at Open VSX

- The `@theia/vsx-registry` package connects to **https://open-vsx.org** by default.
- To use a different / self-hosted registry, set the environment variable **`VSX_REGISTRY_URL`** (used by the Theia backend).
- For multiple/routed registries, the backend accepts a CLI flag **`--ovsx-router-config=<path>`** pointing at a JSON `OVSXRouterConfig` file (`@theia/ovsx-client`).
- Related ecosystem knobs for reference: Eclipse Che/Dev Spaces uses an `openVSXURL` custom-resource field; VSCodium uses the `VSCODE_GALLERY_*` / product.json settings — those are **not** the Theia mechanism, so don't copy them into a Theia config.
- **UNVERIFIED:** a `vsxRegistryUrl` key in the Theia application `package.json`. The confirmed Theia mechanisms are the `VSX_REGISTRY_URL` env var and the `--ovsx-router-config` flag. Verify the exact current knob in `@theia/vsx-registry` / `@theia/ovsx-client` docs before wiring it.

Sources:
- `@theia/vsx-registry`: https://www.npmjs.com/package/@theia/vsx-registry
- Che config (for contrast): https://eclipse.dev/che/docs/next/administration-guide/configuring-the-open-vsx-registry-url/

### 2.3 What's missing on Open VSX vs Microsoft Marketplace, and compliant alternatives

**The gap is real but mostly concentrated in Microsoft's own proprietary extensions.** Open VSX had ~2,800+ extensions (2023 figure) vs ~48,000+ on the MS Marketplace; the popular community tools are generally present, but Microsoft's first-party closed-source extensions are **licensed for Microsoft products only** and therefore are not (and legally cannot be) redistributed on Open VSX.

**Also note (2026 policy change):** Open VSX introduced **usage tiers in January 2026** — it is no longer unconditionally free for very high-volume consumers; organizations generating more than ~75 requests/second need a subscription. Normal IDE end-user traffic is unaffected, but a bundled IDE that proxies many users should be aware. (Source: The Register, 2026-03-03: https://www.theregister.com/2026/03/03/open_vsx_aws/)

Per-language status for the ZeuIDE spec list (proprietary MS extension → compliant open alternative available on Open VSX):

| Language | MS/proprietary extension (Marketplace-only) | Compliant open alternative (Open VSX) | Confidence |
|----------|---------------------------------------------|---------------------------------------|-----------|
| **C#** | C# Dev Kit (closed source); the base `ms-dotnettools.csharp` ships a closed-source Roslyn LSP host | **OmniSharp** mode — the open-source C# extension can be set to `dotnet.server.useOmnisharp: true`; OmniSharp LSP is open. Note Red Hat reported `omnisharp-theia-plugin`/`netcoredbg-theia-plugin` historically absent from Open VSX, so may need manual packaging. | Verified (Omnisharp path); **check current Open VSX listing** |
| **Python** | Pylance (closed source, MS-only) | **Pyright** (open source, same engine family as Pylance's type checker) or **python-lsp-server (pylsp)** / Jedi; `ms-python` core is open but telemetry/marketplace-bound — prefer community builds | Verified pattern; specific Open VSX listings UNVERIFIED |
| **JS / TS** | — (TS server is open, bundled by Theia/VS Code) | Built-in; no proprietary dependency | Verified |
| **PHP** | — | Intelephense (freemium; open client) or PHP LSP tools | UNVERIFIED listing |
| **Java** | — | **Eclipse JDT Language Server** via Red Hat `vscode-java` (EPL, on Open VSX) | High confidence (Red Hat publishes to Open VSX) |
| **Go** | — | **gopls** via the official Go extension (BSD/open; Go team) | High confidence |
| **Rust** | — | **rust-analyzer** (MIT/Apache-2.0, open) | High confidence |
| **C / C++** | `ms-vscode.cpptools` (closed source, MS-only — **cannot** be on Open VSX) | **clangd** extension (LLVM, open) — the standard compliant alternative | Verified (cpptools is closed) |
| **Dart / Flutter** | — | Official Dart-Code extensions (open source, BSD-style); generally on Open VSX | Medium confidence |
| **HTML / CSS** | — | Built-in language features (open, bundled) | Verified |
| **SQL** | — | Community SQL tools / SQLTools (open) | UNVERIFIED listing |
| **Svelte** | — | `svelte-language-tools` (official Svelte, open, MIT) | Medium confidence |
| **React** | — | Covered by the open TS/JS language service + ESLint; no separate proprietary dep | Verified |
| **Angular** | — | Angular Language Service (official, open, MIT) | Medium confidence |

**Headline gap:** the only hard blockers are Microsoft's own closed extensions — **C/C++ (cpptools), Python (Pylance), C# Dev Kit, and the MS debuggers** (e.g. the proprietary C# debugger; note `netcoredbg` is the open alternative). For every language in the spec, a compliant open LSP exists (clangd, Pyright/pylsp, OmniSharp, rust-analyzer, gopls, JDT LS, etc.). The practical work is **ensuring each alternative is actually published on Open VSX** (several Microsoft-adjacent ones are not) and packaging/side-loading any that are missing.

Sources:
- cpptools closed-source / not on Open VSX: GitHub discussion referenced via platformio issue https://github.com/platformio/platformio-vscode-ide/issues/1802
- C# Dev Kit closed source, OmniSharp fallback: https://marketplace.visualstudio.com/items/ms-dotnettools.csharp ; https://devclass.com/2022/06/16/dot_et_microsoft-introduces-closed-source-c-extension-for-vs-code/
- Red Hat issue on missing OmniSharp/netcoredbg Theia plugins: https://issues.redhat.com/browse/CRW-3245
- Open VSX tiers (2026): https://www.theregister.com/2026/03/03/open_vsx_aws/

---

## 3. Local AI provider APIs (verified shapes)

### 3.1 Ollama — default port **11434**

Base URL: `http://localhost:11434` (binds `127.0.0.1:11434` by default; no authentication).

**List models — `GET /api/tags`** → `{ "models": [ { "name": "...", "model": "...", "modified_at": "...", "size": N, "digest": "...", "details": {...} } ] }`

**Chat (streaming NDJSON) — `POST /api/chat`:**
```
curl http://localhost:11434/api/chat -d '{
  "model": "llama3.2",
  "messages": [{"role": "user", "content": "why is the sky blue?"}]
}'
```
Response is a stream of newline-delimited JSON objects; intermediate:
```json
{"model":"llama3.2","created_at":"...","message":{"role":"assistant","content":"The"},"done":false}
```
Final object has `"done":true` plus timing stats (`total_duration`, `eval_count`, …). Set `"stream": false` for a single consolidated object.

**Embeddings — `POST /api/embed`** (current):
```
curl http://localhost:11434/api/embed -d '{"model":"all-minilm","input":"Why is the sky blue?"}'
```
→ `{ "model": "...", "embeddings": [[ ...vector... ]], "total_duration": N, ... }` (note plural `embeddings`, array-of-arrays — supports batched `input`).

**Legacy `POST /api/embeddings`** (superseded by `/api/embed`): takes `"prompt"`, returns `{ "embedding": [ ...vector... ] }` (singular). Prefer `/api/embed` for new code.

Ollama also exposes an **OpenAI-compatible surface at `/v1`** (`/v1/chat/completions`, `/v1/embeddings`) which is convenient if you want one OpenAI client for all providers.

Source (official): https://github.com/ollama/ollama/blob/main/docs/api.md

### 3.2 LM Studio — default port **1234**, OpenAI-compatible

Base URL: `http://localhost:1234/v1`. Implements OpenAI-style `/v1/models`, `/v1/chat/completions`, `/v1/completions`, `/v1/embeddings` (and a newer `/v1/responses`).
- **Model names** appear as the loaded model's identifier (the LM Studio model key, e.g. the repo/quant name you loaded such as `qwen2.5-coder-7b-instruct`). Query `GET /v1/models` to discover exactly what string to send as `"model"`. Port is configurable in the app's Local Server / Developer tab; headless (`lms server start`) also available.

Minimal chat request (OpenAI shape):
```
curl http://localhost:1234/v1/chat/completions -H "Content-Type: application/json" -d '{
  "model": "<model-id-from-/v1/models>",
  "messages": [{"role":"user","content":"Hello"}]
}'
```
Response is standard OpenAI `chat.completion` JSON (`choices[0].message.content`). Add `"stream": true` for SSE streaming.

Sources: https://lmstudio.ai/docs/developer/openai-compat ; https://lmstudio.ai/docs/local-server

### 3.3 llama.cpp `llama-server` — default port **8080**, OpenAI-compatible

Base URL: `http://localhost:8080`. OpenAI-compatible routes under `/v1`: `POST /v1/chat/completions`, `POST /v1/completions`, `POST /v1/embeddings`, `GET /v1/models`, plus `/rerank`. (It also has a native, non-OpenAI `/completion` route — don't use that one for OpenAI clients.)
- **GGUF loading:** the server loads one GGUF model specified at launch (`llama-server -m model.gguf` or `-hf <repo>` to pull from Hugging Face), with flags for context size (`-c`), GPU offload layers (`-ngl`), etc. The served `"model"` name is effectively the loaded model (or an alias set at launch); `/v1/models` reports it.

Minimal chat request: same OpenAI shape as LM Studio, against `http://localhost:8080/v1/chat/completions`.

Sources: https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md ; https://mvysny.github.io/llama-server-endpoints/

### 3.4 vLLM — default port **8000**, OpenAI-compatible, GPU-oriented

Base URL: `http://localhost:8000/v1`. OpenAI-compatible: `/v1/chat/completions`, `/v1/completions`, `/v1/embeddings`, `/v1/models`. Launch: `vllm serve <model>` (or `python -m vllm.entrypoints.openai.api_server --model <model>`). Optional `--api-key` protects `/v1`, `/v2`, `/inference` prefixes.
- **Hardware expectation:** vLLM is **GPU-first** (designed for NVIDIA CUDA GPUs; also supports AMD ROCm and some others). It uses PagedAttention for high-throughput batched serving and expects enough VRAM to hold model weights + KV cache. It is the heaviest of the four options and **not a good fit for a casual local laptop**; it targets workstations/servers with discrete GPUs. For CPU/laptop local inference, prefer Ollama / llama.cpp / LM Studio.

Minimal chat request: OpenAI shape against `http://localhost:8000/v1/chat/completions`.

Sources: https://docs.vllm.ai/en/latest/serving/online_serving/openai_compatible_server/

**Design takeaway for ZeuIDE:** Ollama, LM Studio, llama.cpp and vLLM all expose an **OpenAI-compatible `/v1` surface**. The simplest provider abstraction is a single OpenAI-style client where only `baseURL` (host:port + `/v1`) and model name differ. Ollama's native `/api/*` is only needed if you want its model-management niceties (`/api/tags`, `/api/pull`).

---

## 4. Optional cloud free tiers (snapshot 2026-11-19 — NONE guaranteed free or permanent)

> **Hard caveat:** Every provider below has cut, gated, or restructured its free tier at least once. Free capacity is often "lent" by upstream providers and rotates. Treat all numbers as a starting point and **read the live limits page before shipping**. Do not design ZeuIDE to depend on any of these remaining free.

| Provider | Base URL | Auth | OpenAI-compatible? | Stated free limits (snapshot) |
|----------|----------|------|--------------------|-------------------------------|
| **Google Gemini API** | `https://generativelanguage.googleapis.com` (also an OpenAI-compat `/v1beta/openai/` endpoint) | API key (`x-goog-api-key` / `key=`) | Native SDK; **partial** OpenAI-compat endpoint exists | Per-project (not per-key) RPM/RPD/TPM, reset midnight Pacific; exact numbers only shown in Google AI Studio and change often. Free tier has repeatedly been cut; some models (e.g. Imagen 4, possibly 2.5 Pro) now require billing. |
| **Groq** | `https://api.groq.com/openai/v1` | Bearer API key | **Yes** | No credit card. Per-model, per-org limits. Newer docs show much lower caps than old blogs (e.g. ~**1,000 req/day + 30 RPM** on some models like gpt-oss-120b; others ~250/day). Old "14,400/day" figures are stale. Check account limits page. |
| **OpenRouter** | `https://openrouter.ai/api/v1` | Bearer API key | **Yes** | `:free` model variants: **50 requests/day** (20 RPM) for accounts with <$10 lifetime credits; **1,000/day** (20 RPM) once you've purchased ≥$10 credits. Free models rotate; negative balance can 402 even on free models. |
| **Hugging Face Inference Providers** | `https://router.huggingface.co/v1` (unified) | Bearer (HF token) | **Yes** (unified router is OpenAI-compatible) | Free users: **$0.10/month** of included credits (resets 1st of month), no pay-as-you-go. PRO: $2.00/month + PAYG. Very small free allowance. |
| **GitHub Models** | `https://models.github.ai/inference` (formerly `models.inference.ai.azure.com`) | GitHub PAT (Bearer) | **Yes** (Azure AI Inference / OpenAI-style) | Free, rate-limited, tied to Copilot plan. Copilot Free tier: low-tier models ~**15 RPM / 150 req-day**, high-tier ~**10 RPM / 50 req-day**, per model. Positioned for prototyping, not production. |

Sources:
- Gemini: https://ai.google.dev/gemini-api/docs/rate-limits ; https://ai.google.dev/gemini-api/docs/pricing
- Groq: https://community.groq.com/t/what-are-the-rate-limits-for-the-groq-api-for-the-free-and-dev-tier-plans/42
- OpenRouter: https://openrouter.ai/docs/api/reference/limits ; https://openrouter.ai/docs/limits
- Hugging Face: https://huggingface.co/docs/inference-providers/pricing
- GitHub Models: https://docs.github.com/en/github-models/use-github-models/prototyping-with-ai-models

All five expose an OpenAI-compatible surface (Gemini only partially), so they slot into the same OpenAI-client abstraction as the local providers in section 3 — making "local-first, optional cloud fallback" straightforward to implement with one client and a provider table.

---

## 5. Local vector DB options for code embeddings

| Option | License | Node / embeddable | Index / perf | Electron bundling | Notes |
|--------|---------|-------------------|--------------|-------------------|-------|
| **sqlite-vec** | **MIT** | Loadable SQLite extension; works from any SQLite binding (`better-sqlite3`). In-process, single file. | Stable v0.1.x = **brute-force flat KNN only** (no HNSW/IVF in stable; IVF/DiskANN in pre-release). Fine to ~tens of thousands–~100k vectors. | Easiest conceptually (one `.so`/`.dylib`/`.dll` + SQLite), but you ship a **native loadable extension** per platform and must load it into your SQLite build. | Zero server, zero extra daemon, data in one SQLite file alongside other app state. Great for code indexes up to mid-size. |
| **LanceDB** | **Apache-2.0** | **First-class Node/TypeScript embedded library** (native bindings, Rust core). Local on-disk (Lance columnar format); no server. | **ANN (IVF/HNSW-class) + disk-based**; scales to large on-disk / object-store datasets; strong for larger corpora. | Native module (Rust/N-API) — needs prebuilt binaries per platform/arch; bundle like any native addon. Widely used; prebuilds available. | Described as the strongest "embedded, local-disk, Node-native" option. Good growth headroom. |
| **hnswlib-node** | hnswlib core **Apache-2.0** | Node binding to hnswlib (C++ HNSW). In-memory index with save/load to disk. | Pure **HNSW ANN** — fast, high recall. You manage persistence + the metadata store yourself (it's just the index). | Native addon; prebuilt binaries availability/maintenance is the main risk — **verify current maintenance** before adopting. | Lightest "just the ANN index" option; you bolt on your own id→chunk store (e.g. SQLite). More assembly required. |
| **Chroma (embedded)** | **Apache-2.0** | Python-centric; "embedded" mode is really an in-process Python/duckdb+hnswlib stack. JS client talks to a **server/REST**, not a true in-process Node library. | Uses hnswlib under the hood. Good for prototypes (~<1M). | **Poor fit for Electron/Node**: effectively wants a Python runtime or a running Chroma server — awkward to bundle in a pure Node/Electron app. | Fine if you already run Python services; not ideal for a self-contained Electron IDE. |

**Recommendation for ZeuIDE: LanceDB** as the primary store.
- It is the only option that is **genuinely embedded, local-disk, and Node/TypeScript-native**, with real ANN indexing and headroom to grow a large code-embedding index — the best match for an Electron IDE that must bundle everything and run offline.
- **Secondary / fallback: sqlite-vec** if you want the absolute simplest "one SQLite file, MIT-licensed, no extra native ANN engine" approach and your index stays modest (≲100k vectors). Its brute-force-only stable index is the main limitation. It also pairs naturally if ZeuIDE already uses SQLite for other state.
- **Avoid Chroma** for the embedded Electron use case (Python/server dependency). **hnswlib-node** is viable only if you want to hand-build the storage layer and are comfortable auditing its binding's maintenance.

Sources:
- Embedded vector DB comparison: https://www.actian.com/blog/developer/comparing-embedded-vector-databases/
- Lance vs Chroma: https://medium.com/@patricklenert/vector-databases-lance-vs-chroma-cc8d124372e9 ; https://zilliz.com/comparison/chroma-vs-lancedb
- sqlite-vec index status: https://dev.to/hypernexus/sqlite-vector-search-the-dependency-free-ai-memory-stack-that-outperforms-pinecone-5d27
- Licenses should be confirmed against each repo's LICENSE (sqlite-vec = MIT; LanceDB, hnswlib, Chroma = Apache-2.0 per comparison tables).

---

## 6. Embedding models for code that run locally

| Model | Dims | Context | Footprint | Notes |
|-------|------|---------|-----------|-------|
| **nomic-embed-text (v1.5)** | **768** (Matryoshka-truncatable to 512/256/128/64) | 8,192 tokens | ~137M params, ~274MB download; runs on laptop CPU | Most-pulled embedding model on Ollama. MTEB avg ~62.28 at 768 dims (vendor-reported), ~59.34 at 128. Long context is useful for larger code chunks. Strong general-purpose default. |
| **bge-small-en-v1.5** | **384** | 512 tokens | ~130MB | Very small/fast; lower dim → cheaper storage and faster search, some quality trade-off. Good when index size/speed matters more than peak recall. Short 512-token context limits chunk size. |
| **embeddinggemma** | (see model card) | — | small Ollama model | Notably strong **code** score in one roundup ("Code v1" ~68.76), i.e. the best verified code-task number among small Ollama embedding models surveyed. Worth benchmarking against nomic for code retrieval. |

Key points / caveats:
- All three are available via **Ollama** (`ollama pull nomic-embed-text` / `bge-small` / `embeddinggemma`) and served through `/api/embed`.
- **MTEB code-specific scores for nomic-embed-text and bge-small were not found** — their headline MTEB numbers are general-purpose. The one verified code-task figure in the sources is **embeddinggemma (~68.76 Code v1)**, which suggests testing it for ZeuIDE's code-retrieval use case.
- Dimension trade-off: 768-d (nomic) gives better recall but larger vectors; 384-d (bge-small) halves storage/compute. nomic's Matryoshka property lets you truncate 768→256/128 to tune the storage/quality trade-off **without re-embedding**, which is attractive for a tunable code index.

**Recommendation:** Default to **nomic-embed-text v1.5** (768-d, 8k context, most-tested, Matryoshka-tunable) for ZeuIDE's code embeddings, and **benchmark embeddinggemma** head-to-head on your actual code-retrieval evals before launch, since it posts the strongest verified code score among small local models. Use **bge-small-en-v1.5** only if footprint/latency on low-end hardware forces a smaller model. Whatever you choose, pin the model + its dimension into the LanceDB schema, because changing embedding model means re-indexing.

Sources:
- nomic/bge dims + MTEB: https://www.morphllm.com/ollama-embedding-models ; https://docs.nomic.ai/atlas/models/text-embedding
- Ollama embed API: https://github.com/ollama/ollama/blob/main/docs/api.md

---

## Appendix: confidence & verification notes

- **Verified from primary/official sources:** Theia versions (npm registry + GitHub releases), Node 24/npm/apt packages (official `Developing.md`), Ollama API shapes (official api.md), LM Studio/llama.cpp/vLLM ports & OpenAI-compat (official docs), cloud free-tier endpoints and the broad quota figures (official docs where linked), nomic/bge dimensions.
- **Marked UNVERIFIED / needs a live check before relying on:** exact Theia `package.json` key for registry URL (env var `VSX_REGISTRY_URL` and `--ovsx-router-config` are the confirmed mechanisms); current Open VSX listing status for several specific language extensions (Intelephense, SQLTools, Dart, Svelte, Angular, Pyright); precise per-model free-tier numbers for every cloud provider (they change frequently and some sources conflict); hnswlib-node binding maintenance status; code-specific MTEB scores for nomic/bge.
- All quotas and versions are a **2026-11-19 snapshot.**
