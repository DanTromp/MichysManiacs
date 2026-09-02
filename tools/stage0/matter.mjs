/**
 * Loads *Phaser's own vendored copy* of Matter (matter-js 0.20.0) rather than the
 * standalone npm package, so the Stage 0 gate measures exactly the solver the game
 * would ship with.
 *
 * Phaser's package `exports` map blocks deep subpath imports, so the vendored files
 * are resolved by filesystem path instead.
 */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const PHASER = path.join(repoRoot, 'node_modules', 'phaser');
const LIB = path.join(PHASER, 'src', 'physics', 'matter-js', 'lib');
const load = (rel) => require(path.join(LIB, rel));

export const Engine = load('core/Engine.js');
export const Common = load('core/Common.js');
export const Sleeping = load('core/Sleeping.js');
export const Events = load('core/Events.js');
export const Composite = load('body/Composite.js');
export const Body = load('body/Body.js');
export const Bodies = load('factory/Bodies.js');
export const Vector = load('geometry/Vector.js');

export const matterVersion = load('core/Matter.js').version;
export const phaserVersion = require(path.join(PHASER, 'package.json')).version;
