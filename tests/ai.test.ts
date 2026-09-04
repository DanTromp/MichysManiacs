/**
 * THE AI'S GUARDS.
 *
 * This project has now produced seven instruments that reported success while measuring
 * the wrong thing, so every assertion here was run against the broken state it exists to
 * catch and watched to FAIL first. Where that state was a real defect found during this
 * work, the seed that reproduces it is pinned in the test and the measurement is recorded
 * in the comment. Where it was induced, the induced edit is written down so anyone can
 * repeat it.
 *
 * A green assertion that has never failed is decoration.
 */
import { describe, it, expect } from 'vitest';
import { Matter } from './helpers/matter';
import { playMatch } from './helpers/match';
import { Simulation } from '../src/game/simulation';
import { AiBrain, AiDriver, AiTurnPlanner, type AiAction, type Board } from '../src/game/ai';
import { createRng } from '../src/core/rng';
import { createArena, type Arena } from '../src/game/arena';
import { blastDamage, blastDamagePoint } from '../src/game/combat';
import {
  AI,
  assertAiIsSane,
  DIFFICULTIES,
  FIXED_DT_MS,
  TREASURE,
  UNIT,
  WEAPONS,
  WORLD,
  type Difficulty,
  type WeaponId,
} from '../src/config/tuning';

function makeSim(seed = 'ai-test', arena?: Arena): Simulation {
  const sim = new Simulation({ matter: Matter, rng: createRng(seed), arena });
  for (let i = 0; i < 180; i++) sim.step();
  return sim;
}

function brain(difficulty: Difficulty = 'hard', seed = 'brain'): AiBrain {
  return new AiBrain(difficulty, createRng(seed));
}

/** A drag with the AI's own parameterisation, so tests and search agree. */
function dragFor(side: 1 | -1, deg: number, len: number): { x: number; y: number } {
  const rad = (deg * Math.PI) / 180;
  return { x: side * Math.cos(rad) * len, y: Math.sin(rad) * len };
}

