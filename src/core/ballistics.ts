/**
 * Ballistic predictor.
 *
 * This reproduces Matter's position-Verlet update step for step, including the air-drag
 * factor and the game's per-frame speed clamp, so the aim line is not an approximation of
 * the trajectory — it is the same arithmetic the solver runs. The Stage 0 spike measured
 * agreement to ~1e-12 px against static terrain (docs/decisions/0001-physics-engine.md).
 *
 * It deliberately knows only about *static* terrain. Predicting bounces off dynamic
 * bodies would require stepping the real world, which has side effects; the original
 * design calls for scoring on first impact only, and Stage 4's AI will reuse this.
 */

import { GRAVITY_PER_FRAME, PHYSICS } from '../config/tuning';
import type { Vec2 } from './matter';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TrajectoryOptions {
  frictionAir: number;
  /** Frames to simulate. */
  frames: number;
  /** Collider radius; terrain rects are inflated by this so contact matches the solver. */
  radius?: number;
  /** Half-extents for rectangular bodies; overrides `radius` when provided. */
  halfExtents?: Vec2;
  terrain: readonly Rect[];
  /** Stop and report when the path crosses this y (the waterline). */
  waterLine?: number;
  maxSpeed?: number;
  gravity?: number;
}

export type ImpactKind = 'terrain' | 'water' | 'none';

export interface Trajectory {
  /** One point per simulated frame, starting at the launch position. */
  points: Vec2[];
  impact: Vec2 | null;
  impactKind: ImpactKind;
  /** Frame index at which impact occurred, or -1. */
  impactFrame: number;
}

/**
 * Sweeps one predictor segment against an axis-aligned terrain slab that has been expanded
 * by the moving body's half-extents.
 */
function pointInInflatedRect(p: Vec2, r: Rect, pad: Vec2): boolean {
  return (
    p.x >= r.x - pad.x &&
    p.x <= r.x + r.width + pad.x &&
    p.y >= r.y - pad.y &&
    p.y <= r.y + r.height + pad.y
  );
}

function segmentRectHit(a: Vec2, b: Vec2, r: Rect, pad: Vec2): { point: Vec2; t: number } | null {
  if (pointInInflatedRect(a, r, pad)) return null;

  const minX = r.x - pad.x;
  const maxX = r.x + r.width + pad.x;
  const minY = r.y - pad.y;
  const maxY = r.y + r.height + pad.y;

  const dx = b.x - a.x;
  const dy = b.y - a.y;

  let tMin = 0;
  let tMax = 1;
  for (const [start, delta, min, max] of [
    [a.x, dx, minX, maxX],
    [a.y, dy, minY, maxY],
  ] as const) {
    if (delta === 0) {
      if (start < min || start > max) return null;
      continue;
    }
    const inv = 1 / delta;
    let t0 = (min - start) * inv;
    let t1 = (max - start) * inv;
    if (t0 > t1) [t0, t1] = [t1, t0];
    tMin = Math.max(tMin, t0);
    tMax = Math.min(tMax, t1);
    if (tMin > tMax) return null;
  }

  return {
    t: tMin,
    point: { x: a.x + dx * tMin, y: a.y + dy * tMin },
  };
}

function segmentHitsTerrain(a: Vec2, b: Vec2, terrain: readonly Rect[], pad: Vec2): Vec2 | null {
  let best: { point: Vec2; t: number } | null = null;
  for (const r of terrain) {
    const hit = segmentRectHit(a, b, r, pad);
    if (hit && (best === null || hit.t < best.t)) best = hit;
  }
  return best?.point ?? null;
}

