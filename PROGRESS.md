# ZeuIDE — Progress

Living status document. Updated as phases land.

## Pinned toolchain (current — Theia 1.77.0, `theia-1.77-upgrade` branch)

| Component | Pinned version | How |
|-----------|----------------|-----|
| Node      | **24.22.3** (system default) | `~/.local/bin/node` — no nvm needed; Theia 1.58+ supports Node 24 |
| npm       | 11.19.1 (bundled with Node 24) | — |
| Yarn      | **1.22.22** (classic) | `npm i -g yarn@1.22.22` (user prefix `~/.local`) |
| Eclipse Theia | **1.77.0** (all `@theia/*` + `@theia/cli`) | pinned exactly in every app/extension `package.json` |
| Electron  | **44.9.1** | matches `@theia/electron@1.77.0` peer dependency (`electron: 44.9.1`) |
| React     | **^19.0.0** (react + react-dom) | **new in 1.77**: `@theia/core` moved react/react-dom to *peerDependencies* (^19) — the consuming apps must now provide them |

**1.77.0 is the latest stable on the `latest` dist-tag** (released 2025-11-05; no
`1.77.x` patch exists yet — only `1.77.0` and pre-release `1.77.0-next.*`). All
`@theia/*` packages release in lockstep, so 1.77.0 resolves consistently across
core, monaco, editor, filesystem, workspace, navigator, terminal, preferences,
messages, markers, outline-view, cli and electron.

Node 24 is now the supported runtime (the old Node-20-via-nvm bypass is gone).
`.nvmrc` is `24`. Yarn **workspaces were kept** — they install and build cleanly
on 1.77.0, so there was no need to switch the repo to npm workspaces.

### Historical baseline (kept on `phase-1-foundation` as fallback)
Theia **1.58.4** on Node **20.20.2** (nvm), Electron **30.1.2**, webpack-5 bundling.
Left untouched for rollback.

## Theia 1.58.4 → 1.77.0 upgrade — DONE (branch `theia-1.77-upgrade`)

Branched off `phase-1-foundation` (`a4d5ee9`). `phase-1-foundation` untouched.

### What the upgrade changed
- Bumped every `@theia/*` + `@theia/cli` from `1.58.4` → **`1.77.0`** (lockstep) in
  root-consumed app/extension `package.json`s (browser-app, electron-app, branding).
- Electron `30.1.2` → **`44.9.1`** (the `@theia/electron@1.77.0` peer).
- Node: dropped the nvm/Node-20 bypass; now uses the **system Node 24.22.3**.
  `.nvmrc` 20 → **24**. Root `engines.node` `">=18 <21"` → `">=20"`.
- **Added `react@^19` + `react-dom@^19`** (deps) and `@types/react@^19` +
  `@types/react-dom@^19` (devDeps) to both apps. In 1.58 react was a direct dep of
  `@theia/core`; in 1.77 it is a **peerDependency (^19)**, so the apps must supply it.
- **Build system migrated webpack → esbuild** (Theia removed webpack bundling in
  1.75.0). `theia build` now generates `esbuild.mjs` + `gen-esbuild.*.mjs` and
  ignores the old `webpack.config.js`. Deleted the obsolete tracked
  `webpack.config.js` from both apps; now track the new user-editable
  `esbuild.mjs` instead; `.gitignore` now also ignores `gen-esbuild*.mjs`.
- Kept **yarn workspaces** (install + build + serve all clean on 1.77.0 — no reason
  to churn to npm workspaces).
- **Branding extension required NO code changes.** All APIs it uses are unchanged in
  1.77.0: `ColorContribution.registerColors(ColorRegistry)`, `Color`,
  `FrontendApplicationContribution`, `WindowTitleService.update({ appName })`
  (signature `update(Record<string, string|undefined>)`, `appName` title part still
  present), `ILogger`. Clean `tsc -b` under TS strict → 0 errors.

### The three 1.58-era fixes — re-evaluated on 1.77.0
1. **`--ignore-engines` on `yarn install`** — **DROPPED.** It was only needed because
   a transitive `node-abi` declared `node >=22.12.0` while we ran Node 20. On Node 24
   that engine constraint is satisfied, so `yarn install` (no flag) succeeds.
2. **`terser-webpack-plugin` in both apps** — **DROPPED.** It existed to satisfy the
   1.58 webpack node config. 1.77 builds with **esbuild** (no webpack), so the plugin
   is unreferenced. Removed from both apps; build still 0 errors.
3. **`resolutions: { "@vscode/ripgrep": "1.15.11" }`** — **DROPPED (was actively
   harmful on 1.77).** 1.77's new `@theia/bundle-plugin` esbuild step resolves the
   platform package `@vscode/ripgrep-linux-x64`, which only exists in `@vscode/ripgrep`
   `>=1.18.0`. Forcing `1.15.11` made the esbuild step fail
   (`Could not resolve path of module: @vscode/ripgrep-linux-x64`). Removing the
   resolution lets `@theia/file-search` pull `@vscode/ripgrep@1.18.0` + its platform
   package, and the bundle step succeeds.

   → **All three old fixes are now obsolete and were removed.**

### New fix introduced by the upgrade
- **react/react-dom ^19 added to both apps** (see above) — the one genuinely new
  requirement, caused by `@theia/core` moving react to a peer dependency in 1.77.

### Environment note (unchanged from baseline, still required)
`native-keymap@2.5.0` still compiles from source and needs `xkbfile.pc`. The same
no-root workaround is in place (`$HOME/.local/x11-dev` with a prefix-rewritten
`xkbfile.pc`); build run with
`PKG_CONFIG_PATH=$HOME/.local/x11-dev/usr/lib/x86_64-linux-gnu/pkgconfig`. A normal
dev machine should just `sudo apt install libxkbfile-dev`.

### Re-verification proof (actually run on this machine, Node 24.22.3)
- **`yarn install`** (no `--ignore-engines`) — SUCCEEDS; prepare builds branding.
- **`yarn --cwd zeuide-app/browser-app build`** — SUCCEEDS
  (esbuild: `[build/browser] Finished with 0 errors`, `[build/node] Finished with 0
  errors`). Note: on 1.77 the success phrase is esbuild's "Finished with 0 errors",
  not webpack's "compiled successfully".
- **`yarn --cwd zeuide-app/browser-app start`** — SERVES. Captured:
  ```
  core:BackendApplication INFO Theia app listening on http://127.0.0.1:3000.
  ```
  `curl -s http://127.0.0.1:3000/ -o /dev/null -w "%{http_code}"` → **200**, and
  `curl -s http://127.0.0.1:3000/ | grep -o '<title>[^<]*</title>'` →
  **`<title>ZeuIDE</title>`**. Branding frontend module confirmed bundled into
  `src-gen/frontend/index.js`. Server stopped cleanly afterward (port closed).
- **`yarn --cwd zeuide-app/electron-app build`** — SUCCEEDS (browser + node +
  electron targets, 0 errors; `lib/backend/electron-main.js` produced; Electron
  44.9.1 + ffmpeg installed). GUI launch NOT verifiable headless (no display).
- **`yarn workspace @zeuide/ai-gateway build`** — OK (tsc strict). **`test`** →
  **41 passed / 1 skipped, 0 failing** (gateway code unchanged; the previously
  2-skipped live-Ollama suite ran 1 of its 2 cases in this environment — still no
  failures). Expected baseline was 40 passed / 2 skipped.

### Native build tooling (Phase 0 check)
All present, no sudo needed: `python3 3.13.5`, `make 4.4.1`, `g++ 14.2.0`,
`pkg-config 1.8.1`. (Python 3.13 dropped distutils; Node 20's bundled node-gyp 10+
handles this.)

## Phase 0 — Toolchain — DONE
- [x] Detected Node 24 as too new; installed nvm into `$HOME`.
- [x] Installed & selected Node 20.20.2 (LTS).
- [x] Installed Yarn 1.22.22 (classic) under Node 20.
- [x] Verified python3 / make / g++ / pkg-config present.

## Phase 1 — Scaffold + branding — DONE
- [x] Yarn-workspaces monorepo root (`workspaces: ["zeuide-app/*", "packages/*"]`).
- [x] `packages/zeuide-branding` — real, loadable Theia extension (TS strict):
      accent color contribution (light + dark) + window-title contribution.
- [x] `zeuide-app/browser-app` — browser target, `applicationName: "ZeuIDE"`,
      wired to branding via workspace dependency.
- [x] `zeuide-app/electron-app` — electron target, `applicationName: "ZeuIDE"`,
      wired to branding via workspace dependency.
- [x] `.gitignore`, `.nvmrc`, README.md.
- [x] Empty `packages/` and `docs/` dirs with `.gitkeep` for parallel-agent merges.
- [x] `git init`, branch `phase-1-foundation`, initial commit.

## Phase 2 — Core IDE surface — DONE (branch `phase-2-core-ide`)

Added real, registered `@theia/*` feature packages (all pinned **exactly 1.77.0**) to
**both** apps and rebuilt so they register. No mockups — every panel below is a compiled-in
Theia contribution, verified by grepping the generated `src-gen`.

### Packages added (both browser-app + electron-app)
| Package | Feature surface |
|---|---|
| `@theia/scm` | Source Control panel (staging, diffs, SCM tree) |
| `@theia/search-in-workspace` | Search panel — find/replace across files |
| `@theia/file-search` | Quick file open (Ctrl+P) |
| `@theia/output` | Output panel |
| `@theia/debug` + `@theia/console` | Debug view + Debug Console (DAP) |
| `@theia/task` + `@theia/process` | Tasks / build runner |
| `@theia/keymaps` | Keyboard Shortcuts editor |
| `@theia/vsx-registry` | Extensions marketplace (Open VSX) |
| `@theia/plugin-ext` + `@theia/plugin-ext-vscode` | **VS Code extension host** (enables LSPs/extensions) |
| `@theia/editor-preview` | Preview (single-click) editor tabs |
| `@theia/bulk-edit` | Bulk/refactor edit preview |
| `@theia/getting-started` | Welcome / getting-started page |

