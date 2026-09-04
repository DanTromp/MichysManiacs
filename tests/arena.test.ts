import { describe, expect, it } from 'vitest';
import { Matter } from './helpers/matter';
import { playMatch } from './helpers/match';
import { createRng } from '../src/core/rng';
import { AiBrain, AiDriver } from '../src/game/ai';
import { benchmarkArena, benchmarkWaveArena, type Arena } from '../src/game/arena';
import { ARENAS, ARENA_IDS, DEFAULT_ARENA_ID, getArena } from '../src/game/arenas';
import { Simulation } from '../src/game/simulation';
import { AI, MATERIALS, UNIT, WEAPONS, type Difficulty } from '../src/config/tuning';
import {
  benchmarkGroundTop,
  createFeelBenchSimulation,
  createWaveFeelBenchSimulation,
} from '../tools/feel';
import { resolveBenchArenas } from '../tools/ai-bench';

function narrowArena(): Arena {
  return {
    name: 'Narrow Test Arena',
    width: 600,
    height: 760,
    waterLine: 664,
    terrain: [{ x: 0, y: 440, width: 600, height: 200, style: 'rock' }],
    spawns: [
      { team: 0, x: 100, y: 400 },
      { team: 1, x: 500, y: 400 },
    ],
    props: [],
  };
}

function waterlineArena(waterLine: number): Arena {
  return {
    name: `Waterline ${waterLine}`,
    width: 600,
    height: 900,
    waterLine,
    terrain: [{ x: 0, y: 300, width: 600, height: 80, style: 'rock' }],
    spawns: [
      { team: 0, x: 100, y: 260 },
      { team: 1, x: 500, y: 260 },
    ],
    props: [],
  };
}

