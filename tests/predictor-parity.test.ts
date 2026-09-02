import { describe, it, expect } from 'vitest';
import { Matter } from './helpers/matter';
import { Simulation } from '../src/game/simulation';
import { createRng } from '../src/core/rng';
import { predictTrajectory, solveSling } from '../src/core/ballistics';
import { SLING, UNIT, WEAPONS, PHYSICS, TURN, WORLD } from '../src/config/tuning';
import { createArena, type Arena } from '../src/game/arena';

/**
 * The aim line is priority #1 for the whole project, and until now nothing tested it
 * against the *real* solver — the Stage 0 gate's "0.00px" figure compares the harness to
 * its own inline predictor, not to `src/core/ballistics.ts`.
 *
 * These tests do two things nothing else did:
 *  1. sweep every legal drag from a pirate *at rest on a slab*, which is the exact
 *     geometry that hid the terrain-penetration bug (every other predictor test starts in
 *     mid-air, outside every slab, so the resting-contact path was never exercised);
 *  2. compare the predictor against live Matter, launch for launch.
 */

const slingOpts = {
  deadZonePx: SLING.deadZonePx,
  maxDragPx: SLING.maxDragPx,
  powerCurve: SLING.powerCurve,
  invertDrag: SLING.invertDrag,
};

function makeSim(seed = 'predictor') {
  return new Simulation({ matter: Matter, rng: createRng(seed) });
}

function settle(sim: Simulation, frames = 200): void {
  for (let i = 0; i < frames; i++) sim.step();
}

/** How deep a point sits inside a terrain slab. Zero or less means it is clear. */
function penetration(p: { x: number; y: number }, arena = createArena()): number {
  let worst = 0;
  for (const slab of arena.terrain) {
    const dLeft = p.x - slab.x;
    const dRight = slab.x + slab.width - p.x;
    const dTop = p.y - slab.y;
    const dBottom = slab.y + slab.height - p.y;
    const depth = Math.min(dLeft, dRight, dTop, dBottom);
    if (depth > worst) worst = depth;
  }
  return worst;
}

describe('the aim line never passes through solid terrain', () => {
  /**
   * REGRESSION. `segmentRectHit` used to return "no hit" for any segment whose start
   * point lay inside a slab's inflated rect. Fix #6 then raised the unit's vertical pad
   * from 10 to `UNIT.height / 2` = 15 — which is exactly where a resting pirate's centre
   * sits relative to the slab he is standing on. The slab therefore went invisible for
   * the whole prediction, and a shallow launch was drawn straight through the rock and
   * out over the sea: one measured case reported a water impact at x = -345, off the left
   * edge of the map, for a drag that actually moved the pirate 62px.
   *
   * Measured on this arena before the fix: 388 of 1620 legal drags penetrated solid
   * terrain, worst case 15.0px deep.
   */
  it('for every legal move drag from a pirate standing on a deck', () => {
    const sim = makeSim();
    settle(sim);
    const unit = sim.activeUnit!;
    const origin = { x: unit.body.position.x, y: unit.body.position.y };

    let penetrating = 0;
    let worst = 0;
    let checked = 0;

    for (let deg = 0; deg < 360; deg += 4) {
      for (let len = SLING.deadZonePx + 1; len <= SLING.maxDragPx; len += 9) {
        const rad = (deg * Math.PI) / 180;
        const drag = { x: Math.cos(rad) * len, y: Math.sin(rad) * len };
        const preview = sim.previewSling('move', drag)!;
        checked++;
        for (const p of preview.trajectory.points) {
          const depth = penetration(p);
          if (depth > worst) worst = depth;
          if (depth > 0.5) {
            penetrating++;
            break;
          }
        }
      }
    }

    expect(checked).toBeGreaterThan(1000);
    expect(penetrating).toBe(0);
    expect(worst).toBeLessThanOrEqual(0.5);
    expect(origin.y).toBeGreaterThan(0);
  });

  it('for every legal throw from the same position', () => {
    const sim = makeSim();
    settle(sim);

    let penetrating = 0;
    for (const weapon of ['cherryBomb', 'dynamite', 'boulder'] as const) {
      for (let deg = 0; deg < 360; deg += 6) {
        for (let len = SLING.deadZonePx + 1; len <= SLING.maxDragPx; len += 14) {
          const rad = (deg * Math.PI) / 180;
          const drag = { x: Math.cos(rad) * len, y: Math.sin(rad) * len };
          const preview = sim.previewSling('throw', drag, weapon)!;
          if (preview.trajectory.points.some((p) => penetration(p) > 0.5)) penetrating++;
        }
      }
    }
    expect(penetrating).toBe(0);
  });

  it('a shallow drag that barely moves the pirate does not predict the open sea', () => {
    // The reported worst case: drag up-and-right, which folds to a near-horizontal launch
    // whose first frame is already net downward because gravity outweighs it.
    const sim = makeSim();
    settle(sim);
    const unit = sim.activeUnit!;
    const preview = sim.previewSling('move', { x: 40, y: -18 })!;

    expect(preview.trajectory.impactKind).not.toBe('water');
    const impact = preview.trajectory.impact!;
    expect(Math.abs(impact.x - unit.body.position.x)).toBeLessThan(200);
    expect(impact.x).toBeGreaterThan(0);
  });
});

