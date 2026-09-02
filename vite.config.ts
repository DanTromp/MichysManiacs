import { defineConfig } from 'vitest/config';
import { viteSingleFile } from 'vite-plugin-singlefile';

/**
 * Two build modes:
 *
 *  - default (`npm run build`)  → normal multi-file bundle in dist/, for dev/preview.
 *  - `npm run build:release`    → a single self-contained PirateGame.html that works
 *                                 from file:// with no server.
 *
 * The single-file build must emit a CLASSIC script, not an ES module: under file://
 * the page origin is `null` and `<script type="module">` is blocked by CORS. All
 * assets are inlined as base64 data URIs for the same reason.
 */
const RELEASE = process.env.BUILD_TARGET === 'release';

export default defineConfig({
  base: './',
  build: {
    outDir: RELEASE ? 'release' : 'dist',
    emptyOutDir: true,
    target: 'es2022',
    // Inline every asset regardless of size; nothing may be fetched at runtime.
    assetsInlineLimit: RELEASE ? Number.MAX_SAFE_INTEGER : 4096,
    cssCodeSplit: false,
    modulePreload: false,
    rollupOptions: RELEASE
      ? {
          output: {
            // Classic script — no `type="module"`, no import statements.
            format: 'iife',
            inlineDynamicImports: true,
            entryFileNames: 'game.js',
          },
        }
      : {},
  },
  /**
   * `removeViteModuleLoader` must stay OFF. It strips the first
   * `(function(){ ... })();` it finds after the inlined script tag, intending to remove
   * Vite's module-preload polyfill — but our bundle is emitted as an IIFE, so it starts
   * with exactly that pattern and the plugin eats the beginning of the game. The polyfill
   * is not emitted here anyway (`modulePreload: false`, format `iife`).
   *
   * The leftover `type="module"` / `crossorigin` attributes are stripped afterwards in
   * tools/build-release.mjs, which also verifies the result would actually run.
   */
  plugins: RELEASE ? [viteSingleFile({ removeViteModuleLoader: false })] : [],
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