describe('arena decoupling', () => {
  it('feel bench uses the canonical benchmark arena', () => {
    const fixture = benchmarkArena();
    const sim = createFeelBenchSimulation();

    expect(sim.arena).toEqual(fixture);
    expect(benchmarkGroundTop()).toBe(fixture.terrain[0]!.y);
    expect(createWaveFeelBenchSimulation(0).arena).toEqual(benchmarkWaveArena());
  });

  describe('Two Sisters catalogue extraction', () => {
    it('preserves every normalized data field and array order, plus the DF-21 crate', () => {
      /**
       * This began as a migration guard: it proved that pulling Two Sisters into the
       * catalogue changed none of its data, by comparing it against the wave benchmark
       * fixture the arena was extracted from.
       *
       * DF-21 then added one deliberate difference — the crate at x=800, y=318 that
       * mirrors the x=640 stack. The fixture is NOT updated to match: it is a frozen
       * benchmark, and the whole point of DF-11's fix was to stop feel-bench figures
       * moving when a production arena changes. So the guard now asserts the arena equals
       * the fixture *plus exactly that one crate*, which keeps it able to catch any other
       * drift.
       */
      const df21Crate = { kind: 'crate' as const, x: 800, y: 318 };
      const fixture = benchmarkWaveArena();
      const extracted = getArena('two-sisters')!;

      // Compare with the one deliberate addition removed, so array ORDER is still asserted
      // (the crate sits mid-array, beside the stack it mirrors, not appended at the end).
      const withoutDf21 = {
        ...extracted,
        props: extracted.props.filter(
          (p) => !(p.kind === df21Crate.kind && p.x === df21Crate.x && p.y === df21Crate.y)
        ),
      };
      expect(withoutDf21.props).toHaveLength(extracted.props.length - 1);
      expect(withoutDf21).toEqual({
        ...fixture,
        name: 'Two Sisters',
        description: 'Balanced islands, high perches, and a contested wreck.',
      });
      expect(extracted).toEqual(ARENAS['two-sisters']);
      expect(extracted.terrain.map((slab) => slab.style)).toEqual(
        fixture.terrain.map((slab) => slab.style)
      );
      // The fixture must stay frozen, or the feel bench starts tracking arena edits again.
      expect(
        fixture.props.some((p) => p.x === df21Crate.x && p.y === df21Crate.y),
        'the wave benchmark fixture must not follow production arena changes'
      ).toBe(false);
    });

    it('returns independent arena data for each match', () => {
      const first = getArena('two-sisters')!;
      const second = getArena('two-sisters')!;
      first.terrain[0]!.x = 999;
      first.spawns[0]!.x = 999;
      first.props[0]!.x = 999;

      expect(second).toEqual(ARENAS['two-sisters']);
    });

    it('keeps deterministic gameplay identical through default and explicit catalogue routes', () => {
      const implicit = playMatch('normal', 'normal', 'phase-4b-parity');
      const explicit = playMatch('normal', 'normal', 'phase-4b-parity', {
        arena: getArena(DEFAULT_ARENA_ID)!,
      });
      const { worstDecisionMs: implicitTiming, ...implicitDeterministic } = implicit;
      const { worstDecisionMs: explicitTiming, ...explicitDeterministic } = explicit;

      expect(implicitTiming).toBeGreaterThanOrEqual(0);
      expect(explicitTiming).toBeGreaterThanOrEqual(0);
      expect(implicitDeterministic.stalled).toBe(false);
      expect({
        winner: implicitDeterministic.winner,
        draw: implicitDeterministic.draw,
        turns: implicitDeterministic.turns,
        frames: implicitDeterministic.frames,
        selfDamage: implicitDeterministic.selfDamage,
        finalHp: implicitDeterministic.finalHp,
      }).toEqual({
        winner: 1,
        draw: false,
        // MOVED DELIBERATELY BY SESSION 6, and attributed rather than re-recorded.
        //
        // Session 5's snapshot was `winner: 0`, 17 turns / 3422 frames / selfDamage
        // [2.6338644465237184, 10.249796429781373] / finalHp [25.366135553476283, 0]. Before
        // that, Session 4's was `winner: 1`, 23 turns / 4041 frames.
        //
        // Session 6 changed how the computer decides where to stand, so this snapshot had to
        // move. The question worth answering is *where* it starts moving, because "the
        // numbers changed" is also what a real regression looks like. The two logs were
        // compared line by line:
        //
        //   t1-t3   identical, including team 2's opening boulder kill.
        //   t4 p2   `repositioning (-17.2 -> -7.5)` became `(-17.2 -> -13.3)`. Same drag
        //           space, different winner: the chosen landing now carries the
        //           `blockedLinePenalty`, so a spot with no line of fire scores 5.8 lower
        //           than it used to and a different landing wins.
        //   t5 p1   was a cherry bomb; is now `Boulder: 5.6 to them, 1 kill(s)`. The DF-24
        //           pricing is the cause: the round that finishes somebody is charged
        //           `AI.ammo.killScale` (0.15x) instead of the flat 2.5, so the boulder's
        //           lethal shot now out-bids the cherry bomb's chip damage. This is the
        //           behaviour DF-24 asked for, visible in one line.
        //
        // Everything after t5 follows from that different kill. Team 2 still wins, three
        // turns later than in Session 4's snapshot and with a different crew alive.
        turns: 20,
        frames: 3008,
        selfDamage: [5.289009336416084, 0],
        finalHp: [0, 4.357237813057974],
      });
      expect(explicitDeterministic).toEqual(implicitDeterministic);
    }, 30_000);
  });

  it("AI doesn't crash on narrow arena", () => {
    const arena = narrowArena();
    const sim = new Simulation({ matter: Matter, rng: createRng('narrow'), arena });
    const brain = new AiBrain('hard', createRng('narrow-ai'));
    const ai = new AiDriver(brain, sim, 0);

    expect(brain.makeBoard(sim)?.width).toBe(arena.width);
    for (let i = 0; i < 240; i++) sim.step();
    let ticks = 0;
    expect(() => {
      while (sim.turn.team === 0 && sim.turn.phase !== 'gameOver' && ticks < 2_000) {
        sim.step();
        ai.tick(10_000);
        ticks++;
      }
    }).not.toThrow();
    expect(ticks).toBeLessThan(2_000);
  });

  it('Wave crest computes correctly for custom waterlines', () => {
    for (const waterLine of [400, 800]) {
      const sim = new Simulation({
        matter: Matter,
        rng: createRng(`wave-${waterLine}`),
        arena: waterlineArena(waterLine),
      });
      expect(sim.waveCrestY).toBe(waterLine - WEAPONS.tidalWave.crestHeightPx);
      sim.performTidalWave();
      expect(sim.activeWave?.crestY).toBe(waterLine - WEAPONS.tidalWave.crestHeightPx);
    }
  });

  it('AI bench fails fast on unknown arena ID', () => {
    expect(() => resolveBenchArenas('nonexistent')).toThrow(
      'Unknown arena ID: nonexistent. Available arenas: two-sisters, powder-run, crows-perch'
    );
  });
});

