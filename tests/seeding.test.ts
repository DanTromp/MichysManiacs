import { describe, expect, it } from 'vitest';
import {
  generatedSeed,
  resolveMatchSeed,
  setupForNewMatch,
  setupForRematch,
  startingTeam,
} from '../src/game/matchSetup';
import { createRng } from '../src/core/rng';

const choice = { mode: 'hotseat' as const, difficulty: 'normal' as const, hotseatStartingTeam: 0 as const };

describe('match seed policy', () => {
  it('generates ordinary match seeds from the current time instead of a fixed seed', () => {
    expect(generatedSeed(123456)).toBe(123456);
    expect(setupForNewMatch(choice, '', 123456).seed).toBe(123456);
    expect(setupForNewMatch(choice, '', 123457).seed).toBe(123457);
    expect(setupForNewMatch(choice, '', 123456).seed).not.toBe('michy');
  });

  it('preserves an explicit query seed exactly', () => {
    const first = setupForNewMatch(choice, '?seed=ABC', 1);
    const second = setupForNewMatch(choice, '?seed=ABC', 999);
    expect(first).toEqual(second);
    expect(first.seed).toBe('ABC');
    expect(first.explicitSeed).toBe(true);
  });

  it('explicit seed from URL reaches resolution unchanged', () => {
    const urlSeed = 'test-seed-12345';
    expect(resolveMatchSeed(`?seed=${urlSeed}`)).toBe(urlSeed);
  });

  it('two matches with the same explicit seed produce identical deterministic state', () => {
    const first = setupForNewMatch(choice, '?seed=fixed-seed', 111);
    const second = setupForNewMatch(choice, '?seed=fixed-seed', 222);
    expect(first.seed).toBe('fixed-seed');
    expect(second.seed).toBe(first.seed);
    const firstRng = createRng(first.seed);
    const secondRng = createRng(second.seed);
    expect(Array.from({ length: 8 }, () => firstRng.next())).toEqual(
      Array.from({ length: 8 }, () => secondRng.next())
    );
  });

  it('ordinary new matches without a URL seed follow the fresh-seed policy', () => {
    const first = setupForNewMatch(choice, '', 111);
    const second = setupForNewMatch(choice, '', 222);
    expect(first.seed).not.toBe(second.seed);
    expect(first.explicitSeed).toBe(false);
    expect(second.explicitSeed).toBe(false);
  });

  it('gives ordinary rematches a fresh seed', () => {
    const first = setupForNewMatch(choice, '', 10);
    expect(setupForRematch(first, 11).seed).toBe(11);
  });

  it('keeps explicit-seed rematches reproducible', () => {
    const first = setupForNewMatch(choice, '?seed=ABC', 10);
    expect(setupForRematch(first, 11).seed).toBe('ABC');
  });

  it('alternates hot-seat starters and always keeps the human first in PvC', () => {
    const first = setupForNewMatch(choice, '', 10);
    const second = setupForRematch(first, 11);
    const third = setupForRematch(second, 12);
    expect([startingTeam(first), startingTeam(second), startingTeam(third)]).toEqual([0, 1, 0]);

    const cpu = setupForNewMatch({ ...choice, mode: 'cpu', hotseatStartingTeam: 1 }, '', 10);
    expect(startingTeam(cpu)).toBe(0);
    expect(startingTeam(setupForRematch(cpu, 11))).toBe(0);
  });
});
