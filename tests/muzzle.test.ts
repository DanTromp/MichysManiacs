import { describe, it, expect } from 'vitest';
import { Matter } from './helpers/matter';
import { Simulation } from '../src/game/simulation';
import { createRng } from '../src/core/rng';
import { clearOffsetAlong, MUZZLE_SKIN_PX, REST_TOLERANCE_PX } from '../src/core/ballistics';
import { createArena, type Arena } from '../src/game/arena';
import { GRAVITY_PER_FRAME, PHYSICS, SLING, UNIT, WEAPONS, WORLD } from '../src/config/tuning';

/**
 * REGRESSION — the muzzle could spawn ordnance inside solid terrain.
 *
 * `muzzle()` offset the launch origin by `SLING.muzzleOffsetPx` (26) with no check that
 * the point was clear. A pirate's half-width is 10, so one stood against a wall throwing
 * into it spawned the projectile up to `26 - 10 + radius` = 28px inside static rock,
 * against a 12px half-thickness. Matter, fighting a ~15px/frame launch velocity while
 * ejecting the overlapping body, frequently ejected it out the FAR side — the shot passed
 * through the wall.
 *
 * The aim line simultaneously told the opposite story: the predictor correctly saw the
 * overlap and reported a terrain impact at frame 0, i.e. a zero-length "blocked here"
 * line. Measured on the shipped arena's left buttress, reachable in one ordinary move:
 *
 *     unit (346.2, 399.9), muzzle (372.2, 399.9) -- inside {356,396,44,78}
 *     aim line: 2 points, terrain impact at (372.2, 387.0)
 *     actual:   detonation at (389.1, 387.1)      -- 17px away, inside the rock
 *
 * Every existing parity test fired from an unobstructed rest position, so none saw it.
 */

function settle(sim: Simulation, frames = 200): void {
  for (let i = 0; i < frames; i++) sim.step();
}

/** How deep a circle at `p` sits inside any terrain slab. <= 0 means clear. */
function burial(p: { x: number; y: number }, radius: number, arena: Arena): number {
  let worst = 0;
  for (const s of arena.terrain) {
    const nx = Math.max(s.x, Math.min(p.x, s.x + s.width));
    const ny = Math.max(s.y, Math.min(p.y, s.y + s.height));
    const depth = radius - Math.hypot(p.x - nx, p.y - ny);
    if (depth > worst) worst = depth;
  }
  return worst;
}

const THROWN = ['cherryBomb', 'dynamite', 'boulder'] as const;

/**
 * Every wall face on an arena, as a place to park a pirate: both flanks, the inside of the
 * left edge, and the middle of the top face.
 *
 * Shared by BOTH sweeps below. It used to be inlined in the first and cut down to the two
 * flanking spots in the second, which is how the second missed its worst case entirely:
 * the divergence that matters most on the shipped map is at (50.1, 454.9), the inside-left
 * spot of the sand island, which the two-spot version never generates.
 */
function wallSpots(arena: Arena): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (const s of arena.terrain) {
    out.push({ x: s.x - UNIT.width / 2 - 0.1, y: s.y - UNIT.height / 2 - 0.1 });
    out.push({ x: s.x + s.width + UNIT.width / 2 + 0.1, y: s.y - UNIT.height / 2 - 0.1 });
    out.push({ x: s.x + UNIT.width / 2 + 0.1, y: s.y - UNIT.height / 2 - 0.1 });
    out.push({ x: s.x + s.width / 2, y: s.y - UNIT.height / 2 - 0.1 });
  }
  return out;
}

/**
 * The predictor's first integration step, reproduced from the published tuning so a test
 * can ask "where does frame 0 actually GO?" without reaching into `predictTrajectory`.
 * Mirrors the top of its loop: clamp, air drag, gravity.
 */
function firstStep(v: { x: number; y: number }, frictionAir: number): { x: number; y: number } {
  let vx = v.x;
  let vy = v.y;
  const speed = Math.hypot(vx, vy);
  if (speed > PHYSICS.maxSpeed) {
    vx = (vx / speed) * PHYSICS.maxSpeed;
    vy = (vy / speed) * PHYSICS.maxSpeed;
  }
  const fa = 1 - frictionAir;
  return { x: vx * fa, y: vy * fa + GRAVITY_PER_FRAME };
}

