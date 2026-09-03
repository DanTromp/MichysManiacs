/**
 * Release provenance — one fingerprint, computed at build time, checked by every browser
 * verifier before it launches anything.
 *
 * Why this exists (DF-18). `npm run build:release` runs `tsc --noEmit` first. When that
 * fails, the build stops — but `release/PirateGame.html` from the PREVIOUS successful run
 * is still sitting on disk, and every browser suite happily opened it and reported PASS.
 * That was observed, not theorised: a `TS6133` left the artifact untouched and
 * `verify:release` returned 21/21 green for code that did not compile. A false green on
 * the only instruments in this project that exercise real input is the most expensive kind
 * of wrong, so the verifiers now fail closed.
 *
 * Content hashes, not timestamps. mtimes are rewritten by ZIP extraction, `git checkout`,
 * `git stash`, clone, and some filesystems round them to two seconds. A hash of the bytes
 * answers the only question that matters: were these the sources this artifact was built
 * from?
 *
 * This is a freshness check and nothing more. It cannot tell you the build succeeded —
 * that is `build:release`'s exit code, and the pipeline still has to honour it.
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

/** Bumped when the input set or hashing scheme changes, so old artifacts read as stale. */
export const PROVENANCE_VERSION = 1;

const MARKER = 'michys-build-provenance';
const PROVENANCE_RE = new RegExp(`<!--\\s*${MARKER}\\s+([\\s\\S]*?)-->`);

/**
 * Every production input that can change what lands in the artifact.
 *
 * Directories are walked recursively. Missing optional entries (there is no `public/`
 * today) are skipped rather than treated as an error, but if one is added later it is
 * picked up automatically.
 *
 * `tools/` is deliberately NOT included wholesale: the verifier scripts and the benches
 * do not affect the bundle, and hashing them would mean every edit to a test harness
 * invalidated a perfectly good artifact. `build-release.mjs` and this file are included,
 * because they do decide what the artifact is.
 */
export const PRODUCTION_INPUTS = [
  'src',
  'public',
  'index.html',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'vite.config.ts',
  'tools/build-release.mjs',
  'tools/release-provenance.mjs',
];

export class StaleArtifactError extends Error {
  /** @param {'missing'|'malformed'|'mismatch'} reason */
  constructor(reason, message) {
    super(message);
    this.name = 'StaleArtifactError';
    this.reason = reason;
  }
}

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** POSIX-normalised so a fingerprint taken on Windows matches one taken on Linux. */
const toPosix = (p) => p.split(path.sep).join('/');

async function walk(absolute, relative, out) {
  const stat = await fs.stat(absolute).catch(() => null);
  if (!stat) return;
  if (stat.isDirectory()) {
    const entries = await fs.readdir(absolute);
    // Sorted so the manifest order never depends on the filesystem's iteration order.
    for (const entry of entries.sort()) {
      await walk(path.join(absolute, entry), `${relative}/${entry}`, out);
    }
    return;
  }
  out.push({ rel: toPosix(relative), abs: absolute });
}

/** The production inputs, resolved and sorted by path. */
export async function collectInputs(repoRoot, inputs = PRODUCTION_INPUTS) {
  const found = [];
  for (const entry of inputs) {
    await walk(path.join(repoRoot, entry), entry, found);
  }
  return found.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
}

/**
 * Hash of every production input. The manifest line is `path\0filehash`, so moving a
 * file's contents to a different path changes the fingerprint even though the bytes did
 * not.
 */
export async function computeFingerprint(repoRoot, inputs = PRODUCTION_INPUTS) {
  const files = await collectInputs(repoRoot, inputs);
  const manifest = crypto.createHash('sha256');
  for (const file of files) {
    manifest.update(file.rel);
    manifest.update('\0');
    manifest.update(sha256(await fs.readFile(file.abs)));
    manifest.update('\n');
  }
  return {
    version: PROVENANCE_VERSION,
    hash: manifest.digest('hex'),
    fileCount: files.length,
  };
}

/** Append the provenance comment. Harmless to a browser, and keeps the release one file. */
export function embedProvenance(html, provenance) {
  const stripped = html.replace(PROVENANCE_RE, '').trimEnd();
  return `${stripped}\n<!-- ${MARKER} ${JSON.stringify(provenance)} -->\n`;
}

/**
 * Read the provenance an artifact was stamped with.
 * @throws {StaleArtifactError} when absent, unparseable, or the wrong shape.
 */
export function readProvenance(html, artifactLabel = 'the artifact') {
  const match = PROVENANCE_RE.exec(html);
  if (!match) {
    throw new StaleArtifactError(
      'missing',
      `${artifactLabel} carries no build provenance. It was built before provenance ` +
        `existed, or by something other than \`npm run build:release\`. Rebuild it.`
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(match[1]);
  } catch (e) {
    throw new StaleArtifactError(
      'malformed',
      `${artifactLabel} has a build-provenance comment that is not valid JSON (${e.message}). Rebuild it.`
    );
  }
  if (
    parsed === null ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    typeof parsed.hash !== 'string' ||
    parsed.hash.length !== 64 ||
    typeof parsed.version !== 'number' ||
    typeof parsed.fileCount !== 'number'
  ) {
    throw new StaleArtifactError(
      'malformed',
      `${artifactLabel} has a build-provenance comment of the wrong shape ` +
        `(${JSON.stringify(parsed)}). Rebuild it.`
    );
  }
  if (parsed.version !== PROVENANCE_VERSION) {
    throw new StaleArtifactError(
      'mismatch',
      `${artifactLabel} was stamped by provenance v${parsed.version}, this checkout expects ` +
        `v${PROVENANCE_VERSION}. Rebuild it.`
    );
  }
  return parsed;
}

/**
 * The gate every browser verifier calls before launching a browser.
 * @throws {StaleArtifactError}
 */
export async function assertArtifactIsCurrent(repoRoot, artifactPath, inputs = PRODUCTION_INPUTS) {
  const label = `release/${path.basename(artifactPath)}`;
  const html = await fs.readFile(artifactPath, 'utf8').catch(() => null);
  if (html === null) {
    throw new StaleArtifactError('missing', `${label} does not exist. Run \`npm run build:release\`.`);
  }
  const stamped = readProvenance(html, label);
  const current = await computeFingerprint(repoRoot, inputs);
  if (stamped.hash !== current.hash) {
    throw new StaleArtifactError(
      'mismatch',
      `${label} is STALE — it was not built from the current sources.\n` +
        `  artifact fingerprint: ${stamped.hash.slice(0, 16)}… (${stamped.fileCount} inputs)\n` +
        `  current fingerprint:  ${current.hash.slice(0, 16)}… (${current.fileCount} inputs)\n` +
        `Run \`npm run build:release\` and check that it EXITED SUCCESSFULLY — a build that ` +
        `fails typecheck leaves the previous artifact in place, and verifying that proves nothing.`
    );
  }
  return { hash: current.hash, fileCount: current.fileCount };
}

/** Convenience wrapper for the three verifiers: assert, or exit non-zero with the reason. */
export async function requireCurrentArtifact(repoRoot, artifactPath) {
  const provenance = await assertArtifactIsCurrent(repoRoot, artifactPath);
  console.log(
    `  artifact provenance: ${provenance.hash.slice(0, 16)}… over ${provenance.fileCount} production inputs`
  );
  return provenance;
}
