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
    it('preserves every normalized data field and array order', () => {
      const beforeExtraction = {
        ...benchmarkWaveArena(),
        name: 'Two Sisters',
        description: 'Balanced islands, high perches, and a contested wreck.',
      };
      const extracted = getArena('two-sisters');

      expect(extracted).toEqual(beforeExtraction);
      expect(extracted).toEqual(ARENAS['two-sisters']);
      expect(extracted!.terrain.map((slab) => slab.style)).toEqual(
        beforeExtraction.terrain.map((slab) => slab.style)
      );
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
        turns: 23,
        frames: 4056,
        selfDamage: [33.043927341847045, 7.833022794294263],
        finalHp: [0, 16.20885735365527],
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

  it.each([
    ['bench-hard-normal-6', [0, 1] as [number, number]],
    ['bench-hard-normal-10', [2, 0] as [number, number]],
  ])('pins legal partial crate bursts for %s', (seed, forfeits) => {
    const result = playMatch('hard', 'normal', seed, {
      arena: getArena('powder-run')!,
    });
    expect(result.stalled).toBe(false);
    expect(result.refusals).toEqual([]);
    expect(result.forfeits).toEqual(forfeits);
  }, 30_000);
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

  it('makes the summit wave-safe, exposed, and reachable from both sides', () => {
    const arena = getArena('crows-perch')!;
    const summit = arena.terrain.find(
      (slab) => slab.x === 570 && slab.y === 210 && slab.width === 180
    )!;
    const approaches = arena.terrain.filter((slab) => slab.y === 390);
    expect(summit.y).toBeLessThan(arena.waterLine - WEAPONS.tidalWave.crestHeightPx);
    expect(approaches).toHaveLength(2);
    expect(summit.x - (approaches[0]!.x + approaches[0]!.width)).toBe(170);
    expect(approaches[1]!.x - (summit.x + summit.width)).toBe(170);
    expect(
      arena.props.filter((prop) => prop.y < 300),
      'summit stays exposed until a player spends crates'
    ).toEqual([]);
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
