# ZeuIDE

ZeuIDE is a custom, AI-native IDE built on [Eclipse Theia](https://theia-ide.org/).
This repository is the Phase 0 + Phase 1 foundation: a Yarn-workspaces monorepo
that produces a **browser** application and an **electron** (desktop) application,
both branded as "ZeuIDE" by a real, loadable Theia extension.

## Repository layout

```
ZeuIDE/
  package.json              Root (private, Yarn workspaces)
  zeuide-app/
    browser-app/            Theia browser application
    electron-app/           Theia electron (desktop) application
  packages/
    zeuide-branding/        Theia extension: product name, window title, accent theme
  docs/                     Architecture / research docs
  PROGRESS.md               Living status doc (DONE vs TODO, honest caveats)
```

## Prerequisites

- **Node 20 LTS** (Node 24 is too new for Theia's native build). This repo pins
  Node 20 via `.nvmrc`.
- **Yarn 1 classic** (1.22.x). Theia does **not** support Yarn 2+ (berry).
- Native-module build tooling: `python3`, `make`, `g++`/build-essential,
  `pkg-config` (all already present on most Linux dev machines).
- `native-keymap` compiles from source and needs the X11 keyboard dev lib:
  ```bash
  sudo apt install libxkbfile-dev        # Debian/Ubuntu/Parrot
  ```

### One-time toolchain setup (no root required)

```bash
# Install nvm into $HOME
curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
export NVM_DIR="$HOME/.nvm" && . "$NVM_DIR/nvm.sh"

# Node 20 LTS + Yarn 1 classic
nvm install 20 && nvm use 20
npm i -g yarn@1.22.22
```

> If a native module fails to build because of a missing system library (for
> example `libsecret-1-dev` for secret storage), either install it with your
> package manager or re-run the install with `yarn install --ignore-optional`.

## Install, build, run

From the repository root (with Node 20 active):

```bash
# 1. Install all workspace dependencies (also builds the branding extension).
#    --ignore-engines works around a transitive node-abi that over-declares its
#    Node requirement (it runs fine on Node 20).
yarn install --ignore-engines

# 2. Build the browser application
yarn --cwd zeuide-app/browser-app build

# 3. Start the browser application (serves on http://127.0.0.1:3000)
yarn --cwd zeuide-app/browser-app start
# then open http://127.0.0.1:3000
```

### Electron (desktop) target

```bash
# Build the electron application
yarn --cwd zeuide-app/electron-app build

# Rebuild native modules for Electron's ABI (once, before first launch)
yarn --cwd zeuide-app/electron-app rebuild

# Launch (requires a graphical display; cannot run headless)
yarn --cwd zeuide-app/electron-app start
```

## Branding

`packages/zeuide-branding` is a real Theia extension (not just config). It:

- sets the product / application name to **ZeuIDE** (`applicationName` in each app config),
- stamps **ZeuIDE** onto the window/document title via a `FrontendApplicationContribution`,
- registers a branded violet accent (`zeuide.accent`) and applies it to the focus
  border, status bar and primary buttons, working in **both** light and dark themes.

It is wired into both apps as a Yarn workspace dependency (`zeuide-branding`), so
adding the dependency is all that is needed to load it.

## License

MIT (scaffold).
# ZeuIDE

ZeuIDE is an AI-native IDE built on Eclipse Theia. It includes editor, terminal,
debugging, tasks, source control, extensions, semantic search, AI chat and agent
tools for browser and Electron builds.

## Arcade

Open **View → Arcade: Snake** or run **ZeuIDE: Play Snake** from the command
palette (shortcut `Ctrl/Cmd+Alt+G`) to play Snake at any time. The Arcade view
also opens automatically when a task process has been running for six seconds,
and closes when the tracked task processes finish. Use arrow keys or WASD to
move, and Space to pause. Automatic detection applies to processes started
through Theia Tasks; shell commands typed directly into an interactive terminal
are not exposed as structured process events by Theia.

## Appearance, HTML preview, and marketplace

- Enable `zeuide.appearance.transparent` in **Preferences → Open Preferences (UI)** and adjust `zeuide.appearance.transparency` (0–85). Desktop window transparency is available in the Electron build; the browser build can show a chosen background image but cannot reveal desktop windows behind the browser.
- Choose or clear an image from **View → Appearance**. Images up to 3 MB are supported.
- Open **View → HTML Preview**, then drag an `.html` or `.htm` file into the preview, or open an HTML file and run **HTML: Open Preview**. Preview content is sandboxed with scripts disabled.
- Use **Marketplace** on the menu bar to browse VS Code extensions, MCP servers, Skills, and Agent Plugins. The AI categories use Theia's AI Registry and install items from their source repositories.
- HTML tags, attributes, punctuation, quoted attribute values, variables, strings, keywords, functions, constants, types, and comments have distinct editor colors.