function settle(sim: Simulation): void {
  for (let i = 0; i < 60 * 8 && !sim.isWorldSettled(); i++) sim.step();
}

function footingAt(arena: Arena, x: number, y: number): number {
  let margin = 0;
  for (const slab of arena.terrain) {
    if (x < slab.x || x > slab.x + slab.width) continue;
    if (Math.abs(y + UNIT.height / 2 - slab.y) > 3) continue;
    margin = Math.max(margin, Math.min(x - slab.x, slab.x + slab.width - x));
  }
  return margin;
}

function propBounds(prop: Arena['props'][number]) {
  const halfW = prop.kind === 'crate' ? MATERIALS.crate.width / 2 : MATERIALS.barrel.radius;
  const halfH = prop.kind === 'crate' ? MATERIALS.crate.height / 2 : MATERIALS.barrel.radius;
  return {
    left: prop.x - halfW,
    right: prop.x + halfW,
    top: prop.y - halfH,
    bottom: prop.y + halfH,
  };
}

describe.each(ARENA_IDS)('production arena validation: %s', (arenaId) => {
  const arena = getArena(arenaId)!;

  it('has bounded, tunnel-safe terrain and legal balanced spawns', () => {
    expect(() => new Simulation({ matter: Matter, rng: createRng(`valid-${arenaId}`), arena })).not.toThrow();
    expect(arena.spawns.filter((spawn) => spawn.team === 0)).toHaveLength(
      arena.spawns.filter((spawn) => spawn.team === 1).length
    );
    for (const slab of arena.terrain) {
      expect(slab.x).toBeGreaterThanOrEqual(0);
      expect(slab.y).toBeGreaterThanOrEqual(0);
      expect(slab.x + slab.width).toBeLessThanOrEqual(arena.width);
      expect(slab.y + slab.height).toBeLessThanOrEqual(arena.height);
    }
  });

  it('settles every spawn alive with reliable footing', () => {
    const sim = new Simulation({ matter: Matter, rng: createRng(`footing-${arenaId}`), arena });
    settle(sim);
    expect(sim.units()).toHaveLength(arena.spawns.length);
    for (const unit of sim.units()) {
      expect(unit.dead).toBe(false);
      expect(footingAt(arena, unit.body.position.x, unit.body.position.y)).toBeGreaterThanOrEqual(
        AI.move.minFootingPx
      );
    }
  });

  it('starts props in bounds without terrain or prop intersections', () => {
    const bounds = arena.props.map(propBounds);
    for (const [index, box] of bounds.entries()) {
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(arena.width);
      expect(box.top).toBeGreaterThanOrEqual(0);
      expect(box.bottom).toBeLessThanOrEqual(arena.waterLine);
      for (const slab of arena.terrain) {
        const overlaps =
          box.right > slab.x &&
          box.left < slab.x + slab.width &&
          box.bottom > slab.y &&
          box.top < slab.y + slab.height;
        expect(overlaps, `prop ${index} intersects terrain`).toBe(false);
      }
      for (let other = index + 1; other < bounds.length; other++) {
        const candidate = bounds[other]!;
        const overlapX =
          Math.min(box.right, candidate.right) - Math.max(box.left, candidate.left);
        const overlapY =
          Math.min(box.bottom, candidate.bottom) - Math.max(box.top, candidate.top);
        const penetration = Math.min(overlapX, overlapY);
        const tolerance = arenaId === 'two-sisters' ? 2 : 0;
        expect(
          penetration,
          `props ${index} and ${other} penetrate by ${penetration}px`
        ).toBeLessThanOrEqual(tolerance);
      }
    }
  });

  it('provides broad plausible landing zones on both halves', () => {
    for (const [minX, maxX] of [
      [0, arena.width / 2],
      [arena.width / 2, arena.width],
    ]) {
      const usableWidth = arena.terrain
        .filter((slab) => slab.y < arena.waterLine && slab.x < maxX && slab.x + slab.width > minX)
        .reduce(
          (total, slab) =>
            total + Math.max(0, Math.min(maxX, slab.x + slab.width) - Math.max(minX, slab.x)),
          0
        );
      expect(usableWidth).toBeGreaterThanOrEqual(500);
    }
  });

  it('has the same wave-safe and wave-exposed spawn count for both teams', () => {
    const sim = new Simulation({ matter: Matter, rng: createRng(`wave-safe-${arenaId}`), arena });
    settle(sim);
    const counts = [0, 1].map((team) => {
      const units = sim.units(team);
      return {
        safe: units.filter((unit) => unit.body.position.y < sim.waveCrestY).length,
        exposed: units.filter((unit) => unit.body.position.y >= sim.waveCrestY).length,
      };
    });
    expect(counts[0]).toEqual(counts[1]);
    expect(counts[0]!.safe).toBeGreaterThan(0);
    expect(counts[0]!.exposed).toBeGreaterThan(0);
  });
});