### ⚠️ `@theia/git` is NOT available at 1.77.0 — important finding
`@theia/git` was **removed from Theia after 1.60.2** (last published: `1.60.2`; nothing
≥1.61). Theia dropped its native Git extension in favour of the **VS Code built-in `vscode.git`
extension** running on the plugin host. So Git in ZeuIDE = `@theia/scm` (the SCM panel UI) +
the bundled `vscode.git` / `vscode.git-base` built-ins (the actual Git provider). This is the
current, correct Theia architecture — not a gap. (`@theia/scm-extra` is likewise gone at 1.77.0.)

### Open VSX configuration (explicit)
Open VSX is the registry (NOT the MS Marketplace). In Theia 1.77 it is already the default
everywhere; ZeuIDE pins it explicitly:
- **Runtime registry URL** — `VSX_REGISTRY_URL=https://open-vsx.org` prepended to each app's
  `start` script. (Source: `@theia/vsx-registry/.../vsx-environment-impl.js` reads
  `process.env['VSX_REGISTRY_URL']`, default `https://open-vsx.org`; browser-only env is
  hardcoded to the same.)
- **Build-time plugin download** — `theia download:plugins` uses `--api-url https://open-vsx.org/api`
  (its built-in default, from `@theia/cli`).

### Bundled VS Code built-ins (baseline language support)
`theiaPlugins` in both apps lists **32** `vscode.*` built-ins (namespace `vscode`, version
`1.95.3`) downloaded by `theia download:plugins` into `plugins/` (gitignored, ~174 MB) and
deployed at runtime via `theia start --plugins=local-dir:plugins`. Covers Git, TS/JS, JSON,
HTML, CSS, Markdown (+ their built-in language servers), and syntax grammars for Python, Go,
Rust, C/C++, Java, PHP, C#, SQL, YAML, XML, Shell. Full LSPs install at runtime from Open VSX —
see `docs/LANGUAGES.md` for per-language extension IDs and the MS-closed gaps
(cpptools / Pylance / C# Dev Kit) with open alternatives.

### Build + serve proof (captured)
- `yarn install` clean with `PKG_CONFIG_PATH=$HOME/.local/x11-dev/.../pkgconfig` →
  `native-keymap` compiled from source (`keymapping.node` built), `Done in 82.78s`.
- **browser-app build** (esbuild): `[build/browser] Finished with 0 errors` +
  `[build/node] Finished with 0 errors`.
- **browser-app serve**: `Theia app listening on http://127.0.0.1:3000.`
  - `curl -s http://127.0.0.1:3000/ -o /dev/null -w "%{http_code}"` → **200**
  - `curl … | grep <title>` → **`<title>ZeuIDE</title>`**
  - runtime plugin deploy log: **`Deploy batch of 32 accepted plugins`** (all built-ins loaded)
  - stopped cleanly (post-stop curl → `000`).
- **electron-app build** (esbuild): `[build/browser]`, `[build/node]`, `[build/electron]`
  all `Finished with 0 errors`; `lib/backend/electron-main.js` produced (~8 MB).

### Panels/contributions proven BUNDLED (not just declared)
Grep of generated `src-gen/frontend/index.js` + `src-gen/backend/*.js` shows the frontend and
backend modules of **all 15** added packages registered, e.g.
`@theia/scm/.../scm-frontend-module`, `@theia/search-in-workspace/.../search-in-workspace-frontend-module`,
`@theia/vsx-registry/.../vsx-registry-frontend-module`, `@theia/plugin-ext/lib/plugin-ext-frontend-module`,
`@theia/plugin-ext-vscode/.../plugin-vscode-frontend-module`, `@theia/debug`, `@theia/task`,
`@theia/output`, `@theia/keymaps`, `@theia/console`, `@theia/file-search`, `@theia/editor-preview`,
`@theia/bulk-edit`, `@theia/getting-started` (+ electron adds `plugin-ext-frontend-electron-module`).

### Honest notes / not verifiable headless
- **Cannot click the UI headless** — no browser driver was used. Proof is: HTTP 200 + correct
  `<title>`, the "listening" line, the "Deploy batch of 32 accepted plugins" line, and the
  `src-gen` module registrations. The panels are compiled-in contributions; their visual
  rendering was not screenshot-verified.
- **Electron GUI not launched** (no display). Only the electron *build* is verified. Running
  the desktop app still needs `yarn --cwd zeuide-app/electron-app rebuild` once (native modules
  for Electron 44's ABI) — not run here.
- **Full language servers (clangd, Pyright/pylsp, gopls, rust-analyzer, OmniSharp, JDT-LS) are
  runtime-install, NOT bundled.** The extension host (`plugin-ext-vscode`) is functional so they
  *can* be installed from Open VSX; none were installed/started headless. Bundled baseline =
  grammars + the TS/JS/JSON/HTML/CSS/MD built-in servers only.
- Two harmless startup warnings about `~/.theia/plugins` and `~/.theia/deployedPlugins` not
  existing — those are the *user* plugin dirs (empty on a fresh machine); the app's own
  `local-dir:plugins` deployed fine (the 32-plugin batch above).

## Build / run verification — Theia 1.58.4 baseline (historical, `phase-1-foundation`)

> Superseded by the 1.77.0 re-verification above. Kept for the fallback baseline.

- **`yarn install`** — SUCCEEDS. Native modules compiled: `native-keymap`,
  `node-pty`, `keytar`, `drivelist` (all `*.node` present).
- **`yarn --cwd zeuide-app/browser-app build`** — SUCCEEDS
  (`webpack 5.112.2 compiled successfully`).
- **`yarn --cwd zeuide-app/browser-app start`** — SUCCEEDS and SERVES.
  Captured startup log:
  ```
  $ theia start --port 3000 --hostname 127.0.0.1
  root INFO Theia app listening on http://127.0.0.1:3000.
  root INFO Configuration directory URI: 'file:///home/parrot/.theia'
  ```
  `curl http://127.0.0.1:3000/` → **HTTP 200**, and the served HTML `<title>` is
  **`ZeuIDE`** — branding confirmed live end-to-end.
- **`yarn --cwd zeuide-app/electron-app build`** — SUCCEEDS
  (`webpack 5.112.2 compiled successfully`; `lib/backend/electron-main.js` produced).
  Electron 30.1.2 binary installed. GUI launch NOT verified (headless, no display).

### Fixes required to get a clean build (baked into the repo)
1. **`--ignore-engines`** on `yarn install`: a transitive `node-abi@4.40.0`
   declares `node >=22.12.0`; it is a pure-JS ABI table and runs fine on Node 20.
2. **`terser-webpack-plugin@^5.3.10`** added to both apps' devDependencies:
   Theia 1.58.4's generated `gen-webpack.node.config.js` requires it but it is not
   pulled in transitively on this platform.
3. **`resolutions: { "@vscode/ripgrep": "1.15.11" }`** in the root package.json:
   `@vscode/ripgrep@1.18.0` added an `exports` map that hides `./bin/rg`, which
   Theia 1.58's native webpack plugin resolves directly. 1.15.11 has no `exports`
   field, so `./bin/rg` resolves.

## Exact commands (current — Theia 1.77.0, Node 24)

```bash
# Toolchain: just use the system Node 24 (no nvm). Ensure yarn classic is on PATH:
export PATH="$HOME/.local/bin:$PATH"          # npm i -g yarn@1.22.22 (user prefix ~/.local)
# native-keymap needs xkbfile.pc — on a normal machine: sudo apt install libxkbfile-dev
export PKG_CONFIG_PATH="$HOME/.local/x11-dev/usr/lib/x86_64-linux-gnu/pkgconfig:$PKG_CONFIG_PATH"

# Install everything (also builds the branding extension). No --ignore-engines needed.
yarn install

# Browser target
yarn --cwd zeuide-app/browser-app build
yarn --cwd zeuide-app/browser-app start      # serves http://127.0.0.1:3000

# Electron target
yarn --cwd zeuide-app/electron-app build
# Before the FIRST electron launch, rebuild native modules for Electron's ABI:
yarn --cwd zeuide-app/electron-app rebuild
yarn --cwd zeuide-app/electron-app start      # needs a graphical display
```

## System packages the user should install

`native-keymap@2.2.1` has **no prebuilt binary** and compiles from source. It
needs the X11 dev libs. On this machine `libx11-dev` was present but
**`libxkbfile-dev` was missing** (no `xkbfile.pc`). The clean, reproducible fix is:

```bash
sudo apt install libxkbfile-dev
```

> This environment could not use sudo, so a **no-root workaround** was used here:
> the `libxkbfile-dev` .deb was downloaded with `apt-get download`, extracted into
> `$HOME/.local/x11-dev`, its `xkbfile.pc` prefix rewritten, and
> `PKG_CONFIG_PATH` pointed at it for the build. `native-keymap` then compiled and
> runs against the already-present runtime lib `libxkbfile.so.1`. A normal dev
> machine should just `apt install libxkbfile-dev` instead — it is cleaner.
>
> `keytar` and `drivelist` built from their own prebuilt binaries, so
> `libsecret-1-dev` was **not** needed on this machine.

## Honest caveats / not verifiable headless
- The **electron GUI cannot be launched** in this environment (no display); only
  the electron **build** is verified (0 errors, `electron-main.js` produced).
  Running the desktop app also requires `yarn --cwd zeuide-app/electron-app rebuild`
  once (native modules rebuilt for Electron 44's ABI) — not run here.
- The served HTML `<title>` is `ZeuIDE` (from `applicationName` + the branding
  module, which is confirmed bundled). The branding's runtime side-effects — the
  accent-color repaint and the `WindowTitleService.update` / "ZeuIDE branding active"
  frontend log — execute in the browser and were **not** inspected headlessly (no
  browser driver used); the extension compiles and is loaded, and the APIs it calls
  exist unchanged in 1.77.0.

## Wave 1 convergence — DONE (parallel agents merged in)
Built in parallel in isolated sibling dirs, then merged into this repo and re-verified here.
- [x] `packages/zeuide-ai-gateway` (`@zeuide/ai-gateway`) — standalone provider-agnostic
      AI gateway (Phase 3 core). Ollama + OpenAI-compatible (LM Studio/llama.cpp/vLLM/
      OpenRouter/Groq/GitHub Models/HF) + Gemini adapters; streaming, timeout, AbortSignal
      cancellation, automatic fallback, SecretStore abstraction. Linked as a yarn workspace.
      **Verified in-repo:** `yarn workspace @zeuide/ai-gateway build` (tsc strict) OK;
      `test` → **40 passed / 2 skipped** baseline (2 = live-Ollama integration, auto-skips
      offline). Re-run after the 1.77 upgrade (gateway code unchanged): **41 passed / 1
      skipped, 0 failing** on Node 24.
- [x] `docs/ARCHITECTURE.md` — 733-line blueprint, 11 sections, 7 Mermaid diagrams.
- [x] `docs/RESEARCH.md` — web-verified (2026-11-19) provider/Open-VSX/vector-DB research.

### Gateway honest TODO (from GATEWAY-NOTES.md)
OS-keychain SecretStore (belongs in Theia layer); retry/backoff on 429/5xx; agentic
tool-execution loop (above the gateway). Cloud adapters are unit-tested to documented wire
shapes but **NOT yet verified against live cloud endpoints** — only Ollama + local
OpenAI-compatible are fully validated paths.

## ✅ Theia version decision — RESOLVED
The 1.58.4 → **1.77.0** upgrade is done on branch `theia-1.77-upgrade` (see the
"Theia 1.58.4 → 1.77.0 upgrade" section above). Node 24, Electron 44.9.1, react 19
peers added, esbuild build, all three old fixes dropped. **Yarn workspaces were
kept** (they build cleanly on 1.77.0 — npm workspaces were not needed). The
`phase-1-foundation` 1.58.4 baseline remains as the fallback. Awaiting review before
merge.

## ✅ Monorepo convergence state (2026-11-19) — branch `main`
All parallel-agent work is merged, verified in-repo, and committed on `main`.

| Package / piece | Phase | Status | In-repo verification |
|---|---|---|---|
| `zeuide-branding` + browser/electron apps | 1 | ✅ | builds + serves, HTTP 200, title ZeuIDE |
| Theia 1.77.0 upgrade (Node 24, Electron 44, esbuild, react 19) | — | ✅ `main` | 1.58.4 kept as tag `baseline-theia-1.58.4` |
| `@zeuide/ai-gateway` | 3 | ✅ | 41 passed / 1 skipped |
| Phase 2 core IDE (scm, search, debug, task, output, keymaps, vsx-registry, plugin-ext/-vscode, …) | 2 | ✅ | esbuild 0 errors; serves 200; "Deploy batch of 32 accepted plugins"; modules bundled in src-gen |
| `@zeuide/tools-core` (review/test/docs/security/SQL/debug) | 7 | ✅ (core logic) | 82 passed |
| `@zeuide/indexer` (walk/chunk/embed/vector-search) | 5 | ✅ (core logic) | 39 passed |
| `docs/ARCHITECTURE.md`, `docs/RESEARCH.md`, `docs/LANGUAGES.md` | — | ✅ | — |

Total package tests: **162 passing, 1 skipped** (gateway 41/1 + tools-core 82 + indexer 39),
all offline. Root `yarn install` links all 4 workspaces cleanly.

### What's deliberately NOT done yet (honest)
These phases are the Theia-coupled UI integration — they wire the standalone packages into the
IDE and must be built sequentially on this foundation (they edit the shared app shell):
- **Phase 4** — ✅ DONE on branch `phase-4-ai-chat` (see the dedicated section below).
- **Phase 6** — Agent mode (Ask/Edit/Agent), multi-file edits, diffs, checkpoints, approval gates.
- **Phase 7 UI** — surface tools-core as commands/panels; **Phase 5 UI** — wire indexer + semantic search; live-model validation.
- **Phase 8** — specialized agents, dashboard, model manager UI.
- **Phase 9** — perf + security hardening + e2e tests. **Phase 10** — cross-OS packaging.
Cloud provider adapters and all AI tool prompts are unit-tested but **not yet validated against
a live model** (no local Ollama/LM Studio running in this environment).

---

## ✅ Phase 4 — AI chat, inline edit (Ctrl+K), code completion — branch `phase-4-ai-chat` (2026-11-19)

Wires the standalone `@zeuide/ai-gateway` into the Theia IDE through a **backend-only**
RPC service. New package: **`packages/zeuide-ai-chat`** (a real Theia extension with both
`frontend` and `backend` contribution entry points), added to `browser-app` and
`electron-app` deps with a workspace dependency on `@zeuide/ai-gateway`.

### What was built
- **AI Chat panel** — a Theia `ReactWidget` in the right side panel (activity-bar icon
  `codicon-hubot`, command `zeuide.ai.chat.toggle`, keybinding `Ctrl/Cmd+Alt+I`, View-menu
  entry). Message list (user/assistant), prompt box, **live token streaming** (tokens
  appended as they arrive over RPC), a **Stop** button that aborts the in-flight request
  (AbortSignal driven through the gateway), a **Clear** button, and a provider/model/health
  indicator that reads live status from the backend. Errors surface as real errors — no
  fabricated answers.
- **Inline edit (Ctrl+K)** — command `zeuide.ai.inlineEdit`, bound to `Ctrl/Cmd+K` with
  `when: editorTextFocus`. Takes the selection (or current line), asks for an instruction via
  quick input, streams a rewrite from the gateway (task `codegen`), shows an **Apply/Discard**
  confirmation (no silent change), and applies it with `editor.executeEdits` (normal undo
  reverts). Progress is cancelable.
- **AI code completion** — a Monaco `InlineCompletionsProvider` registered for all languages,
  rendering ghost text from the gateway (task `completion`). Gated behind preference
  `zeuide.ai.completion.enabled` (**default false**, toggles independently of chat),
  debounced (350 ms), and cancelled via the Monaco `CancellationToken` when superseded.
- **Preferences** (`PreferenceContribution`): `zeuide.ai.provider`
  (ollama/lmstudio/llamacpp/vllm/openai-compatible/gemini), `zeuide.ai.model`,
  `zeuide.ai.codeModel` (per-task override for completion/codegen), `zeuide.ai.baseUrl`,
  `zeuide.ai.completion.enabled`, `zeuide.ai.temperature`.

### Backend-only RPC design (follows docs/ARCHITECTURE.md invariant #1)
- All gateway construction, provider adapters, egress and secret handling live in
  `src/node/zeu-ai-service.ts` — the **only** file that imports `@zeuide/ai-gateway`. It runs
  in the Theia backend (Node) process.
- Exposed over Theia JSON-RPC (`RpcConnectionHandler`) at path `/services/zeuide-ai`. The
  connection handler hands the service the frontend's **client proxy**; streaming is delivered
  via a client callback (`onToken`/`onDone`/`onError`) keyed by `requestId`, and the awaited
  RPC method also resolves with the assembled result. Cancellation (which can't cross RPC as an
  `AbortSignal`) is a separate `cancel(requestId)` call that aborts the matching
  `AbortController` on the backend.
- The frontend derives a **non-secret** config (provider/model/baseUrl/completionEnabled) from
  preferences and pushes it to the backend via `configure(...)` on startup and on every
  `zeuide.ai.*` change. **API keys are never sent from the frontend** — cloud keys are resolved
  on the backend from `EnvSecretStore` (`ZEUIDE_*` env vars); local providers need none. OS
  keychain remains a documented TODO (per GATEWAY-NOTES.md).
- `src/common/protocol.ts` (shared by both layers) deliberately imports **no** gateway code —
  only plain interfaces — so the frontend bundle never pulls provider/egress code.

### Build + serve proof (actually run)
- `yarn install` — clean; links `zeuide-ai-chat` as a workspace, `prepare` builds it.
- `browser-app` build → esbuild **`[build/browser] Finished with 0 errors`** and
  **`[build/node] Finished with 0 errors`**.
- `electron-app` build → **0 errors** for browser, node and electron targets.
- Serve → `Theia app listening on http://127.0.0.1:3000`; `curl` returns **HTTP 200** and
  `<title>ZeuIDE</title>`. src-gen loads both modules:
  `zeuide-ai-chat/lib/browser/ai-chat-frontend-module` (frontend) and
  `zeuide-ai-chat/lib/node/ai-chat-backend-module` (backend).

### Security-split proof (the whole point of the architecture)
Grep of the compiled bundles for gateway/provider markers
(`ollamaEventsToChunks`, `createLMStudio`, `NoProviderError`, `EnvSecretStore`) and the Ollama
endpoint `/api/tags`:

| Bundle | gateway markers | `/api/tags` |
|---|---|---|
| `browser-app/lib/frontend/bundle.js` | **0** | **0** |
| `browser-app/lib/frontend/secondary-window.js` | **0** | — |
| `browser-app/lib/backend/main.js` | **19** | **1** |
| `electron-app/lib/frontend/bundle.js` | **0** | — |
| `electron-app/lib/backend/main.js` | **19** | — |

→ Gateway, provider adapters and API-key code exist **only** in the backend bundle.

### Live model test (REAL — not mocked)
A local Ollama was running but empty; `qwen2.5:0.5b` (~398 MB) was pulled, then a script that
constructs the **same** Gateway config as `zeu-ai-service.ts` streamed real completions:
- **chat/stream path**: `health {"ollama":{"ok":true,"latencyMs":37,"models":1}}`; streamed 4
  token chunks → assembled reply `"Hello, TypeScript!"`.
- **completion path** (`chatTask('completion', …)` + `collect`): returned
  `"function add(a: number, b: number): number {\n  return a + b;\n}"` with real usage
  `{promptTokens:61, completionTokens:20, totalTokens:81}`.

If no model had been present, the same path runs against the gateway `MockProvider` (the backend
falls back to a clearly-labelled `[mock]` provider when no real provider is reachable, and the
chat header shows `(mock)` so nothing masquerades as a model). Live validation here is **real**.

### Honest TODO
- **Diff-preview polish**: inline edit currently applies via a workspace edit after an
  Apply/Discard prompt (undo reverts). A side-by-side ghost-diff preview would be nicer.
- **Cloud key UI**: keys are read from backend env only; no in-IDE key entry / OS keychain yet.
- **Completion tuning**: fixed 350 ms debounce, single-provider routing, no caching/FIM-prompt
  specialisation; could use model-specific fill-in-middle formats and acceptance telemetry.
- **Token accounting**: usage is captured per request but not yet aggregated into a dashboard.
- Chat history is in-widget only (not persisted); no multi-conversation management yet.

## ✅ Update — Phase 4 + Agent-engine on `main` (2026-11-19)
- **Phase 4 (AI chat / inline Ctrl+K / completion)** merged. `packages/zeuide-ai-chat` — real
  Theia extension, gateway wired BACKEND-ONLY over RPC (client-callback streaming). Verified
  in-repo: esbuild 0 errors; serves HTTP 200 (ZeuIDE); **security split proven** (frontend 0
  gateway markers / backend 48); **LIVE Ollama stream** through the gateway returns "PONG"
  (qwen2.5:0.5b), health ok. Honest TODO: side-by-side diff preview, cloud-key UI/keychain,
  completion tuning, token-usage dashboard, chat history persistence.
- **`@zeuide/agents-core` (Phase 6/8 core)** merged — standalone orchestration engine:
  tool registry + 6 port-only tools, change-set checkpoint/rollback, Ask/Edit/Agent modes +
  approval gates, 8 specialized agents, orchestrator loop (events, budgets, cancel, retry),
  planner. 46 tests. Real FS/shell/UI + live-model validation deferred to the Theia wiring.

### Current `main` — 6 packages, 209 package tests passing
`zeuide-branding` · `zeuide-ai-gateway` (42) · `zeuide-tools-core` (82) · `zeuide-indexer` (39)
· `zeuide-agents-core` (46) · `zeuide-ai-chat` (Theia integration, live-verified).
IDE foundation (Theia 1.77, Phase 2 panels) builds + serves. baseline-theia-1.58.4 tag = fallback.

### Remaining (Theia-coupled, sequential — each edits the app shell)
- ~~Wire `zeuide-agents-core` into a Theia **Agent Mode** panel~~ — **DONE, see Phase 6 UI below.**
- Wire `zeuide-indexer` + `zeuide-tools-core` as panels/commands (semantic search, review/test/docs) — Phase 5/7 UI.
- Developer **dashboard** + **model manager** UI — Phase 8.
- ~~Perf + security hardening + e2e — Phase 9. Cross-OS packaging (deb/AppImage/Windows/macOS) — Phase 10.~~ — **both DONE (Phase 9 + Phase 10 sections below).**

## ✅ Phase 6 UI — Agent Mode (`packages/zeuide-agent-mode`, branch `phase-6-agent-mode`, 2026-11-19)

Wires the tested `@zeuide/agents-core` orchestration engine into Theia 1.77 with **REAL**
filesystem / command / approval port implementations, backed by `@zeuide/ai-gateway`. No fake
responses, no dead buttons, no auto-executing effects. Added to both apps (browser + electron).

### Backend-only design (same security model as Phase 4)
Everything heavy runs in the Theia **backend (node)** process; the frontend is a thin RPC panel.
- **Modules**: frontend `lib/browser/agent-mode-frontend-module`, backend
  `lib/node/agent-mode-backend-module`. One backend service instance per RPC connection
  (client-callback streaming + per-connection approval map + task sessions).
- **Shared RPC contract** (`src/common/agent-protocol.ts`) — plain data only; imports NO engine
  or gateway code, so the frontend bundle never sees provider/effect code or keys. Service:
  `configure` · `getStatus` · `listAgents` · `startTask(taskId, {agentId, mode, prompt})` →
  streams events · `approve(actionId, bool)` · `cancel(taskId)` · `listCheckpoints` ·
  `rollback(taskId, checkpointId)`. Client callbacks: `onEvent` (plan-created / step-started /
  tool-called / tool-result / approval-decided / step-finished / error / budget / cancelled /
  done), `onApprovalRequest` (round-trip), `onDone`, `onError`.

### The REAL port implementations (all backend/node)
- **`WorkspaceFileSystem`** (`src/node/workspace-fs.ts`) — node `fs/promises` **confined to the
  workspace root**: every path is resolved against the root and rejected if it escapes
  (`..`/absolute). Backs `read/write/delete/list/exists`; the engine wraps it in its
  `RecordingFileSystem` so every mutation is captured for checkpoint/rollback.
- **`NodeCommandRunner`** (`src/node/command-runner.ts`) — `child_process.spawn` (shell) rooted
  at the workspace, with timeout + `AbortSignal` kill. Runs **only** after the Approver allows
  `run_command` under the active policy.
- **RPC-bridged `Approver`** (in `agent-mode-service.ts`) — when the engine asks to approve a
  write/delete/command it pushes `onApprovalRequest(taskId, actionId, action)` to the frontend
  and **blocks** on a Promise resolved by the UI's `approve()` RPC. Includes a 5-min timeout +
  **default-deny**, and default-deny when no UI client is attached. Nothing side-effecting ever
  runs without an explicit approval under the policy.
- **`GatewayChatRunner`** (`src/node/gateway-chat-runner.ts`) — `ChatRunner` over the gateway,
  reusing the exact provider wiring of `zeu-ai-service` (provider/model/baseUrl from prefs,
  Ollama default, keys from backend env only). **Key finding:** the gateway's native Ollama
  adapter streams only text and drops `message.tool_calls`; moreover qwen2.5:0.5b reliably emits
  tool calls **non-streaming** but frequently omits them when `stream:true`. So for tool-enabled
  steps against Ollama the adapter issues a single **non-streaming** `/api/chat` and assembles
  the `tool_calls` into one `ChatChunk` the engine consumes identically; text-only calls
  (planning / Ask mode) keep the streaming path (and still recover any `tool_calls` from
  `chunk.raw`). Temperature defaults to 0 for deterministic tool-calling.
- **`ContextRetriever`** — a no-op (returns `[]`) so `search_context` stays honest until an index
  is built; wiring `@zeuide/indexer` is a documented TODO.

### Frontend panel (`src/browser/agent-mode-widget.tsx`)
ReactWidget in the left activity bar (`codicon-robot`, command `zeuide.agent.toggle`, keybinding
**Ctrl/Cmd+Alt+A**). Agent picker (the 8 agents) + mode picker (Ask/Edit/Agent) + task prompt +
Run/Stop. Live execution log (plan steps, tool calls with args, streamed assistant text, tool
results). **Inline approval prompts**: file write shows a +/- diff, delete shows the path,
command shows the command text — each with Approve / Reject; nothing executes until approved.
Checkpoint list with **Rollback** (restores files via the backend). Token/step usage footer.
Preferences: reuses `zeuide.ai.*` and adds `zeuide.agent.defaultMode` / `maxSteps` / `maxTokens`.

### Safety (enforced by the engine's PermissionPolicy)
Ask = no tools execute. Edit = writes/deletes require approval, commands denied. Agent =
writes/deletes/commands require approval. File ops confined to the workspace root. No provider
keys in the frontend bundle.

### Build + serve proof
- `yarn install` links the package; agent-mode `tsc -b` clean.
- **Browser app**: esbuild `[build/browser] Finished with 0 errors`, `[build/node] Finished with
  0 errors`. **Electron app**: browser + node + electron each `Finished with 0 errors`.
- `src-gen` confirms both modules bundled: frontend `agent-mode-frontend-module`, backend
  `agent-mode-backend-module`.
- Served browser app → **HTTP 200**, `<title>ZeuIDE</title>`, backend `listening` with no errors.

### Security-split proof (frontend `lib/frontend/bundle.js`)
My node-layer effect symbols are **absent** from the frontend bundle:
`NodeCommandRunner`=0, `WorkspaceFileSystem`=0, `GatewayChatRunner`=0, `ZeuAgentModeServiceImpl`=0,
`runOllamaNonStreaming`=0, `createOllama`=0, `createBuiltinRegistry`=0, `RecordingFileSystem`=0,
`Orchestrator`=0, `secretKeyProvider`/`EnvSecretStore`=0, `/api/chat`=0, `agents-core`=0. The
frontend-only pieces **are** present (`zeuide-agent-mode`=18, `ZEU_AGENT_SERVICE_PATH`=3,
`Agent Mode`=17). (`child_process` hits in the bundle are a Theia-core docs-URL string, not my
code.) Engine + gateway + keys + fs + shell live exclusively in the backend.

### REAL end-to-end agent run (the key proof)
Script `scripts/agent-run-proof.mjs` builds the **same** Orchestrator wiring the service uses
(real `WorkspaceFileSystem` rooted at a throwaway temp dir, `NodeCommandRunner`, the Ollama
`GatewayChatRunner`, the **developer** agent in **Agent** mode) against local Ollama
**`qwen2.5:0.5b`**. It uses an **AutoApprove** approver because it is headless — **the UI uses
the interactive RPC-bridged approver (nothing executes until the user clicks Approve).** Task:
`"Create a file named hello.txt with the exact content HELLO. You must call the write_file
tool."` Result (reproduced **3/3**, then a full clean run):
```
[event] plan-created: 1 step(s)
[event] step-started: [developer] Create a file named hello.txt ...
[event] tool-called: write_file  args={"path":"hello.txt","content":"HELLO"}
[event] approval-decided: write_file -> APPROVED
[event] tool-result: write_file  ok=true  "Created hello.txt (5 bytes)"
Token usage: {"promptTokens":1091,"completionTokens":47,"totalTokens":1138}
[PROOF] hello.txt exists on disk: true   →  cat: HELLO
[PROOF] model drove a tool call: true    change-log recorded 1 file op(s)
--- rolling back to checkpoint "ckpt_0" ---
[PROOF] rollback undid 1 op(s): write hello.txt
[PROOF] hello.txt exists after rollback: false
=== VERDICT: PASS — real model drove a real write_file -> real file on disk -> rollback removed it ===
```
So: a **REAL model** drove a **REAL `write_file`** tool call → a **REAL file on disk** (verified
by `cat`) → the event log + token usage populated → a **checkpoint rollback** removed the file.
Not a mock.

### Small-model notes (what we used + why)
- `qwen2.5:0.5b` advertises the `tools` capability and emits clean `write_file` calls at
  **temperature 0, non-streaming**. Its streaming tool-calls are unreliable, hence the adapter's
  non-streaming tool path.
- The LLM **planner** rephrases the task into its own step titles, which drops imperative detail
  and makes the 0.5b model answer in prose instead of tool-calling. So the service (and proof)
  execute the **user's original prompt** as a single focused step, and only adopt the planner's
  steps when it returns a genuine **multi-step** plan (capable models). Set `ZEU_PROOF_PLAN=1` to
  exercise the raw planner path. Imperative phrasing ("You must call the write_file tool") makes
  the 0.5b model near-deterministic.
- **Electron GUI** is not verifiable headless (no display) — the electron bundle builds with 0
  errors; the panel itself is validated in the browser target.

### Honest TODO
- **Parallel agents**: orchestrator runs steps sequentially (shared ContextBundle handoff); no
  parallel fan-out/merge yet.
- **Durable checkpoints**: change-log + checkpoints are in-memory per task session (kept alive for
  rollback); no on-disk snapshots across IDE restarts.
- **Richer diffs**: the write diff renders the full new content as added lines (the engine's
  `PendingAction` doesn't carry prior content, and a UI diff should read the current file + use a
  real line-diff / Monaco diff editor). Delete/command previews are text.
- **Indexer context**: `search_context` is a no-op; wire `@zeuide/indexer`'s `Retriever`
  (embeddings + vector store) and index the workspace for real retrieval quality.
- **Larger model recommended**: for multi-step plans and complex tasks, pull e.g.
  `qwen2.5-coder:1.5b`; the 0.5b is proven for single-tool tasks but thin for real planning.
- **Streaming assistant text** during a tool step is captured, but a dedicated per-step transcript
  and a persisted task history are not yet built.

## ✅ Phase 5/7 UI — Semantic Search + AI dev tools (`packages/zeuide-ai-tools`, branch `phase-57-tools-ui`, 2026-11-19)

Surfaces the already-built, tested `@zeuide/indexer` (Phase 5 — semantic project
search) and `@zeuide/tools-core` (Phase 7 — 6 AI dev tools) in the Theia 1.77.0
IDE, backed by `@zeuide/ai-gateway`. REAL integration against local Ollama — no
mocks, no dead buttons.

### What was built
New Theia extension **`zeuide-ai-tools`** (frontend + node), added to both apps
(`browser-app`, `electron-app`) and the root `prepare` script. Also added the
indexer + tools-core builds to `prepare`.

- **A) Semantic Search panel (Phase 5 UI)** — an activity-bar view
  (`search-widget.tsx`, left panel, `ctrlcmd+alt+s`) with a query box, a
  **Build / Refresh** button and a **Rebuild** (full) button with live progress,
  a status line (indexed file/chunk count + embed model + real vector
  dimension), and a ranked results list. Clicking a result opens the file at the
  chunk's line via `EditorManager`.
- **B) AI dev-tool commands (Phase 7 UI)** — editor **commands + context-menu
  submenu + command-palette** entries acting on the current selection (or whole
  file): *Review Selection, Generate Tests, Generate Docs, Security Scan,
  Explain, SQL Assistant, Explain Error…*. Raw model text streams into the
  **"ZeuIDE AI Tools" output channel**; Review/Security structured findings
  (severity/line/message) are rendered in the channel **and published as Theia
  problem markers** (`ProblemManager`) so each is clickable in the Problems view
  and reveals its line. Retrieved project context (from the index, when one
  exists) is fed into the tool prompts via tools-core's `assembleContext` budget
  assembly — the payoff of pairing both packages.

### Backend-only design (same security model as Phases 4/6)
All gateway/model/index/embedding work runs in the Theia **backend (node)**
process; the frontend is thin over JSON-RPC with client-callback streaming,
mirroring `zeu-ai-service.ts`.

- `src/common/protocol.ts` — plain-data RPC contract only. No `@zeuide/*` engine
  imports; the two services (`IndexService`, `ToolsService`) + client callbacks
  are erased interfaces.
- `src/node/zeu-tools-gateway.ts` — the ONLY gateway owner (singleton). Reuses
  the ai-chat gateway-config pattern (provider/model/baseUrl from `zeuide.ai.*`
  prefs, Ollama default, keys backend-only via `EnvSecretStore`). Builds the two
  adapters: an `EmbeddingProvider` over `gateway.embedTask` (for the indexer) and
  a `ChatRunner` over `gateway.chatTask` (for the tools), pinning the real chat
  model so tools-core's advisory `model:'default'` never reaches the provider.
- `src/node/workspace-index-store.ts` — singleton owning the
  `InProcessVectorStore` per workspace root, persisted at `<root>/.zeuide/index.db`;
  shared by both services (a search and a tool run see the same in-memory index).
- `src/node/index-service.ts` / `tools-service.ts` — per-connection RPC facades
  (own client callback + in-flight/cancel maps).
- Embeddings model via `zeuide.ai.embedModel` pref (default `nomic-embed-text`);
  the other `zeuide.ai.*` keys are reused from the ai-chat schema (not redeclared).

### Build + serve proof (actually run)
- `yarn install` links `zeuide-ai-tools` (symlink in `node_modules/`) and builds
  `@zeuide/indexer` + `@zeuide/tools-core` + the extension.
- **Browser build**: esbuild `[build/browser] Finished with 0 errors` +
  `[build/node] Finished with 0 errors`.
- **Electron build**: `[build/browser]`, `[build/node]`, `[build/electron]` all
  **Finished with 0 errors**.
- **Serve**: `theia start` → `Theia app listening on http://127.0.0.1:3000` →
  `curl` **HTTP 200**, `<title>ZeuIDE</title>`. No backend errors in the log for
  the new modules.
- `src-gen/frontend/index.js` loads `zeuide-ai-tools/lib/browser/ai-tools-frontend-module`;
  `src-gen/backend/server.js` loads `…/lib/node/ai-tools-backend-module`.

### Security-split proof (frontend bundle, `lib/frontend/*.js`, excluding `.map`)
Grep of the FRONTEND bundle for engine/gateway effect symbols → **0 matches**
each: `createOllama`, `InProcessVectorStore`, `/api/chat`, `/api/embed`,
`EnvSecretStore`, `embedTask`. The BACKEND bundle (`lib/backend/*.js`) **does**
contain `createOllama`, `InProcessVectorStore`, `/api/embeddings`. Clean split.

### REAL search proof (`scripts/search-proof.mjs`, hits Ollama)
Replicates the IndexService wiring (gateway → `embedTask` adapter → Indexer →
InProcessVectorStore → Retriever), indexes a 3-file temp workspace, runs real
searches. Model **`nomic-embed-text`** (`ollama pull nomic-embed-text`), **REAL
vector dimension 768**:
```
[proof] embed model = nomic-embed-text  REAL vector dimension = 768
[proof] indexed 3 files, 3 chunks → /tmp/zeuide-search-*/.zeuide/index.db
[proof] search("where is user authentication handled?") → 3 ranked hits:
   0.6391  auth.ts:1-7   import { sha256 } … Verifies a user's credentials…
   0.4024  logger.ts:1-2 …
   0.3636  cart.ts:1-6   …
[proof] search("compute the price of items in the basket") → 3 ranked hits:
   0.5938  cart.ts:1-6   // Shopping cart with line items and a running total…
   0.3896  auth.ts:1-7   …
```
Correct semantic ranking (auth query → `auth.ts` top; basket query → `cart.ts`
top), from real 768-dim embeddings — not a mock.

### REAL tool proof (`scripts/tools-proof.mjs`, hits Ollama)
Replicates the ToolsService wiring (gateway → `chatTask` ChatRunner adapter) and
runs the tools-core **Review** tool over a SQL-injection-prone snippet against
**`qwen2.5:0.5b`**:
```
[proof] review.parseError = false
[proof] review.findings = 3
   [high] security @13: …can lead to SQL injection.  ↳ Add a parameter…
   [high] smell @15: …   [high] style @16: …
--- raw model reply (first 500) ---  ```json { "findings": [ { "severity":"high",
   "category":"security", "line":13, "message":"…SQL injection.", … } … ] } ```
```
Real model, real streamed reply, real parsed structured findings
(`parseError=false`, 3 findings with severity/category/line/message/suggestion).
Explain (documentation) returns real JSDoc for the snippet. The 0.5b model's
content quality is thin (expected); for sharper findings pull
`qwen2.5-coder:1.5b` or use the already-present `qwen2.5:latest` (7.6B) /
`qwen3.5:9b` by setting `zeuide.ai.model`.

### Honest TODO
- **Problem-marker polish**: markers use a fixed line span (char 0–200) and the
  review/security `MARKER_OWNER` is overwritten per run; no per-file marker
  history or inline quick-fixes yet.
- **Result surface**: tool output goes to an `OutputChannel` (simple, legitimate)
  rather than a rich result webview/widget; a webview with per-finding "reveal"
  buttons and copy-to-editor for generated tests/docs is a future upgrade.
- **Large-repo indexing perf**: `InProcessVectorStore` is brute-force cosine over
  an in-memory JSON-persisted array, and embedding is one HTTP call per input on
  Ollama — fine for small/medium repos, slow for very large ones (sqlite-vec /
  LanceDB + batched embeddings is the indexer's documented next step).
- **Embed-model requirement**: semantic search needs an embed-capable model
  pulled (`ollama pull nomic-embed-text`); without one the probe fails and the
  panel surfaces the real error (no silent fallback to a fake vector).
- **Watch-mode reindex**: indexing is on-demand (Build/Refresh/Rebuild). The
  indexer is incremental (hash + mtime), but there is no file-watcher auto
  reindex yet.
- **GUI not verifiable headless**: the electron bundle builds with 0 errors but
  the panels/commands are validated in the browser target + the REAL proof
  scripts; no headless display to click the UI.

## ✅ Phase 8 — Developer Dashboard + AI Model Manager (`packages/zeuide-dashboard`, branch `phase-8-dashboard`, 2026-11-19)

New Theia extension (frontend + node), depends on `@zeuide/ai-gateway`. Added to
root `prepare` and both apps (browser + electron). Two backend services exposed
over JSON-RPC, two frontend views, one shared usage singleton.

### What was built
**A) AI Model Manager** (`src/node/model-manager-service.ts`, view
`src/browser/model-manager-widget.tsx`, left activity-bar, `Ctrl/Cmd+Alt+M`):
- **List models** per provider — Ollama via `/api/tags` enriched with size,
  context length, parameter size, quantization and capabilities; other providers
  via the gateway `listModels()`.
- **Model details** via Ollama `/api/show` (context length, embedding length,
  architecture, params) — `src/node/ollama-admin.ts`.
- **Download** a model via Ollama `/api/pull` with REAL streamed progress %
  (NDJSON parsed with the gateway's `parseNDJSON`/`readableToBytes`, pushed to
  the frontend via a client callback keyed by requestId — the Phase 4 streaming
  pattern), plus **Remove** via `/api/delete`.
- **Test provider connection** — gateway `health()` → ok + latency + model count;
  **Provider status list** across ollama/lmstudio/llamacpp/vllm/openai-compatible/
  gemini with status dots from real health probes.
- **Select default model** + **per-task model overrides** — written to
  `zeuide.ai.model` and a new `zeuide.ai.tasks` map preference (so the rest of
  the IDE picks them up).
- **Custom OpenAI-compatible base URL** + **API keys** — keys go to the backend
  via `setApiKey` and are **never returned** to the browser (write-only field);
  held in-process for the session (OS-keychain persistence is a documented TODO).

**B) Developer Dashboard** (`src/node/dashboard-service.ts`, view
`src/browser/dashboard-widget.tsx`, main area, `Ctrl/Cmd+Alt+D`): cards for AI
providers + local models (live), AI tasks & tokens (UsageTracker), git status,
workspace statistics, recent projects / open files, and a Quick-Actions row.

