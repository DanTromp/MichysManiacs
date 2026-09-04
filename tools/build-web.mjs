#!/usr/bin/env node
/**
 * THE SECOND BUILD TARGET: ordinary bundled web assets in `dist/`.
 *
 * This is the artifact a native wrapper would eventually load — a normal multi-file Vite
 * build with an `index.html`, an ES-module bundle and any assets over the inline limit,
 * all referenced RELATIVELY (`base: './'`) so it works from a `file://`-style webview
 * origin as well as from a server.
 *
 * WHY IT NEEDED A SCRIPT AT ALL. `npm run build` already produced `dist/`, and had since
 * the project started — but nothing built it in CI, no test read it, and no verifier ever
 * loaded it. It was a target in the sense that a command existed, not in the sense that
 * anyone would notice if it stopped working. That is the same "green because nothing
 * measured it" shape this project keeps finding, so `dist/` now gets the same treatment
 * the single-file release gets: build it, then check the output has the properties it is
 * claimed to have.
 *
 * WHAT IS EXPLICITLY NOT HERE. No Capacitor, no Cordova, no native project, no signing, no
 * store metadata, no service worker, no manifest. Wrapping is a later phase; this session
 * only has to leave something wrappable.
 *
 * The checks below are structural. Whether the thing actually BOOTS is a browser question
 * and is answered by `tools/verify-web-build.mjs`.
 */
import { build } from 'vite';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(repoRoot, 'dist');

delete process.env.BUILD_TARGET;
await build({ configFile: path.join(repoRoot, 'vite.config.ts') });

/** Every emitted file, relative to `dist/`, with its size. */
async function walk(dir, prefix = '') {
  const out = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await walk(full, rel)));
    else out.push({ rel, bytes: (await fs.stat(full)).size });
  }
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

const files = await walk(outDir);
const html = await fs.readFile(path.join(outDir, 'index.html'), 'utf8');
const problems = [];

if (!files.some((f) => f.rel === 'index.html')) {
  problems.push('no dist/index.html — a wrapper has nothing to point at');
}

// Relative references only. An absolute `/assets/...` resolves against the origin root,
// which is the filesystem root in a `file://` webview, and would 404 silently.
for (const match of html.matchAll(/\s(?:src|href)=["']([^"']+)["']/g)) {
  const ref = match[1];
  if (/^(data:|https?:|#)/.test(ref)) continue;
  if (ref.startsWith('/')) {
    problems.push(`absolute reference '${ref}' in index.html will not resolve in a webview`);
  }
}

// The dev entry must have been rewritten into a real bundle.
if (/src=["']\/src\/main\.ts["']/.test(html)) {
  problems.push('index.html still points at /src/main.ts — the entry was not bundled');
}
if (!files.some((f) => /^assets\/.*\.js$/.test(f.rel))) {
  problems.push('no bundled JavaScript under dist/assets/');
}

// The safe-area plumbing has to survive into this target too. It is the reason the
// `<style>` block lives in index.html rather than in a scene.
if (!html.includes('viewport-fit=cover')) {
  problems.push('viewport-fit=cover missing — env(safe-area-inset-*) would resolve to 0');
}
for (const name of ['--safe-top', '--safe-right', '--safe-bottom', '--safe-left']) {
  if (!html.includes(name)) problems.push(`safe-area custom property ${name} missing`);
}

// Nothing may reach outside the bundle at runtime. A wrapper is offline by default and a
// CDN reference is the classic way a "works on my machine" web build fails in a webview.
if (/\s(?:src|href)=["']https?:/.test(html)) {
  problems.push('index.html references a remote URL; the wrapper has no network guarantee');
}

if (problems.length > 0) {
  throw new Error(`dist/ is not fit for a native wrapper\n  - ${problems.join('\n  - ')}`);
}

const total = files.reduce((sum, f) => sum + f.bytes, 0);
console.log(`\ndist/  ${files.length} files, ${(total / 1024 / 1024).toFixed(2)} MB total`);
for (const f of files) {
  console.log(`  ${f.rel.padEnd(40)} ${(f.bytes / 1024).toFixed(1)} KB`);
}
console.log('  relative paths, no remote references, safe-area CSS present.');
console.log('  NOT a native project: no wrapper, no packaging, no signing (out of scope).');
