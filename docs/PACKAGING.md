# ZeuIDE — Packaging (Phase 10)

Cross-OS desktop packaging for the Electron app
(`zeuide-app/electron-app`) via **electron-builder**.

| OS | Artifacts | Where it can be built |
|----|-----------|-----------------------|
| Linux | `.AppImage` (portable), `.deb` (apt) | Linux, or the `ubuntu-22.04` CI runner |
| Windows | NSIS installer `.exe`, portable `.exe` | Windows, or the `windows-2022` CI runner |
| macOS | `.dmg`, `.zip` (x64 + arm64) | macOS only (`macos-14` CI runner) |

> electron-builder **cannot** cross-build a notarizable macOS `.app`/`.dmg` off
> macOS, and NSIS is only reliable on Windows (or Linux + Wine). So Windows and
> macOS artifacts are produced by the GitHub Actions matrix
> (`.github/workflows/package.yml`), each on its native runner. Linux can be
> built anywhere.

## Files

- `zeuide-app/electron-app/electron-builder.yml` — the build config (targets,
  file globs, icons, NSIS/dmg/deb options, mac entitlements).
- `zeuide-app/electron-app/resources/` — build resources:
  - `icon.png` (1024²), `icon.ico` (Win), `icon.icns` (mac), `icons/*.png`
    (Linux size set 16–1024), `entitlements.mac.plist`.
- `scripts/gen-icons.mjs` — regenerates **all** icon binaries from a single pure
  Node renderer (no ImageMagick / rsvg / iconutil needed). `--verify` checks the
  emitted headers.
- `scripts/package-verify.mjs` — packaging **preflight**: validates the config,
  the app entry, every icon, and the referenced files WITHOUT a full build.
- `.github/workflows/package.yml` — the cross-OS CI matrix.

## Icons

The icon generator frames the ZEUS stag emblem on a transparent square for the
workbench, splash screen, and desktop launcher.

```bash
yarn icons            # regenerate all icon binaries
node scripts/gen-icons.mjs --verify
```

The source image is `packages/zeuide-branding/assets/zeus-emblem.png`.
The generator writes the display and packaging icons to the branding assets
and Electron resources directories.

## Build locally (Linux)

```bash
yarn install                       # (Node 24; add --ignore-engines on Node 20)
yarn package:verify                # preflight — fails fast on a bad config

# Full pipeline: prod build + download built-in VSIX plugins + rebuild native
# modules for Electron's ABI, then the installers:
yarn --cwd zeuide-app/electron-app package:pre
yarn dist:linux                    # -> zeuide-app/electron-app/dist/*.AppImage, *.deb
```

`package:dir` assembles the unpacked app (`dist/linux-unpacked/`) without
building installers — a fast smoke test of the config.

## Build the guided macOS installer

Run `yarn package:pre` followed by `yarn dist:mac:installer` on the Mac
architecture you want to package. The `.pkg` in
`zeuide-app/electron-app/dist/` opens in macOS Installer and installs ZeuIDE
into `/Applications`.

## How the monorepo wrinkles are handled

- **Hoisted dependencies.** Yarn workspaces hoist `node_modules` to the repo
  root, but electron-builder packages from the app dir. The config pulls the
  real runtime (often native) modules in explicitly with
  `files: - from: ../../node_modules` (ripgrep, node-pty, drivelist,
  native-keymap, @parcel/watcher, nsfw, find-git-repositories,
  @vscode/windows-ca-certs). The esbuild output (`lib/**`, `src-gen/**`) is the
  rest of the app.
- **Native addons + asar.** `asar: true`, with `**/*.node` and each native
  module `asarUnpack`-ed so `dlopen` can load them from `app.asar.unpacked`.
- **Native ABI.** `npmRebuild: false` — native modules are rebuilt for Electron
  by `theia rebuild:electron` inside `package:pre`, not by electron-builder.
- **Built-in plugins.** `theia download:plugins` fetches the ~32 bundled VS Code
  extensions into `./plugins`; `extraResources` stages them at
  `resources/app/plugins`, where Theia loads them at runtime.

## Code signing (not done — unsigned by default)

Builds are unsigned. To sign, provide the usual electron-builder env/secrets in
CI and they are picked up automatically:

- **Windows:** `CSC_LINK` + `CSC_KEY_PASSWORD` (a `.pfx`).
- **macOS:** `CSC_LINK` + `CSC_KEY_PASSWORD` (Developer ID cert) and
  `APPLE_ID` + `APPLE_APP_SPECIFIC_PASSWORD` + `APPLE_TEAM_ID` for notarization.

CI currently sets `CSC_IDENTITY_AUTO_DISCOVERY=false` so unsigned builds succeed.
