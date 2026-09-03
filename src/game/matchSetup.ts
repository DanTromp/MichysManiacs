import type { Difficulty, GameMode } from '../config/tuning';

export type MatchSeed = string | number;
export type TeamId = 0 | 1;

export interface MatchSetup {
  mode: GameMode;
  difficulty: Difficulty;
  seed: MatchSeed;
  explicitSeed: boolean;
  hotseatStartingTeam: TeamId;
}

export function generatedSeed(now = Date.now()): number {
  return Math.floor(now % 0xffffffff);
}

/** URL input -> MatchSetup.seed -> ArenaScene.createRng(seed), unchanged at each boundary. */
export function resolveMatchSeed(query: string): string | null {
  return new URLSearchParams(query).get('seed');
}

export function setupForNewMatch(
  choice: Pick<MatchSetup, 'mode' | 'difficulty' | 'hotseatStartingTeam'>,
  query: string,
  now = Date.now()
): MatchSetup {
  const explicit = resolveMatchSeed(query);
  return {
    ...choice,
    seed: explicit ?? generatedSeed(now),
    explicitSeed: explicit !== null,
    hotseatStartingTeam: choice.mode === 'hotseat' ? choice.hotseatStartingTeam : 0,
  };
}

export function setupForRematch(setup: MatchSetup, now = Date.now()): MatchSetup {
  return {
    ...setup,
    seed: setup.explicitSeed ? setup.seed : generatedSeed(now),
    hotseatStartingTeam:
      setup.mode === 'hotseat' ? ((setup.hotseatStartingTeam === 0 ? 1 : 0) as TeamId) : 0,
  };
}

export function startingTeam(setup: MatchSetup): TeamId {
  return setup.mode === 'hotseat' ? setup.hotseatStartingTeam : 0;
}