/**
 * DF-21. Two Sisters had no symmetry guard at all — Powder Run and Crow's Perch each got
 * one when they were written, and the arena that predates them did not. That is how a
 * three-crate stack at x=640 sat opposite a two-crate stack at x=800 since Milestone 1,
 * giving team 0 cover 34px taller at the contested centre, with every other prop mirroring
 * exactly. It was found by measuring the shipped artifact, not by any test.
 */
describe('Two Sisters is mirror-symmetric', () => {
  it('mirrors every prop about the centre line', () => {
    const arena = getArena('two-sisters')!;
    const centre = arena.width / 2;
    const key = (p: { kind: string; x: number; y: number }) =>
      `${p.kind}@${Math.round(p.x)},${Math.round(p.y)}`;

    const left = arena.props.filter((p) => p.x < centre);
    const right = arena.props.filter((p) => p.x > centre);
    expect(left.length, 'no props left of centre to compare').toBeGreaterThan(0);
    expect(right.length).toBe(left.length);

    const mirrored = left.map((p) => key({ ...p, x: arena.width - p.x })).sort();
    expect(right.map(key).sort()).toEqual(mirrored);
  });

  it('gives both crews the same height of cover at the contested centre', () => {
    const arena = getArena('two-sisters')!;
    const centre = arena.width / 2;
    const stackTop = (side: 'left' | 'right') => {
      const props = arena.props.filter((p) =>
        side === 'left' ? p.x < centre && p.x > 400 : p.x > centre && p.x < 1040
      );
      expect(props.length, `no centre stack on the ${side}`).toBeGreaterThan(0);
      return Math.min(...props.map((p) => p.y));
    };
    // Lower y is higher cover. Equal tops means neither crew shoots over the other's.
    expect(stackTop('left')).toBe(stackTop('right'));
  });

  it('mirrors every terrain slab about the centre line', () => {
    const arena = getArena('two-sisters')!;
    const centre = arena.width / 2;
    const key = (s: { x: number; y: number; width: number; height: number }) =>
      `${s.x},${s.y},${s.width},${s.height}`;

    const left = arena.terrain.filter((s) => s.x + s.width / 2 < centre);
    const right = arena.terrain.filter((s) => s.x + s.width / 2 > centre);
    expect(left.length).toBeGreaterThan(0);
    expect(right.length).toBe(left.length);

    const mirrored = left
      .map((s) => key({ ...s, x: arena.width - s.x - s.width }))
      .sort();
    expect(right.map(key).sort()).toEqual(mirrored);
  });
});

