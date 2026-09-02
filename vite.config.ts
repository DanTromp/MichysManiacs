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
  plugins: RELEASE
    ? [
        viteSingleFile({ removeViteModuleLoader: true }),
        {
          // vite-plugin-singlefile keeps type="module" on the inlined tag; strip it
          // so the file:// CORS module restriction never applies.
          name: 'classic-script-tag',
          enforce: 'post',
          generateBundle(_options, bundle) {
            for (const file of Object.values(bundle)) {
              if (file.type === 'asset' && file.fileName.endsWith('.html')) {
                file.source = String(file.source)
                  .replace(/<script type="module"/g, '<script')
                  .replace(/ crossorigin(=".*?")?/g, '');
              }
            }
          },
        },
      ]
    : [],
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
