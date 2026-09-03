import type { Difficulty, GameMode } from '../config/tuning';
import { createRng, type Rng } from '../core/rng';
import { ARENA_IDS, DEFAULT_ARENA_ID, type ArenaId } from './arenas';

export type MatchSeed = string | number;
export type TeamId = 0 | 1;
export type ArenaSelection = 'default' | 'random' | ArenaId;

export interface MatchSetup {
  mode: GameMode;
  difficulty: Difficulty;
  seed: MatchSeed;
  explicitSeed: boolean;
  hotseatStartingTeam: TeamId;
  arenaId: ArenaId;
  arenaSelection: ArenaSelection;
  arenaRotation: number;
}

export function generatedSeed(now = Date.now()): number {
  return Math.floor(now % 0xffffffff);
}

/** URL input -> MatchSetup.seed -> ArenaScene.createRng(seed), unchanged at each boundary. */
export function resolveMatchSeed(query: string): string | null {
  return new URLSearchParams(query).get('seed');
}

export function setupForNewMatch(
  choice: Pick<MatchSetup, 'mode' | 'difficulty' | 'hotseatStartingTeam'> &
    Partial<Pick<MatchSetup, 'arenaId' | 'arenaSelection'>>,
  query: string,
  now = Date.now()
): MatchSetup {
  const explicit = resolveMatchSeed(query);
  const seed = explicit ?? generatedSeed(now);
  const arenaSelection = choice.arenaSelection ?? 'default';
  return {
    ...choice,
    seed,
    explicitSeed: explicit !== null,
    hotseatStartingTeam: choice.mode === 'hotseat' ? choice.hotseatStartingTeam : 0,
    arenaId: choice.arenaId ?? resolveArenaSelection(arenaSelection, seed, 0),
    arenaSelection,
    arenaRotation: 0,
  };
}

export function resolveArenaSelection(
  selection: ArenaSelection,
  seed: MatchSeed,
  rotation: number,
  exclude?: ArenaId
): ArenaId {
  if (selection !== 'default' && selection !== 'random') return selection;
  if (selection === 'default') return DEFAULT_ARENA_ID;
  const choices = exclude ? ARENA_IDS.filter((id) => id !== exclude) : [...ARENA_IDS];
  return createRng(`${seed}:arena:${rotation}`).pick(choices);
}

export function setupForRematch(setup: MatchSetup, now = Date.now()): MatchSetup {
  return {
    ...setup,
    seed: setup.explicitSeed ? setup.seed : generatedSeed(now),
    hotseatStartingTeam:
      setup.mode === 'hotseat' ? ((setup.hotseatStartingTeam === 0 ? 1 : 0) as TeamId) : 0,
  };
}

export function setupForNextArena(setup: MatchSetup, now = Date.now()): MatchSetup {
  const seed = setup.explicitSeed ? setup.seed : generatedSeed(now);
  const arenaRotation = setup.arenaRotation + 1;
  return {
    ...setup,
    seed,
    arenaId: resolveArenaSelection('random', seed, arenaRotation, setup.arenaId),
    arenaSelection: 'random',
    arenaRotation,
    hotseatStartingTeam:
      setup.mode === 'hotseat' ? ((setup.hotseatStartingTeam === 0 ? 1 : 0) as TeamId) : 0,
  };
}

export function menuSelectionAfterCompletedMatch(setup: MatchSetup): ArenaSelection {
  return setup.arenaSelection === 'default' ? 'random' : setup.arenaSelection;
}

export function startingTeam(setup: MatchSetup): TeamId {
  return setup.mode === 'hotseat' ? setup.hotseatStartingTeam : 0;
}

/**
 * The match's PRNG streams, derived from one seed.
 *
 * This lived inline in `ArenaScene.create()`, where nothing headless could reach it: a
 * test could prove `createRng` was deterministic and prove `MatchSetup.seed` carried the
 * URL value, and still not notice that the scene between them ignored the seed entirely.
 * Pulling it into one Phaser-free function gives that wiring a symbol to aim a guard at.
 *
 * `fork()` derives from the parent's current state without advancing it, so the streams
 * do not depend on the order they are taken in, and the AI's dice can never shift the
 * simulation's.
 */
export interface MatchStreams {
  /** Presentation-only randomness (particle scatter). Never read by the simulation. */
  root: Rng;
  sim: Rng;
  ai: Rng;
}

export function createMatchStreams(setup: MatchSetup): MatchStreams {
  const root = createRng(setup.seed);
  return {
    root,
    sim: root.fork('sim'),
    ai: root.fork(`ai-${setup.difficulty}`),
  };
}
