# ZeuIDE — Progress

Living status document. Updated as phases land.

## Pinned toolchain

| Component | Pinned version | How |
|-----------|----------------|-----|
| Node      | **20.20.2** (LTS 20) | `nvm` installed into `$HOME` (`nvm install 20`) |
| npm       | 10.8.2 (bundled with Node 20) | — |
| Yarn      | **1.22.22** (classic) | `npm i -g yarn@1.22.22` under Node 20 |
| Eclipse Theia | **1.58.4** (all `@theia/*` + `@theia/cli`) | pinned exactly in every app/extension `package.json` |
| Electron  | **30.1.2** | matches `@theia/electron@1.58.4` peer dependency |

Node 24 (system default at `~/.local/bin/node`) is intentionally bypassed — too
new for Theia's native build. Activate the toolchain in a fresh shell with:
`export NVM_DIR="$HOME/.nvm" && . "$NVM_DIR/nvm.sh" && nvm use 20`.

### Why Theia 1.58.4
Mature, well-tested point on the 1.5x line with clean Node 20 + Yarn 1 + webpack 5
support. All `@theia/*` packages are released in lockstep, so 1.58.4 resolves
consistently across core, monaco, editor, filesystem, workspace, navigator,
terminal, preferences, messages, markers, outline-view, cli and electron.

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

## Build / run verification (actually run on this machine)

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

## Exact commands

```bash
# Activate toolchain (fresh shell)
export NVM_DIR="$HOME/.nvm" && . "$NVM_DIR/nvm.sh" && nvm use 20

# Install everything (also builds the branding extension)
yarn install --ignore-engines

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
  the electron **build** is verified. Running the desktop app also requires
  `yarn --cwd zeuide-app/electron-app rebuild` once (native modules rebuilt for
  Electron's ABI) — not run here.
- `yarn install` must pass `--ignore-engines` (see fixes above); documented.

## Wave 1 convergence — DONE (parallel agents merged in)
Built in parallel in isolated sibling dirs, then merged into this repo and re-verified here.
- [x] `packages/zeuide-ai-gateway` (`@zeuide/ai-gateway`) — standalone provider-agnostic
      AI gateway (Phase 3 core). Ollama + OpenAI-compatible (LM Studio/llama.cpp/vLLM/
      OpenRouter/Groq/GitHub Models/HF) + Gemini adapters; streaming, timeout, AbortSignal
      cancellation, automatic fallback, SecretStore abstraction. Linked as a yarn workspace.
      **Verified in-repo:** `yarn workspace @zeuide/ai-gateway build` (tsc strict) OK;
      `test` → **40 passed / 2 skipped** (2 = live-Ollama integration, auto-skips offline).
- [x] `docs/ARCHITECTURE.md` — 733-line blueprint, 11 sections, 7 Mermaid diagrams.
- [x] `docs/RESEARCH.md` — web-verified (2026-11-19) provider/Open-VSX/vector-DB research.

### Gateway honest TODO (from GATEWAY-NOTES.md)
OS-keychain SecretStore (belongs in Theia layer); retry/backoff on 429/5xx; agentic
tool-execution loop (above the gateway). Cloud adapters are unit-tested to documented wire
shapes but **NOT yet verified against live cloud endpoints** — only Ollama + local
OpenAI-compatible are fully validated paths.

## ⚠️ Decision pending for next step — Theia version
Web research (`docs/RESEARCH.md`) found current stable is **Theia 1.77.0** (2025-11-05),
~19 minors newer than the 1.58.4 baseline, and that Theia moved its build to **npm** in
1.58.0 with **Node 24** officially supported. Plan: keep this 1.58.4 baseline as the proven
foundation, then bump to 1.77.x + Node 24 + npm as the first step of Phase 2 (same scaffold,
mostly package.json + rebuild). Awaiting user go/no-go on the bump vs. staying on 1.58.4.
