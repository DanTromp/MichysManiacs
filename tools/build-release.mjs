#!/usr/bin/env node
/**
 * Builds the release artifact: a single self-contained `release/PirateGame.html` that can
 * be copied to a Windows desktop and double-clicked. No server, no install, no terminal.
 *
 * Then verifies it, because "it built" is not the same as "it works from file://":
 *  - exactly one HTML file is emitted, and nothing else that the page needs;
 *  - no `type="module"` script tag survives (blocked by CORS when the origin is `null`);
 *  - no runtime fetch of a sibling asset (`src="..."` / `href="..."` to a local path);
 *  - the bundle is actually inlined, not referenced.
 */
import { build } from 'vite';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeFingerprint, embedProvenance } from './release-provenance.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(repoRoot, 'release');

process.env.BUILD_TARGET = 'release';
await build({ configFile: path.join(repoRoot, 'vite.config.ts') });

const files = await fs.readdir(outDir);
const htmlFiles = files.filter((f) => f.endsWith('.html'));
if (htmlFiles.length !== 1) {
  throw new Error(`expected exactly one HTML file in release/, got: ${files.join(', ')}`);
}

const htmlPath = path.join(outDir, htmlFiles[0]);
let html = await fs.readFile(htmlPath, 'utf8');

// Emit a CLASSIC script. Under file:// the page origin is `null` and
// `<script type="module">` is blocked by CORS, which is the one thing that would break
// the whole delivery model. Function replacers are used so `$`-sequences in the minified
// bundle are never interpreted as replacement patterns.
html = html.replace(/<script\b([^>]*)>/gi, (_m, attrs) => {
  const cleaned = String(attrs)
    .replace(/\s*type\s*=\s*(["'])module\1/g, '')
    .replace(/\s*crossorigin(\s*=\s*(["']).*?\2)?/g, '');
  return `<script${cleaned}>`;
});
await fs.writeFile(htmlPath, html, 'utf8');

// The build leaves an empty assets/ directory behind; nothing may remain but the page.
for (const entry of await fs.readdir(outDir, { withFileTypes: true })) {
  if (entry.isDirectory()) await fs.rm(path.join(outDir, entry.name), { recursive: true, force: true });
}

const finalName = 'PirateGame.html';
if (htmlFiles[0] !== finalName) {
  await fs.rename(htmlPath, path.join(outDir, finalName));
}

// Anything left over would have to be fetched at runtime, which file:// forbids.
const leftovers = (await fs.readdir(outDir)).filter((f) => f !== finalName);
if (leftovers.length > 0) {
  throw new Error(
    `release/ must contain only ${finalName}; these would need fetching at runtime: ${leftovers.join(', ')}`
  );
}

html = await fs.readFile(path.join(outDir, finalName), 'utf8');
const problems = [];

if (/<script[^>]*type=["']module["']/.test(html)) {
  problems.push('a <script type="module"> survived; file:// blocks module scripts (CORS, origin null)');
}
if (/<script[^>]*\ssrc=["'](?!data:|https?:)/.test(html)) {
  problems.push('a <script src="..."> points at a local file that would have to be fetched');
}
if (/<link[^>]*\shref=["'](?!data:|https?:)/.test(html)) {
  problems.push('a <link href="..."> points at a local file that would have to be fetched');
}
if (!/new Phaser\.Game|Phaser/.test(html)) {
  problems.push('the game bundle does not appear to be inlined');
}
if (problems.length > 0) {
  throw new Error(`release/${finalName} would not run from file://\n  - ${problems.join('\n  - ')}`);
}

// Stamp the sources this artifact was built from, so the browser verifiers can refuse to
// run against a stale one (DF-18). Content hashes, not timestamps — see the helper.
const provenance = await computeFingerprint(repoRoot);
html = embedProvenance(html, provenance);
await fs.writeFile(path.join(outDir, finalName), html, 'utf8');

const bytes = Buffer.byteLength(html, 'utf8');
console.log(`\nrelease/${finalName}  ${(bytes / 1024 / 1024).toFixed(2)} MB`);
console.log('  single file, classic script, all assets inlined — double-click to play.');
console.log(
  `  provenance ${provenance.hash.slice(0, 16)}… over ${provenance.fileCount} production inputs.`
);