### Backend-only design (same security model as Phases 4/6/5-7)
All provider/network/key/fs/git work is in `src/node`. The two `common/*-protocol.ts`
files are plain data only (no gateway import). The frontend talks RPC and holds a
client callback for pull-progress streaming. API keys are backend-only and
write-only from the UI.

### Build + serve proof (actually run)
- `yarn install` links `zeuide-dashboard`; **browser build** `Finished with 0 errors`
  (browser + node); **electron build** `Finished with 0 errors` (browser + node +
  electron).
- Serve → `curl http://127.0.0.1:3000/` → **HTTP 200**, `<title>ZeuIDE</title>`;
  backend log clean (`Theia app listening on http://127.0.0.1:3000`).
- `src-gen` references `zeuide-dashboard/lib/browser/dashboard-frontend-module`
  (frontend) and `.../lib/node/dashboard-backend-module` (backend).

### Security-split proof (frontend `lib/frontend/*.js`, excluding `.map`)
Grep count in the FRONTEND bundle = **0** for every one of:
`createOllama`, `/api/pull`, `/api/tags`, `/api/delete`, `/api/show`,
`EnvSecretStore`, `OllamaAdmin`, `usageTracker`. The same strings appear only in
`packages/zeuide-dashboard/lib/node` (createOllama×3, /api/pull×6, /api/tags×11,
/api/delete×6, /api/show×6, EnvSecretStore×4) — provider/key code never ships to
the browser.

