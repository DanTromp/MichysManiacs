/**
 * Ballistic predictor.
 *
 * This reproduces Matter's position-Verlet update step for step, including the air-drag
 * factor and the game's per-frame speed clamp, so the aim line is not an approximation of
 * the trajectory — it is the same arithmetic the solver runs.
 *
 * It deliberately knows only about *static* terrain. Predicting bounces off dynamic
 * bodies would require stepping the real world, which has side effects; the original
 * design calls for scoring on first impact only, and Stage 4's AI will reuse this.
 *
 * Two subtleties that are easy to get wrong, and that `tests/predictor-parity.test.ts`
 * now pins against live Matter:
 *  - a path that *starts* inside a slab (a pirate standing on a deck) is resting contact,
 *    not an impact — but only within a tolerance, or the ground goes invisible;
 *  - a circle clears a slab's corner along a rounded path, not a square one.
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
  /**
   * Half-extents of the collider. Terrain rects are inflated by these so the predicted
   * contact point matches where the solver will actually stop the body. Padding is
   * per-axis because our bodies are boxes, not circles: a 20x30 pirate contacts the
   * ground 15px from his centre but a wall only 10px from it. Circles pass their radius
   * on both axes.
   */
  halfExtents: Vec2;
  /**
   * Collider shape. This matters at slab corners: the Minkowski sum of a box and a box
   * is an AABB with square corners (so `box` is exact), but the Minkowski sum of a circle
   * and a box is a *rounded* rectangle. Treating a circle's corners as square reports a
   * hit for paths that actually clear the corner — measured at 136.8px of error on the
   * shipped arena's centre pillar.
   */
  shape?: 'box' | 'circle';
  terrain: readonly Rect[];
  /**
   * How much overlap counts as contact rather than impact. Defaults to
   * `REST_TOLERANCE_PX`, which covers a body at rest on a slab.
   *
   * A thrown weapon needs more: its muzzle may legally *graze* terrain (a pirate flush
   * against a wall lobbing something straight up), and the clamp that places it is allowed
   * up to `SLING.muzzleOverlapAllowancePx` of start-point overlap. Left at the default,
   * every such launch reported a terrain impact at frame 0 — a zero-length aim line, and a
   * blast circle drawn on the thrower, for a shot the game fires perfectly happily.
   */
  contactTolerance?: number;
  /** Stop and report when the path crosses this y (the waterline). */
  waterLine?: number;
  maxSpeed?: number;
  gravity?: number;
  /**
   * When false, the path keeps being plotted past the first terrain contact (the impact
   * is still reported). Useful for inspecting the raw ballistic arc while tuning; the
   * shipping aim line stops, because this predictor does not model bounces and drawing
   * past a wall would be a lie.
   */
  stopAtImpact?: boolean;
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
 * How much overlap between a moving body and a slab counts as *resting contact* rather
 * than an impact.
 *
 * A body asleep on a slab sits exactly on the boundary of that slab's inflated rect, plus
 * whatever contact slop Matter left behind (measured at ~0.05px). Without this tolerance
 * the aim line for a pirate standing on a deck would report an impact at his own feet and
 * be zero pixels long. With it — and crucially, *only* with it — everything deeper than a
 * resting contact can be treated as a genuine impact.
 *
 * Callers may raise it for a launch whose start position is known to be a legal graze;
 * see `TrajectoryOptions.contactTolerance`.
 */
export const REST_TOLERANCE_PX = 0.75;