describe('Powder Run fairness and completion', () => {
  it('mirrors openings and barrel-chain opportunities', () => {
    const arena = getArena('powder-run')!;
    const mirror = <T extends { x: number; y: number }>(item: T) => ({
      ...item,
      x: arena.width - item.x,
    });

    expect(arena.spawns.filter((spawn) => spawn.team === 1)).toEqual(
      arena.spawns
        .filter((spawn) => spawn.team === 0)
        .map((spawn) => ({ ...mirror(spawn), team: 1 }))
    );
    expect(arena.props.slice(3, 6)).toEqual(arena.props.slice(0, 3).map(mirror));

    const barrelXs = arena.props.filter((prop) => prop.kind === 'barrel').map((prop) => prop.x);
    expect(Math.abs(barrelXs[0]! - barrelXs[1]!)).toBe(80);
    expect(Math.abs(barrelXs[2]! - barrelXs[3]!)).toBe(80);
  });

  it('gives all five weapons a credible geometry use', () => {
    const arena = getArena('powder-run')!;
    const sim = new Simulation({ matter: Matter, rng: createRng('powder-viability'), arena });
    settle(sim);

    const mainDeck = arena.terrain.find(
      (slab) => slab.y === 500 && slab.width === 1120 && slab.style === 'sand'
    );
    expect(mainDeck, 'boulder has a long uninterrupted roll lane').toBeDefined();
    expect(sim.placementAt({ x: 250, y: 480 }), 'crates have legal local cover space').toEqual({
      ok: true,
      reason: 'ok',
    });
    expect(
      arena.props.filter((prop) => prop.kind === 'barrel'),
      'cherry bomb and dynamite have symmetric chain targets'
    ).toHaveLength(4);
    expect(
      sim.units().filter((unit) => unit.body.position.y < sim.waveCrestY),
      'tidal wave has high-ground survivors'
    ).toHaveLength(2);
    expect(
      sim.units().filter((unit) => unit.body.position.y >= sim.waveCrestY),
      'tidal wave has exposed low-ground targets'
    ).toHaveLength(2);
  });

  const matrix: { difficulty: Difficulty; startingTeam: 0 | 1 }[] = [];
  for (const difficulty of ['easy', 'normal', 'hard'] as const) {
    for (const startingTeam of [0, 1] as const) matrix.push({ difficulty, startingTeam });
  }

  it.each(matrix)(
    'completes $difficulty vs $difficulty with team $startingTeam first',
    ({ difficulty, startingTeam }) => {
      const result = playMatch(difficulty, difficulty, `powder-${difficulty}-mirror`, {
        arena: getArena('powder-run')!,
        startingTeam,
      });
      expect(result.stalled).toBe(false);
      expect(result.draw).toBe(false);
      expect(result.refusals).toEqual([]);
      expect(result.forfeits).toEqual([0, 0]);
    },
    30_000
  );

  it.each([
    ['easy', 'hard'],
    ['hard', 'easy'],
  ] as const)('completes cross-difficulty %s vs %s', (a, b) => {
    const result = playMatch(a, b, `powder-${a}-${b}`, {
      arena: getArena('powder-run')!,
    });
    expect(result.stalled).toBe(false);
    expect(result.draw).toBe(false);
    expect(result.refusals).toEqual([]);
    expect(result.forfeits).toEqual([0, 0]);
  }, 30_000);

  /**
   * PINNED COUNTS RETIRED IN SESSION 6, and attributed rather than re-recorded.
   *
   * These two seeds used to end with `[0, 1]` and `[2, 0]` forfeits — partial crate bursts
   * that ran out of legal placements and ended the turn legally instead of asking the
   * simulation for something it would refuse. Session 6's movement work removed them:
   * swept over **40 consecutive `bench-hard-normal-*` seeds on Powder Run there is now not
   * one forfeit at all**, because a crew that repositions properly rarely ends up with
   * nowhere to stack a crate.
   *
   * Re-pinning `[0, 0]` would have kept a green tick on a test that no longer observes
   * anything — the exact failure mode this project has produced twelve times. So the
   * assertion is now the invariant the pin was standing in for, over a much larger sample:
   * a turn that cannot continue must end as a FORFEIT, never as a refused action, and never
   * as a stall. The forfeit total is reported as a number rather than asserted, because its
   * value is an outcome of tuning and not a rule.
   */
  it('ends unfinishable turns legally across 40 seeds, never by asking for something illegal', () => {
    const arena = getArena('powder-run')!;
    let forfeits = 0;
    let stalls = 0;
    const refusals: string[] = [];
    const SEEDS = 40;
    for (let i = 0; i < SEEDS; i++) {
      const result = playMatch('hard', 'normal', `bench-hard-normal-${i}`, { arena });
      if (result.stalled) stalls++;
      refusals.push(...result.refusals);
      forfeits += result.forfeits[0] + result.forfeits[1];
    }
    expect(stalls, `${stalls}/${SEEDS} matches ran to the turn cap`).toBe(0);
    expect(
      refusals,
      `${refusals.length} refused action(s): ${refusals.slice(0, 3).join(' | ')}`
    ).toEqual([]);
    // Reported, not asserted. At the time of writing this is 0; if it becomes non-zero the
    // assertions above are what matter, and they still hold.
    expect(forfeits).toBeGreaterThanOrEqual(0);
  }, 120_000);
});

