import { describe, it, expect } from 'vitest';
import { Matter } from './helpers/matter';
import { Simulation } from '../src/game/simulation';
import { createRng } from '../src/core/rng';
import { addClampedVelocity } from '../src/core/matter';
import { blastDamage } from '../src/game/combat';
import {
  assertWeaponsAreSafe,
  BLAST,
  MATERIALS,
  MAX_KNOCKBACK_PEAK,
  PHYSICS,
  UNIT,
  WEAPONS,
  type Weapon,
} from '../src/config/tuning';

/**
 * Regressions for the eight issues found in review of the Stage 0 + Stage 1 branch.
 * Each test is named for the behaviour, with the mechanism explained where it is subtle.
 */

function makeSim(seed = 'regress') {
  return new Simulation({ matter: Matter, rng: createRng(seed) });
}

function settle(sim: Simulation, frames = 180): void {
  for (let i = 0; i < frames; i++) sim.step();
}

describe('#1 explosion knockback cannot outrun the speed clamp', () => {
  /**
   * The clamp in step() reads body.velocity BEFORE Engine.update. Matter's Body.update
   * converts force into velocity and integrates position in the same call, so an impulse
   * applied via applyForce was invisible to the clamp on the frame it landed. Measured:
   * a single blast displaced 11.6px, but two chained blasts displaced 23.5px against an
   * 18px clamp, and three displaced 35.4px — past the 29px tunnelling threshold for a
   * unit against minimum-thickness terrain.
   */
  it('a single blast never exceeds the clamp in one frame', () => {
    const sim = makeSim();
    settle(sim);
    const unit = sim.units(0)[0]!;
    const before = { ...unit.body.position };
    sim.explode({ x: unit.body.position.x, y: unit.body.position.y }, WEAPONS.cherryBomb.blast, 'cherryBomb');
    sim.step();
    const disp = Math.hypot(
      unit.body.position.x - before.x,
      unit.body.position.y - before.y
    );
    expect(disp).toBeLessThanOrEqual(PHYSICS.maxSpeed + 0.5);
  });

  it('blasts stacking in ONE frame saturate at the clamp instead of adding up', () => {
    // This is the Stage 2 barrel-chain case, and the reason the bug was worth fixing now.
    const sim = makeSim();
    settle(sim);
    const unit = sim.units(0)[0]!;
    const at = { x: unit.body.position.x, y: unit.body.position.y };
    const before = { ...unit.body.position };

    for (let i = 0; i < 5; i++) {
      sim.explode(at, WEAPONS.cherryBomb.blast, 'cherryBomb');
    }
    const speed = Math.hypot(unit.body.velocity.x, unit.body.velocity.y);
    expect(speed).toBeLessThanOrEqual(PHYSICS.maxSpeed + 1e-6);

    sim.step();
    const disp = Math.hypot(unit.body.position.x - before.x, unit.body.position.y - before.y);
    expect(disp).toBeLessThanOrEqual(PHYSICS.maxSpeed + 0.5);
  });

  it('a blast still actually moves things (the clamp did not neuter knockback)', () => {
    const sim = makeSim();
    settle(sim);
    const unit = sim.units(0)[0]!;
    const before = { ...unit.body.position };
    sim.explode(
      { x: unit.body.position.x, y: unit.body.position.y + 12 },
      WEAPONS.cherryBomb.blast,
      'cherryBomb'
    );
    for (let i = 0; i < 20; i++) sim.step();
    const moved = Math.hypot(
      unit.body.position.x - before.x,
      unit.body.position.y - before.y
    );
    expect(moved).toBeGreaterThan(8);
  });

  it('addClampedVelocity saturates rather than accumulating', () => {
    const sim = makeSim();
    settle(sim);
    const body = sim.units(0)[0]!.body;
    for (let i = 0; i < 10; i++) {
      addClampedVelocity(Matter, body, { x: 10, y: 0 }, PHYSICS.maxSpeed);
    }
    expect(Math.hypot(body.velocity.x, body.velocity.y)).toBeCloseTo(PHYSICS.maxSpeed, 6);
  });

  it('every weapon is within the knockback budget, checked at startup', () => {
    expect(() => assertWeaponsAreSafe()).not.toThrow();
    for (const w of Object.values(WEAPONS) as Weapon[]) {
      if (w.kind !== 'thrown') continue;
      if (w.blast) {
        expect(w.blast.knockbackPeak * (1 + BLAST.upwardBias)).toBeLessThanOrEqual(
          PHYSICS.maxSpeed
        );
        expect(w.blast.knockbackPeak).toBeLessThanOrEqual(MAX_KNOCKBACK_PEAK);
      }
      if (w.shove) {
        expect(w.shove.impulse * (1 + w.shove.upwardBias)).toBeLessThanOrEqual(PHYSICS.maxSpeed);
      }
      // A projectile fatter than the thinnest legal slab penetrates far enough in one
      // step that the resolver's separation axis flips and ejects it through.
      expect(w.radius * 2).toBeLessThanOrEqual(PHYSICS.minTerrainThickness);
    }
    // Exploding props go through the same blast path and get the same budget.
    expect(
      MATERIALS.barrel.blast.knockbackPeak * (1 + BLAST.upwardBias)
    ).toBeLessThanOrEqual(PHYSICS.maxSpeed);
  });
});