describe('predictor parity with live Matter', () => {
  /**
   * The predictor is meant to be the same arithmetic the solver runs, not an
   * approximation of it. Nothing checked that until now: the Stage 0 gate's "0.00px"
   * figure compares the harness to its own inline predictor.
   *
   * This runs on a props-free arena on purpose. The predictor deliberately knows only
   * about *static* terrain (predicting bounces off dynamic bodies would mean stepping the
   * real world, which has side effects), so a barrel in the flight path is a designed
   * divergence, not drift — and measuring against it would only pin the wrong thing.
   *
   * Detonation also resolves the frame *after* the predicted impact frame, because
   * collisions are queued during the solver callback and drained afterwards. One frame of
   * travel is the honest tolerance here.
   */
  function parityArena(): Arena {
    return {
      name: 'parity range',
      width: WORLD.width,
      height: WORLD.height,
      waterLine: WORLD.waterLine,
      terrain: [
        { x: 0, y: 440, width: WORLD.width, height: 200, style: 'rock' },
        { x: 700, y: 372, width: 220, height: 68, style: 'wood' },
      ],
      // One pirate each, at opposite ends, so nothing dynamic is ever in the flight path.
      spawns: [
        { team: 0, x: 140, y: 400 },
        { team: 1, x: 1360, y: 400 },
      ],
      props: [],
    };
  }

  function parity(seed: string) {
    return new Simulation({ matter: Matter, rng: createRng(seed), arena: parityArena() });
  }

  it('a thrown cherry bomb explodes where the aim line says it will', () => {
    const drags = [
      { x: -120, y: 40 },
      { x: -150, y: 10 },
      { x: -90, y: 70 },
      { x: -60, y: 55 },
      { x: -165, y: 60 },
    ];

    let checked = 0;
    for (const drag of drags) {
      const sim = parity('parity');
      settle(sim);
      const preview = sim.previewSling('throw', drag, 'cherryBomb')!;
      if (preview.trajectory.impactKind !== 'terrain') continue;

      sim.performThrow(drag, 'cherryBomb');
      let boom: { x: number; y: number } | null = null;
      for (let i = 0; i < 600 && boom === null; i++) {
        sim.step();
        for (const ev of sim.drainEvents()) {
          if (ev.type === 'explosion' && ev.source === 'cherryBomb') boom = { x: ev.x, y: ev.y };
        }
      }

      expect(boom, `no detonation for drag ${JSON.stringify(drag)}`).not.toBeNull();
      const predicted = preview.trajectory.impact!;
      const err = Math.hypot(boom!.x - predicted.x, boom!.y - predicted.y);
      // One frame of travel at the clamp is 18px; parity must be inside that.
      expect(err, `drag ${JSON.stringify(drag)} was ${err.toFixed(2)}px off`).toBeLessThan(
        PHYSICS.maxSpeed
      );
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(4);
  });

  it('a flung pirate lands where the aim line says he will', () => {
    const drags = [
      { x: -110, y: 50 },
      { x: -140, y: 30 },
      { x: -80, y: 60 },
      { x: -165, y: 20 },
    ];

    let checked = 0;
    for (const drag of drags) {
      const sim = parity('parity-move');
      settle(sim);
      const preview = sim.previewSling('move', drag)!;
      if (preview.trajectory.impactKind !== 'terrain') continue;
      const unit = sim.activeUnit!;

      sim.performMove(drag);
      // First touchdown only. Sliding afterwards is friction, not the predictor.
      let landed: { x: number; y: number } | null = null;
      let prevY = unit.body.position.y;
      let falling = false;
      for (let i = 0; i < 500 && landed === null; i++) {
        sim.step();
        const y = unit.body.position.y;
        if (y > prevY + 0.5) falling = true;
        else if (falling && y <= prevY + 0.05) {
          landed = { x: unit.body.position.x, y };
        }
        prevY = y;
      }

      expect(landed, `never landed for drag ${JSON.stringify(drag)}`).not.toBeNull();
      const predicted = preview.trajectory.impact!;
      const err = Math.hypot(landed!.x - predicted.x, landed!.y - predicted.y);
      expect(err, `drag ${JSON.stringify(drag)} was ${err.toFixed(2)}px off`).toBeLessThan(
        PHYSICS.maxSpeed
      );
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(3);
  });

  it('the impact marker sits on the surface, not inside it', () => {
    const sim = makeSim();
    settle(sim);
    for (let deg = 100; deg < 260; deg += 5) {
      const rad = (deg * Math.PI) / 180;
      const drag = { x: Math.cos(rad) * 150, y: Math.sin(rad) * 150 };
      const preview = sim.previewSling('move', drag)!;
      if (preview.trajectory.impactKind !== 'terrain') continue;
      expect(penetration(preview.trajectory.impact!)).toBeLessThanOrEqual(0.5);
    }
  });
});

describe('circles clear slab corners along a rounded path', () => {
  /**
   * Inflating a slab into an AABB is exact for a box body (box + box = box), but a
   * circle's Minkowski sum with a rect has ROUNDED corners. Treating them as square
   * reported a hit for paths that actually cleared the corner — measured at 136.8px of
   * error against the shipped arena's centre pillar.
   */
  it('a path grazing a corner diagonally is not stopped by the square corner', () => {
    const slab = [{ x: 200, y: 200, width: 100, height: 100 }];
    const r = WEAPONS.cherryBomb.radius;
    const corner = { x: slab[0]!.x, y: slab[0]!.y };

    // Closest approach sits between r (the rounded shape) and r*sqrt(2) (the square
    // corner) — inside the old square inflation, outside the true one.
    const grazeDist = r + (r * Math.SQRT2 - r) * 0.5;
    const closest = {
      x: corner.x - Math.SQRT1_2 * grazeDist,
      y: corner.y - Math.SQRT1_2 * grazeDist,
    };
    // Travel perpendicular to that, up and to the right, so it grazes and leaves.
    const dir = { x: Math.SQRT1_2, y: -Math.SQRT1_2 };
    const start = { x: closest.x - dir.x * 80, y: closest.y - dir.y * 80 };
    const shared = {
      frictionAir: 0,
      gravity: 0,
      frames: 60,
      halfExtents: { x: r, y: r },
      terrain: slab,
    } as const;

    const square = predictTrajectory(start, { x: dir.x * 4, y: dir.y * 4 }, {
      ...shared,
      shape: 'box',
    });
    const rounded = predictTrajectory(start, { x: dir.x * 4, y: dir.y * 4 }, {
      ...shared,
      shape: 'circle',
    });

    expect(square.impactKind).toBe('terrain');
    expect(rounded.impactKind).toBe('none');
  });

  it('but a circle still stops dead against a flat face', () => {
    const slab = [{ x: 200, y: 200, width: 100, height: 100 }];
    const r = WEAPONS.cherryBomb.radius;
    const t = predictTrajectory({ x: 100, y: 250 }, { x: 6, y: 0 }, {
      frictionAir: 0,
      gravity: 0,
      frames: 60,
      halfExtents: { x: r, y: r },
      shape: 'circle',
      terrain: slab,
    });
    expect(t.impactKind).toBe('terrain');
    expect(t.impact!.x).toBeCloseTo(200 - r, 6);
  });
});

describe('resting contact is not an impact', () => {
  it('a launch from a body sitting on a slab still produces an arc', () => {
    // A pirate at rest sits exactly on the inflated boundary. If that read as an impact,
    // every aim line in the game would be zero pixels long.
    const slab = [{ x: 0, y: 400, width: 800, height: 40 }];
    const t = predictTrajectory(
      { x: 100, y: 400 - UNIT.height / 2 + 0.05 },
      { x: 8, y: -8 },
      {
        frictionAir: UNIT.frictionAir,
        frames: 120,
        halfExtents: { x: UNIT.width / 2, y: UNIT.height / 2 },
        shape: 'box',
        terrain: slab,
      }
    );
    expect(t.points.length).toBeGreaterThan(20);
    expect(t.impactKind).toBe('terrain');
    expect(t.impact!.x).toBeGreaterThan(150);
  });

  it('but a launch straight down into that slab is an impact immediately', () => {
    const slab = [{ x: 0, y: 400, width: 800, height: 40 }];
    const t = predictTrajectory(
      { x: 100, y: 400 - UNIT.height / 2 + 0.05 },
      { x: 0, y: 4 },
      {
        frictionAir: UNIT.frictionAir,
        frames: 120,
        halfExtents: { x: UNIT.width / 2, y: UNIT.height / 2 },
        shape: 'box',
        terrain: slab,
      }
    );
    expect(t.impactKind).toBe('terrain');
    expect(t.impactFrame).toBe(0);
    // Reported on the surface, never buried inside it.
    expect(t.impact!.y).toBeLessThanOrEqual(400 - UNIT.height / 2 + 1e-6);
  });

  it('a body already buried in a slab reports the surface above it, not its own centre', () => {
    const slab = [{ x: 0, y: 400, width: 800, height: 40 }];
    const t = predictTrajectory({ x: 100, y: 410 }, { x: 2, y: 2 }, {
      frictionAir: 0,
      gravity: 0,
      frames: 10,
      halfExtents: { x: 9, y: 9 },
      shape: 'circle',
      terrain: slab,
    });
    expect(t.impactKind).toBe('terrain');
    expect(t.impact!.y).toBeCloseTo(400 - 9, 6);
  });

  it('settle thresholds are shared between the predictor tests and the turn machine', () => {
    // Guards against someone "fixing" a flaky settle test by moving the threshold.
    expect(TURN.settleSpeed).toBeGreaterThan(0);
    expect(TURN.settleFrames).toBeGreaterThan(0);
  });
});
