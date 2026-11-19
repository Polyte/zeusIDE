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
- **Phase 4** — AI chat panel, inline Ctrl+K, completion provider (wire the gateway into Theia).
- **Phase 6** — Agent mode (Ask/Edit/Agent), multi-file edits, diffs, checkpoints, approval gates.
- **Phase 7 UI** — surface tools-core as commands/panels; **Phase 5 UI** — wire indexer + semantic search; live-model validation.
- **Phase 8** — specialized agents, dashboard, model manager UI.
- **Phase 9** — perf + security hardening + e2e tests. **Phase 10** — cross-OS packaging.
Cloud provider adapters and all AI tool prompts are unit-tested but **not yet validated against
a live model** (no local Ollama/LM Studio running in this environment).