/**
 * How far short of contact a clamped muzzle is placed.
 *
 * This is what keeps a clamped muzzle strictly OUTSIDE the inflated surface rather than on
 * its boundary — and the boundary is the dangerous place, because `sweepRounded` returns
 * t = 0 there and `segmentRectHit` treats depth >= 0 as a start-point overlap. Either way
 * the aim line would be zero pixels long: an "it goes off in your hand" line for a shot the
 * game fires perfectly happily.
 *
 * It is NOT a function of `REST_TOLERANCE_PX`. An earlier comment here claimed it had to
 * exceed it; that was wrong. The predictor is handed `SLING.muzzleOverlapAllowancePx` (2.5)
 * for throws, which this is *smaller* than — and that is fine, because a clamped muzzle
 * does not overlap at all, so no tolerance applies to it.
 *
 * Its real observable consequence is the minimum length of a clamped aim line. The clamp
 * stops `skin` short of contact, so the first frame of flight travels about that far before
 * it hits: measured minimum 1.2128px on the shipped arena, the shortfall from 1.25 being
 * the deflection gravity adds to the first step.
 */
export const MUZZLE_SKIN_PX = 1.25;

interface Overlap {
  /** Positive when the point is inside the inflated shape; the distance to its surface. */
  depth: number;
  /** Outward surface normal at the nearest point. Only meaningful when depth > 0. */
  nx: number;
  ny: number;
}

/** Signed penetration of a point into a rect inflated per-axis (an AABB). */
function boxOverlap(p: Vec2, r: Rect, pad: Vec2): Overlap {
  const dLeft = p.x - (r.x - pad.x);
  const dRight = r.x + r.width + pad.x - p.x;
  const dTop = p.y - (r.y - pad.y);
  const dBottom = r.y + r.height + pad.y - p.y;
  const depth = Math.min(dLeft, dRight, dTop, dBottom);
  // The normal still matters at depth exactly 0 — that is where a resting body sits, and
  // whether it is *entering* through that face is the whole question.
  if (depth < 0) return { depth, nx: 0, ny: 0 };
  if (depth === dTop) return { depth, nx: 0, ny: -1 };
  if (depth === dBottom) return { depth, nx: 0, ny: 1 };
  if (depth === dLeft) return { depth, nx: -1, ny: 0 };
  return { depth, nx: 1, ny: 0 };
}

/** Signed penetration of a point into a rect inflated uniformly (a rounded rect). */
function roundedOverlap(p: Vec2, r: Rect, pad: number): Overlap {
  const x0 = r.x;
  const x1 = r.x + r.width;
  const y0 = r.y;
  const y1 = r.y + r.height;
  const nearestX = Math.max(x0, Math.min(p.x, x1));
  const nearestY = Math.max(y0, Math.min(p.y, y1));
  const dx = p.x - nearestX;
  const dy = p.y - nearestY;
  const d = Math.hypot(dx, dy);
  if (d > 0) return { depth: pad - d, nx: dx / d, ny: dy / d };

  // Inside the un-inflated rect: fall back to the nearest face.
  const face = boxOverlap(p, r, { x: 0, y: 0 });
  return { depth: pad + face.depth, nx: face.nx, ny: face.ny };
}

/** Slab method against an axis-aligned box. Returns the entry t in [0,1], or null. */
function sweepBox(
  a: Vec2,
  b: Vec2,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number
): number | null {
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
  return tMin;
}

/** Segment vs circle. Returns the earliest entry t in [0,1], or null. */
function sweepCircle(a: Vec2, b: Vec2, cx: number, cy: number, r: number): number | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const aa = dx * dx + dy * dy;
  if (aa === 0) return null;
  const fx = a.x - cx;
  const fy = a.y - cy;
  const bb = 2 * (fx * dx + fy * dy);
  const cc = fx * fx + fy * fy - r * r;
  const disc = bb * bb - 4 * aa * cc;
  if (disc < 0) return null;
  const root = Math.sqrt(disc);
  const t0 = (-bb - root) / (2 * aa);
  const t1 = (-bb + root) / (2 * aa);
  if (t0 >= 0 && t0 <= 1) return t0;
  if (t1 >= 0 && t1 <= 1) return t1;
  return null;
}

/**
 * Sweep against the exact Minkowski sum of a circle and a rect: two overlapping boxes
 * plus four corner circles.
 */