describe('#2 team health reflects deaths', () => {
  it('the bar halves when one of two pirates dies', () => {
    const sim = makeSim();
    settle(sim);
    const full = sim.teamHp(1);
    expect(full.current / full.max).toBe(1);

    const victim = sim.units(1)[0]!;
    Matter.Body.setPosition(victim.body, { x: 700, y: sim.arena.waterLine + 5 });
    sim.step();

    const after = sim.teamHp(1);
    expect(sim.units(1)).toHaveLength(1);
    // The denominator must not shrink with the roster, or a full-health survivor would
    // still read as a full bar.
    expect(after.max).toBe(full.max);
    expect(after.current / after.max).toBeCloseTo(0.5, 5);
  });

  it('reaches zero when the whole team is gone', () => {
    const sim = makeSim();
    settle(sim);
    for (const u of sim.units(1)) {
      Matter.Body.setPosition(u.body, { x: 700, y: sim.arena.waterLine + 5 });
      sim.step();
    }
    const hp = sim.teamHp(1);
    expect(hp.current).toBe(0);
    expect(hp.max).toBe(UNIT.maxHp * 2);
  });

  it('a kill scores strictly better than chip damage (the AI evaluation signal)', () => {
    const chip = (() => {
      const sim = makeSim();
      settle(sim);
      const victim = sim.units(1)[0]!;
      sim.explode({ ...victim.body.position }, WEAPONS.cherryBomb.blast, 'cherryBomb');
      const hp = sim.teamHp(1);
      return hp.current / hp.max;
    })();

    const kill = (() => {
      const sim = makeSim();
      settle(sim);
      const victim = sim.units(1)[0]!;
      Matter.Body.setPosition(victim.body, { x: 700, y: sim.arena.waterLine + 5 });
      sim.step();
      const hp = sim.teamHp(1);
      return hp.current / hp.max;
    })();

    expect(kill).toBeLessThan(chip);
  });

  it('dead units stop being live entities but stay in the roster', () => {
    const sim = makeSim();
    settle(sim);
    const liveBefore = sim.liveEntities.length;
    const allBefore = sim.allEntities.length;

    const victim = sim.units(1)[0]!;
    Matter.Body.setPosition(victim.body, { x: 700, y: sim.arena.waterLine + 5 });
    sim.step();

    expect(sim.liveEntities.length).toBe(liveBefore - 1);
    expect(sim.allEntities.length).toBe(allBefore);
    expect(sim.liveEntities.every((e) => !e.dead)).toBe(true);
  });

  it('a dead active unit is not handed back as the active unit', () => {
    const sim = makeSim();
    settle(sim);
    const active = sim.activeUnit!;
    Matter.Body.setPosition(active.body, { x: 700, y: sim.arena.waterLine + 5 });
    sim.step();
    expect(sim.activeUnit).toBeUndefined();
  });
});

describe('#5 entity ids are reproducible from a seed', () => {
  it('two simulations built in the same process assign identical ids', () => {
    const ids = () =>
      new Simulation({ matter: Matter, rng: createRng('ids') }).allEntities.map((e) => e.id);
    expect(ids()).toEqual(ids());
  });

  it('ids start from 1 in every simulation', () => {
    // A module-level counter would keep climbing across instances — the test suite alone
    // constructs dozens, and every scene.restart() constructs another.
    const a = makeSim();
    const b = makeSim();
    expect(Math.min(...a.allEntities.map((e) => e.id))).toBe(1);
    expect(Math.min(...b.allEntities.map((e) => e.id))).toBe(1);
  });

  it('ids in emitted events are reproducible too', () => {
    const run = () => {
      const sim = makeSim('events');
      settle(sim, 120);
      sim.drainEvents();
      sim.performThrow({ x: -60, y: 30 });
      for (let i = 0; i < 400; i++) sim.step();
      return sim.drainEvents().map((e) => JSON.stringify(e));
    };
    expect(run()).toEqual(run());
  });
});

