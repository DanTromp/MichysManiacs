import { describe, expect, it } from 'vitest';
import {
  ARENA_STREAM,
  arenaStreamFor,
  createMatchStreams,
  generatedSeed,
  menuSelectionAfterCompletedMatch,
  resolveArenaSelection,
  resolveMatchSeed,
  setupForNextArena,
  setupForNewMatch,
  setupForRematch,
  startingTeam,
} from '../src/game/matchSetup';
import { createRng } from '../src/core/rng';
import { ARENA_IDS } from '../src/game/arenas';

const choice = { mode: 'hotseat' as const, difficulty: 'normal' as const, hotseatStartingTeam: 0 as const };

const draws = (rng: { next(): number }, n = 8): number[] => Array.from({ length: n }, () => rng.next());

describe('match seed policy', () => {
  it('defaults to Two Sisters and preserves the arena on rematch', () => {
    const implicit = setupForNewMatch(choice, '', 10);
    const explicit = setupForNewMatch({ ...choice, arenaId: 'two-sisters' }, '', 10);

    expect(implicit.arenaId).toBe('two-sisters');
    expect(explicit).toEqual(implicit);
    expect(setupForRematch(explicit, 11).arenaId).toBe('two-sisters');
    expect(setupForRematch(explicit, 11).arenaSelection).toBe('default');
  });

  it('resolves Random deterministically from the match seed', () => {
    const first = setupForNewMatch({ ...choice, arenaSelection: 'random' }, '?seed=arena-seed', 1);
    const second = setupForNewMatch({ ...choice, arenaSelection: 'random' }, '?seed=arena-seed', 999);

    expect(first.arenaSelection).toBe('random');
    expect(first.arenaId).toBe(second.arenaId);
    expect(resolveArenaSelection('random', 'arena-seed', 0)).toBe(first.arenaId);
  });

  it('keeps named intent but promotes implicit completed matches to Random in the menu', () => {
    const implicit = setupForNewMatch(choice, '', 10);
    const named = setupForNewMatch({ ...choice, arenaSelection: 'powder-run' }, '', 10);

    expect(menuSelectionAfterCompletedMatch(implicit)).toBe('random');
    expect(menuSelectionAfterCompletedMatch(named)).toBe('powder-run');
  });

  it('retains the current arena on rematch and rotates on Next Arena', () => {
    const first = setupForNewMatch(
      { ...choice, arenaSelection: 'crows-perch' },
      '?seed=rotation-seed',
      10
    );
    const rematch = setupForRematch(first, 11);
    const next = setupForNextArena(first, 11);
    const replayed = setupForNextArena(first, 999);

    expect(rematch.arenaId).toBe('crows-perch');
    expect(rematch.arenaSelection).toBe('crows-perch');
    expect(next.arenaSelection).toBe('random');
    expect(next.arenaId).not.toBe(first.arenaId);
    expect(next.arenaId).toBe(replayed.arenaId);
    expect(next.arenaRotation).toBe(first.arenaRotation + 1);
  });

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

/**
 * The seam these guard is `createMatchStreams`, which is the wiring `ArenaScene.create()`
 * uses. The tests above prove `MatchSetup.seed` carries the URL value and that `createRng`
 * is deterministic; on their own they would still pass if the streams were built from a
 * hardcoded seed, because neither one ever asks what the streams were derived FROM.
 */
describe('match PRNG streams', () => {
  it('derives every stream from the setup seed, so a different seed gives different dice', () => {
    const alpha = createMatchStreams(setupForNewMatch(choice, '?seed=alpha', 1));
    const beta = createMatchStreams(setupForNewMatch(choice, '?seed=beta', 1));

    expect(draws(alpha.sim)).not.toEqual(draws(beta.sim));
    expect(draws(alpha.ai)).not.toEqual(draws(beta.ai));
    expect(alpha.root.state).not.toBe(beta.root.state);
  });

  it('reproduces every stream exactly for the same explicit seed', () => {
    const first = createMatchStreams(setupForNewMatch(choice, '?seed=repeat-me', 111));
    const second = createMatchStreams(setupForNewMatch(choice, '?seed=repeat-me', 222));

    expect(draws(first.sim)).toEqual(draws(second.sim));
    expect(draws(first.ai)).toEqual(draws(second.ai));
    expect(draws(first.root)).toEqual(draws(second.root));
  });

  it('keeps the AI stream separate from the simulation stream', () => {
    const streams = createMatchStreams(setupForNewMatch(choice, '?seed=separate', 1));
    expect(draws(streams.sim)).not.toEqual(draws(streams.ai));

    // Drawing from the AI must not shift the simulation's sequence: that is the whole
    // reason they are forks rather than one shared stream.
    const undisturbed = createMatchStreams(setupForNewMatch(choice, '?seed=separate', 1));
    draws(undisturbed.ai, 32);
    expect(draws(undisturbed.sim)).toEqual(
      draws(createMatchStreams(setupForNewMatch(choice, '?seed=separate', 1)).sim)
    );
  });

  it('labels the AI stream by difficulty, so the tiers do not share one sequence', () => {
    const seed = '?seed=difficulty';
    const easy = createMatchStreams(setupForNewMatch({ ...choice, difficulty: 'easy' }, seed, 1));
    const hard = createMatchStreams(setupForNewMatch({ ...choice, difficulty: 'hard' }, seed, 1));

    expect(draws(easy.ai)).not.toEqual(draws(hard.ai));
    // Same seed, so the simulation is unaffected by which opponent is playing.
    expect(draws(easy.sim)).toEqual(draws(hard.sim));
  });

  it('carries an ordinary rematch to fresh dice and an explicit-seed rematch to the same dice', () => {    const ordinary = setupForNewMatch(choice, '', 10);
    expect(draws(createMatchStreams(ordinary).sim)).not.toEqual(
      draws(createMatchStreams(setupForRematch(ordinary, 11)).sim)
    );

    const pinned = setupForNewMatch(choice, '?seed=ABC', 10);
    expect(draws(createMatchStreams(pinned).sim)).toEqual(
      draws(createMatchStreams(setupForRematch(pinned, 11)).sim)
    );
  });
});

/**
 * Call-site guard for ADR 0008's named-stream rule.
 *
 * Arena selection used to build its own seed by string concatenation
 * (`createRng(`${seed}:arena:${rotation}`)`), which is deterministic — and therefore
 * invisible to every test that only checked reproducibility — but bypasses `fork()` and
 * the guarantee that comes with it. These assertions fail if that construction returns.
 */
describe('arena selection uses a named stream, not an ad-hoc seed', () => {
  const adHoc = (seed: string | number, rotation: number) =>
    createRng(`${seed}:arena:${rotation}`);

  it('derives the arena stream by forking the match seed under a named label', () => {
    const seed = 'arena-stream';
    expect(draws(arenaStreamFor(seed, 0))).toEqual(
      draws(createRng(seed).fork(ARENA_STREAM).fork('rotation-0'))
    );
    // The match's own stream set exposes the same named fork, so the arena cannot drift
    // onto a stream unrelated to the rest of the match.
    expect(createMatchStreams(setupForNewMatch(choice, `?seed=${seed}`, 1)).arena.state).toBe(
      createRng(seed).fork(ARENA_STREAM).state
    );
  });

  it('is not the old concatenated-seed stream', () => {
    // Eight draws, so this cannot coincide the way a single pick from three arenas could.
    for (const rotation of [0, 1, 2, 5]) {
      expect(draws(arenaStreamFor('divergence', rotation))).not.toEqual(
        draws(adHoc('divergence', rotation))
      );
    }
  });

  it('picks the arena through that stream, across seeds and rotations', () => {
    // Honest note on where this test's weight actually sits. `resolveArenaSelection` calls
    // `arenaStreamFor` internally, so the equality below is close to a tautology — it
    // pins the call site to the helper, which is worth something, but it would survive
    // both being changed together. The load-bearing assertion is the disagreement count:
    // it compares the shipped derivation against the concatenated-seed one that used to be
    // here, and a revert collapses it to zero.
    const seeds = ['alpha', 'bravo', 'charlie', 42, 7];
    for (const seed of seeds) {
      for (const rotation of [0, 1, 2, 3]) {
        expect(resolveArenaSelection('random', seed, rotation)).toBe(
          arenaStreamFor(seed, rotation).pick([...ARENA_IDS])
        );
      }
    }
    const disagreements = seeds.flatMap((seed) =>
      [0, 1, 2, 3].map(
        (rotation) =>
          arenaStreamFor(seed, rotation).pick([...ARENA_IDS]) !==
          adHoc(seed, rotation).pick([...ARENA_IDS])
      )
    );
    expect(disagreements.length).toBe(20);
    expect(disagreements.filter(Boolean).length).toBeGreaterThan(0);
  });

  it('still gives every rotation a different draw and stays reproducible', () => {
    expect(draws(arenaStreamFor('rot', 0))).not.toEqual(draws(arenaStreamFor('rot', 1)));
    expect(draws(arenaStreamFor('rot', 3))).toEqual(draws(arenaStreamFor('rot', 3)));
    expect(draws(arenaStreamFor('one', 0))).not.toEqual(draws(arenaStreamFor('two', 0)));
  });

  it('keeps the arena stream from disturbing the simulation and AI streams', () => {
    const setup = setupForNewMatch(choice, '?seed=independence', 1);
    const streams = createMatchStreams(setup);
    draws(streams.arena, 64);
    expect(draws(streams.sim)).toEqual(
      draws(createMatchStreams(setupForNewMatch(choice, '?seed=independence', 1)).sim)
    );
    expect(draws(streams.ai)).toEqual(
      draws(createMatchStreams(setupForNewMatch(choice, '?seed=independence', 1)).ai)
    );
  });
});
