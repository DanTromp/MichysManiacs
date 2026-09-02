import { describe, it, expect } from 'vitest';
import { predictTrajectory, solveSling } from '../src/core/ballistics';
import { SLING, PHYSICS, GRAVITY_PER_FRAME } from '../src/config/tuning';

const slingOpts = {
  deadZonePx: SLING.deadZonePx,
  maxDragPx: SLING.maxDragPx,
  powerCurve: SLING.powerCurve,
  invertDrag: SLING.invertDrag,
};

describe('slingshot solve', () => {
  it('launches opposite to the drag (pull back, fly forward)', () => {
    // Drag to the right and down -> launch up and to the left.
    const s = solveSling({ x: 100, y: 60 }, SLING.move, slingOpts);
    expect(s.velocity.x).toBeLessThan(0);
    expect(s.velocity.y).toBeLessThan(0);
  });

  it('reports the dead zone for tiny drags', () => {
    expect(solveSling({ x: 3, y: 3 }, SLING.move, slingOpts).inDeadZone).toBe(true);
    expect(solveSling({ x: 60, y: 0 }, SLING.move, slingOpts).inDeadZone).toBe(false);
  });

  it('power rises monotonically with drag length and saturates at maxDrag', () => {
    let prev = -1;
    for (let len = SLING.deadZonePx; len <= SLING.maxDragPx; len += 5) {
      const p = solveSling({ x: len, y: 0 }, SLING.move, slingOpts).power;
      expect(p).toBeGreaterThanOrEqual(prev);
      prev = p;
    }
    const atMax = solveSling({ x: SLING.maxDragPx, y: 0 }, SLING.move, slingOpts).power;
    const beyond = solveSling({ x: SLING.maxDragPx * 3, y: 0 }, SLING.move, slingOpts).power;
    expect(atMax).toBeCloseTo(1, 5);
    expect(beyond).toBeCloseTo(1, 5);
  });

  it('the power curve keeps low-power hops precise', () => {
    // At half drag, a curve exponent above 1 must yield well under half power.
    const halfDrag = SLING.deadZonePx + (SLING.maxDragPx - SLING.deadZonePx) / 2;
    const p = solveSling({ x: halfDrag, y: 0 }, SLING.move, slingOpts).power;
    expect(p).toBeLessThan(0.45);
    expect(p).toBeGreaterThan(0.25);
  });

  it('never launches faster than the physics speed clamp', () => {
    for (const profile of [SLING.move, SLING.throw]) {
      const s = solveSling({ x: SLING.maxDragPx * 2, y: 0 }, profile, slingOpts);
      expect(Math.hypot(s.velocity.x, s.velocity.y)).toBeLessThanOrEqual(PHYSICS.maxSpeed);
    }
  });

  it('never launches a unit downwards, however you drag', () => {
    for (let deg = 0; deg < 360; deg += 5) {
      const r = (deg * Math.PI) / 180;
      const s = solveSling({ x: Math.cos(r) * 120, y: Math.sin(r) * 120 }, SLING.move, slingOpts);
      expect(s.velocity.y).toBeLessThanOrEqual(0);
    }
  });

  it('is a pure function of its inputs', () => {
    const a = solveSling({ x: 77, y: -33 }, SLING.throw, slingOpts);
    const b = solveSling({ x: 77, y: -33 }, SLING.throw, slingOpts);
    expect(a).toEqual(b);
  });
});

describe('trajectory prediction', () => {
  const flatGround = [{ x: 0, y: 500, width: 2000, height: 60 }];

  it('arcs and comes down', () => {
    const t = predictTrajectory({ x: 100, y: 200 }, { x: 8, y: -8 }, {
      frictionAir: 0.01,
      frames: 200,
      halfExtents: { x: 9, y: 9 },
      terrain: flatGround,
    });
    const ys = t.points.map((p) => p.y);
    expect(Math.min(...ys)).toBeLessThan(200);
    expect(t.impactKind).toBe('terrain');
    expect(t.impact!.x).toBeGreaterThan(100);
  });

  it('reports water when it falls past the waterline', () => {
    const t = predictTrajectory({ x: 100, y: 200 }, { x: 6, y: 0 }, {
      frictionAir: 0.01,
      frames: 400,
      halfExtents: { x: 9, y: 9 },
      terrain: [],
      waterLine: 600,
    });
    expect(t.impactKind).toBe('water');
  });

  it('reports no impact when nothing is in the way', () => {
    const t = predictTrajectory({ x: 100, y: 200 }, { x: 4, y: -10 }, {
      frictionAir: 0.01,
      frames: 20,
      halfExtents: { x: 9, y: 9 },
      terrain: [],
    });
    expect(t.impactKind).toBe('none');
    expect(t.points.length).toBe(21);
  });

  it('applies the same speed clamp as the solver', () => {
    const t = predictTrajectory({ x: 0, y: 0 }, { x: 500, y: 0 }, {
      frictionAir: 0,
      frames: 2,
      halfExtents: { x: 1, y: 1 },
      terrain: [],
    });
    // First step must move at most maxSpeed, not 500.
    expect(t.points[1]!.x).toBeLessThanOrEqual(PHYSICS.maxSpeed + 1e-9);
  });

  it('cannot skip through a slab even at the clamp speed', () => {
    const thin = [{ x: 0, y: 400, width: 2000, height: PHYSICS.minTerrainThickness }];
    const t = predictTrajectory({ x: 100, y: 100 }, { x: 0, y: PHYSICS.maxSpeed }, {
      frictionAir: 0,
      frames: 300,
      halfExtents: { x: 9, y: 9 },
      terrain: thin,
    });
    expect(t.impactKind).toBe('terrain');
    expect(t.impact!.y).toBeLessThan(430);
  });

  it('is deterministic', () => {
    const opts = { frictionAir: 0.008, frames: 120, halfExtents: { x: 9, y: 9 }, terrain: flatGround };
    const a = predictTrajectory({ x: 10, y: 10 }, { x: 7, y: -6 }, opts);
    const b = predictTrajectory({ x: 10, y: 10 }, { x: 7, y: -6 }, opts);
    expect(a.points).toEqual(b.points);
  });

  it('gravity per frame is derived from the Matter formula', () => {
    // g = gravity.y * gravity.scale * dt^2
    expect(GRAVITY_PER_FRAME).toBeCloseTo(1 * 0.001 * (1000 / 60) ** 2, 10);
  });
});