### REAL model-manager proof (`scripts/model-manager-proof.mjs`, live Ollama)
Instantiates the ACTUAL compiled `ModelManagerServiceImpl` and drives it against
the running Ollama. Representative output:
- **(a) listModels** — real `/api/tags`: `qwen2.5:0.5b` 379.4 MB ctx=32768
  494.03M Q4_K_M caps=[completion,tools]; `nomic-embed-text:latest` 261.6 MB
  ctx=2048 caps=[embedding]; plus `qwen2.5:latest` 4.4 GB and `qwen3.5:9b` 6.1 GB.
- **(b) getProviders** — real probes: `ollama local reachable=true 10ms 4 models`;
  llamacpp/vllm `reachable=false (fetch failed)`; gemini `cloud reachable=false`.
- **(c) testProvider("ollama")** — `ok=true latency=5ms models=4`.
- **(d) showModel("qwen2.5:0.5b")** — real `/api/show`: contextLen=32768,
  embeddingLen=896, params=494.03M, quant=Q4_K_M, arch=qwen2, caps=completion,tools.
- **(e) pullModel("qwen2.5:0.5b")** — real `/api/pull` streaming on an
  already-present model: **10 progress lines**, final `success`; distinct status
  lines include `pulling manifest`, per-layer `pulling <digest> 100%`,
  `verifying sha256 digest`, `writing manifest`, `success`. Proves the
  streaming-progress path returns real status without a heavy download.

