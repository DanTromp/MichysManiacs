import { describe, it, expect } from 'vitest';
import { Matter } from './helpers/matter';
import { Simulation } from '../src/game/simulation';
import { createRng } from '../src/core/rng';
import { clearOffsetAlong, MUZZLE_SKIN_PX, REST_TOLERANCE_PX } from '../src/core/ballistics';
import { createArena, type Arena } from '../src/game/arena';
import { PHYSICS, SLING, UNIT, WEAPONS, WORLD } from '../src/config/tuning';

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
    const spots: { x: number; y: number }[] = [];
    for (const s of arena.terrain) {
      spots.push({ x: s.x - UNIT.width / 2 - 0.1, y: s.y - UNIT.height / 2 - 0.1 });
      spots.push({ x: s.x + s.width + UNIT.width / 2 + 0.1, y: s.y - UNIT.height / 2 - 0.1 });
      spots.push({ x: s.x + UNIT.width / 2 + 0.1, y: s.y - UNIT.height / 2 - 0.1 });
      spots.push({ x: s.x + s.width / 2, y: s.y - UNIT.height / 2 - 0.1 });
    }

    let allowed = 0;
    let blocked = 0;
    let worst = 0;
    let atMuzzle = 0;
    let frameZero = 0;

    for (const spot of spots) {
      const sim = new Simulation({ matter: Matter, rng: createRng('sweep') });
      settle(sim, 120);
      const unit = sim.activeUnit!;
      Matter.Body.setPosition(unit.body, spot);
      Matter.Body.setVelocity(unit.body, { x: 0, y: 0 });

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

          if (preview.trajectory.impactFrame === 0) frameZero++;
          // THE assertion this round is about. A throw the game allows must never have its
          // impact reported AT the muzzle: that is a zero-length aim line with the blast
          // circle drawn on the thrower, for a shot that in fact flies away. It happened
          // because the clamp and the predictor measured overlap against different
          // surfaces — the clamp stopped 2.5px inside the one the predictor tests.
          const impact = preview.trajectory.impact;
          if (
            impact &&
            Math.hypot(impact.x - preview.origin.x, impact.y - preview.origin.y) < 1e-6
          ) {
            atMuzzle++;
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

    // Zero. Not "few".
    expect(
      atMuzzle,
      `${atMuzzle} allowed throws reported their impact at the muzzle (zero-length aim line)`
    ).toBe(0);
    // Frame-0 impacts still occur, and legitimately: a wall genuinely 3px ahead is hit on
    // the first frame. Those are checked against the real solver below.
    expect(frameZero).toBeGreaterThanOrEqual(0);
  });

  /**
   * The other half of the same guarantee. A frame-0 impact is only honest if the solver
   * agrees — before the fix, the predictor reported an impact at an overlapping muzzle
   * while Matter eased the projectile out and threw it downrange.
   */
  it('and every frame-0 prediction is confirmed by the real solver', () => {
    const arena = createArena();
    const spots: { x: number; y: number }[] = [];
    for (const s of arena.terrain) {
      spots.push({ x: s.x - UNIT.width / 2 - 0.1, y: s.y - UNIT.height / 2 - 0.1 });
      spots.push({ x: s.x + s.width + UNIT.width / 2 + 0.1, y: s.y - UNIT.height / 2 - 0.1 });
    }

    let checked = 0;
    for (const spot of spots) {
      for (let deg = 0; deg < 360; deg += 12) {
        const build = () => {
          const s = new Simulation({ matter: Matter, rng: createRng('frame0') });
          settle(s, 120);
          const u = s.activeUnit!;
          Matter.Body.setPosition(u.body, spot);
          Matter.Body.setVelocity(u.body, { x: 0, y: 0 });
          return s;
        };
        const sim = build();
        const rad = (deg * Math.PI) / 180;
        const drag = { x: Math.cos(rad) * 120, y: Math.sin(rad) * 120 };
        const preview = sim.previewSling('throw', drag, 'cherryBomb')!;
        if (preview.blocked || preview.trajectory.impactFrame !== 0) continue;

        sim.performThrow(drag, 'cherryBomb');
        sim.drainEvents();
        let boom: { x: number; y: number } | null = null;
        for (let i = 0; i < 60 * 20 && boom === null; i++) {
          sim.step();
          for (const ev of sim.drainEvents()) {
            if (ev.type === 'explosion') boom = { x: ev.x, y: ev.y };
          }
        }
        expect(boom, `no detonation for a predicted frame-0 impact at ${deg}deg`).not.toBeNull();
        const predicted = preview.trajectory.impact!;
        const err = Math.hypot(boom!.x - predicted.x, boom!.y - predicted.y);
        expect(
          err,
          `frame-0 prediction at ${deg}deg diverged by ${err.toFixed(1)}px`
        ).toBeLessThan(PHYSICS.maxSpeed);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(5);
  });

  it('the clamp leaves a muzzle outside the predictor\'s contact tolerance', () => {
    // The invariant the bug violated, stated directly: the clamp's back-off has to exceed
    // the tolerance below which the predictor calls overlap "contact", or a muzzle the
    // clamp considers clear is still an impact as far as the aim line is concerned.
    expect(MUZZLE_SKIN_PX).toBeGreaterThan(REST_TOLERANCE_PX);
    // ...and the tolerance handed to the predictor for throws must cover the one overlap
    // the clamp does permit: a forgiven start-point graze.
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
