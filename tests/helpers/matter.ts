import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { MatterNamespace } from '../../src/core/matter';

/**
 * Loads Phaser's vendored Matter namespace (`Phaser.Physics.Matter.Matter`) headlessly.
 * Importing `phaser` itself would pull in the DOM, so the vendored CommonJS aggregator is
 * required directly by filesystem path — Phaser's `exports` map blocks deep subpaths.
 */
const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');

export const Matter = require(
  path.join(repoRoot, 'node_modules', 'phaser', 'src', 'physics', 'matter-js', 'CustomMain.js')
) as MatterNamespace;