function sweepRounded(a: Vec2, b: Vec2, r: Rect, pad: number): number | null {
  const x0 = r.x;
  const x1 = r.x + r.width;
  const y0 = r.y;
  const y1 = r.y + r.height;
  let best: number | null = null;
  const consider = (t: number | null): void => {
    if (t !== null && (best === null || t < best)) best = t;
  };
  consider(sweepBox(a, b, x0 - pad, x1 + pad, y0, y1));
  consider(sweepBox(a, b, x0, x1, y0 - pad, y1 + pad));
  consider(sweepCircle(a, b, x0, y0, pad));
  consider(sweepCircle(a, b, x1, y0, pad));
  consider(sweepCircle(a, b, x0, y1, pad));
  consider(sweepCircle(a, b, x1, y1, pad));
  return best;
}

/**
 * How far along `dir` a circle of `radius` may be advanced from `origin` before it would
 * be meaningfully inside static terrain. Returns a distance in `[0, maxOffset]`.
 *
 * This exists so `Simulation.muzzle()` cannot spawn ordnance inside a wall. It shares
 * `sweepRounded` — and, critically, the same inflation `radius` — with the predictor, so
 * the aim line and the shot cannot disagree about whether a muzzle position is legal.
 *
 * It stops at the FIRST blockage rather than the furthest clear point. Those differ when a
 * thin slab lies between the two, and "furthest clear" would happily place the muzzle on
 * the far side of a wall — teleporting the shot through it.
 *
 * `allowance` applies ONLY to the start point. A pirate stood flush against a wall already
 * overlaps it, and refusing that outright blocked every direction he could throw in,
 * including straight up and directly away. A start-point graze is therefore forgiven when
 * the launch leaves the slab — and since `dist(·, rect)` is convex and the forgiven
 * direction *is* the launch direction, overlap can only get shallower along the offset, so
 * the muzzle's overlap never exceeds the start's. It does NOT widen the sweep: the surface
 * this stops at is exactly the surface the predictor tests against.
 */
export function clearOffsetAlong(
  origin: Vec2,
  dir: Vec2,
  maxOffset: number,
  radius: number,
  terrain: readonly Rect[],
  opts: { allowance?: number; skin?: number } = {}
): number {
  if (maxOffset <= 0) return 0;
  const allowance = opts.allowance ?? 0;
  const skin = opts.skin ?? MUZZLE_SKIN_PX;

  const end = { x: origin.x + dir.x * maxOffset, y: origin.y + dir.y * maxOffset };
  let limit = maxOffset;
  for (const r of terrain) {
    // Same resting-contact problem the predictor has (ADR 0005): `sweepRounded` reports
    // t = 0 for a start point inside the inflated slab whichever way it is heading.
    const at = roundedOverlap(origin, r, radius);
    if (at.depth >= 0) {
      // Moving further in is always blocked. The epsilon matters: a launch straight up is
      // `cos(-90deg)` = 6.1e-17 sideways, and a raw `< 0` test read that as moving into a
      // wall the pirate was merely standing beside — silently blocking every vertical
      // throw made from against a wall.
      const movingIn = dir.x * at.nx + dir.y * at.ny < -1e-9;
      if (movingIn) return 0;
      // ...and moving out is only forgiven for a GRAZE. A start point deeply inside a slab
      // is not a pirate brushing a wall, it is one standing in the rock.
      //
      // Advancing from here cannot make the overlap worse: `dist(., rect)` is convex, and
      // a direction whose dot with the outward normal at the nearest point is non-negative
      // never decreases that distance. So the muzzle's overlap is bounded by the start's,
      // which this line has just bounded by `allowance`.
      if (at.depth > allowance) return 0;
      continue;
    }
    const t = sweepRounded(origin, end, r, radius);
    if (t === null) continue;
    limit = Math.min(limit, t * maxOffset);
    if (limit <= 0) return 0;
  }
  // The skin is only paid when terrain actually shortened the reach. Applying it
  // unconditionally would move every muzzle in the game closer to the thrower and quietly
  // perturb every trajectory, for no benefit in the open.
  return limit >= maxOffset ? maxOffset : Math.max(0, limit - skin);
}

