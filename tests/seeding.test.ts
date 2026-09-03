import { describe, expect, it } from 'vitest';
import {
  generatedSeed,
  setupForNewMatch,
  setupForRematch,
  startingTeam,
} from '../src/game/matchSetup';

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