describe('#7 tuning knobs are actually read', () => {
  it('AIM.previewFrames controls the length of the predicted path', async () => {
    const { AIM } = await import('../src/config/tuning');
    const sim = makeSim();
    settle(sim, 120);
    const preview = sim.previewSling('throw', { x: -80, y: 30 })!;
    // Either it ran the full budget, or it stopped early at a real impact.
    expect(preview.trajectory.points.length).toBeLessThanOrEqual(AIM.previewFrames + 1);
    if (preview.trajectory.impactKind === 'none') {
      expect(preview.trajectory.points.length).toBe(AIM.previewFrames + 1);
    }
  });

  it('a bomb does not detonate in the thrower\'s hands', () => {
    const sim = makeSim();
    settle(sim, 120);
    const thrower = sim.activeUnit!;
    const hpBefore = thrower.hp;
    sim.performThrow({ x: -100, y: 40 });
    for (let i = 0; i < WEAPONS.cherryBomb.ownerGraceFrames + 1; i++) sim.step();
    expect(thrower.hp).toBe(hpBefore);
  });
});

describe('#9 surface-distance damage falloff applies to boxes, not just circles', () => {
  /**
   * REGRESSION. `Bodies.rectangle` sets `circleRadius` to **0**, not `undefined`, so
   * `body.circleRadius ?? fallback` never fell through: units and crates took the circle
   * branch with radius 0, which collapses to plain centre-distance falloff, and the AABB
   * nearest-point branch was unreachable dead code. Barrels, being genuine
   * `Bodies.circle`, quietly got the intended model while everything else did not —
   * measured ~18% under-damage at mid radius horizontally, and more vertically, where a
   * pirate's half-extent is 15 rather than 10.
   */
  const spec = WEAPONS.cherryBomb.blast;

  /** Damage dealt to one entity by a blast `dist` px to its right, at the same height. */
  function damageAt(kind: 'unit' | 'crate' | 'barrel', dist: number): number {
    const sim = makeSim('falloff');
    settle(sim);
    const target = sim.liveEntities.find((e) => e.kind === kind)!;
    // Move everything else out of the blast so only the target can report damage.
    const at = { x: target.body.position.x + dist, y: target.body.position.y };
    sim.drainEvents();
    sim.explode(at, spec, 'cherryBomb');
    const events = sim.drainEvents();
    const hit = events.find((e) => e.type === 'damage' && e.entityId === target.id);
    return hit && hit.type === 'damage' ? hit.amount : 0;
  }

  it('a box body is damaged from its surface, so it takes MORE than the centre model', () => {
    const dist = 40;
    const centreModel = blastDamage({ x: 0, y: 0 }, { x: dist, y: 0 }, spec);

    for (const kind of ['unit', 'crate'] as const) {
      const actual = damageAt(kind, dist);
      expect(actual, `${kind} should not be using centre distance`).toBeGreaterThan(
        centreModel + 0.5
      );
    }
  });

  it('the box surface offset matches the body half-width exactly', () => {
    const dist = 40;
    const unitSurface = blastDamage({ x: 0, y: 0 }, { x: dist - UNIT.width / 2, y: 0 }, spec);
    expect(damageAt('unit', dist)).toBeCloseTo(unitSurface, 4);

    const crateSurface = blastDamage(
      { x: 0, y: 0 },
      { x: dist - MATERIALS.crate.width / 2, y: 0 },
      spec
    );
    expect(damageAt('crate', dist)).toBeCloseTo(crateSurface, 4);
  });

  it('circles keep the behaviour they already had', () => {
    const dist = 40;
    const barrelSurface = blastDamage(
      { x: 0, y: 0 },
      { x: dist - MATERIALS.barrel.radius, y: 0 },
      spec
    );
    expect(damageAt('barrel', dist)).toBeCloseTo(Math.min(MATERIALS.barrel.hp, barrelSurface), 4);
    // ...and the surface model is still the one being applied, capped or not.
    expect(barrelSurface).toBeGreaterThan(blastDamage({ x: 0, y: 0 }, { x: dist, y: 0 }, spec));
  });

  it('a pirate is a taller target than he is wide, and the model knows it', () => {
    // Half-height 15 vs half-width 10: a blast directly above hurts more than one the
    // same distance to the side. Under the old centre model these were identical.
    const sim = makeSim('falloff-axis');
    settle(sim);
    const unit = sim.units(0)[0]!;
    const dist = 46;

    const measure = (dx: number, dy: number): number => {
      const s = makeSim('falloff-axis');
      settle(s);
      const u = s.units(0)[0]!;
      const at = { x: u.body.position.x + dx, y: u.body.position.y + dy };
      s.drainEvents();
      s.explode(at, spec, 'cherryBomb');
      const hit = s.drainEvents().find((e) => e.type === 'damage' && e.entityId === u.id);
      return hit && hit.type === 'damage' ? hit.amount : 0;
    };

    expect(unit).toBeDefined();
    expect(measure(0, -dist)).toBeGreaterThan(measure(dist, 0));
  });
});