/**
 * Exact segment-vs-slab intersection, rather than sampling the segment at intervals: it
 * returns the true first contact point, and `t` lets the caller pick the NEAREST slab
 * when a single frame's motion crosses several.
 *
 * The subtle case is a segment that *starts* inside the inflated slab, which is exactly
 * what happens on frame zero for a pirate standing on a deck. Returning "no hit" there —
 * as this function used to — makes the slab invisible for as long as the path stays
 * inside it, so a shallow launch is predicted straight through solid rock and out over
 * the sea. See docs/decisions/0005-predictor-resting-contact.md.
 */
function segmentRectHit(
  a: Vec2,
  b: Vec2,
  r: Rect,
  pad: Vec2,
  rounded: boolean,
  tolerance: number
): { point: Vec2; t: number } | null {
  const overlap = rounded ? roundedOverlap(a, r, pad.x) : boxOverlap(a, r, pad);

  // `>= 0` and not `> 0`: a body asleep on a slab sits EXACTLY on the inflated boundary,
  // and a boundary point fed to the slab sweep below returns t = 0 — an impact at the
  // launch position, which would make every aim line in the game zero pixels long.
  if (overlap.depth >= 0) {
    // The path starts overlapping this slab. A body at rest sits on the boundary (plus
    // contact slop), so a hair of overlap is contact and must not read as an impact.
    // Anything deeper has genuinely entered the terrain; and any motion that pushes
    // *further in* through the resting face is the moment of impact.
    const movingIn = (b.x - a.x) * overlap.nx + (b.y - a.y) * overlap.ny < 0;
    if (overlap.depth <= tolerance && !movingIn) return null;
    // Report the contact on the surface, never buried inside it.
    return {
      t: 0,
      point: { x: a.x + overlap.nx * overlap.depth, y: a.y + overlap.ny * overlap.depth },
    };
  }

  const t = rounded
    ? sweepRounded(a, b, r, pad.x)
    : sweepBox(a, b, r.x - pad.x, r.x + r.width + pad.x, r.y - pad.y, r.y + r.height + pad.y);
  if (t === null) return null;

  // The sweep above is CONTINUOUS; Matter is not. `Engine.update` integrates positions and
  // only then tests for overlap, so it sees the world exclusively at frame BOUNDARIES. A
  // path that clips a slab's rounded corner between two frames and is clear again at both
  // ends is an impact to the sweep and a complete non-event to the solver.
  //
  // So a swept contact only counts if the body is still overlapping at the END of the
  // frame — which is exactly the state Matter would have to observe to react at all.
  // Measured on the shipped arena, cherryBomb thrown from (50.1, 454.9) at 132deg: the
  // predictor reported a frame-0 terrain impact 1.218px from the muzzle — a two-point,
  // blocked-looking aim line — while the real bomb flew on and detonated 43.3px away. That
  // was the worst predictor/solver divergence on the map, and the Stage 4 AI reads this
  // same preview, so it would have refused a shot that in fact works.
  //
  // Across the 4-spot/1deg parity sweep this takes the worst frame-0 divergence from
  // 45.06px to 18.21px and the number of cases beyond one frame of travel from 6 to 2.
  //
  // It cannot reintroduce tunnelling. `PHYSICS.maxSpeed` (18) caps one frame's displacement
  // below `PHYSICS.minTerrainThickness` (24), and every slab is inflated by the collider's
  // half-extent on BOTH sides before this test, so anything that genuinely enters a slab
  // still has its endpoint inside it. Only paths that enter and leave within a single frame
  // are dropped, and those are precisely the ones the solver ignores.
  //
  // `segmentRectHit` is only ever reached from `predictTrajectory` with one frame's motion
  // (`prev` -> `now`), which is what makes the endpoint the right thing to test.
  const atEnd = rounded ? roundedOverlap(b, r, pad.x) : boxOverlap(b, r, pad);
  if (atEnd.depth < 0) return null;

  return { t, point: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t } };
}