### Dashboard panels — real data vs TODO (honest)
- **Providers + local models**: REAL (live health probes + `/api/tags`).
- **Workspace statistics**: REAL (bounded backend file walk, language breakdown).
- **Git status**: REAL (`git status --porcelain=v2 --branch` → branch, head,
  ahead/behind, dirty count).
- **Recent projects / open files**: REAL (`WorkspaceService.recentWorkspaces()` +
  `EditorManager.all`). "Open files" are the currently-open editors; a dedicated
  recent-files history is a possible enhancement.
- **Active AI tasks + tokens**: PARTIAL by design. A shared backend `UsageTracker`
  singleton is wired to the Model Manager (model pulls appear as real active/
  completed tasks). Cross-package **token aggregation** from ai-chat / agent-mode /
  ai-tools is **NOT yet wired** — those services would each need a one-line
  `usageTracker.start/finish` call added (the struct already carries prompt/
  completion/total tokens, so it is additive). Until then token totals read 0
  unless a tracked op reports tokens.
- **Quick actions**: REAL — each button runs the first existing command id
  (AI Chat `zeuide.ai.chat.toggle`, Agent Mode `zeuide.agent.toggle`, Model
  Manager `zeuide.modelManager.toggle`, Semantic Search `zeuide.search.toggle`,
  New File / New Terminal via core command fallbacks).