export function predictTrajectory(
  start: Vec2,
  velocity: Vec2,
  opts: TrajectoryOptions
): Trajectory {
  const g = opts.gravity ?? GRAVITY_PER_FRAME;
  const maxSpeed = opts.maxSpeed ?? PHYSICS.maxSpeed;
  const fa = 1 - opts.frictionAir;
  const pad = opts.halfExtents ?? { x: opts.radius ?? 0, y: opts.radius ?? 0 };

  const points: Vec2[] = [{ x: start.x, y: start.y }];
  let px = start.x;
  let py = start.y;
  let vx = velocity.x;
  let vy = velocity.y;

  for (let f = 0; f < opts.frames; f++) {
    // Mirror the game's per-frame clamp (src/game/simulation.ts).
    const sp = Math.hypot(vx, vy);
    if (sp > maxSpeed) {
      vx = (vx / sp) * maxSpeed;
      vy = (vy / sp) * maxSpeed;
    }

    vx = vx * fa;
    vy = vy * fa + g;

    const prev = { x: px, y: py };
    px += vx;
    py += vy;
    const now = { x: px, y: py };

    const hit = segmentHitsTerrain(prev, now, opts.terrain, pad);
    if (hit) {
      points.push(hit);
      return { points, impact: hit, impactKind: 'terrain', impactFrame: f };
    }

    points.push(now);

    if (opts.waterLine !== undefined && py >= opts.waterLine) {
      return { points, impact: now, impactKind: 'water', impactFrame: f };
    }
  }

  return { points, impact: null, impactKind: 'none', impactFrame: -1 };
}

/**
 * Maps a slingshot drag to a launch velocity.
 *
 * `drag` is the vector from the anchor (the unit) to the pointer. In slingshot mode the
 * launch points the *other* way: pull back to fire forward.
 */
export interface SlingProfile {
  minSpeed: number;
  maxSpeed: number;
  upwardBias: number;
  minAngleDeg: number;
  maxAngleDeg: number;
}

export interface SlingSolution {
  /** 0..1 after the dead zone and the power curve. */
  power: number;
  /** 0..1 raw normalised drag length, before the curve. Drives the band colour. */
  rawPower: number;
  velocity: Vec2;
  angleRad: number;
  /** True when the drag is still inside the dead zone and releasing should cancel. */
  inDeadZone: boolean;
}

export function solveSling(
  drag: Vec2,
  profile: SlingProfile,
  opts: { deadZonePx: number; maxDragPx: number; powerCurve: number; invertDrag: boolean }
): SlingSolution {
  const dragLen = Math.hypot(drag.x, drag.y);
  const inDeadZone = dragLen < opts.deadZonePx;

  const usable = Math.max(0, dragLen - opts.deadZonePx);
  const span = Math.max(1, opts.maxDragPx - opts.deadZonePx);
  const rawPower = Math.min(1, usable / span);
  const power = Math.pow(rawPower, opts.powerCurve);

  // Direction: opposite the drag for a real slingshot.
  const sign = opts.invertDrag ? 1 : -1;
  let dirX = dragLen === 0 ? 1 : (drag.x / dragLen) * sign;
  let dirY = dragLen === 0 ? -1 : (drag.y / dragLen) * sign;

  // A little upward bias so a perfectly flat pull still produces an arc instead of a
  // scrape along the floor.
  if (profile.upwardBias !== 0) {
    dirY -= profile.upwardBias * (1 - Math.abs(dirY));
    const l = Math.hypot(dirX, dirY) || 1;
    dirX /= l;
    dirY /= l;
  }

  // Clamp the angle into the legal arc (screen space: -180..0 is the upper half).
  let angle = Math.atan2(dirY, dirX);
  const minA = (profile.minAngleDeg * Math.PI) / 180;
  const maxA = (profile.maxAngleDeg * Math.PI) / 180;
  if (angle > 0) {
    // Pointing downwards; fold to the nearest legal edge rather than snapping wildly.
    angle = angle > Math.PI / 2 ? minA : maxA;
  }
  angle = Math.min(Math.max(angle, minA), maxA);

  const speed = profile.minSpeed + (profile.maxSpeed - profile.minSpeed) * power;

  return {
    power,
    rawPower,
    angleRad: angle,
    inDeadZone,
    velocity: { x: Math.cos(angle) * speed, y: Math.sin(angle) * speed },
  };
}