function segmentHitsTerrain(
  a: Vec2,
  b: Vec2,
  terrain: readonly Rect[],
  pad: Vec2,
  rounded: boolean,
  tolerance: number
): Vec2 | null {
  let best: { point: Vec2; t: number } | null = null;
  for (const r of terrain) {
    const hit = segmentRectHit(a, b, r, pad, rounded, tolerance);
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
  const rounded = (opts.shape ?? 'box') === 'circle';
  const tolerance = opts.contactTolerance ?? REST_TOLERANCE_PX;

  const points: Vec2[] = [{ x: start.x, y: start.y }];
  const stopAtImpact = opts.stopAtImpact ?? true;
  let impact: Vec2 | null = null;
  let impactKind: ImpactKind = 'none';
  let impactFrame = -1;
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

    if (impact === null) {
      const hit = segmentHitsTerrain(prev, now, opts.terrain, opts.halfExtents, rounded, tolerance);
      if (hit) {
        impact = hit;
        impactKind = 'terrain';
        impactFrame = f;
        if (stopAtImpact) {
          points.push(hit);
          return { points, impact, impactKind, impactFrame };
        }
      }
    }

    points.push(now);

    if (impact === null && opts.waterLine !== undefined && py >= opts.waterLine) {
      impact = now;
      impactKind = 'water';
      impactFrame = f;
      if (stopAtImpact) return { points, impact, impactKind, impactFrame };
    }
  }

  return { points, impact, impactKind, impactFrame };
}

// ------------------------------------------------------- the dynamic-body blind spot

/**
 * An axis-aligned solid on a flight path that the predictor itself cannot see.
 *
 * `Rect` is deliberately all this takes. `predictTrajectory` knows only static terrain —
 * predicting bounces off pirates, crates and barrels would mean stepping the real world,
 * which has side effects — so the bodies have to be supplied by a caller that already knows
 * where they are. In a turn-based game with the world at rest, that is exact rather than an
 * approximation.
 */
export interface PathBlock {
  /** Where the swept collider first touches the box, on the box's surface. */
  at: Vec2;
  /** Index into `Trajectory.points` of the segment the contact happened on. */
  frame: number;
  /** Index into the `boxes` array that was passed in. */
  boxIndex: number;
}

/**
 * THE FIRST SOLID BODY A PREDICTED PATH RUNS INTO — the shared correction for DF-22.
 *
 * DF-22 was recorded as *"the predictor over-reads a weak, nearly horizontal sling by more
 * than an order of magnitude ... it integrates a free body and models no sliding friction"*.
 * Measured across 1182 clean weak flat move slings on all three arenas, that mechanism does
 * not exist: delivered travel is 1.05x predicted at the median and never below 1.01x. A
 * pirate slung along an empty deck goes very slightly FURTHER than the aim line says.
 *
 * The real mechanism is this one. On Powder Run a 13.3px drag from x=300 predicts a landing
 * at x=344.4 and delivers x=315.5, because a barrel sits at x=330 and the predictor cannot
 * see it. The same drag from x=500, where the deck is clear: predicted 544.4, delivered
 * 547.5. See `tools/predictor-matrix.ts`.
 *
 * `AiBrain.evaluateThrow` has closed this gap for SHOTS since Stage 4 (`firstBodyHit`).
 * Nothing closed it for MOVES, and nothing closed it for the aim line the player is shown.
 * This is that arithmetic, in one place, so all three consumers share it.
 *
 * @param boxes  AABBs of the solid bodies, already in world space.
 * @param halfExtents  Half-extents of the moving collider; each box is inflated by them.
 * @param graceFrames  Segments before this index are ignored, for a body that starts inside
 *                     one of the boxes (a thrower holding his own ordnance, or a pirate
 *                     standing shoulder to shoulder with a mate).
 */
