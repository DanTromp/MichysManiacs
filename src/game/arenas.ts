import { WORLD } from '../config/tuning';
import type { Arena } from './arena';

export const ARENA_IDS = ['two-sisters', 'powder-run', 'crows-perch'] as const;
export type ArenaId = (typeof ARENA_IDS)[number];
export const DEFAULT_ARENA_ID: ArenaId = 'two-sisters';
export interface CatalogueArena extends Arena {
  description: string;
}

/**
 * Production arena catalogue. Keep benchmark-only fixtures in arena.ts.
 *
 * Entries are templates: getArena() returns a copy so a match cannot mutate catalogue data.
 */
export const ARENAS: Record<ArenaId, CatalogueArena> = {
  'two-sisters': {
    name: 'Two Sisters',
    description: 'Balanced islands, high perches, and a contested wreck.',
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
      // DF-21: the mirror of the x=640 stack. Without it the contested centre gave team 0
      // cover 34px taller than team 1's, on an arena where every other prop mirrors
      // exactly. Present since Milestone 1; found by measuring the shipped artifact.
      { kind: 'crate', x: 800, y: 318 },
      { kind: 'barrel', x: 320, y: 420 },
      { kind: 'barrel', x: 286, y: 420 },
      { kind: 'crate', x: 120, y: 422 },
      { kind: 'barrel', x: 1120, y: 420 },
      { kind: 'barrel', x: 1154, y: 420 },
      { kind: 'crate', x: 1320, y: 422 },
    ],
  },
  'powder-run': {
    name: 'Powder Run',
    description: 'Tight mirrored lanes where barrel chains reward precise timing.',
    width: 1200,
    height: WORLD.height,
    waterLine: WORLD.waterLine,
    terrain: [
      { x: 40, y: 500, width: 1120, height: 180, style: 'sand' },
      { x: 100, y: 360, width: 300, height: 30, style: 'wood' },
      { x: 800, y: 360, width: 300, height: 30, style: 'wood' },
    ],
    spawns: [
      { team: 0, x: 130, y: 460 },
      { team: 0, x: 250, y: 320 },
      { team: 1, x: 1070, y: 460 },
      { team: 1, x: 950, y: 320 },
    ],
    props: [
      { kind: 'crate', x: 210, y: 483 },
      { kind: 'barrel', x: 330, y: 482 },
      { kind: 'barrel', x: 410, y: 482 },
      { kind: 'crate', x: 990, y: 483 },
      { kind: 'barrel', x: 870, y: 482 },
      { kind: 'barrel', x: 790, y: 482 },
    ],
  },
  'crows-perch': {
    name: "Crow's Perch",
    description: 'Climb exposed rigging for wave safety while powder controls the low crossing.',
    width: 1320,
    height: WORLD.height,
    waterLine: WORLD.waterLine,
    terrain: [
      { x: 40, y: 520, width: 1240, height: 160, style: 'sand' },
      { x: 100, y: 390, width: 300, height: 30, style: 'wood' },
      { x: 920, y: 390, width: 300, height: 30, style: 'wood' },
      { x: 570, y: 210, width: 180, height: 30, style: 'wood' },
    ],
    spawns: [
      { team: 0, x: 140, y: 480 },
      { team: 0, x: 220, y: 350 },
      { team: 1, x: 1180, y: 480 },
      { team: 1, x: 1100, y: 350 },
    ],
    props: [
      { kind: 'crate', x: 260, y: 503 },
      { kind: 'barrel', x: 340, y: 502 },
      { kind: 'barrel', x: 390, y: 502 },
      { kind: 'crate', x: 1060, y: 503 },
      { kind: 'barrel', x: 980, y: 502 },
      { kind: 'barrel', x: 930, y: 502 },
    ],
  },
};

export function isArenaId(id: string): id is ArenaId {
  return Object.prototype.hasOwnProperty.call(ARENAS, id);
}

export function getArena(id: string): Arena | null {
  if (!isArenaId(id)) return null;
  const arena = ARENAS[id];
  return {
    ...arena,
    terrain: arena.terrain.map((slab) => ({ ...slab })),
    spawns: arena.spawns.map((spawn) => ({ ...spawn })),
    props: arena.props.map((prop) => ({ ...prop })),
  };
}

export function resolveArena(id?: ArenaId): Arena {
  return getArena(id ?? DEFAULT_ARENA_ID)!;
}
