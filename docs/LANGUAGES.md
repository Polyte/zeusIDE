# ZeuIDE — Language Support (Open VSX)

ZeuIDE uses **[Open VSX](https://open-vsx.org)** as its extension registry (NOT the
Microsoft Marketplace — the MS Marketplace Terms of Use forbid use by non-MS products).
The VS Code **extension host** is enabled via `@theia/plugin-ext` + `@theia/plugin-ext-vscode`,
so any Open VSX extension — including language servers — can be installed at runtime from the
**Extensions** view (the `@theia/vsx-registry` panel).

Two layers of language support:

1. **Bundled baseline (syntax + basic language features)** — VS Code built-in extensions
   (the `vscode.*` namespace on Open VSX, pinned to `1.95.3`) are downloaded at build time via
   the `theiaPlugins` field in each app's `package.json` and deployed at runtime with
   `theia start --plugins=local-dir:plugins`. These give TextMate grammars (syntax highlighting),
   bracket matching, snippets, and — for TS/JS/JSON/HTML/CSS/Markdown — the built-in language
   servers that ship inside VS Code itself.
2. **Full LSP (install at runtime from Open VSX)** — richer languages (Python, Go, Rust, C/C++,
   Java, C#, PHP) need a dedicated language-server extension. These are **not bundled**; install
   them from the Extensions view. IDs are listed below.

---

## Bundled baseline extensions (downloaded via `theiaPlugins`, version `1.95.3`)

| Extension ID | Provides |
|---|---|
| `vscode.git`, `vscode.git-base` | Git integration (feeds the Source Control / SCM panel) |
| `vscode.merge-conflict` | Inline merge-conflict decorations/actions |
| `vscode.emmet` | Emmet abbreviations (HTML/CSS) |
| `vscode.npm` | npm script support + package.json features |
| `vscode.references-view` | "Find All References" / call-hierarchy tree |
| `vscode.configuration-editing`, `vscode.extension-editing` | settings.json / package.json authoring help |
| `vscode.theme-defaults` | Default Dark/Light themes |
| `vscode.typescript-language-features` | **TS/JS language server** (IntelliSense, diagnostics, refactors) |
| `vscode.javascript` | JavaScript/JSX grammar |
| `vscode.json` + `vscode.json-language-features` | JSON grammar + **JSON language server** (schema validation) |
| `vscode.html` + `vscode.html-language-features` | HTML grammar + **HTML language server** |
| `vscode.css` + `vscode.css-language-features` | CSS/SCSS/Less grammar + **CSS language server** |
| `vscode.markdown` + `vscode.markdown-language-features` + `vscode.markdown-math` | Markdown grammar, preview, math |
| `vscode.python` | Python grammar (syntax only — see Pyright/pylsp below for LSP) |
| `vscode.go` | Go grammar (syntax only — see gopls below) |
| `vscode.rust` | Rust grammar (syntax only — see rust-analyzer below) |
| `vscode.cpp` | C/C++/CUDA grammar (syntax only — see clangd below) |
| `vscode.java` | Java grammar (syntax only — see JDT-LS below) |
| `vscode.php` + `vscode.php-language-features` | PHP grammar + built-in PHP linting/completion |
| `vscode.csharp` | C# grammar (syntax only — see C# LSP below) |
| `vscode.sql` | SQL grammar |
| `vscode.yaml`, `vscode.xml`, `vscode.shellscript` | YAML / XML / Shell grammars |

> Out of the box this already gives **full IntelliSense for TypeScript, JavaScript, JSON,
> HTML, CSS and Markdown** (their language servers ship inside the built-ins), plus syntax
> highlighting for every language listed. The languages below need one extra extension for
> full IntelliSense.

---

## Full language servers — install from Open VSX at runtime

Open the **Extensions** view in ZeuIDE (it points at Open VSX) and install by ID. All of the
following are **open-source / redistributable** and available on Open VSX:

| Language | Open VSX extension ID | Language server | Notes |
|---|---|---|---|
| Python | `ms-python.python` | Pylance is MS-closed; this ships the open **Jedi**/debugpy path | See gap note below |
| Python (alt) | `ms-python.vscode-pylance` ❌ | Pylance | **NOT on Open VSX** (MS-closed) — use `charliermarsh.ruff` + Jedi or `ms-pyright` |
| Python (LSP) | `charliermarsh.ruff` | Ruff (lint/format) | Pair with Jedi for completion |
| Go | `golang.go` | gopls | Fully open; gopls auto-installed on first use |
| Rust | `rust-lang.rust-analyzer` | rust-analyzer | Fully open |
| C/C++ | `llvm-vs-code-extensions.vscode-clangd` | clangd | Open alternative to MS `cpptools` |
| Java | `redhat.java` | Eclipse JDT-LS | Fully open |
| C# | `muhammad-sammy.csharp` | OmniSharp / Roslyn (community repack) | Open alternative to MS `csharp`/C# Dev Kit |
| PHP | `bmewburn.vscode-intelephense-client` | Intelephense | Freemium; base features free |
| SQL | `mtxr.sqltools` | SQLTools | Multi-DB client + completion |
| YAML | `redhat.yaml` | yaml-language-server | Fully open |
| TOML | `tamasfe.even-better-toml` | taplo | Fully open |
| Markdown | (bundled) | built-in | Plus `yzhang.markdown-all-in-one` for extras |

---

## MS-closed gaps and open alternatives

Microsoft publishes several extensions only to the MS Marketplace with licenses that forbid use
outside official MS products. They are **not available on Open VSX**. Open replacements:

| MS-closed extension | What it is | Open alternative on Open VSX |
|---|---|---|
| `ms-vscode.cpptools` | C/C++ IntelliSense + debugger | `llvm-vs-code-extensions.vscode-clangd` (LSP) + `vadimcn.vscode-lldb` (debug) |
| `ms-python.vscode-pylance` | Python IntelliSense (Pylance) | Jedi (via `ms-python.python`'s open path) + `charliermarsh.ruff`, or Pyright OSS |
| `ms-dotnettools.csdevkit` / `ms-dotnettools.csharp` | C# Dev Kit / official C# | `muhammad-sammy.csharp` (OmniSharp/Roslyn community build) |
| `ms-vscode.cmake-tools` (MS build) | CMake integration | `twxs.cmake` + clangd |
| `ms-vscode-remote.*` | Remote dev | Theia's own remote/SSH support |
| `ms-vscode.cpptools-debugger` | C/C++ debug | `vadimcn.vscode-lldb` (CodeLLDB, open) |

### Debuggers
`@theia/debug` + `@theia/console` provide the Debug view and Debug Console (DAP client). Debug
adapters install as Open VSX extensions: `vadimcn.vscode-lldb` (C/C++/Rust), `golang.go` (Delve),
`ms-python.debugpy` (Python, open), the Java debugger inside `redhat.java` / `vscjava.vscode-java-debug`.

---

## Changing the registry

Open VSX is the default in Theia 1.77. ZeuIDE makes it explicit:
- Runtime registry URL: env var `VSX_REGISTRY_URL=https://open-vsx.org` (set in each app's
  `start` script). Default when unset is already `https://open-vsx.org`.
- Build-time plugin download: `theia download:plugins` uses `--api-url https://open-vsx.org/api`
  (its default). Override with `--api-url` to point at a private registry mirror.
