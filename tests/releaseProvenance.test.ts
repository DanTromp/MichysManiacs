import { describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  computeFingerprint,
  embedProvenance,
  readProvenance,
  assertArtifactIsCurrent,
  StaleArtifactError,
  PROVENANCE_VERSION,
} from '../tools/release-provenance.mjs';

/**
 * DF-18. These cover the paths the three browser verifiers rely on but cannot exercise
 * cheaply: an artifact with no provenance, with corrupt provenance, and one built from
 * sources that have since changed. The stale-detection path itself is additionally
 * falsified end-to-end against all three real verifiers; see the PR's guard evidence.
 */

async function fixture(files: Record<string, string>): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'provenance-'));
  for (const [rel, contents] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, contents, 'utf8');
  }
  return dir;
}

const INPUTS = ['src', 'index.html'];

describe('release provenance — fingerprint', () => {
  it('is stable for unchanged bytes and moves for changed ones', async () => {
    const root = await fixture({ 'src/a.ts': 'export const a = 1;', 'index.html': '<html></html>' });

    const first = await computeFingerprint(root, INPUTS);
    const again = await computeFingerprint(root, INPUTS);
    expect(again.hash).toBe(first.hash);
    expect(first.fileCount).toBe(2);

    await fs.writeFile(path.join(root, 'src/a.ts'), 'export const a = 2;', 'utf8');
    expect((await computeFingerprint(root, INPUTS)).hash).not.toBe(first.hash);
  });

  it('notices a file that is added or removed, not only edited', async () => {
    const root = await fixture({ 'src/a.ts': 'a', 'index.html': '<html></html>' });
    const before = await computeFingerprint(root, INPUTS);

    await fs.writeFile(path.join(root, 'src/b.ts'), 'b', 'utf8');
    const added = await computeFingerprint(root, INPUTS);
    expect(added.hash).not.toBe(before.hash);
    expect(added.fileCount).toBe(before.fileCount + 1);

    await fs.rm(path.join(root, 'src/b.ts'));
    expect((await computeFingerprint(root, INPUTS)).hash).toBe(before.hash);
  });

  it('binds contents to their path, so moving a file is not invisible', async () => {
    const root = await fixture({ 'src/a.ts': 'same bytes', 'index.html': '<html></html>' });
    const before = await computeFingerprint(root, INPUTS);

    await fs.rm(path.join(root, 'src/a.ts'));
    await fs.writeFile(path.join(root, 'src/moved.ts'), 'same bytes', 'utf8');

    const after = await computeFingerprint(root, INPUTS);
    expect(after.fileCount).toBe(before.fileCount);
    expect(after.hash).not.toBe(before.hash);
  });

  it('skips optional inputs that do not exist rather than failing', async () => {
    const root = await fixture({ 'index.html': '<html></html>' });
    const fingerprint = await computeFingerprint(root, ['src', 'public', 'index.html']);
    expect(fingerprint.fileCount).toBe(1);
  });
});

describe('release provenance — reading the stamp', () => {
  const good = { version: PROVENANCE_VERSION, hash: 'a'.repeat(64), fileCount: 3 };

  it('round-trips through the embedded comment', () => {
    expect(readProvenance(embedProvenance('<html></html>', good))).toEqual(good);
  });

  it('replaces an existing stamp rather than accumulating them', () => {
    const once = embedProvenance('<html></html>', good);
    const twice = embedProvenance(once, { ...good, hash: 'b'.repeat(64) });
    expect(twice.match(/michys-build-provenance/g)).toHaveLength(1);
    expect(readProvenance(twice).hash).toBe('b'.repeat(64));
  });

  it('rejects an artifact with no provenance at all', () => {
    expect(() => readProvenance('<html>no stamp here</html>')).toThrowError(StaleArtifactError);
    try {
      readProvenance('<html>no stamp here</html>');
    } catch (e) {
      expect((e as StaleArtifactError).reason).toBe('missing');
    }
  });

  it('rejects provenance that is not valid JSON', () => {
    const corrupt = '<html></html>\n<!-- michys-build-provenance {"hash": -->\n';
    try {
      readProvenance(corrupt);
      throw new Error('expected readProvenance to throw');
    } catch (e) {
      expect(e).toBeInstanceOf(StaleArtifactError);
      expect((e as StaleArtifactError).reason).toBe('malformed');
    }
  });

  it.each([
    ['a missing hash', { version: PROVENANCE_VERSION, fileCount: 3 }],
    ['a truncated hash', { version: PROVENANCE_VERSION, hash: 'abc', fileCount: 3 }],
    ['a non-string hash', { version: PROVENANCE_VERSION, hash: 12345, fileCount: 3 }],
    ['a missing fileCount', { version: PROVENANCE_VERSION, hash: 'a'.repeat(64) }],
    ['an array instead of an object', [1, 2, 3]],
    ['null', null],
  ])('rejects provenance with %s', (_label, shape) => {
    const html = `<html></html>\n<!-- michys-build-provenance ${JSON.stringify(shape)} -->\n`;
    try {
      readProvenance(html);
      throw new Error('expected readProvenance to throw');
    } catch (e) {
      expect(e).toBeInstanceOf(StaleArtifactError);
      expect((e as StaleArtifactError).reason).toBe('malformed');
    }
  });

  it('rejects a stamp from a different provenance version', () => {
    const html = `<html></html>\n<!-- michys-build-provenance ${JSON.stringify({
      ...good,
      version: PROVENANCE_VERSION + 1,
    })} -->\n`;
    try {
      readProvenance(html);
      throw new Error('expected readProvenance to throw');
    } catch (e) {
      expect((e as StaleArtifactError).reason).toBe('mismatch');
    }
  });
});

describe('release provenance — the gate the verifiers call', () => {
  it('passes for an artifact built from the current sources', async () => {
    const root = await fixture({ 'src/a.ts': 'export const a = 1;', 'index.html': '<html></html>' });
    const artifact = path.join(root, 'PirateGame.html');
    await fs.writeFile(
      artifact,
      embedProvenance('<html></html>', await computeFingerprint(root, INPUTS)),
      'utf8'
    );

    const result = await assertArtifactIsCurrent(root, artifact, INPUTS);
    expect(result.fileCount).toBe(2);
  });

  it('rejects the artifact once a production input changes underneath it', async () => {
    const root = await fixture({ 'src/a.ts': 'export const a = 1;', 'index.html': '<html></html>' });
    const artifact = path.join(root, 'PirateGame.html');
    await fs.writeFile(
      artifact,
      embedProvenance('<html></html>', await computeFingerprint(root, INPUTS)),
      'utf8'
    );
    await expect(assertArtifactIsCurrent(root, artifact, INPUTS)).resolves.toBeDefined();

    // Exactly the situation DF-18 describes: source edited, build failed, artifact untouched.
    await fs.writeFile(path.join(root, 'src/a.ts'), 'export const a = 2;', 'utf8');

    await expect(assertArtifactIsCurrent(root, artifact, INPUTS)).rejects.toThrowError(
      /is STALE/
    );
  });

  it('rejects an artifact that is not there at all', async () => {
    const root = await fixture({ 'index.html': '<html></html>' });
    await expect(
      assertArtifactIsCurrent(root, path.join(root, 'PirateGame.html'), INPUTS)
    ).rejects.toThrowError(/does not exist/);
  });
});