export function firstBlockingBox(
  traj: Trajectory,
  boxes: readonly Rect[],
  halfExtents: Vec2,
  graceFrames = 0
): PathBlock | null {
  const pts = traj.points;
  const start = pts[0];
  if (!start) return null;

  /**
   * Boxes the collider is ALREADY overlapping when the path begins are DISARMED until the
   * path leaves them.
   *
   * This is the resting-contact problem `segmentRectHit` solves for terrain (ADR 0005), and
   * getting it wrong here is worse, because bodies stand next to each other constantly. Two
   * pirates on the same deck 12px apart in x and 30px in y overlap once each box is
   * inflated by the mover's own half-extents — so a raw sweep reports a contact at t = 0 for
   * every launch that is not straight away from him, and the AI's move search loses every
   * candidate it has.
   *
   * Measured: `phase-4b-parity`, normal vs normal, turn 37 — team 0's two pirates stood at
   * (141,425) and (153,395), and with a naive start-overlap test the crew found NO legal
   * repositioning at all for forty turns while a 0.89 HP enemy sat 522px away.
   *
   * Disarmed rather than skipped outright: a pirate who arcs up over his mate and comes
   * down on him again really is blocked, and that contact still counts. A box arms itself
   * the first time the path is clear of it.
   */
  const armed: boolean[] = boxes.map(
    (r) => boxOverlap(start, r, halfExtents).depth < 0
  );

  for (let i = Math.max(1, graceFrames); i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    let best: (PathBlock & { t: number }) | null = null;
    for (let j = 0; j < boxes.length; j++) {
      const r = boxes[j]!;
      if (!armed[j]) {
        // Still inside it, or only just leaving. Arm it once the path is genuinely clear.
        if (boxOverlap(b, r, halfExtents).depth < 0) armed[j] = true;
        continue;
      }
      const t = sweepBox(
        a,
        b,
        r.x - halfExtents.x,
        r.x + r.width + halfExtents.x,
        r.y - halfExtents.y,
        r.y + r.height + halfExtents.y
      );
      if (t === null) continue;
      if (best === null || t < best.t) {
        best = {
          at: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t },
          frame: i,
          boxIndex: j,
          t,
        };
      }
    }
    if (best) return { at: best.at, frame: best.frame, boxIndex: best.boxIndex };
  }
  return null;
}

/**
 * Does the straight segment a->b pass through any of these boxes, inflated per axis?
 *
 * Deliberately a straight LINE and not a trajectory. It answers "can he see him from
 * there?", which is the question a human asks before choosing where to stand, and it is
 * cheap enough to run for every candidate landing in the AI's move grid. Lobbing over a
 * wall is legitimate, so callers must treat a blocked line as a penalty rather than as a
 * refusal.
 */
export function segmentBlocked(
  a: Vec2,
  b: Vec2,
  boxes: readonly Rect[],
  halfExtents: Vec2 = { x: 0, y: 0 }
): boolean {
  for (const r of boxes) {
    const t = sweepBox(
      a,
      b,
      r.x - halfExtents.x,
      r.x + r.width + halfExtents.x,
      r.y - halfExtents.y,
      r.y + r.height + halfExtents.y
    );
    if (t !== null) return true;
  }
  return false;
}

/**
 * The top surface of the highest slab directly beneath `x` at or below `fromY`, or null.
 *
 * Used to answer "and where does he end up, then?" once `firstBlockingBox` says a slung
 * pirate never reaches his predicted landing. He does not stop in mid-air against the
 * crate — he drops to the deck beside it, which is what the measurement shows: blocked at
 * the barrel's face on Powder Run, he comes to rest on the sand 6px short of it.
 */
export function surfaceBelow(
  terrain: readonly Rect[],
  x: number,
  fromY: number,
  halfWidth = 0
): number | null {
  let best: number | null = null;
  for (const t of terrain) {
    if (x < t.x - halfWidth || x > t.x + t.width + halfWidth) continue;
    if (t.y < fromY) continue;
    if (best === null || t.y < best) best = t.y;
  }
  return best;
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