function place(sim: Simulation, spot: { x: number; y: number }): void {
  const unit = sim.activeUnit!;
  Matter.Body.setPosition(unit.body, spot);
  Matter.Body.setVelocity(unit.body, { x: 0, y: 0 });
}

describe('the muzzle is never buried in terrain', () => {
  /**
   * The exact reported case: six legal drags park a pirate in the 16px burial band beside
   * the left buttress. This is the one a player reaches by accident.
   */
  it('a pirate parked against the left buttress cannot fire into it', () => {
    const sim = new Simulation({ matter: Matter, rng: createRng('muzzle') });
    settle(sim);
    const rad = (136 * Math.PI) / 180;
    sim.performMove({ x: Math.cos(rad) * 102, y: Math.sin(rad) * 102 });
    for (let i = 0; i < 400 && sim.turn.phase === 'resolvingMove'; i++) sim.step();

    const unit = sim.activeUnit!;
    // He is in the burial band: within a half-width-plus of the buttress face at x=356.
    expect(unit.body.position.x).toBeGreaterThan(330);
    expect(unit.body.position.x).toBeLessThan(356);

    // Straight into the wall.
    const drag = { x: -SLING.maxDragPx, y: 0 };
    const preview = sim.previewSling('throw', drag, 'cherryBomb')!;
    expect(preview.blocked).toBe(true);
    expect(() => sim.performThrow(drag, 'cherryBomb')).toThrow(/no room/i);

    // Refusing must cost nothing: no ammo, no turn, no projectile.
    expect(sim.turn.canFire()).toBe(true);
    expect(sim.liveEntities.some((e) => e.kind === 'projectile')).toBe(false);
  });

  it('but the same pirate can still fire away from the wall', () => {
    const sim = new Simulation({ matter: Matter, rng: createRng('muzzle') });
    settle(sim);
    const rad = (136 * Math.PI) / 180;
    sim.performMove({ x: Math.cos(rad) * 102, y: Math.sin(rad) * 102 });
    for (let i = 0; i < 400 && sim.turn.phase === 'resolvingMove'; i++) sim.step();

    // Drag right => launch left, away from the buttress.
    const drag = { x: SLING.maxDragPx * 0.8, y: 40 };
    const preview = sim.previewSling('throw', drag, 'cherryBomb')!;
    expect(preview.blocked).toBe(false);
    expect(() => sim.performThrow(drag, 'cherryBomb')).not.toThrow();
  });

  /**
   * The general statement. Park a pirate flush against every face of every slab in the
   * shipped arena, sweep every launch angle for every thrown weapon, and require that any
   * throw the game ALLOWS starts completely clear of terrain.
   */
  it('across every wall face, every angle and every weapon', () => {
    const arena = createArena();
    const spots = wallSpots(arena);

    let allowed = 0;
    let blocked = 0;
    let worst = 0;
    /**
     * Frame-0 TERRAIN impacts — the only cases the two metrics below actually look at.
     *
     * It counted every frame-0 impact before the terrain filter, which reopened exactly the
     * hole this test exists to close: if those candidates were water impacts instead, the
     * vacuity check could pass while `worstOffPath` stayed 0 and `minAlongPath` stayed
     * Infinity, and both assertions would succeed having measured nothing.
     */
    let measured = 0;
    /** Worst distance from a reported frame-0 impact to the first frame's flight segment. */
    let worstOffPath = 0;
    let worstOffPathCase = '';
    /** Smallest FORWARD distance from muzzle to a reported frame-0 impact. Signed. */
    let minAlongPath = Infinity;
    let minAlongCase = '';

    for (const spot of spots) {
      const sim = new Simulation({ matter: Matter, rng: createRng('sweep') });
      settle(sim, 120);
      place(sim, spot);

      for (const weapon of THROWN) {
        for (let deg = 0; deg < 360; deg += 6) {
          const rad = (deg * Math.PI) / 180;
          const drag = { x: Math.cos(rad) * 120, y: Math.sin(rad) * 120 };
          const preview = sim.previewSling('throw', drag, weapon)!;
          if (preview.blocked) {
            blocked++;
            continue;
          }
          allowed++;
          worst = Math.max(worst, burial(preview.origin, WEAPONS[weapon].radius, arena));

          const impact = preview.trajectory.impact;
          if (preview.trajectory.impactFrame !== 0) continue;
          if (!impact || preview.trajectory.impactKind !== 'terrain') continue;
          // Only now is this a case the two metrics below will actually measure.
          measured++;

          // THE assertion this round is about.
          //
          // The previous version counted an impact only when it sat within 1e-6 of the
          // muzzle — and that can never happen, for either the fixed code OR the bug it
          // was named after. The pre-fix predictor reported these impacts at
          // `origin + normal * depth`, and `depth` was bounded below by the contact
          // tolerance, so the distance was never zero. Run against the buggy parent
          // 521c9dd the old metric reads 0 as well: it passed on the code it was written
          // to catch.
          //
          // The magnitude is not the discriminating quantity either. The clamp parks a
          // clamped muzzle exactly `MUZZLE_SKIN_PX` short of the surface, so a clamped aim
          // line is ~1.25px long BY CONSTRUCTION and is perfectly honest. Measured minimum
          // distance: 1.2128px here, 1.1364px on 521c9dd — indistinguishable.
          //
          // What actually separates them is DIRECTION. A genuine frame-0 impact is where
          // the flight enters terrain, so it lies on the first frame's segment, ahead of
          // the muzzle. A buried muzzle instead reports the nearest point on the surface,
          // which is sideways — or behind the thrower, pointing the aim line and the blast
          // circle backwards down a shot that flies forwards. On 521c9dd 85 of 200 frame-0
          // impacts are off-path, the worst by 2.3557px, and the worst along-path distance
          // is -1.2573px: behind the muzzle.
          const step = firstStep(preview.solution.velocity, WEAPONS[weapon].frictionAir);
          const len = Math.hypot(step.x, step.y);
          const rx = impact.x - preview.origin.x;
          const ry = impact.y - preview.origin.y;
          const along = (rx * step.x + ry * step.y) / len;
          const offPath = Math.abs(rx * step.y - ry * step.x) / len;

          if (offPath > worstOffPath) {
            worstOffPath = offPath;
            worstOffPathCase = `${weapon} at (${spot.x.toFixed(1)}, ${spot.y.toFixed(1)}) ${deg}deg`;
          }
          if (along < minAlongPath) {
            minAlongPath = along;
            minAlongCase = `${weapon} at (${spot.x.toFixed(1)}, ${spot.y.toFixed(1)}) ${deg}deg`;
          }
        }
      }
    }

    expect(allowed).toBeGreaterThan(5000);
    // Blocked directions must be a minority, or the rule is too aggressive to play with.
    expect(blocked).toBeLessThan(allowed / 2);
    // A graze is allowed and harmless; deep burial is what ejects shots through walls.
    // The clamp and the predictor now inflate by the same radius, so the only residual is
    // a forgiven START-point graze, bounded by the allowance.
    expect(worst, `worst muzzle burial was ${worst.toFixed(2)}px`).toBeLessThanOrEqual(
      SLING.muzzleOverlapAllowancePx + 0.001
    );
    expect(SLING.muzzleOverlapAllowancePx).toBeLessThan(PHYSICS.minTerrainThickness / 2);

    // There have to BE frame-0 TERRAIN impacts, or the two assertions below are vacuous —
    // exactly the trap the old metric fell into. Measured: 187 on this arena.
    expect(measured, 'no frame-0 terrain impacts were measured at all').toBeGreaterThan(50);
    // ...and `minAlongPath` must have been written to. Left at its Infinity seed it would
    // sail through `toBeGreaterThan(0)` having compared nothing.
    expect(Number.isFinite(minAlongPath), 'minAlongPath was never assigned').toBe(true);

    // On the path. Measured: 0.0000px here, 2.3557px on 521c9dd.
    expect(
      worstOffPath,
      `a frame-0 impact was reported ${worstOffPath.toFixed(4)}px off the first frame's ` +
        `flight path (${worstOffPathCase}) — that is the nearest surface point to a buried ` +
        `muzzle, not where the shot goes`
    ).toBeLessThan(1e-4);

    // ...and ahead of the muzzle, never behind it. Measured: +1.2128px here, -1.2573px on
    // 521c9dd.
    expect(
      minAlongPath,
      `a frame-0 impact was reported ${minAlongPath.toFixed(4)}px along the flight path ` +
        `(${minAlongCase}) — a non-positive value points the aim line and the blast circle ` +
        `backwards down a shot that flies forwards`
    ).toBeGreaterThan(0);
  });

  /**
   * The other half of the same guarantee. A frame-0 impact is only honest if the solver
   * agrees — before the fix, the predictor reported an impact at an overlapping muzzle
   * while Matter eased the projectile out and threw it downrange.
   *
   * SAMPLING. This used to take two spots per slab and 12deg steps and then assert only
   * `checked > 5`, which is how it reported success while missing the worst case on the
   * map. It now shares `wallSpots` with the sweep above (4 spots) and steps 2deg. The
   * effect of that alone, holding the code fixed, is stark:
   *
   *     2 spots / 12deg   ->   28 cases checked, worst divergence  4.1px
   *     4 spots /  2deg   ->  188 cases checked, worst divergence 18.2px
   *
   * CHERRY BOMB ONLY, deliberately. Dynamite rests before it detonates (`detonate: 'rest'`)
   * and a boulder never detonates at all (`detonate: 'never'`), so "where did it go off"
   * is not comparable to "where did the aim line say it would first touch" for either.
   * A 195.8px dynamite "divergence" is the fuse working as designed, and folding that in
   * would either fail the test for a non-bug or force a threshold so wide it pins nothing.
   */
  it('and every frame-0 prediction is confirmed by the real solver', () => {
    const spots = wallSpots(createArena());

    let checked = 0;
    let worst = 0;
    let worstCase = '';
    let beyondOneFrame = 0;

    for (const spot of spots) {
      // One sim to probe with, so the expensive rebuild only happens for real candidates.
      const probe = new Simulation({ matter: Matter, rng: createRng('frame0') });
      settle(probe, 120);
      place(probe, spot);

      for (let deg = 0; deg < 360; deg += 2) {
        const rad = (deg * Math.PI) / 180;
        const drag = { x: Math.cos(rad) * 120, y: Math.sin(rad) * 120 };
        const probed = probe.previewSling('throw', drag, 'cherryBomb')!;
        if (probed.blocked || probed.trajectory.impactFrame !== 0) continue;

        const sim = new Simulation({ matter: Matter, rng: createRng('frame0') });
        settle(sim, 120);
        place(sim, spot);
        const preview = sim.previewSling('throw', drag, 'cherryBomb')!;
        if (preview.blocked || preview.trajectory.impactFrame !== 0) continue;

        sim.performThrow(drag, 'cherryBomb');
        sim.drainEvents();
        let boom: { x: number; y: number } | null = null;
        for (let i = 0; i < 240 && boom === null; i++) {
          sim.step();
          for (const ev of sim.drainEvents()) {
            if (ev.type === 'explosion') boom = { x: ev.x, y: ev.y };
          }
        }
        expect(boom, `no detonation for a predicted frame-0 impact at ${deg}deg`).not.toBeNull();
        const predicted = preview.trajectory.impact!;
        const err = Math.hypot(boom!.x - predicted.x, boom!.y - predicted.y);
        if (err >= PHYSICS.maxSpeed) beyondOneFrame++;
        if (err > worst) {
          worst = err;
          worstCase =
            `(${spot.x.toFixed(1)}, ${spot.y.toFixed(1)}) ${deg}deg: predicted ` +
            `(${predicted.x.toFixed(1)}, ${predicted.y.toFixed(1)}), detonated ` +
            `(${boom!.x.toFixed(1)}, ${boom!.y.toFixed(1)})`;
        }
        checked++;
      }
    }

    // The sampling has to actually reach the interesting geometry. 5 was not a bar.
    expect(checked).toBeGreaterThan(100);

    /**
     * TWO frames of travel, not one — and this is a correction, not a loosening.
     *
     * The old bound was `PHYSICS.maxSpeed`, justified as "detonation resolves the frame
     * after the predicted impact". That accounts for only one of the two gaps. Traced
     * frame by frame for cherryBomb at (1029.9, 454.9), 92deg:
     *
     *   muzzle    (1030.81, 428.92), v = (0.43, -12.36)
     *   predicted (1031.00, 423.53)  <- where the swept circle first touches, MID-step
     *   frame 1   (1031.24, 416.93)  <- where Matter first SEES the overlap, at the step end
     *   frame 2   (1031.49, 405.32)  <- where the queued collision drains and it detonates
     *
     * So the honest ceiling is the remainder of the contact frame plus one whole frame:
     * two clamped steps. The old one-frame claim held only because the coarse sampling
     * never landed on a case where both gaps stacked up.
     *
     * Measured worst on this arena at this sampling:
     *     521c9dd (buggy parent)   47.16px   18 of 402 beyond one frame
     *     f735810 (shipped main)   45.06px    6 of 376
     *     with the endpoint gate   18.21px    2 of 372
     */
    expect(
      worst,
      `worst frame-0 divergence was ${worst.toFixed(1)}px — ${worstCase}`
    ).toBeLessThan(2 * PHYSICS.maxSpeed);

    // And going beyond a single frame must stay rare: it means the shot travelled a whole
    // extra step before the solver noticed. 2 of 372 when this was written.
    expect(
      beyondOneFrame,
      `${beyondOneFrame} of ${checked} frame-0 predictions diverged by more than one frame`
    ).toBeLessThan(checked / 20);
  });

  it('the clamp leaves a clamped muzzle strictly outside the predictor\'s surface', () => {
    // What the skin actually buys, stated correctly.
    //
    // The old assertion here was `MUZZLE_SKIN_PX > REST_TOLERANCE_PX`, on the reasoning
    // that a clamped muzzle would otherwise sit inside the predictor's contact tolerance.
    // That is not the relationship. For a THROW the predictor is handed
    // `SLING.muzzleOverlapAllowancePx` (2.5), not `REST_TOLERANCE_PX` (0.75), and
    // MUZZLE_SKIN_PX (1.25) does not exceed it — so the old comparison was true of two
    // constants while being irrelevant to the case it claimed to pin.
    //
    // The real invariant is simpler: the clamp stops SHORT of contact, so a clamped muzzle
    // is strictly outside the inflated surface and the tolerance never comes into it. The
    // skin is what keeps it off the boundary, where `sweepRounded` returns t = 0 and the
    // aim line really would be zero pixels long.
    expect(MUZZLE_SKIN_PX).toBeGreaterThan(0);

    const wall = [{ x: 100, y: 0, width: 40, height: 200 }];
    const radius = 9;
    // Contact is at x = 100 - 9 = 91, i.e. 21 along, inside the 26 reach — so the wall
    // shortens it and the skin is paid.
    const t = clearOffsetAlong({ x: 70, y: 100 }, { x: 1, y: 0 }, 26, radius, wall);
    const muzzleX = 70 + t;
    expect(t).toBeLessThan(26);
    expect(91 - muzzleX, 'a clamped muzzle sits MUZZLE_SKIN_PX short of contact').toBeCloseTo(
      MUZZLE_SKIN_PX,
      6
    );

    // The tolerance handed to the predictor for throws must still cover the one overlap the
    // clamp genuinely permits: a forgiven start-point graze.
    expect(SLING.muzzleOverlapAllowancePx).toBeGreaterThanOrEqual(REST_TOLERANCE_PX);
  });

  it('a blocked throw is refused for every weapon, not just the small one', () => {
    // A pirate stood flush against a wall face on otherwise open ground.
    const arena: Arena = {
      name: 'flush',
      width: WORLD.width,
      height: WORLD.height,
      waterLine: WORLD.waterLine,
      terrain: [
        { x: 0, y: 440, width: WORLD.width, height: 200, style: 'rock' },
        { x: 300, y: 300, width: 60, height: 140, style: 'rock' },
      ],
      spawns: [
        { team: 0, x: 300 - UNIT.width / 2 - 0.2, y: 420 },
        { team: 1, x: 900, y: 420 },
      ],
      props: [],
    };
    const sim = new Simulation({ matter: Matter, rng: createRng('flush'), arena });
    settle(sim);
    // He really is touching it.
    expect(sim.activeUnit!.body.position.x).toBeGreaterThan(300 - UNIT.width / 2 - 2);

    for (const weapon of THROWN) {
      // Drag left => launch right, straight into the wall face.
      const drag = { x: -SLING.maxDragPx, y: 0 };
      const preview = sim.previewSling('throw', drag, weapon)!;
      expect(preview.blocked, `${weapon} should be blocked into a flush wall`).toBe(true);
      expect(() => sim.performThrow(drag, weapon)).toThrow(/no room/i);
    }

    // Straight up, clear of the wall, is fine for all three.
    for (const weapon of THROWN) {
      const up = sim.previewSling('throw', { x: 0, y: SLING.maxDragPx }, weapon)!;
      expect(up.blocked, `${weapon} straight up should be allowed`).toBe(false);
    }
  });

  it('an allowed throw detonates where the aim line says, even beside a wall', () => {
    // The divergence that made this dangerous for the Stage 4 AI.
    const arena: Arena = {
      name: 'wall',
      width: WORLD.width,
      height: WORLD.height,
      waterLine: WORLD.waterLine,
      terrain: [
        { x: 0, y: 440, width: WORLD.width, height: 200, style: 'rock' },
        { x: 420, y: 300, width: PHYSICS.minTerrainThickness, height: 140, style: 'rock' },
      ],
      spawns: [
        { team: 0, x: 402, y: 420 },
        { team: 1, x: 1200, y: 420 },
      ],
      props: [],
    };

    let checked = 0;
    for (let deg = 6; deg <= 60; deg += 6) {
      const sim = new Simulation({ matter: Matter, rng: createRng('wall'), arena });
      settle(sim);
      const rad = (deg * Math.PI) / 180;
      // Launch up and to the right, over or into the thin wall he is stood beside.
      const drag = { x: -Math.cos(rad) * 150, y: Math.sin(rad) * 150 };
      const preview = sim.previewSling('throw', drag, 'cherryBomb')!;
      if (preview.blocked) continue;
      if (preview.trajectory.impactKind !== 'terrain') continue;

      sim.performThrow(drag, 'cherryBomb');
      let boom: { x: number; y: number } | null = null;
      for (let i = 0; i < 600 && boom === null; i++) {
        sim.step();
        for (const ev of sim.drainEvents()) {
          if (ev.type === 'explosion') boom = { x: ev.x, y: ev.y };
        }
      }
      expect(boom, `no detonation at ${deg}deg`).not.toBeNull();
      const predicted = preview.trajectory.impact!;
      const err = Math.hypot(boom!.x - predicted.x, boom!.y - predicted.y);
      expect(err, `${deg}deg diverged by ${err.toFixed(1)}px`).toBeLessThan(PHYSICS.maxSpeed);
      checked++;
    }
    expect(checked).toBeGreaterThan(3);
  });
});

