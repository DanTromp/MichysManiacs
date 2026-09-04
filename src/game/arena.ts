/**
 * Arena definition — pure data.
 *
 * Terrain is STATIC and made entirely of axis-aligned rectangles. That is not laziness:
 * it means the ballistic predictor can be exact (see src/core/ballistics.ts), and it is
 * the single biggest simplification the original game's non-destructible terrain buys us.
 *
 * Every slab must be at least PHYSICS.minTerrainThickness thick — thin slabs let fast
 * bodies tunnel (docs/decisions/0001-physics-engine.md). `validateArena` enforces it.
 */

import { PHYSICS, WORLD } from '../config/tuning';
import type { Rect } from '../core/ballistics';
import { resolveArena } from './arenas';

export type TerrainStyle = 'rock' | 'wood' | 'sand';

export interface TerrainSlab extends Rect {
  style: TerrainStyle;
}

export interface SpawnPoint {
  x: number;
  y: number;
  team: number;
}

export interface PropSpawn {
  kind: 'crate' | 'barrel';
  x: number;
  y: number;
}

export interface Arena {
  name: string;
  description?: string;
  width: number;
  height: number;
  waterLine: number;
  terrain: TerrainSlab[];
  spawns: SpawnPoint[];
  props: PropSpawn[];
}

/**
 * Canonical flat arena for deterministic physics measurements.
 *
 * This is benchmark data, not a production arena. Keep its single floor first: measurement
 * tools use that slab as the authoritative ground surface.
 */
export function benchmarkArena(): Arena {
  return {
    name: 'Flat Benchmark',
    width: WORLD.width,
    height: WORLD.height,
    waterLine: WORLD.waterLine,
    terrain: [{ x: 0, y: 440, width: WORLD.width, height: 200, style: 'rock' }],
    spawns: [
      { team: 0, x: 140, y: 400 },
      { team: 1, x: 1380, y: 400 },
    ],
    props: [],
  };
}

/**
 * Frozen wave benchmark preserving the original low/high-ground comparison.
 *
 * It intentionally owns a snapshot rather than calling createArena(), so production arena
 * edits cannot silently change the feel report.
 */
export function benchmarkWaveArena(): Arena {
  return {
    name: 'Wave Benchmark',
    width: WORLD.width,
    height: WORLD.height,
    waterLine: WORLD.waterLine,
    terrain: [
      { x: 40, y: 470, width: 360, height: 200, style: 'sand' },
      { x: 74, y: 440, width: 292, height: 34, style: 'rock' },
      { x: 180, y: 300, width: 190, height: 28, style: 'wood' },
      { x: 356, y: 396, width: 44, height: 78, style: 'rock' },
      { x: 1040, y: 470, width: 360, height: 200, style: 'sand' },
      { x: 1074, y: 440, width: 292, height: 34, style: 'rock' },
      { x: 1070, y: 300, width: 190, height: 28, style: 'wood' },
      { x: 1040, y: 396, width: 44, height: 78, style: 'rock' },
      { x: 600, y: 404, width: 240, height: 30, style: 'wood' },
      { x: 690, y: 434, width: 60, height: 120, style: 'wood' },
      { x: 676, y: 250, width: 88, height: 26, style: 'wood' },
      { x: 470, y: 540, width: 84, height: 30, style: 'rock' },
      { x: 886, y: 540, width: 84, height: 30, style: 'rock' },
    ],
    spawns: [
      { team: 0, x: 140, y: 410 },
      { team: 0, x: 262, y: 268 },
      { team: 1, x: 1300, y: 410 },
      { team: 1, x: 1178, y: 268 },
    ],
    props: [
      { kind: 'crate', x: 640, y: 386 },
      { kind: 'crate', x: 640, y: 352 },
      { kind: 'crate', x: 640, y: 318 },
      { kind: 'crate', x: 800, y: 386 },
      { kind: 'crate', x: 800, y: 352 },
      { kind: 'barrel', x: 320, y: 420 },
      { kind: 'barrel', x: 286, y: 420 },
      { kind: 'crate', x: 120, y: 422 },
      { kind: 'barrel', x: 1120, y: 420 },
      { kind: 'barrel', x: 1154, y: 420 },
      { kind: 'crate', x: 1320, y: 422 },
    ],
  };
}

/** Compatibility factory for the default production arena. */
export function createArena(): Arena {
  return resolveArena();
}

/** Throws if the arena violates a rule the physics depends on. */
export function validateArena(arena: Arena): void {
  const problems: string[] = [];

  for (const [i, slab] of arena.terrain.entries()) {
    const thinnest = Math.min(slab.width, slab.height);
    if (thinnest < PHYSICS.minTerrainThickness) {
      problems.push(
        `terrain[${i}] is ${thinnest}px thick; minimum is ${PHYSICS.minTerrainThickness}px ` +
          `(thin slabs let fast bodies tunnel — see docs/decisions/0001-physics-engine.md)`
      );
    }
    if (slab.x < 0 || slab.x + slab.width > arena.width) {
      problems.push(`terrain[${i}] extends outside the arena horizontally`);
    }
  }

  const perTeam = new Map<number, number>();
  for (const s of arena.spawns) perTeam.set(s.team, (perTeam.get(s.team) ?? 0) + 1);
  if (perTeam.size !== 2) problems.push('arena must define spawns for exactly 2 teams');
  if (!perTeam.has(0) || !perTeam.has(1)) {
    problems.push('arena must define spawns for teams 0 and 1');
  }
  for (const [team, count] of perTeam) {
    if (count < 1) problems.push(`team ${team} has no spawns`);
  }
  const counts = [...perTeam.values()];
  if (counts.length === 2 && counts[0] !== counts[1]) {
    problems.push('teams must have equal unit counts');
  }

  for (const [i, s] of arena.spawns.entries()) {
    if (s.y >= arena.waterLine) problems.push(`spawn[${i}] is below the waterline`);
  }

  if (problems.length > 0) {
    throw new Error(`Invalid arena "${arena.name}":\n  - ${problems.join('\n  - ')}`);
  }
}
