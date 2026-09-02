# 0002 — Single-file release artifact

- **Status:** Accepted
- **Date:** 2026-09-02
- **Stage:** 1
- **Build:** `npm run build:release` → `release/PirateGame.html`
- **Verify:** `npm i -D playwright --no-save && npm run verify:release`

## Context

The game is a gift. It has to be openable by double-clicking a file on a Windows desktop:
no server, no install, no terminal, no SmartScreen prompt, no firewall dialog. That means
one self-contained `.html` opened over `file://`.

`file://` is a hostile environment:

- the page origin is `null`, so **`<script type="module">` is blocked by CORS** — and that
  is Vite's default output;
- `fetch()`/XHR of sibling files fails, so nothing may be loaded at runtime — no atlases,
  no level JSON, no audio files;
- images loaded from disk taint the canvas, so `getImageData` throws;
- `localStorage` is unreliable, so match state stays in memory.

The repository still keeps normal TypeScript sources, tests and build tooling. The single
file is a *generated artifact*, never the source of truth.

## Decision

Vite + `vite-plugin-singlefile`, with an `iife` (classic script) bundle, every asset
inlined as base64, and terrain/levels generated in code rather than loaded.

Two build modes share one config, switched by `BUILD_TARGET=release`:

| | `npm run build` | `npm run build:release` |
|---|---|---|
| output | `dist/` (multi-file) | `release/PirateGame.html` |
| format | esm | iife, classic `<script>` |
| assets | inlined under 4 KB | always inlined |

## The trap, and why the build script post-processes the HTML

`vite-plugin-singlefile`'s `removeViteModuleLoader: true` option strips the first
`(function(){ ... })();` block it finds after the inlined script tag, on the assumption
that it is Vite's module-preload polyfill.

Our bundle is emitted as an **IIFE**, so it *starts* with exactly that pattern. The plugin
therefore ate the beginning of the game and produced a 1.5 KB HTML file containing only
the tail of the bundle — which still "built successfully".

Mitigations, both required:

1. `removeViteModuleLoader: false`. The polyfill is not emitted anyway
   (`modulePreload: false`, format `iife`).
2. The leftover `type="module"` and `crossorigin` attributes are stripped in
   `tools/build-release.mjs` using **function** replacers, so `$`-sequences in the minified
   bundle are never reinterpreted as replacement patterns.

`tools/build-release.mjs` then refuses to produce an artifact that would not run:

- exactly one HTML file in `release/`, and nothing else (anything else would need fetching);
- no surviving `<script type="module">`;
- no `<script src>` or `<link href>` pointing at a local path;
- the bundle is demonstrably inlined.

## Verification

`tools/verify-release.mjs` opens the built file at a real `file://` URL in an installed
Edge/Chrome via Playwright and asserts that it actually plays:

- `location.protocol === 'file:'` (a genuine `file://` load, not a dev server);
- a canvas exists and is 960×540;
- the simulation has stepped past 60 frames and spawned 4 units;
- a real mouse drag on the active pirate flings him, and the turn advances to `awaitAction`;
- after throwing, `canMove()` is `false` — the core turn rule holds in the shipped build;
- the turn hands over to the other team;
- no page errors or console errors.

Measured result: **1.34 MB**, single file, passes all of the above.

Playwright is intentionally **not** a repository dependency — it is installed on demand
with `--no-save` and drives a browser that is already on the machine, so the normal
`npm install` stays small and CI does not need a browser download.

## Rejected

- **Bundled server + `.bat`** — an unsigned executable triggers SmartScreen and a firewall
  prompt. Unacceptable for a gift.
- **Tauri** — needs Rust and MSVC to build, and produces an unsigned installer.
- **Electron** — 80–130 MB for a 2D artillery game.
- **itch.io app** — requires a client and a login.
- **Rapier physics** — would have been the strongest solver, but ships ~2.7 MB of WASM
  fetched asynchronously, which cannot work from `file://`. See
  [0001-physics-engine.md](0001-physics-engine.md).