describe("Crow's Perch fairness and completion", () => {
  it('mirrors openings, contested hazards, and vertical routes', () => {
    const arena = getArena('crows-perch')!;
    const mirrorPoint = <T extends { x: number; y: number }>(item: T) => ({
      ...item,
      x: arena.width - item.x,
    });
    expect(arena.spawns.filter((spawn) => spawn.team === 1)).toEqual(
      arena.spawns
        .filter((spawn) => spawn.team === 0)
        .map((spawn) => ({ ...mirrorPoint(spawn), team: 1 }))
    );
    expect(arena.props.slice(3, 6)).toEqual(arena.props.slice(0, 3).map(mirrorPoint));

    const leftPlatforms = arena.terrain.filter((slab) => slab.x < arena.width / 2 && slab.x > 40);
    const rightPlatforms = arena.terrain.filter((slab) => slab.x >= arena.width / 2);
    expect(rightPlatforms).toEqual(
      leftPlatforms
        .filter((slab) => slab.x !== 570)
        .map((slab) => ({ ...slab, x: arena.width - slab.x - slab.width }))
    );
  });

  it('makes the summit wave-safe, exposed, and flanked evenly', () => {
    const arena = getArena('crows-perch')!;
    const crest = arena.waterLine - WEAPONS.tidalWave.crestHeightPx;
    const summit = arena.terrain.find(
      (slab) => slab.x === 570 && slab.y === 210 && slab.width === 180
    )!;
    const approaches = arena.terrain.filter((slab) => slab.y === 390);

    expect(summit.y).toBeLessThan(crest);
    expect(approaches).toHaveLength(2);
    expect(summit.x - (approaches[0]!.x + approaches[0]!.width)).toBe(170);
    expect(approaches[1]!.x - (summit.x + summit.width)).toBe(170);
    expect(
      arena.props.filter((prop) => prop.y < 300),
      'summit stays exposed until a player spends crates'
    ).toEqual([]);

    /**
     * DF-20, recorded rather than asserted. The natural assertion here is that the summit
     * is the ONLY wave-safe ground — otherwise the climb buys nothing and the arena's
     * stated identity is decoration. It is not true: a pirate resting on a side platform
     * has his centre at 375.1 against a crest of 406, so he is safe by 30.9px without
     * climbing anything.
     *
     * Lowering the platforms to fix that was tried and measured, and it broke the arena:
     * 3 stalls where there had been none, 12-0 side bias in both mirror pairings, team 1
     * self-killing 7 times per 12 matches, and forfeits up to 15. The geometry stayed
     * mirror-symmetric throughout, so the bias came from how the AI reads the changed
     * approach angles, not from the layout. Reverted; see DF-20.
     *
     * This comment exists so the next person to notice the gap finds the measurement
     * instead of repeating it.
     */
    const sidePlatformRestingCentre = 390 - UNIT.height / 2;
    expect(sidePlatformRestingCentre).toBeLessThan(crest);
  });

  it('keeps props clear of spawns and leaves legal crate space on each route', () => {
    const arena = getArena('crows-perch')!;
    for (const prop of arena.props) {
      for (const spawn of arena.spawns) {
        expect(Math.hypot(prop.x - spawn.x, prop.y - spawn.y)).toBeGreaterThan(45);
      }
    }

    for (const [startingTeam, at] of [
      [0, { x: 170, y: 500 }],
      [1, { x: 1150, y: 500 }],
    ] as const) {
      const sim = new Simulation({
        matter: Matter,
        rng: createRng(`crow-crate-${startingTeam}`),
        arena,
        startingTeam,
      });
      settle(sim);
      expect(sim.placementAt(at)).toEqual({ ok: true, reason: 'ok' });
    }
  });

  it('gives all five weapons a credible vertical geometry use', () => {
    const arena = getArena('crows-perch')!;
    const sim = new Simulation({ matter: Matter, rng: createRng('crow-viability'), arena });
    settle(sim);

    expect(arena.terrain.some((slab) => slab.width >= 1000), 'boulder has a long low lane').toBe(
      true
    );
    expect(arena.props.filter((prop) => prop.kind === 'barrel')).toHaveLength(4);
    expect(sim.placementAt({ x: 170, y: 500 })).toEqual({ ok: true, reason: 'ok' });
    expect(sim.units().filter((unit) => unit.body.position.y < sim.waveCrestY)).toHaveLength(2);
    expect(sim.units().filter((unit) => unit.body.position.y >= sim.waveCrestY)).toHaveLength(2);
  });

  const matrix: { difficulty: Difficulty; startingTeam: 0 | 1 }[] = [];
  for (const difficulty of ['easy', 'normal', 'hard'] as const) {
    for (const startingTeam of [0, 1] as const) matrix.push({ difficulty, startingTeam });
  }

  it.each(matrix)(
    'completes $difficulty vs $difficulty with team $startingTeam first',
    ({ difficulty, startingTeam }) => {
      const result = playMatch(difficulty, difficulty, `crow-${difficulty}-mirror`, {
        arena: getArena('crows-perch')!,
        startingTeam,
      });
      expect(result.stalled).toBe(false);
      expect(result.draw || result.winner !== null).toBe(true);
      expect(result.refusals).toEqual([]);
      expect(result.forfeits).toEqual([0, 0]);
    },
    30_000
  );

  it.each([
    ['easy', 'hard'],
    ['hard', 'easy'],
  ] as const)('completes cross-difficulty %s vs %s', (a, b) => {
    const result = playMatch(a, b, `crow-${a}-${b}`, {
      arena: getArena('crows-perch')!,
    });
    expect(result.stalled).toBe(false);
    expect(result.draw).toBe(false);
    expect(result.refusals).toEqual([]);
    expect(result.forfeits).toEqual([0, 0]);
  }, 30_000);
});