### Honest TODO
- **Token aggregation** across ai-chat/agent-mode/ai-tools (see above).
- **API-key persistence**: keys are backend-only but in-memory for the session;
  OS-keychain storage (keytar / Theia CredentialsService) is the documented next
  step (same TODO the gateway's secret-store notes).
- **Pull/remove are Ollama-only**: `/api/pull` and `/api/delete` are Ollama
  management endpoints; for other providers the Manager still lists/health-tests
  but download/remove return a clear "Ollama only" error (honest, not a dead button).
- **GUI not verifiable headless**: both bundles build 0 errors and the backend
  serves 200; the widgets/commands are validated via the browser build + the REAL
  proof script, but there is no headless display to click the UI.

---

## Phase 9 — security + privacy hardening + e2e (branch `phase-9-hardening`)

Implements the spec's non-negotiables with REAL enforcement (not theater):
**never send source code to cloud AI providers without the user's configured
permission**, and the foundations for **never run AI commands without an approval
policy** (workspace trust). Single fail-closed egress chokepoint + consent +
local-only mode + secret scanning + workspace trust + append-only audit, wired
into the real ai-chat call path and proven end-to-end.

### What `@zeuide/security` enforces (new standalone core package)

Framework-agnostic (`packages/zeuide-security`, ESM, strict, vitest). No Theia/
Electron/DOM imports — the backend owns the single instances.

- **EgressPolicy (FAIL-CLOSED)** — `checkEgress(providerId, isLocal, meta)` and
  `requireEgressAllowed(...)` (the chokepoint, THROWS `EgressDeniedError`).
  Decision order: (1) local → allow; (2) local-only mode → deny; (3) cloud +
  recorded consent → allow; (4) cloud, no consent (default) → **deny**.
- **ConsentStore** — per-provider, optional per-workspace (global grant covers
  all workspaces; workspace grant covers only that one). grant/revoke/list/clear.
- **Local-only mode** — `setLocalOnly(true)` forces ALL cloud denied regardless
  of consent; local providers unaffected.
- **SecretScanner** — `scan(text)` detects AWS keys, GitHub/GitLab/Slack tokens,
  OpenAI/Anthropic/Google keys, PEM private-key blocks, JWTs, `password=`/
  `api_key=` assignments, and high-entropy strings; findings carry line/column
  offsets + a `redacted` form; `redact(text)` masks them all.
- **WorkspaceTrust** — `isTrusted(root)` fail-closed (unknown ⇒ untrusted);
  grant/revoke; `WorkspaceTrustStore` interface (in-memory impl; disk adapter is
  a thin wrapper). Untrusted ⇒ no command exec / no AI auto-actions.
- **AuditLog** — append-only structured events (timestamp, actor, action, target,
  decision) via an injectable sink: `InMemoryAuditSink` (queryable) + a documented
  `FileAuditSink` (JSONL). Records every egress decision, consent change and
  secret-block.

**Unit tests:** `npm test` → **42 passed / 0 failing, offline**. Covers: cloud
denied by default; grant→allow, revoke→deny; workspace-scoped vs global consent;
local-only overrides consent; each secret category + redaction + entropy;
trust gating + fail-closed default; audit append/query/append-only.

### Where the egress gate is WIRED (real call path)

`packages/zeuide-ai-chat/src/node/zeu-ai-service.ts` (the backend AI service — the
only place provider egress happens for chat/edit/completion):

- A single backend-owned `EgressPolicy` + `InMemoryConsentStore` + `SecretScanner`
  + `AuditLog`. New `enforceEgress(messages, task)` runs **before any network I/O**
  in both `chat()` and `complete()`:
  1. `requireEgressAllowed(providerId, isLocal, meta)` — a CLOUD provider with no
     consent (or local-only mode) **throws `EgressDeniedError` before a socket
     opens**; the error is delivered to the UI via `client.onError` (no silent
     send). LOCAL (Ollama) passes freely.
  2. `SecretScanner.scan` over the outgoing messages — local calls are scanned for
     audit only (never blocked, nothing leaves the machine); cloud calls honour
     `secretScanPolicy` (`off`/`warn`/`block`, `block` throws `SecretExposureError`).
- New preferences: `zeuide.security.localOnly` (boolean) and
  `zeuide.security.secretScanPolicy` (off/warn/block), pushed to the backend via
  `configure()` on change.
- New backend-only RPC + commands: `grantConsent` / `revokeConsent` /
  `getSecurityStatus` / `scanForSecrets`, surfaced as commands *AI Security: Grant/
  Revoke Cloud Egress Consent…*, *Show Status*, *Check Active Editor for Exposed
  Secrets*. Granting consent is the sanctioned path that FEEDS the gate; it cannot
  bypass it. `@zeuide/security` added as an ai-chat dependency.

**Security split proven (Verify #4):** the egress/consent/secret-scanner
enforcement symbols (`requireEgressAllowed`, `EgressPolicy`, `InMemoryConsentStore`,
`SecretScanner`, `shannonEntropy`, `EgressDeniedError`) appear **0 times** in the
browser **and** electron frontend bundles (`src-gen/frontend/*.js`, excl `.map`).
They live only behind the backend RPC service — the frontend cannot reach a
provider or flip the gate.

### Documented-TODO (one-line guard not yet added)

Not yet guarded, by time — the exact guard is documented in
`packages/zeuide-security/SECURITY-NOTES.md`:

- **`zeuide-agent-mode`** (`src/node/gateway-chat-runner.ts`) — add
  `egress.requireEgressAllowed(provider.id, isLocalProvider(provider.id, baseUrl), …)`
  immediately before the gateway `chat(...)` call.
- **`zeuide-ai-tools`** (`src/node/zeu-tools-gateway.ts`) — same guard in the
  `chatRunner` adapter and the embeddings path.

These backends today only default to the LOCAL Ollama provider, so they do not
currently egress to cloud; the guard makes that structural, not incidental. The
clean end-state is a single backend-wide `EgressPolicy`/`ConsentStore`/`AuditLog`
binding shared across all three services (mirrors the blueprint `SecurityService`).

### e2e proof — `yarn e2e` (`scripts/e2e-phase9.mjs`)

Three stages, all asserted; **ALL CHECKS PASSED** (exit 0). Captured output:

```
=== STAGE 1 — browser app serves (HTTP 200 + title ZeuIDE) ===
  ✓ backend reported: Theia app listening on http://127.0.0.1:3000
  ✓ GET / -> HTTP 200 (expected 200)
  ✓ served <title> = ZeuIDE (expected ZeuIDE)
  ✓ server shut down cleanly (port closed)
=== STAGE 2 — LOCAL Ollama chat streams real text (egress allows local) ===
  ✓ Ollama healthy at http://localhost:11434 (4 models)
  ✓ egress gate ALLOWED local provider with no consent
  ✓ local model streamed real text (15 chars): "ZEUIDE_LOCAL_OK"
=== STAGE 3 — CLOUD call blocked-then-consented (real gate, mock cloud server) ===
  ✓ gemini classified as CLOUD
  ✓ cloud BLOCKED with no consent (threw EgressDeniedError)
  ✓ no socket opened while blocked (mock hits unchanged: 0)
  ✓ user granted cloud egress consent for "gemini"
  ✓ cloud ALLOWED after consent (no gate error)
  ✓ socket opened to (mock) cloud after consent (mock hits: 1)
  ✓ real streamed text returned after consent: "ZEUIDE_CLOUD_OK"
  ✓ audit recorded egress decisions (deny=1, allow=1)
```

The cloud stage uses a REAL `GeminiProvider` pointed at a LOCAL mock "cloud"
server (no paid endpoint touched). The mock's hit counter proves the fail-closed
gate throws **before any socket opens**, and that consent then lets a real request
through. Stages 2–3 drive the SAME `@zeuide/ai-gateway` + `@zeuide/security`
classes and the identical guard order as the wired service (the compiled lib's
extensionless ESM imports can't load under bare Node, same reason
`scripts/agent-run-proof.mjs` inlines its ports); the real wiring is proven
separately by the build + the security-split grep.

### Perf / robustness audit (honest — mostly verification)

Reviewed the already-implemented guarantees; all verified present, no fabricated
numbers:

- **Streaming is non-blocking.** Tokens are pushed over RPC via `client.onToken`
  as the gateway yields; the UI renders incrementally and the method promise
  resolves only at end-of-stream. (ai-chat `chat()`.)
- **AbortSignal cancellation.** `chat()` registers an `AbortController` per
  `requestId`; `cancel(requestId)` aborts it (an `AbortSignal` can't cross RPC, so
  cancel is a separate call). `complete()` aborts on its own timeout. Abort is
  treated as non-error (delivers partial text), and the gateway never falls back
  on caller cancellation.
- **Per-request timeout.** The Gateway is built with `defaultTimeoutMs: 120_000`
  (chat/edit) applied inside `streamWithControl`; `complete()` adds a tight 8 s
  timeout. A hung provider is bounded, not infinite.
- **Provider fallback.** `Gateway.chatTask` tries candidate routes in order and
  falls back only when a candidate fails BEFORE its first chunk (mid-stream
  failure re-throws, since partial output was delivered).
- **Offline with local models.** Ollama is the default; when no real provider can
  be constructed the service falls back to a clearly-labelled `MockProvider`
  (`usingMock` surfaced in status) — never a fake answer masquerading as a model.
- **Gap found + FIXED.** The security pre-flight (`enforceEgress`) is placed
  before the stream is built AND deletes the in-flight entry on a pre-flight throw,
  so a blocked request neither opens a socket nor leaks an `AbortController` into
  the in-flight map. Completion's pre-flight throw is caught and yields an empty
  suggestion (fail-closed: a cloud-blocked completion simply produces nothing).

### Verify (actually run)

1. `@zeuide/security` `npm test` → **42 passed, offline**.
2. `yarn install` clean; browser build esbuild **`Finished with 0 errors`**
   (browser+node); electron build **0 errors** (browser+node+electron).
3. Serve → `Theia app listening on http://127.0.0.1:3000` → HTTP **200**,
   `<title>ZeuIDE</title>`, clean shutdown.
4. **Security split**: 0 enforcement symbols in browser+electron frontend bundles.
5. **e2e** `yarn e2e` → ALL CHECKS PASSED (local streams; cloud blocked-then-
   consented).

### Honest TODO (Phase 9)

- **agent-mode + ai-tools guard** — the one-line `requireEgressAllowed` is
  documented but not yet added (they only reach local Ollama today).
- **Single shared EgressPolicy** across ai-chat/agent-mode/ai-tools (today ai-chat
  owns its own instance).
- **Keychain persistence** — consent + API keys are in-memory per process; disk +
  OS-keychain adapters are documented in SECURITY-NOTES.md, not yet shipped.
- **Disk-backed trust + audit** — `FileAuditSink` and a disk trust store adapter
  are defined; the Node bindings pointing them at `.zeuide/` are TODO.
- **Warn-policy UI surfacing** — secret `warn` findings are logged + audited;
  surfacing them as a non-blocking chat banner (vs the current log/audit) is a
  small UI follow-up. `block` already surfaces a real error to the UI.

## ✅ Phase 10 — cross-OS packaging — branch `phase-10-packaging` (2026-11-19)

Turns the Theia Electron app (`zeuide-app/electron-app`) into installable desktop
artifacts for all three OSes via **electron-builder 24.13.3**. No stubs — a real
AppImage **and** a real `.deb` were built and inspected in this repo.

### Artifacts (per OS)
| OS | Targets | Built here? |
|---|---|---|
| Linux | `.AppImage` (portable) + `.deb` (apt) | ✅ both, real |
| Windows | NSIS installer `.exe` + portable `.exe` | config only — needs Windows runner |
| macOS | `.dmg` + `.zip` (x64 + arm64) | config only — needs macOS runner |

electron-builder **cannot** cross-build a notarizable mac `.app`/`.dmg` off macOS,
and NSIS is only reliable on Windows/Wine — so Windows + macOS build in the CI
matrix (`.github/workflows/package.yml`, ubuntu-22.04 / windows-2022 / macos-14),
each on its native runner. Linux builds anywhere.

### What was built
- **Icons (real, no imagemagick).** `scripts/gen-icons.mjs` renders the ZeuIDE
  "Zeus bolt" mark (white lightning bolt on a `#7C5CF6`→`#5B3CC4` gradient tile,
  4× supersampled) in **pure Node** — a from-scratch PNG encoder (hand-rolled
  CRC32 + zlib), ICO (PNG-framed, 6 sizes) and ICNS (PNG-typed, 7 entries)
  writers. Emits `icon.png` (1024²), `icon.ico`, `icon.icns`, the Linux PNG set
  (16→1024) and an `icon.svg` source. Canonical copies in
  `packages/zeuide-branding/assets/`, build copies in
  `zeuide-app/electron-app/resources/`. `--verify` checks every header.
- **`electron-builder.yml`** — appId `dev.zeuide.ZeuIDE`, productName ZeuIDE,
  `executableName: zeuide`; all six targets; Linux `category=Development` +
  desktop entry + deb `depends`; NSIS (non-oneClick, choose-dir, shortcuts);
  dmg layout; mac `hardenedRuntime` + entitlements.
- **Monorepo-hoisting fix.** Yarn workspaces hoist `node_modules` to the repo
  root, but electron-builder packages from the app dir. The config pulls the real
  runtime/native modules in with `files: - from: ../../node_modules`
  (@vscode/ripgrep, node-pty, drivelist, native-keymap, @parcel/watcher, nsfw,
  find-git-repositories, @vscode/windows-ca-certs). `asar: true` with `**/*.node`
  + each native module `asarUnpack`-ed. `npmRebuild: false` — native ABI is
  rebuilt for Electron by `theia rebuild:electron` in `package:pre`, not by
  electron-builder.
- **Scripts.** electron-app: `package:pre` (prod build + `download:plugins` +
  `rebuild`), `package:dir`, `dist:linux|win|mac|dist`. Root: `icons`,
  `package:verify`, `package:pre`, `dist:linux|win|mac`.
- **Preflight** `scripts/package-verify.mjs` — 34 checks over config, app entry,
  icon binaries, entitlements and referenced files, no heavy build. **34/34 pass.**
- **`docs/PACKAGING.md`** + root **LICENSE** (MIT, referenced by the NSIS target).

### Build proof (actually run, on this machine)
Linux, Electron 44.9.1, electron-builder 24.13.3:

- **`--dir` assembly** (`package:dir`) → `dist/linux-unpacked/` **564 MB**,
  `app.asar` 257 MB. `asar list` confirms the app entry
  (`lib/backend/electron-main.js`), `src-gen/**`, and the hoisted native modules
  (`node-pty`, `@parcel/watcher`, …) are inside; `.node` addons are correctly
  unpacked to `app.asar.unpacked`. Executable renamed to `zeuide`.
- **Full `dist:linux`** → two real installers:
  - **`ZeuIDE-0.1.0-x86_64.AppImage` — 198 MB** (`file`: ELF 64-bit executable).
  - **`ZeuIDE-0.1.0-amd64.deb` — 123 MB** (`file`: Debian package 2.0, xz). `dpkg-deb -I`:
    MIT, maintainer, homepage, `Installed-Size 576672`, correct `Depends`
    (libgtk-3-0, libnotify4, libnss3, …). `dpkg-deb -c`: installs `zeuide.desktop`
    + the full hicolor icon set (16→1024, named `zeuide.png`) + the `zeuide` binary.

### Verify (actually run)
1. `yarn icons` → all icon binaries emitted; `gen-icons.mjs --verify` → **ICONS OK**.
2. `yarn package:verify` → **PACKAGING PREFLIGHT PASSED — 34/34**.
3. `electron-builder --dir` → unpacked app assembled (exit 0), asar contents verified.
4. `electron-builder --linux` → **AppImage (198 MB) + deb (123 MB)** produced (exit 0),
   both validated with `file` / `dpkg-deb`.
5. `yarn.lock` updated to carry the electron-builder tree (so CI `--frozen-lockfile` holds).

### Honest notes / TODO (Phase 10)
- **Built on Node 20.20.2 here** (the repo pins Node 24; `@zeuide/agents-core`
  declares `engines.node >=24`). Packaging never executes agents-core, so the
  build is unaffected; installs here used `--ignore-engines`. CI pins **Node 24**.
- **Native rebuild not exercised locally.** `native-keymap` needs `libxkbfile-dev`
  / `libx11-dev` headers that aren't on this box, so `theia rebuild:electron`
  (inside `package:pre`) wasn't run here — the `--dir`/`--linux` builds packaged
  the already-present addons (`npmRebuild: false`). CI installs those headers and
  runs `package:pre`, so its artifacts are ABI-rebuilt for Electron. **The two
  Linux installers above are structurally real and install cleanly; a from-clean
  CI run is what certifies the native ABI.**
- **Windows + macOS** are config-complete but unbuilt here (need their runners).
- **Unsigned.** No code signing / notarization; `CSC_*` / `APPLE_*` secrets wire
  it in automatically (see `docs/PACKAGING.md`). CI sets
  `CSC_IDENTITY_AUTO_DISCOVERY=false` so unsigned builds pass.
- **deb package name** is `zeuide-electron-app` (from the npm package name);
  renaming to a plain `zeuide` would ripple through workspace references, so it
  was left — the binary, desktop id and icons are all `zeuide`.

## ✅ Phase 9 follow-up — egress guard wired into agent-mode + ai-tools (2026-11-19)

Closes the Phase 9 "documented-TODO one-line guard": the fail-closed egress gate
+ secret scan (previously enforced only in `zeuide-ai-chat`) now also guards the
agent-mode and ai-tools backends. Both compile clean; proven by a new script.

- **`zeuide-agent-mode`.** `@zeuide/security` added as a dependency. The service
  now holds its own `EgressPolicy` + `InMemoryConsentStore` + `AuditLog` +
  `SecretScanner` and an `enforceEgress(messages, task)` that mirrors
  `zeu-ai-service`. `GatewayChatRunner` gained an injected `egressGuard` called
  once at the top of `run()` — covering BOTH the streaming (`provider.chat`) and
  the non-streaming Ollama (`/api/chat` fetch) paths, so a blocked request opens
  no socket. `configure()` reads new optional `localOnly` / `secretScanPolicy`
  config fields.
- **`zeuide-ai-tools`.** Same dependency + instances. `enforceEgress` now guards
  BOTH gateway adapters: `chatRunner().run` before `gw.chatTask`, and
  `embeddingProvider().embed` before `gw.embedTask` (embeddings of source can
  carry secrets to cloud too).
- **Config.** `ZeuAgentConfig` and `AIToolsConfig` gained optional
  `localOnly?: boolean` + `secretScanPolicy?: 'off'|'warn'|'block'`
  (backward-compatible; default `localOnly=false`, `secretScanPolicy='warn'`).

### Verify (actually run)
- `yarn --cwd packages/zeuide-agent-mode build` and `…/zeuide-ai-tools build` →
  `tsc -b` **0 errors**.
- **`node scripts/egress-guard-proof.mjs`** → **EGRESS GUARD PROOF PASSED, 21/21**:
  for each actor (agent-mode, ai-tools) local passes, cloud is blocked
  fail-closed (`EgressDeniedError`) before dispatch, consent then allows,
  local-only overrides consent, a planted AWS-shaped key triggers
  `SecretExposureError` on cloud `block` but never on local — plus a structural
  grep confirming the guard is on the real compiled call path
  (`egressGuard`/`enforceEgress` before `chatTask`/`embedTask`).

### Still open (unchanged from Phase 9)
- **Disk/keychain persistence** of consent + trust + audit (adapters defined,
  Node bindings to `.zeuide/` still TODO).
- **Config plumbing.** `localOnly`/`secretScanPolicy` are honoured by the
  backends; pushing them from the frontend preferences into the agent-mode /
  ai-tools `configure()` RPC (as ai-chat already does) is a small follow-up —
  though now mostly moot, since ai-chat sets the policy on the shared spine that
  all three read.

## ✅ Phase 9 follow-up #2 — single process-shared security spine (2026-11-19)

Closes the "single backend-wide `EgressPolicy`/`ConsentStore`" TODO. All three
backends (ai-chat, agent-mode, ai-tools) previously held their OWN egress gate +
consent pool, so a cloud consent granted in ai-chat didn't carry to the others.
They now delegate to ONE process-wide spine.

- **`SharedSecurity` + `getSharedSecurity()`** (new, in `@zeuide/security`,
  framework-agnostic — no `@theia`/`fs`). Composes one `EgressPolicy` +
  `InMemoryConsentStore` + `AuditLog` + `SecretScanner` behind a single surface:
  `enforceEgress(args)` (throws `EgressDeniedError`/`SecretExposureError`, returns
  the outcome otherwise), `grantConsent`/`revokeConsent`, `setLocalOnly`,
  `setSecretScanPolicy`, `scan`, `status`, `queryAudit`. A lazy module-level
  singleton ⇒ one backend process = one spine (esbuild and compiled-`lib` both
  dedupe the module), so no Theia DI / app-dep wiring was needed.
- **All three services refactored** to `protected readonly security =
  getSharedSecurity()` and delegate `enforceEgress` + consent/status/scan to it;
  none constructs its own `EgressPolicy`/`ConsentStore` any more. ai-chat's
  existing consent RPC + commands now grant/revoke on the shared pool, so one
  grant covers chat, agent and tools; one local-only toggle governs all three.
  agent-mode/ai-tools only override `localOnly`/`secretScanPolicy` when their
  config explicitly carries them, so they never clobber what ai-chat set.

### Verify (actually run)
- `@zeuide/security` `npm test` → **52 passed** (+10 new `shared-security.test.ts`).
- `zeuide-ai-chat`, `zeuide-agent-mode`, `zeuide-ai-tools` `tsc -b` → **0 errors**;
  compiled `lib` confirmed to reference `getSharedSecurity` and to contain **no**
  `new EgressPolicy`/`new InMemoryConsentStore`.
- **`node scripts/egress-guard-proof.mjs`** → **SHARED EGRESS GUARD PROOF PASSED,
  23/23**: same instance across the three services; one consent pool (grant via
  agent-mode visible to ai-chat + ai-tools; revoke via ai-chat re-blocks both);
  one local-only switch; one scan policy; one audit log — plus the compiled-path
  grep (all three delegate; `requireEgressAllowed` now lives in the shared facade).

## ✅ Phase 9 follow-ups #3–5 — persistence + config plumbing + warn banner (2026-11-19)

Three disjoint follow-ups built in PARALLEL (three background agents, one package
set each — security / agent-mode+ai-tools / ai-chat — no file overlap), then
integrated + verified together. This drains the remaining Phase 9 security TODO.

### #3 — Disk-backed persistence (`@zeuide/security`)
Consent + audit (+ workspace trust) now survive restarts under `~/.zeuide/`.
- New **`@zeuide/security/node`** subpath (the ONLY place `node:fs`/`os` is
  imported — the package root stays frontend-safe): `DiskConsentStore`,
  `DiskWorkspaceTrustStore`, a JSONL `FileAuditSink`, `resolveZeuideDir`,
  `createDiskPersistence(dir?)`, `enableSharedSecurityPersistence(dir?)`.
- `SharedSecurity.configurePersistence({dir?, persistence?})` (idempotent) swaps
  the in-memory stores for disk-backed ones, migrating existing grants and
  tee-ing audit to disk while staying queryable; `isPersistent()`,
  `persistenceDirectory()`, `workspaceTrust()` added.
- **Wired once at backend startup** from `ai-chat-backend-module.ts`
  (`enableSharedSecurityPersistence()`, wrapped so a read-only home can't crash
  the backend). Because the spine is shared, that one call covers agent-mode and
  ai-tools too.

### #4 — Security config plumbing (agent-mode + ai-tools)
Both frontends now read the global `zeuide.security.localOnly` /
`zeuide.security.secretScanPolicy` prefs (registered by ai-chat; read-only, no
duplicate contribution) and push them into their backend `configure()`, and
re-push on `zeuide.security.*` change. Values pass through as `undefined` when
unset, so the backend's "override-only-when-provided" guard never clobbers what
ai-chat set on the shared spine.

### #5 — Warn-policy banner (ai-chat)
`secretScanPolicy: 'warn'` secret findings bound for cloud now surface as a
**non-blocking, dismissible amber banner** above the chat transcript (not an
error). New client callback `onSecretWarning(ZeuSecretWarning)` on `ZeuAIClient`
(plain data; `protocol.ts` still imports no gateway/security code); the service
fires it from `enforceEgress` when `res.warned`, alongside the existing log.
Dismiss via ✕, on Clear, or at the next send. `block`/throw behaviour unchanged.

### Verify (actually run, integrated)
- `@zeuide/security` `npm test` → **63 passed** (+11 disk-persistence tests).
- `tsc -b` clean for all four touched packages (security, agent-mode, ai-tools,
  ai-chat — ai-chat compiles the new `@zeuide/security/node` subpath import).
- **Persistence round-trip** (real `/node` entry, simulated restart): consent
  granted → `~/.zeuide/consent.json` written → fresh spine + same dir → consent
  **restored**, cloud allowed post-restart with no re-grant, `isPersistent()` true.
- `scripts/egress-guard-proof.mjs` → **SHARED EGRESS GUARD PROOF PASSED 23/23**
  still holds after integration.
- Frontend-safety preserved: fs only under `security/src/node/`; ai-chat
  `protocol.ts` imports no security/gateway code.

### Still open (small / optional)
- **OS keychain.** Persistence is plaintext JSON under `~/.zeuide/`; moving
  consent/secrets into the OS keychain is future hardening.
- **Win/macOS installers + code signing** — Phase 10 CI-runner / certs items.