describe('clearOffsetAlong', () => {
  const wall = [{ x: 100, y: 0, width: 40, height: 200 }];

  it('gives the full offset when nothing is in the way', () => {
    expect(clearOffsetAlong({ x: 0, y: 100 }, { x: -1, y: 0 }, 26, 9, wall)).toBe(26);
    expect(clearOffsetAlong({ x: 0, y: 100 }, { x: 1, y: 0 }, 26, 9, [])).toBe(26);
  });

  it('stops short of a wall by the projectile radius', () => {
    // From x=70 towards the wall at x=100 with radius 9: contact at 100-9 = 91, i.e. 21.
    const t = clearOffsetAlong({ x: 70, y: 100 }, { x: 1, y: 0 }, 26, 9, wall);
    expect(t).toBeLessThan(21);
    expect(t).toBeGreaterThan(18);
  });

  it('returns zero when the origin is already inside the inflated slab', () => {
    expect(clearOffsetAlong({ x: 95, y: 100 }, { x: 1, y: 0 }, 26, 9, wall)).toBe(0);
  });

  /**
   * The teleport hazard: taking the FURTHEST clear point rather than stopping at the
   * first blockage would happily place the muzzle on the far side of a thin wall.
   */
  it('stops at the first wall rather than jumping past a thin one', () => {
    const thin = [{ x: 100, y: 0, width: PHYSICS.minTerrainThickness, height: 200 }];
    // Beyond the 24px slab there is clear space well within the 60px reach.
    const t = clearOffsetAlong({ x: 80, y: 100 }, { x: 1, y: 0 }, 60, 6, thin);
    expect(t).toBeLessThan(20);
  });

  it('never returns more than the offset it was given', () => {
    for (let deg = 0; deg < 360; deg += 5) {
      const rad = (deg * Math.PI) / 180;
      const dir = { x: Math.cos(rad), y: Math.sin(rad) };
      const t = clearOffsetAlong({ x: 60, y: 100 }, dir, 26, 12, wall);
      expect(t).toBeGreaterThanOrEqual(0);
      expect(t).toBeLessThanOrEqual(26);
    }
  });
});