function dist(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** A pirate boxed in by terrain on both sides and above, at x = 300. */
function pocketArena(): Arena {
  return {
    name: 'pocket',
    width: WORLD.width,
    height: WORLD.height,
    waterLine: WORLD.waterLine,
    terrain: [
      { x: 0, y: 440, width: WORLD.width, height: 120, style: 'rock' },
      { x: 240, y: 356, width: 42, height: 84, style: 'rock' },
      { x: 318, y: 356, width: 42, height: 84, style: 'rock' },
      { x: 240, y: 332, width: 120, height: 24, style: 'rock' },
    ],
    spawns: [
      { team: 0, x: 300, y: 420 },
      { team: 0, x: 500, y: 400 },
      { team: 1, x: 1200, y: 400 },
      { team: 1, x: 1320, y: 400 },
    ],
    props: [],
  };
}

/** Team 0 up on a platform, team 1 down on the sand: the wave's ideal board. */
function waveArena(): Arena {
  return {
    name: 'wave-yes',
    width: WORLD.width,
    height: WORLD.height,
    waterLine: WORLD.waterLine,
    terrain: [
      { x: 0, y: 440, width: WORLD.width, height: 120, style: 'rock' },
      { x: 120, y: 300, width: 240, height: 28, style: 'wood' },
    ],
    spawns: [
      { team: 0, x: 180, y: 260 },
      { team: 0, x: 300, y: 260 },
      { team: 1, x: 1200, y: 400 },
      { team: 1, x: 1320, y: 400 },
    ],
    props: [],
  };
}

// -------------------------------------------------------------------------- the table

describe('the AI tuning table', () => {
  it('passes its own startup guard', () => {
    expect(() => assertAiIsSane()).not.toThrow();
  });

  /**
   * PROVEN TO FAIL: the three difficulty levels are supposed to differ in three separate
   * ways, and it is very easy to retune one and leave Hard aiming worse than Normal. Run
   * against `AI.levels.hard.angleErrorRad = 0.2` (above Normal's 0.05) this throws
   * "hard must aim more precisely than normal"; against `refinePasses: 0` on hard it throws
   * "hard must refine at least as much as normal". Both were confirmed by editing
   * `src/config/tuning.ts`, running this file, and reverting.
   */
  it('demands that each difficulty is strictly better than the one below it', () => {
    const levels = DIFFICULTIES.map((d) => AI.levels[d]);
    for (let i = 1; i < levels.length; i++) {
      expect(levels[i]!.angleErrorRad).toBeLessThan(levels[i - 1]!.angleErrorRad);
      expect(levels[i]!.powerError).toBeLessThan(levels[i - 1]!.powerError);
      expect(levels[i]!.elevationStepDeg).toBeLessThan(levels[i - 1]!.elevationStepDeg);
      expect(levels[i]!.dragSteps).toBeGreaterThan(levels[i - 1]!.dragSteps);
      expect(levels[i]!.refinePasses).toBeGreaterThanOrEqual(levels[i - 1]!.refinePasses);
    }
  });

  it('gives every difficulty the infinite weapon, so the AI can always act', () => {
    for (const d of DIFFICULTIES) {
      expect(AI.levels[d].weapons).toContain('cherryBomb');
      expect(WEAPONS.cherryBomb.ammo).toBe(Infinity);
    }
  });
});

// ------------------------------------------------------------------------ determinism

describe('determinism', () => {
  /**
   * PROVEN TO FAIL: replacing `this.rng.range(...)` with `Math.random()` inside
   * `AiBrain.addNoise` makes the two drags differ on every run. Confirmed by editing
   * `src/game/ai.ts`, running this file (fails), and reverting.
   */
  it('chooses the same action twice for the same seed and board', () => {
    const run = (): { kind: string; drag?: { x: number; y: number }; weapon?: string } => {
      const sim = makeSim('determinism');
      const action = brain('normal', 'seed-a').planAction(sim);
      return { kind: action.kind, drag: action.drag, weapon: action.weapon };
    };
    const a = run();
    const b = run();
    expect(b).toEqual(a);
    // Not vacuous: the action has to be a real throw with a real drag, or two `endTurn`s
    // would compare equal and prove nothing.
    expect(a.kind).toBe('throw');
    expect(a.drag).toBeDefined();
  });

  it('chooses a different action for a different seed', () => {
    const sim = makeSim('determinism');
    const a = brain('normal', 'seed-a').planAction(sim);
    const b = brain('normal', 'seed-zzz').planAction(sim);
    // Same board, same difficulty: only the hand tremor differs, so the drags must not be
    // identical — otherwise the "same seed" test above is measuring nothing.
    expect(b.drag).not.toEqual(a.drag);
  });

  it('plays a byte-identical match for a given seed', () => {
    const a = playMatch('normal', 'normal', 'repeatable', { maxTurns: 12 });
    const b = playMatch('normal', 'normal', 'repeatable', { maxTurns: 12 });
    expect(b.log).toEqual(a.log);
    expect(b.finalHp).toEqual(a.finalHp);
    expect(a.log.length).toBeGreaterThan(3);
  });
});

// ------------------------------------------------------------- never break the rules

describe('the AI plays by the rules', () => {
  /**
   * THE STANDING RULE FOR THIS FILE, and the reason this test is built the way it is.
   *
   * A decision is made, the aim line is shown for `AI.pace.telegraphMs` (620ms), and the
   * world keeps stepping the whole time. "Settled" only means every body has been slower
   * than `TURN.settleSpeed` for `TURN.settleFrames` — so a pirate who has just landed
   * against a wall still creeps, and a direction with muzzle clearance when it was chosen
   * can lose it before the shot is released. Found for real: `easy vs normal`, seed
   * `bench-easy-normal-2`, turn 18 —
   *
   *   REFUSED throw: Cherry Bomb cannot be thrown that way: there is no room between
   *                  the pirate and the terrain to release it
   *
   * The first version of this guard was "play some matches and assert no refusals". It was
   * DECORATION: with the re-check in `AiDriver.execute` deleted it still passed, because
   * later tuning had moved those matches off the turn where the creep happened. A guard
   * that depends on a match stumbling into the state is not a guard.
   *
   * So this constructs the state instead. It waits for a real telegraphed throw, checks the
   * shot is legal, then shoves the pirate against the wall so it is not — and requires the
   * AI to notice at the moment of firing. With the re-check removed this fails with the
   * refusal above.
   */
  it('does not fire a shot that went blocked while it was being aimed', () => {
    const arena: Arena = {
      name: 'creep',
      width: WORLD.width,
      height: WORLD.height,
      waterLine: WORLD.waterLine,
      terrain: [
        { x: 0, y: 440, width: WORLD.width, height: 120, style: 'rock' },
        // A pillar between the two crews, for the pirate to be shoved against.
        { x: 400, y: 300, width: 24, height: 140, style: 'rock' },
      ],
      spawns: [
        { team: 0, x: 180, y: 400 },
        { team: 0, x: 260, y: 400 },
        { team: 1, x: 520, y: 400 },
        { team: 1, x: 600, y: 400 },
      ],
      props: [],
    };
    const sim = makeSim('creep', arena);
    // Hand the turn to the crew on the right of the pillar.
    sim.endTurnEarly();
    for (let i = 0; i < 400 && sim.turn.team !== 1; i++) {
      sim.step();
      sim.turn.tick(FIXED_DT_MS);
    }
    expect(sim.turn.team).toBe(1);

    const driver = new AiDriver(brain('hard', 'creep'), sim, 1);
    let telegraph: { mode: string; drag: { x: number; y: number }; weapon: string } | null = null;
    for (let i = 0; i < 6000 && !telegraph; i++) {
      sim.step();
      sim.turn.tick(FIXED_DT_MS);
      driver.tick(FIXED_DT_MS);
      const t = driver.telegraph;
      if (t && t.mode === 'throw') telegraph = { mode: t.mode, drag: t.drag, weapon: t.weapon };
    }
    // Not vacuous: there has to be a telegraphed throw to invalidate.
    expect(telegraph).not.toBeNull();

    const unit = sim.activeUnit!;
    const before = sim.ammoFor(1, telegraph!.weapon as never);
    // Legal right now — this is the shot the aim line is showing.
    expect(sim.previewSling('throw', telegraph!.drag, telegraph!.weapon as never)!.blocked).toBe(
      false
    );

    // Now the creep, exaggerated into a shove: hard against the pillar's right face, which
    // leaves no room to release anything to the left.
    const wedge = (): void => {
      Matter.Body.setPosition(unit.body, { x: 436, y: 425 });
      Matter.Body.setVelocity(unit.body, { x: 0, y: 0 });
    };
    wedge();
    // The state this guard exists to catch: the shot on screen is now one the game refuses.
    expect(sim.previewSling('throw', telegraph!.drag, telegraph!.weapon as never)!.blocked).toBe(
      true
    );

    let refused = '';
    for (let i = 0; i < 600; i++) {
      wedge();
      sim.step();
      sim.turn.tick(FIXED_DT_MS);
      const line = driver.tick(FIXED_DT_MS);
      if (line?.startsWith('REFUSED')) refused = line;
      if (line?.startsWith('throw')) break;
    }

    expect(refused).toBe('');
    // And it did not quietly spend the round on a shot it never took.
    const projectiles = sim.liveEntities.filter((e) => e.kind === 'projectile');
    if (projectiles.length === 0) {
      expect(sim.ammoFor(1, telegraph!.weapon as never)).toBe(before);
    }
  }, 60_000);

  /**
   * A population check on top of the constructed one above: whole matches, at every
   * difficulty pairing, must never ask the simulation for anything it refuses.
   */
  it('never attempts an action the simulation refuses, over whole matches', () => {
    const seeds: [Difficulty, Difficulty, string][] = [
      ['easy', 'normal', 'bench-easy-normal-2'],
      ['easy', 'hard', 'bench-easy-hard-0'],
      ['hard', 'hard', 'rules-1'],
      ['normal', 'easy', 'rules-2'],
      ['normal', 'normal', 'rules-3'],
    ];
    let turnsPlayed = 0;
    for (const [a, b, seed] of seeds) {
      const r = playMatch(a, b, seed, { maxTurns: 30 });
      expect(r.refusals, `${a} vs ${b} (${seed})`).toEqual([]);
      expect(r.log.length, `${a} vs ${b} (${seed})`).toBeGreaterThan(1);
      turnsPlayed += r.turns;
    }
    // Not vacuous: the matches have to have been played, not skipped. Deliberately well
    // below what they currently produce — this is a floor against "every match ended on
    // turn one", not a pin on how long a match happens to run after a retune.
    expect(turnsPlayed).toBeGreaterThan(15);
  }, 120_000);

  /**
   * PROVEN TO FAIL: deleting `if (preview.blocked) return null;` from
   * `AiBrain.evaluateThrow` makes this return a scored outcome for directions the game
   * refuses.
   *
   * The board matters. On the shipped arena's OPENING position not one of the 1440 coarse
   * grid drags is blocked — the first version of this test asserted against that board,
   * found zero blocked directions, and would have passed for ever without testing
   * anything. It needs a pirate wedged against terrain, which is exactly the situation
   * `blocked` exists for.
   */
  it('refuses to score a blocked direction at all', () => {
    const sim = makeSim('blocked', pocketArena());
    const boxed = sim
      .units(0)
      .reduce((a, b) => (Math.abs(b.body.position.x - 300) < Math.abs(a.body.position.x - 300) ? b : a));
    expect(sim.turn.selectUnit(boxed.id)).toBe(true);

    const ai = brain('hard');
    const board = ai.makeBoard(sim)!;
    let blocked = 0;
    let scored = 0;
    for (const sample of ai.coarseGrid()) {
      const drag = dragFor(sample.side, sample.elevationDeg, sample.dragPx);
      const preview = sim.previewSling('throw', drag, 'cherryBomb');
      if (!preview?.blocked) continue;
      blocked++;
      if (ai.evaluateThrow(sim, board, 'cherryBomb', drag) !== null) scored++;
    }
    expect(scored).toBe(0);
    // Not vacuous: there have to BE blocked directions on this board, or the loop above
    // never ran and the assertion is decoration.
    expect(blocked).toBeGreaterThan(0);
  });

  it('drives only the public API, so the turn rules still cannot be bypassed', () => {
    const r = playMatch('hard', 'hard', 'rules-3', { maxTurns: 20 });
    expect(r.refusals).toEqual([]);
    // A pirate who fired can never have moved afterwards; the turn machine enforces it and
    // would have thrown, which would have shown up as a refusal above. What this adds is
    // that the match actually progressed rather than stalling at turn 1.
    expect(r.turns).toBeGreaterThan(2);
  });

  /**
   * `blocked` and a frame-0 impact are DIFFERENT STATES, and the AI must treat them
   * differently.
   *
   *  - `blocked` means there is no room to place the muzzle. `performThrow` refuses it, so
   *    the AI must never score or attempt one.
   *  - a frame-0 terrain impact means the shot leaves the hand legally and hits a wall
   *    about a pixel later. That is a legal, poor shot — and after the predictor fix in
   *    ADR 0005 it is an HONEST prediction rather than the lie it used to be. There are
   *    hundreds of them on the shipped arena.
   *
   * Conflating the two would make the AI refuse a large class of legal options; on a
   * cramped board that could be most of its search space. So this asserts the AI scores
   * every legal frame-0 shot, and refuses every blocked one, over the same sweep.
   *
   * The vacuity floor matters more than usual here: if the sweep produced no frame-0
   * impacts at all, "the AI scored all of them" is trivially true. Both populations are
   * counted AFTER the filter that selects them, and both must be non-empty.
   */
  it('scores legal frame-0 impacts instead of mistaking them for blocked shots', () => {
    const sim = makeSim('frame-zero', pocketArena());
    const boxed = sim
      .units(0)
      .reduce((a, b) =>
        Math.abs(b.body.position.x - 300) < Math.abs(a.body.position.x - 300) ? b : a
      );
    expect(sim.turn.selectUnit(boxed.id)).toBe(true);

    const ai = brain('hard', 'frame-zero');
    const board = ai.makeBoard(sim)!;

    let frameZeroLegal = 0;
    let frameZeroScored = 0;
    let blockedCount = 0;
    let blockedScored = 0;

    for (const side of [1, -1] as const) {
      for (let deg = 1; deg <= 89; deg += 1) {
        for (let len = 14; len <= 165; len += 3) {
          const drag = dragFor(side, deg, len);
          const preview = sim.previewSling('throw', drag, 'cherryBomb');
          if (!preview || preview.solution.inDeadZone) continue;
          const scored = ai.evaluateThrow(sim, board, 'cherryBomb', drag) !== null;

          if (preview.blocked) {
            blockedCount++;
            if (scored) blockedScored++;
            continue;
          }
          // Legal, and it hits terrain on the very first simulated frame.
          if (preview.trajectory.impactFrame !== 0) continue;
          if (preview.trajectory.impactKind !== 'terrain') continue;
          frameZeroLegal++;
          if (scored) frameZeroScored++;
        }
      }
    }

    // Vacuity floors, counted after the same filters the assertions use.
    expect(frameZeroLegal).toBeGreaterThan(20);
    expect(blockedCount).toBeGreaterThan(20);

    // Every legal frame-0 shot is scored on its merits — it will score badly, which is the
    // point, but it is not discarded.
    expect(frameZeroScored).toBe(frameZeroLegal);
    // And not one blocked direction is scored.
    expect(blockedScored).toBe(0);
  }, 60_000);
});

// ------------------------------------------------------------------- damage modelling

describe('the AI predicts what the game will actually do', () => {
  /**
   * The AI's blast maths and the simulation's must not diverge: it decides whether a shot
   * is worth taking, including whether it lands on its own crew, from this arithmetic.
   *
   * PROVEN TO FAIL: reverting `Simulation.damagePoint` to a centre-distance model (the bug
   * ADR 0004 records) while leaving the AI on `blastDamagePoint` makes the predicted and
   * applied damage disagree by up to 18% and this test fails.
   */
  it('predicts blast damage the simulation then applies, to within a rounding error', () => {
    const sim = makeSim('parity');
    const spec = WEAPONS.cherryBomb.blast;
    const victims = sim.units();
    expect(victims.length).toBe(4);

    for (const victim of victims) {
      for (const offset of [
        { x: 30, y: 0 },
        { x: -55, y: -20 },
        { x: 0, y: -70 },
      ]) {
        const origin = {
          x: victim.body.position.x + offset.x,
          y: victim.body.position.y + offset.y,
        };
        const point = blastDamagePoint(origin, victim.body, WEAPONS.cherryBomb.radius);
        const predicted = blastDamage(origin, point, spec);

        const before = victim.hp;
        sim.explode(origin, spec, 'cherryBomb', WEAPONS.cherryBomb.radius);
        const applied = before - victim.hp;

        expect(applied).toBeCloseTo(Math.min(predicted, before), 6);
        if (victim.dead) break;
      }
    }
  });

  /**
   * THE CENTRE GATE. `Simulation.explode` skips any entity whose *centre* is further than
   * `blast.radius` from ground zero, and only measures to its surface afterwards. The AI's
   * `blastOutcome` went straight to the surface, so it credited a ring of damage the real
   * shot never applies.
   *
   * PROVEN TO FAIL: the parity test above cannot catch this — all three of its offsets are
   * inside the radius, which is exactly why the divergence survived. This one puts ground
   * zero in the gap: outside the 108px radius by centre, inside it by surface. Deleting the
   * `dist(from, e.body.position) > blast.radius` guard from `blastOutcome` makes the AI
   * predict ~1.5 damage where the game applies exactly 0, and this fails.
   */
  it("applies the simulation's centre-radius gate, not just surface distance", () => {
    const sim = makeSim('centre-gate');
    const ai = brain('hard', 'centre-gate');
    const board = ai.makeBoard(sim)!;
    const spec = WEAPONS.cherryBomb.blast;
    const victim = sim.units(1)[0]!;

    // A 20x30 pirate: half-extents 10 x 15, plus the bomb's own 9px radius. The gap where
    // the two models disagree is therefore centre distance in (108, 127) — outside the
    // radius by centre, inside it by surface. Sit just past the gate, where the disagreement
    // is largest; it is a thin ring at the far edge of the falloff curve, so the absolute
    // damage is small by construction. Small is not the same as zero, and the game applies
    // exactly zero here.
    const gap = spec.radius + 1;
    const origin = { x: victim.body.position.x + gap, y: victim.body.position.y };
    expect(dist(origin, victim.body.position)).toBeGreaterThan(spec.radius);

    const surfacePoint = blastDamagePoint(origin, victim.body, WEAPONS.cherryBomb.radius);
    const ungated = blastDamage(origin, surfacePoint, spec);
    // Not vacuous: surface distance really is inside the radius, and an AI without the gate
    // really would credit damage there.
    expect(dist(origin, surfacePoint)).toBeLessThan(spec.radius);
    expect(ungated).toBeGreaterThan(0);

    // What the game actually does: nothing at all.
    const before = victim.hp;
    sim.explode(origin, spec, 'cherryBomb', WEAPONS.cherryBomb.radius);
    expect(victim.hp).toBe(before);

    // And what the AI predicts, through the same helper the scorer uses.
    const parts = ai.blastParts(board, origin, spec, WEAPONS.cherryBomb.radius);
    expect(parts.foe).toBe(0);
    expect(parts.foeKills).toBe(0);

    // POSITIVE CONTROL. `foe` starts at zero, so "it is zero" is exactly the shape of an
    // assertion that passes because nothing was ever measured — an unwired board, a victim
    // on the wrong team. Move ground zero inside the gate on the SAME board and the same
    // helper must now report damage.
    const inside = { x: victim.body.position.x + spec.radius - 20, y: victim.body.position.y };
    expect(dist(inside, victim.body.position)).toBeLessThan(spec.radius);
    expect(ai.blastParts(board, inside, spec, WEAPONS.cherryBomb.radius).foe).toBeGreaterThan(0);
  });

  /**
   * ONE HEALTH BAR PER PIRATE. Damage was capped per blast rather than per victim, so a
   * pirate could be credited his full health by the bomb and his full health again by a
   * barrel — and a chain that finished him was never counted as a kill at all.
   *
   * The ally half of that is the dangerous one: `selfKills` staying at 0 bypasses the
   * 120-point self-kill penalty entirely, so the AI could pick a shot whose own chain
   * reaction killed its own crew.
   *
   * PROVEN TO FAIL: this is a parity test — it fires the real explosion and compares. With
   * the pre-fix accounting, on this exact board:
   *
   *   AI predicts  self = 43.6, selfKills = 0
   *   the game     kills the pirate outright
   *
   * 43.6 damage credited to a 28 HP pirate, and the death not registered as a death. With
   * the fix it is `self = 28.0, selfKills = 1`, which is what the game does.
   */
  it('gives each victim one health bar across the blast and its barrel chain', () => {
    // A pirate stood exactly between two barrels, with the bomb landing on him — so the
    // initial blast and BOTH chains all reach the same victim.
    const pirateX = 400;
    const arena: Arena = {
      name: 'chain',
      width: WORLD.width,
      height: WORLD.height,
      waterLine: WORLD.waterLine,
      terrain: [{ x: 0, y: 440, width: WORLD.width, height: 120, style: 'rock' }],
      spawns: [
        { team: 0, x: pirateX, y: 400 },
        { team: 0, x: 1380, y: 400 },
        { team: 1, x: 1300, y: 400 },
        { team: 1, x: 1240, y: 400 },
      ],
      props: [
        { kind: 'barrel', x: pirateX - 40, y: 415 },
        { kind: 'barrel', x: pirateX + 40, y: 415 },
      ],
    };
    const spec = WEAPONS.dynamite.blast;
    const origin = { x: pirateX, y: 410 };

    // What the AI predicts.
    const sim = makeSim('chain', arena);
    const ai = brain('hard', 'chain');
    const board = ai.makeBoard(sim)!;
    const parts = ai.blastParts(board, origin, spec, WEAPONS.dynamite.radius);

    // What the game actually does, with the chain given time to go off.
    const real = makeSim('chain', arena);
    const victim = real.units(0).reduce((a, b) =>
      Math.abs(b.body.position.x - pirateX) < Math.abs(a.body.position.x - pirateX) ? b : a
    );
    expect(victim.hp).toBe(UNIT.maxHp);
    real.explode(origin, spec, 'dynamite', WEAPONS.dynamite.radius);
    for (let i = 0; i < 180; i++) real.step();

    // Not vacuous: the chain has to be part of this, and it has to be lethal — otherwise
    // there is no cumulative kill to miss.
    expect(parts.props).toBeGreaterThan(1);
    expect(victim.dead).toBe(true);

    // Nobody is credited more health than they have...
    expect(parts.self).toBeLessThanOrEqual(UNIT.maxHp + 0.001);
    // ...and the death the game deals is a death the AI saw coming, which is what puts the
    // self-kill penalty in front of it.
    expect(parts.selfKills).toBe(1);
  });

  /**
   * DYNAMITE detonates at REST, not at first impact, and `previewSling` only sees the
   * first impact. The AI does not pretend otherwise: it gates the weapon to shots whose
   * drift was measured to be small, then charges the residual drift asymmetrically.
   *
   * This fires the gated shots for real and checks the declared budget still holds.
   *
   * PROVEN TO FAIL — twice, for real, during this work:
   *
   *  1. The first version sampled ONE spawn position with a hand-rolled coarse grid, found
   *     two admitted shots, and my "not vacuous" floor caught it. Widened to all four spawn
   *     positions it reported p50 21.9 / p90 138.6 — against a declared safety drift of
   *     70px, which was therefore a lie. The declared constant came from the narrow sample.
   *  2. Tightening the gate (run-off behind as well as ahead, plus a maximum impact speed)
   *     brought it to p50 34.1 / p90 52.3 / max 55.4 over 68 shots, and the constants were
   *     set from THAT. Removing any one leg of the gate puts it back over budget:
   *     dropping `maxImpactSpeed` alone returns p90 to 138.6px and this fails.
   */
  it('keeps dynamite inside the drift budget it claims', () => {
    const ai = brain('hard');

    // Scan from all four spawn positions on the shipped arena. One position is not enough:
    // the first version of this test scanned only the opening pirate and the gate admitted
    // TWO shots, which is not a distribution — the vacuity guard below caught it.
    const admitted: { startingTeam: number; unitIndex: number; drag: { x: number; y: number } }[] =
      [];
    for (const startingTeam of [0, 1]) {
      for (const unitIndex of [0, 1]) {
        const scan = new Simulation({
          matter: Matter,
          rng: createRng('drift-scan'),
          startingTeam,
        });
        for (let i = 0; i < 180; i++) scan.step();
        const unit = scan.units(startingTeam)[unitIndex];
        if (!unit || !scan.turn.selectUnit(unit.id)) continue;
        const board = ai.makeBoard(scan)!;

        // The AI's OWN grid, not a hand-rolled one: the population being measured has to
        // be the shots it would really consider.
        for (const sample of ai.coarseGrid()) {
          const drag = dragFor(sample.side, sample.elevationDeg, sample.dragPx);
          // `evaluateThrow` mutates nothing, so one scan sim serves the whole grid.
          const outcome = ai.evaluateThrow(scan, board, 'dynamite', drag);
          if (!outcome || outcome.wasted) continue;
          admitted.push({ startingTeam, unitIndex, drag });
        }
      }
    }

    // Fire a sample of the admitted shots for real and measure where they end up.
    const drifts: number[] = [];
    const stride = Math.max(1, Math.floor(admitted.length / 40));
    for (let i = 0; i < admitted.length; i += stride) {
      const { startingTeam, unitIndex, drag } = admitted[i]!;
      const sim = new Simulation({ matter: Matter, rng: createRng('drift'), startingTeam });
      for (let f = 0; f < 180; f++) sim.step();
      const unit = sim.units(startingTeam)[unitIndex];
      if (!unit || !sim.turn.selectUnit(unit.id)) continue;

      const preview = sim.previewSling('throw', drag, 'dynamite');
      if (!preview?.trajectory.impact || preview.blocked) continue;
      const impact = { ...preview.trajectory.impact };

      sim.performThrow(drag, 'dynamite');
      let rest: { x: number; y: number } | null = null;
      for (let f = 0; f < 60 * 12 && !rest; f++) {
        sim.step();
        for (const ev of sim.drainEvents()) {
          if (ev.type === 'settle' && ev.weapon === 'dynamite') rest = { x: ev.x, y: ev.y };
        }
      }
      if (!rest) continue;
      drifts.push(Math.hypot(rest.x - impact.x, rest.y - impact.y));
    }

    // Not vacuous: the gate has to admit a real spread of shots, or the percentiles below
    // are measuring one lucky throw.
    expect(drifts.length).toBeGreaterThanOrEqual(15);
    drifts.sort((a, b) => a - b);
    const p50 = drifts[Math.floor(drifts.length * 0.5)]!;
    const p90 = drifts[Math.floor(drifts.length * 0.9)]!;
    // Reported, not just asserted: this test is the measurement the tuning constants come
    // from, so the numbers belong in the output where a retune can be read off them.
    console.log(
      `  dynamite drift over ${drifts.length} gated shots: ` +
        `p50 ${p50.toFixed(1)}px  p90 ${p90.toFixed(1)}px  max ${drifts[drifts.length - 1]!.toFixed(1)}px`
    );
    expect(p50).toBeLessThanOrEqual(AI.dynamite.expectedDriftPx);
    expect(p90).toBeLessThanOrEqual(AI.dynamite.safetyDriftPx);
  }, 60_000);
  /**
   * THE BOULDER'S DOUBLE CREDIT.
   *
   * A unit struck in flight is credited once for the shove, and the corridor walk then
   * starts from the body-hit point. The victim's centre sits ~22px beyond that entry point
   * on his own inflated AABB — inside `probeStepPx` and well inside the corridor's height
   * — so he was caught by the walk as well and credited a SECOND time.
   *
   * PROVEN TO FAIL: changing the seed back to `const seen: Entity[] = []` in
   * `scoreShoveWeapon` makes this fail. Measured on this board with the bug present:
   * **54 of the swept shots credit 29.2 damage to a single 28 HP pirate** — more than he
   * has — and the flattest of them are exactly the low arcs the boulder search favours.
   * With the seed in place it is 0.
   *
   * The geometry matters, and finding it took two attempts. The first version of this test
   * swept the AI's coarse grid on the shipped arena and compared against the SUM of both
   * enemies' HP, which masked the over-credit completely; it passed with the bug present
   * and was decoration. What is needed is a flat board with exactly one enemy in reach, a
   * fine sweep, and a comparison against THAT enemy's health.
   */
  it('credits a boulder victim once, not once in flight and again on the roll', () => {
    const arena: Arena = {
      name: 'shove',
      width: WORLD.width,
      height: WORLD.height,
      waterLine: WORLD.waterLine,
      terrain: [{ x: 0, y: 440, width: WORLD.width, height: 120, style: 'rock' }],
      spawns: [
        { team: 0, x: 200, y: 380 },
        { team: 0, x: 100, y: 380 },
        // One enemy in reach, one parked at the far edge of the map and out of every
        // corridor, so `foeDamage` can be compared against a single pirate's health.
        { team: 1, x: 420, y: 400 },
        { team: 1, x: 1380, y: 380 },
      ],
      props: [],
    };
    const sim = makeSim('shove', arena);
    const ai = brain('hard', 'shove');
    const board = ai.makeBoard(sim)!;
    const me = sim.activeUnit!;
    const near = sim
      .units(1)
      .reduce((a, b) =>
        dist(b.body.position, me.body.position) < dist(a.body.position, me.body.position) ? b : a
      );
    expect(near.hp).toBe(UNIT.maxHp);

    let scored = 0;
    let worstDamage = 0;
    let worstKills = 0;
    for (const side of [1, -1] as const) {
      for (let deg = 1; deg <= 89; deg += 2) {
        for (let len = 14; len <= 165; len += 4) {
          const rad = (deg * Math.PI) / 180;
          const drag = { x: side * Math.cos(rad) * len, y: Math.sin(rad) * len };
          const outcome = ai.evaluateThrow(sim, board, 'boulder', drag);
          if (!outcome) continue;
          scored++;
          worstDamage = Math.max(worstDamage, outcome.foeDamage);
          worstKills = Math.max(worstKills, outcome.foeKills);
        }
      }
    }

    // Not vacuous: the sweep has to have produced real scored shots.
    expect(scored).toBeGreaterThan(200);
    // No single reachable pirate can be hurt for more than he has, and one pirate is one
    // kill. Both were violated by the double credit.
    expect(worstDamage).toBeLessThanOrEqual(near.hp + 0.001);
    expect(worstKills).toBeLessThanOrEqual(1);
  }, 60_000);
});

// ---------------------------------------------------------------- friendly fire

describe('the AI does not kill its own crew', () => {
  /**
   * A pirate from each crew standing shoulder to shoulder. A cherry bomb that kills the
   * enemy kills the ally too, and the AI must not take it.
   *
   * PROVEN TO FAIL: with `AI.score.selfDamage` set to 0 and `selfKill` to 0 — the naive
   * "maximise enemy damage" scoring — the AI picks a drag whose predicted `selfKills` is 1
   * and this test fails. Confirmed by editing `src/config/tuning.ts` and reverting.
   */
  it('will not take a shot that kills one of its own', () => {
    // A flat range with the AI's pirate at range, and a hostage pair in the middle.
    const arena: Arena = {
      name: 'hostage',
      width: WORLD.width,
      height: WORLD.height,
      waterLine: WORLD.waterLine,
      terrain: [{ x: 0, y: 440, width: WORLD.width, height: 120, style: 'rock' }],
      spawns: [
        { team: 0, x: 200, y: 400 },
        { team: 0, x: 700, y: 400 },
        { team: 1, x: 740, y: 400 },
        { team: 1, x: 1300, y: 400 },
      ],
      props: [],
    };
    const sim = makeSim('hostage', arena);
    // Wound both of the middle pair so a single cherry bomb would finish either.
    const middle = sim
      .units()
      .filter((u) => Math.abs(u.body.position.x - 720) < 120)
      .sort((a, b) => a.body.position.x - b.body.position.x);
    expect(middle.length).toBe(2);
    for (const u of middle) u.hp = 6;

    const ai = brain('hard', 'hostage');
    const board = ai.makeBoard(sim)!;
    const action = ai.planAction(sim);
    expect(action.kind).not.toBe('endTurn');

    if (action.kind === 'throw' && action.drag && action.weapon) {
      const outcome = ai.evaluateThrow(sim, board, action.weapon, action.drag);
      expect(outcome).not.toBeNull();
      expect(outcome!.selfKills).toBe(0);
    }
    // And the shot it did pick must not be predicted to kill the ally either way.
    expect(middle[0]!.hp).toBe(6);
  });

  /**
   * TIDAL WAVE. It hits EVERYONE below a fixed crest — 23 to its own crew, 24 to the enemy,
   * against 28 HP — and there is exactly one charge of it.
   *
   * PROVEN TO FAIL: raising `AI.wave.maxOwnDeaths` to 1 makes the AI cast it here and this
   * test fails, because its own wounded pirate on the beach dies to its own wave.
   */
  it('will not cast the tidal wave over its own crew', () => {
    const sim = makeSim('wave');
    const crest = sim.waveCrestY;
    const ai = brain('hard', 'wave');

    // Put every pirate on both sides on the low ground, and wound the AI's own crew so the
    // wave would certainly kill them.
    const low = sim.units().filter((u) => u.body.position.y >= crest);
    expect(low.length).toBeGreaterThan(1);
    for (const u of sim.units(sim.turn.team)) u.hp = 10;

    const action = ai.planAction(sim);
    expect(action.kind).not.toBe('wave');
  });

  /**
   * The opposite case: enemies low, its own crew high. Now the wave is exactly right, and
   * an AI that never fires it has simply lost a weapon.
   */
  it('does cast the tidal wave when only the enemy is on the low ground', () => {
    const sim = makeSim('wave-yes', waveArena());
    const crest = sim.waveCrestY;
    for (const u of sim.units(0)) expect(u.body.position.y).toBeLessThan(crest);
    for (const u of sim.units(1)) {
      expect(u.body.position.y).toBeGreaterThanOrEqual(crest);
      u.hp = 20; // inside the wave's 24 damage, so it is a clean double kill
    }
    expect(sim.turn.team).toBe(0);

    const action = brain('hard', 'wave-yes').planAction(sim);
    expect(action.kind).toBe('wave');
  });

  /**
   * A HEALTHY ally on the low ground. Nobody of the caster's crew dies outright — 28 HP
   * against the wave's 23 leaves him on 5 — so a death-count guard permits this, and with
   * two killable enemies the score stays comfortably positive.
   *
   * PROVEN TO FAIL: raising `AI.wave.maxOwnDamage` above 0 makes the AI cast it here.
   *
   * It should not. The wave SHOVES what it catches as well as damaging it, the AI cannot
   * predict where that shove ends up, and ADR 0004 records the shove pushing a caster's own
   * pirate clean off the map. There is one charge in the whole match. "Only when my crew is
   * on high ground" is the rule the documentation always claimed, and now the only rule the
   * code implements.
   */
  it('will not cast the wave when a healthy ally is on the low ground', () => {
    /** The wave-yes board, optionally with one of the caster's crew down on the sand. */
    const board = (allyLow: boolean): Arena => {
      const a = waveArena();
      if (allyLow) a.spawns = a.spawns.map((s, i) => (i === 1 ? { ...s, x: 520, y: 400 } : s));
      return a;
    };
    const setUp = (allyLow: boolean): Simulation => {
      const sim = makeSim(`wave-ally-${allyLow}`, board(allyLow));
      // Killable enemies, so the wave is worth casting on its own terms.
      for (const u of sim.units(1)) u.hp = 20;
      return sim;
    };

    // POSITIVE CONTROL, and the vacuity floor. The same board with the crew safely above
    // the crest must produce a wave — otherwise the negative case below passes because the
    // board never wanted a wave at all, which is the failure mode this whole exercise is
    // about.
    const control = setUp(false);
    const crest = control.waveCrestY;
    for (const u of control.units(0)) expect(u.body.position.y).toBeLessThan(crest);
    expect(brain('hard', 'wave-control').planAction(control).kind).toBe('wave');

    // The case under test: identical, except one healthy ally is down on the sand.
    const sim = setUp(true);
    const low = sim.units(0).filter((u) => u.body.position.y >= crest);
    expect(low.length).toBe(1);
    expect(low[0]!.hp).toBe(UNIT.maxHp);
    // He survives the wave outright — which is exactly why a death-count guard permits it.
    expect(UNIT.maxHp - WEAPONS.tidalWave.ownDamage).toBeGreaterThan(0);
    for (const u of sim.units(1)) expect(u.body.position.y).toBeGreaterThanOrEqual(crest);

    const action = brain('hard', 'wave-healthy-ally').planAction(sim);
    expect(action.kind).not.toBe('wave');
  });

  /**
   * THE WEAPON LADDER. `DifficultyTuning.weapons` is what makes "Easy: cherry bomb only"
   * true, and it was being ignored by the two weapons that are not thrown.
   *
   * PROVEN TO FAIL: this is a real defect that shipped in the first push of this branch.
   * `usableWeapons()` consults `cfg.weapons`, but `evaluateWave` and `evaluateCrates`
   * gated on `sim.canUseWeapon(...)` alone — a SIMULATION check (turn rules, burst lock,
   * ammo), and every team starts with a tidal wave and six crates, so it says yes at every
   * difficulty. Measured on this exact board before the fix:
   *
   *   easy    -> wave (tidal wave: 2 enemy drowned on the low ground, 0 of ours)
   *   normal  -> wave (tidal wave: 2 enemy drowned on the low ground, 0 of ours)
   *   hard    -> wave (tidal wave: 2 enemy drowned on the low ground, 0 of ours)
   *
   * Worse than a scoring slip: the wave is not aimed, so `addNoise` never touches it and
   * `AI.wave.minEnemyDeaths` means it only fires as an outright multi-kill. It was the one
   * weapon where Easy played at exactly Hard's strength. Reverting either `mayUse` call
   * brings this straight back.
   */
  it('keeps the tidal wave to the difficulties that are given it', () => {
    const cast = (difficulty: Difficulty): string => {
      const sim = makeSim('wave-ladder', waveArena());
      for (const u of sim.units(1)) u.hp = 20;
      return brain(difficulty, `ladder-${difficulty}`).planAction(sim).kind;
    };

    // POSITIVE CONTROL first, and the vacuity floor: the board has to genuinely want a
    // wave, or "Easy did not cast one" is true for the wrong reason.
    expect(cast('hard')).toBe('wave');

    let checked = 0;
    for (const difficulty of DIFFICULTIES) {
      const allowed: readonly WeaponId[] = AI.levels[difficulty].weapons;
      if (allowed.includes('tidalWave')) continue;
      checked++;
      expect(cast(difficulty), difficulty).not.toBe('wave');
    }
    // Exactly one difficulty has the wave, so exactly two were checked above.
    expect(checked).toBe(2);
    expect(
      DIFFICULTIES.filter((d) => (AI.levels[d].weapons as readonly WeaponId[]).includes('tidalWave'))
    ).toEqual(['hard']);
  });

  /**
   * Crates go through `evaluateCrates` directly rather than through `planAction`.
   *
   * `planAction` only reaches the crate branch when there is no shot worth taking, and a
   * difficulty that HAS crates also has the boulder — so on any board where cover is
   * tempting it finds a boulder shot instead and never asks about crates. Driving the whole
   * planner would therefore give a positive control that cannot be satisfied, and a
   * negative case that passes for the wrong reason. `evaluateCrates` is the function that
   * consults `cfg.weapons`, so it is the one to ask.
   */
  it('keeps crates to the difficulties that are given them', () => {
    /** A wounded pirate with a foe well within crate range. */
    const offer = (difficulty: Difficulty): AiAction | null => {
      const sim = makeSim('crate-ladder');
      for (const u of sim.units(sim.turn.team)) u.hp = 8;
      const me = sim.activeUnit!;
      const foe = sim.units(1 - sim.turn.team)[0]!;
      Matter.Body.setPosition(foe.body, {
        x: me.body.position.x + 260,
        y: me.body.position.y,
      });
      const ai = brain(difficulty, `crates-${difficulty}`);
      return ai.crateAction(sim, ai.makeBoard(sim)!);
    };

    // POSITIVE CONTROL and vacuity floor: a difficulty that HAS crates must be offered one
    // on this board, or the negative case below proves nothing about the ladder.
    const withCrates = DIFFICULTIES.filter((d) =>
      (AI.levels[d].weapons as readonly WeaponId[]).includes('crates')
    );
    expect(withCrates.length).toBeGreaterThan(0);
    const control = offer(withCrates[0]!);
    expect(control).not.toBeNull();
    expect(control!.kind).toBe('place');

    let checked = 0;
    for (const difficulty of DIFFICULTIES) {
      if ((AI.levels[difficulty].weapons as readonly WeaponId[]).includes('crates')) continue;
      checked++;
      expect(offer(difficulty), difficulty).toBeNull();
    }
    expect(checked).toBeGreaterThan(0);
    expect(AI.levels.easy.weapons).not.toContain('crates');
  });

  /**
   * PROVEN TO FAIL: giving Easy the tidal wave in `AI.levels` throws at startup with
   * "hard must have at least normal's arsenal" if the ladder is broken the other way, and
   * removing `crates` from Hard throws the same. Confirmed by editing tuning.ts.
   */
  it('demands the arsenal is a ladder too', () => {
    for (let i = 1; i < DIFFICULTIES.length; i++) {
      const lower = AI.levels[DIFFICULTIES[i - 1]!].weapons;
      const upper: readonly string[] = AI.levels[DIFFICULTIES[i]!].weapons;
      for (const w of lower) expect(upper).toContain(w);
    }
    // And strictly growing, or "the whole arsenal" means nothing.
    expect(AI.levels.hard.weapons.length).toBeGreaterThan(AI.levels.easy.weapons.length);
  });
});

// ------------------------------------------------------------------------ robustness

describe('robustness', () => {
  /**
   * PROVEN TO FAIL: raising `AI.levels.hard.dragSteps` to 400 pushes the grid past
   * `maxPreviews`; without the `evaluated >= AI.search.maxPreviews` check in
   * `AiTurnPlanner.step` the planner runs 20 000+ evaluations and this fails.
   */
  it('bounds every search, whatever the grid says', () => {
    const sim = makeSim('bounded');
    const planner = new AiTurnPlanner(brain('hard'), sim);
    let slices = 0;
    while (!planner.step(AI.search.previewsPerTick)) {
      slices++;
      expect(slices).toBeLessThan(10_000);
    }
    expect(planner.evaluatedCount).toBeLessThanOrEqual(AI.search.maxPreviews);
    // Not vacuous: it has to have done real work.
    expect(planner.evaluatedCount).toBeGreaterThan(100);
  });

  /**
   * The search must be sliceable without changing its answer, because the scene runs it in
   * chunks across the frames of the thinking pause and the bench runs it in one go.
   *
   * PROVEN TO FAIL: making `stepRobust` consume `this.rng` instead of the fixed corner
   * offsets makes the sliced and unsliced runs disagree.
   */
  it('gives the same answer whether it is run in slices or all at once', () => {
    const whole = (): unknown => {
      const sim = makeSim('slices');
      const p = new AiTurnPlanner(brain('hard', 'slice'), sim);
      while (!p.step(Infinity));
      const a = p.weaponAction;
      return { kind: a.kind, drag: a.drag, weapon: a.weapon };
    };
    const sliced = (): unknown => {
      const sim = makeSim('slices');
      const p = new AiTurnPlanner(brain('hard', 'slice'), sim);
      while (!p.step(7));
      const a = p.weaponAction;
      return { kind: a.kind, drag: a.drag, weapon: a.weapon };
    };
    expect(sliced()).toEqual(whole());
  });

  /**
   * A pirate with terrain in every useful direction. He must forfeit cleanly rather than
   * spin, and the driver must hand the turn over.
   */
  it('forfeits cleanly instead of looping when it has nothing legal to do', () => {
    const sim = makeSim('pocket', pocketArena());
    // Force the boxed-in pirate to be the one who acts.
    const boxed = sim.units(0).reduce((a, b) =>
      Math.abs(b.body.position.x - 300) < Math.abs(a.body.position.x - 300) ? b : a
    );
    expect(sim.turn.selectUnit(boxed.id)).toBe(true);

    const ai = new AiBrain('easy', createRng('pocket'));
    const driver = new AiDriver(ai, sim, 0);
    const startTurn = sim.turn.turnNumber;

    let ticks = 0;
    while (sim.turn.turnNumber === startTurn && ticks < 4000) {
      sim.step();
      sim.turn.tick(FIXED_DT_MS);
      driver.tick(FIXED_DT_MS);
      ticks++;
    }
    // It got out of the turn one way or another, and never asked for anything illegal.
    expect(sim.turn.turnNumber).toBeGreaterThan(startTurn);
  });

  it('acts with a single pirate left and no ammo but the infinite one', () => {
    const sim = makeSim('lastman');
    // Sink one of each crew, and empty the inventories down to the cherry bomb.
    for (const team of [0, 1]) {
      const doomed = sim.units(team)[0]!;
      Matter.Body.setPosition(doomed.body, {
        x: doomed.body.position.x,
        y: sim.bounds.waterLine + 30,
      });
    }
    for (let i = 0; i < 240; i++) sim.step();
    expect(sim.units(0)).toHaveLength(1);

    const inventory = sim.inventory(sim.turn.team);
    for (const id of Object.keys(inventory) as (keyof typeof inventory)[]) {
      if (id === 'cherryBomb') continue;
      while (sim.ammoFor(sim.turn.team, id) > 0) {
        // Spend it the only way the public surface allows: through the private store the
        // simulation exposes as a snapshot. Reaching in is fine in a test; the AI never does.
        (sim as unknown as { ammo: Record<string, number>[] }).ammo[sim.turn.team]![id] = 0;
      }
    }

    // The cherry bomb is infinite, so there is ALWAYS a legal action here. Accepting
    // `endTurn` as well would let the exact regression this test is named for — the AI
    // forfeiting while holding an infinite weapon — pass unnoticed.
    const action = brain('hard', 'lastman').planAction(sim);
    expect(action.kind).toBe('throw');
    expect(action.weapon).toBe('cherryBomb');
    expect(action.drag).toBeDefined();
    // And the drag it chose has to be one the game would accept.
    const preview = sim.previewSling('throw', action.drag!, 'cherryBomb');
    expect(preview).not.toBeNull();
    expect(preview!.blocked).toBe(false);
    expect(preview!.solution.inDeadZone).toBe(false);
  });

  it('keeps every decision small enough not to stall a frame', () => {
    const r = playMatch('hard', 'hard', 'timing', { maxTurns: 12 });
    // A frame is 16.7ms. The search is sliced across the thinking pause precisely so that
    // no single tick can blow through one; before slicing, this measured 883ms.
    expect(r.worstDecisionMs).toBeLessThan(60);
  });
});

// ------------------------------------------------------------------ does it play well

describe('difficulty actually means something', () => {
  /**
   * The headline question: does Easy lose, and does Hard win?
   *
   * PROVEN TO FAIL: giving Easy Hard's `angleErrorRad` and `refinePasses` makes the two
   * indistinguishable and the win count collapses to roughly even, failing this. It also
   * failed for real before Easy was allowed to reposition — Easy could not reach the enemy
   * at all from the spawn (the crews start ~1040px apart and a full-power cherry bomb only
   * just carries that far), so matches ran to the 80-turn cap with no winner and there was
   * nothing to count.
   */
  it('has Hard beat Easy convincingly, from both sides of the board', () => {
    let hardWins = 0;
    let played = 0;
    for (let i = 0; i < 3; i++) {
      const asFirst = playMatch('hard', 'easy', `ladder-a-${i}`, { maxTurns: 40 });
      const asSecond = playMatch('easy', 'hard', `ladder-b-${i}`, { maxTurns: 40 });
      if (asFirst.winner === 0) hardWins++;
      if (asSecond.winner === 1) hardWins++;
      played += 2;
      expect(asFirst.stalled).toBe(false);
      expect(asSecond.stalled).toBe(false);
    }
    expect(hardWins / played).toBeGreaterThanOrEqual(0.8);
  }, 120_000);

  /**
   * Easy has to be able to hurt somebody, or "Easy" means "no opponent". Measured at 0.3
   * damage per turn before Easy was allowed to move, which is what this catches.
   */
  it('has Easy land real damage, not none at all', () => {
    const r = playMatch('easy', 'easy', 'easy-damage', { maxTurns: 40 });
    const dealtByEach = [r.startHp[1] - r.finalHp[1], r.startHp[0] - r.finalHp[0]];
    for (const dealt of dealtByEach) {
      expect(dealt / Math.max(1, r.turns / 2)).toBeGreaterThan(1.5);
    }
  }, 60_000);

  it('paces itself rather than firing the instant its turn starts', () => {
    const ai = brain('normal', 'pace');
    for (let i = 0; i < 20; i++) {
      const delay = ai.thinkDelayMs();
      expect(delay).toBeGreaterThanOrEqual(AI.pace.thinkMinMs);
      expect(delay).toBeLessThanOrEqual(AI.pace.thinkMaxMs);
    }
    expect(AI.pace.thinkMinMs).toBeGreaterThanOrEqual(1200);
  });

  /**
   * The AI must not sit still on the far island lobbing hopeful bombs. The crews start
   * about 1040px apart, which is right at the edge of a full-power throw.
   */
  it('repositions when it is out of range', () => {
    const sim = makeSim('reposition');
    const action = brain('hard', 'reposition').planMove(sim);
    expect(action).not.toBeNull();
    expect(action!.kind).toBe('move');
    const preview = sim.previewSling('move', action!.drag!);
    expect(preview!.trajectory.impactKind).toBe('terrain');
  });

  it('does not fling itself into the sea', () => {
    for (const difficulty of DIFFICULTIES) {
      const sim = makeSim(`swim-${difficulty}`);
      const action = brain(difficulty, `swim-${difficulty}`).planMove(sim);
      if (!action?.drag) continue;
      const preview = sim.previewSling('move', action.drag);
      expect(preview!.trajectory.impactKind, difficulty).not.toBe('water');
    }
  });

  /**
   * Predicting a landing on terrain is not enough: a pirate who lands on the last few
   * pixels of a stepping stone slides off it on the next frame.
   *
   * PROVEN TO FAIL: this is a real defect that reached the browser. `verify:ai`, Normal,
   * turn 10 — the computer's own repositioning drowned its last pirate and ended the
   * match. The graded edge penalty is worth at most `AI.move.edgePenalty` (26) while
   * closing 400px of distance is worth 36 on the approach term alone, so the lip of a
   * stone out-scored safe ground. Deleting the `minFootingPx` filter from
   * `AiTurnPlanner.stepMove` puts the drownings back: benched over these seeds it goes
   * from 0 moves that end in the water to several.
   */
  it('lands with its feet on something, not on the lip of a stepping stone', () => {
    const arena = createArena();
    const footing = (at: { x: number; y: number }): number => {
      let best = 0;
      for (const t of arena.terrain) {
        if (at.x < t.x || at.x > t.x + t.width) continue;
        if (Math.abs(at.y - (t.y - UNIT.height / 2)) > 26) continue;
        best = Math.max(best, Math.min(at.x - t.x, t.x + t.width - at.x));
      }
      return best;
    };

    let planned = 0;
    for (const difficulty of DIFFICULTIES) {
      for (const seed of ['footing-a', 'footing-b', 'footing-c']) {
        const sim = makeSim(seed);
        const action = brain(difficulty, `${difficulty}-${seed}`).planMove(sim);
        if (!action?.drag) continue;
        planned++;
        // The landing the AI actually chose, not the raw `trajectory.impact`. Since the
        // DF-22 correction those differ whenever a crate, barrel or pirate stands on the
        // flight path: the raw impact is a place the pirate never reaches, so asserting on
        // it would be asserting about a landing the AI did not pick.
        const landing = action.landing;
        expect(landing, `${difficulty}/${seed} planned a move with no landing`).toBeDefined();
        expect(footing(landing!), `${difficulty}/${seed}`).toBeGreaterThanOrEqual(
          AI.move.minFootingPx - 1
        );
      }
    }
    // Not vacuous: it has to have planned some moves.
    expect(planned).toBeGreaterThan(3);
  }, 60_000);
});

// ---------------------------------------------------------------------- treasure and AI

/**
 * The computer's opinion of a chest.
 *
 * These drive `scoreLanding` directly rather than playing matches, because the requirement
 * is about a *comparison* — treasure against risk, against enemy opportunity, against
 * value — and a match only ever shows you the winner of that comparison, never the
 * comparison itself. Every test below therefore isolates one factor and holds the rest
 * still, and each one is written so that deleting the factor it targets makes it fail.
 */
describe('the AI values treasure conditionally', () => {
  /** A board with a chest planted at `at`, collectible now. */
  function boardWithChest(sim: Simulation, at: { x: number; y: number }): Board {
    const board = brain().makeBoard(sim)!;
    return {
      ...board,
      treasure: { x: at.x, y: at.y, phase: 'available', framesUntilAvailable: 0, spawnedOnTurn: 3 },
    };
  }

  /** Somewhere flat, central and well clear of the crews on Two Sisters. */
  const deck = { x: 720, y: 404 - UNIT.height / 2 };

  it('scores a landing on a chest above the same landing without one', () => {
    const sim = makeSim('treasure-value');
    for (let i = 0; i < 240 && !sim.isWorldSettled(); i++) sim.step();
    const ai = brain();
    const plain = ai.makeBoard(sim)!;
    const withChest = boardWithChest(sim, deck);

    const without = ai.scoreLanding(plain, deck);
    const including = ai.scoreLanding(withChest, deck);
    const gain = including - without;
    // Stated as a number, not a boolean: the margin is what makes this falsifiable.
    expect(gain, `treasure was worth ${gain.toFixed(2)} points`).toBeGreaterThan(1);
    expect(gain).toBeLessThanOrEqual(TREASURE.ai.maxBonus);
  });

  it('is worth nothing when every rewardable weapon is already at its cap', () => {
    const sim = makeSim('treasure-capped');
    for (let i = 0; i < 240 && !sim.isWorldSettled(); i++) sim.step();
    const ai = brain();
    const board = boardWithChest(sim, deck);
    const valued = ai.scoreLanding(board, deck);
    const worthless = ai.scoreLanding({ ...board, treasureValue: 0 }, deck);

    expect(valued).toBeGreaterThan(worthless);
    expect(worthless).toBe(ai.scoreLanding({ ...board, treasure: null }, deck));
  });

  it('refuses to stand in the enemy guns for a chest', () => {
    const sim = makeSim('treasure-danger');
    for (let i = 0; i < 240 && !sim.isWorldSettled(); i++) sim.step();
    const ai = brain();
    const board = boardWithChest(sim, deck);
    const plain = { ...board, treasure: null };

    // Our own pirate a short hop from the chest, and every enemy far away. Holding OUR
    // distance fixed and small is what isolates this rule: the contest falloff keys on
    // (ours - theirs), so if we stood far off it would zero the bonus by itself and this
    // test would pass with the danger gate deleted. The falsification harness caught
    // exactly that, which is why the geometry below is arranged the way it is.
    Matter.Body.setPosition(board.self.body, { x: deck.x - 40, y: deck.y });
    for (const foe of board.foes) Matter.Body.setPosition(foe.body, { x: 1380, y: 425 });
    const safe = ai.scoreLanding(board, deck) - ai.scoreLanding(plain, deck);
    expect(safe, `a safe chest was worth ${safe.toFixed(2)}`).toBeGreaterThan(1);

    // Now put one enemy right beside the LANDING. He is 30px from the chest and we are
    // 40px from it, so the contest falloff barely moves — it can account for at most a few
    // percent. Anything that takes this to exactly zero is the danger gate.
    const foe = board.foes[0]!;
    Matter.Body.setPosition(foe.body, { x: deck.x + 30, y: deck.y });
    const ours = dist(board.self.body.position, deck);
    const theirs = dist(foe.body.position, deck);
    expect(theirs).toBeLessThan(ours);
    expect(ours - theirs).toBeLessThan(TREASURE.ai.contestFalloffPx * 0.1);
    expect(dist(deck, foe.body.position)).toBeLessThanOrEqual(TREASURE.ai.enemyReachPx);

    const danger = ai.scoreLanding(board, deck) - ai.scoreLanding(plain, deck);
    expect(danger, `a chest under the guns was worth ${danger.toFixed(2)}`).toBe(0);
  });

  it('discounts a chest the enemy will simply reach first', () => {
    const sim = makeSim('treasure-contest');
    for (let i = 0; i < 240 && !sim.isWorldSettled(); i++) sim.step();
    const ai = brain();
    const board = boardWithChest(sim, deck);
    const plain = { ...board, treasure: null };

    // Our own pirate close to the chest, theirs far away.
    Matter.Body.setPosition(board.self.body, { x: deck.x - 120, y: deck.y });
    for (const foe of board.foes) Matter.Body.setPosition(foe.body, { x: 1360, y: 425 });
    const ours = ai.scoreLanding(board, deck) - ai.scoreLanding(plain, deck);

    // Now theirs is nearer than ours, but still outside `enemyReachPx` of the LANDING, so
    // this isolates the contest falloff from the danger gate.
    Matter.Body.setPosition(board.self.body, { x: 200, y: 425 });
    const near = { x: deck.x + TREASURE.ai.enemyReachPx + 60, y: deck.y };
    Matter.Body.setPosition(board.foes[0]!.body, near);
    const theirs = ai.scoreLanding(board, deck) - ai.scoreLanding(plain, deck);

    expect(dist(deck, near)).toBeGreaterThan(TREASURE.ai.enemyReachPx);
    expect(ours, `ours ${ours.toFixed(2)} vs theirs ${theirs.toFixed(2)}`).toBeGreaterThan(theirs);
  });

  it('does not pay for a chest it cannot get near', () => {
    const sim = makeSim('treasure-far');
    for (let i = 0; i < 240 && !sim.isWorldSettled(); i++) sim.step();
    const ai = brain();
    const board = boardWithChest(sim, deck);
    const far = { x: deck.x + TREASURE.ai.approachRadiusPx + 50, y: deck.y };
    const gain = ai.scoreLanding(board, far) - ai.scoreLanding({ ...board, treasure: null }, far);
    expect(gain).toBe(0);
  });

  it('cannot see a chest that is still being announced', () => {
    const sim = makeSim('treasure-announce');
    for (let i = 0; i < 60 * 240 && sim.activeTreasure === null; i++) {
      sim.step();
      if (sim.turn.phase === 'awaitMove' || sim.turn.phase === 'awaitAction') sim.endTurnEarly();
    }
    expect(sim.activeTreasure?.phase).toBe('announced');
    // The marker is on screen but the chest is not takeable, so the board must not carry
    // it. Planning against it would be foresight the human player does not have.
    expect(brain().makeBoard(sim)!.treasure).toBeNull();

    while (sim.activeTreasure?.phase === 'announced') sim.step();
    expect(brain().makeBoard(sim)!.treasure).not.toBeNull();
  });

  it('never lets a chest out-vote drowning or bad footing', () => {
    const sim = makeSim('treasure-safety');
    for (let i = 0; i < 240 && !sim.isWorldSettled(); i++) sim.step();
    const ai = brain();
    const board = boardWithChest(sim, deck);

    // A chest sitting in the sea is still a water landing.
    const drowned = { x: deck.x, y: sim.arena.waterLine + 10 };
    const wet = ai.scoreLanding({ ...board, treasure: { ...board.treasure!, ...drowned } }, drowned);
    expect(wet).toBe(-AI.move.waterPenalty);

    // And the whole term is bounded, so no combination of factors can reach the penalty.
    expect(TREASURE.ai.maxBonus).toBeLessThan(AI.move.waterPenalty);
  });

  it('plans real moves towards chests over a spread of seeds, and never into the water', () => {
    let seeking = 0;
    let planned = 0;
    for (const seed of ['t-a', 't-b', 't-c', 't-d', 't-e', 't-f', 't-g', 't-h']) {
      const sim = makeSim(seed);
      for (let i = 0; i < 60 * 240 && sim.activeTreasure === null; i++) {
        sim.step();
        if (sim.turn.phase === 'awaitMove' || sim.turn.phase === 'awaitAction') sim.endTurnEarly();
      }
      while (sim.activeTreasure?.phase === 'announced') sim.step();
      for (let i = 0; i < 600 && !sim.turn.canMove(); i++) sim.step();
      if (!sim.turn.canMove() || !sim.activeTreasure) continue;

      const action = brain('hard', `plan-${seed}`).planMove(sim);
      if (!action?.drag) continue;
      planned++;
      const impact = sim.previewSling('move', action.drag)!.trajectory.impact!;
      // Whatever it decided, it must not be a drowning.
      expect(impact.y, `${seed} planned a move into the sea`).toBeLessThan(sim.arena.waterLine);
      if (action.reason.includes('treasure')) seeking++;
    }
    // POPULATION FLOOR on the sample, then the behavioural claim: "sometimes pursues".
    expect(planned, `${planned}/8 seeds produced a plan`).toBeGreaterThanOrEqual(4);
    expect(seeking, `${seeking}/${planned} plans named the chest`).toBeGreaterThanOrEqual(1);
  }, 120_000);
});

// ------------------------------------------------------------------------- the driver

describe('the driver', () => {
  it('does nothing at all when it is not its turn', () => {
    const sim = makeSim('not-my-turn');
    expect(sim.turn.team).toBe(0);
    const driver = new AiDriver(brain('hard'), sim, 1);
    const before = sim.turn.snapshot();
    for (let i = 0; i < 600; i++) {
      sim.step();
      sim.turn.tick(FIXED_DT_MS);
      expect(driver.tick(FIXED_DT_MS)).toBeNull();
    }
    expect(sim.turn.turnNumber).toBe(before.turnNumber);
    expect(sim.turn.snapshot().hasFired).toBe(false);
    expect(driver.inControl).toBe(false);
  });

  /**
   * The aim telegraph. The player has to be able to see what the computer is about to do,
   * or a shot appears from nowhere.
   */
  it('shows the shot it is about to take before it takes it', () => {
    const sim = makeSim('telegraph');
    const driver = new AiDriver(brain('hard', 'telegraph'), sim, 0);
    let sawTelegraph = false;
    for (let i = 0; i < 2000 && sim.turn.turnNumber === 1; i++) {
      sim.step();
      sim.turn.tick(FIXED_DT_MS);
      driver.tick(FIXED_DT_MS);
      const t = driver.telegraph;
      if (t) {
        sawTelegraph = true;
        expect(t.mode === 'move' || t.mode === 'throw').toBe(true);
        // The telegraph must be a drag the game would accept — it is the same vector that
        // will be fired a few frames later.
        const preview = sim.previewSling(t.mode, t.drag, t.weapon);
        expect(preview).not.toBeNull();
        if (t.mode === 'throw') expect(preview!.blocked).toBe(false);
      }
    }
    expect(sawTelegraph).toBe(true);
  });

  it('reports why it did what it did', () => {
    const r = playMatch('hard', 'normal', 'reasons', { maxTurns: 8 });
    expect(r.log.some((l) => l.includes('throw') || l.includes('crate') || l.includes('wave')))
      .toBe(true);
    for (const line of r.log) expect(line.length).toBeGreaterThan(6);
  });
});
