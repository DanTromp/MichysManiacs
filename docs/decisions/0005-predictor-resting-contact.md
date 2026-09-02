# 0005 — The predictor models resting contact, and circles have round corners

- **Status:** Accepted
- **Date:** 2026-09-02
- **Amends:** [0001-physics-engine.md](0001-physics-engine.md)
- **Trigger:** verification pass on the merged Stage 0 + Stage 1 tree, findings A and B

## Context

Two defects were found in `main` that neither contributing change caused on its own. They
only appeared where the two interacted, which is why review of each change in isolation
missed them.

### B — the aim line was drawn through solid rock

`segmentRectHit` opened with:

```ts
if (pointInInflatedRect(a, r, pad)) return null;
```

A slab was invisible to any segment whose **start point** lay inside its inflated box.
That was correct-looking in isolation: at launch, a pirate's centre is inside the inflated
box of the slab he is standing on, and without some exemption every aim line in the game
would report an impact at his own feet and be zero pixels long.

Separately, an earlier fix raised the unit's vertical pad from `min(w, h) / 2 = 10` to
`UNIT.height / 2 = 15`, so the landing marker would stop being drawn 5px inside the
ground.

Together they are a bug. A resting unit's centre sits at `slabTop − 15 + slop` — exactly
on the inflated top edge. For any launch whose first-frame net `vy` is downward (which
`SLING.move`'s angle clamp makes reachable: an upward drag folds to −2° or −178°, and
gravity outweighs the resulting vertical component), the path never leaves that box, so
the ground the pirate is standing on is **never tested for the whole prediction**.

Sweeping all 1620 legal move drags from the opening unit at `(144.12, 425.05)` on slab
`{74, 440, 292, 34}`:

| Vertical pad | Aim lines penetrating solid terrain | Worst depth |
|---|---|---|
| 15 (shipped) | **388 / 1620** | 15.0 px |
| 10 (before the marker fix) | 0 / 1620 | — |

Consequences the player saw:

```
drag(40,-18)  predicted 68.3,455.0   actual 139.3,425.1   err 77.1
drag(60,-24)  predicted 48.9,455.0   actual 138.9,425.1   err 94.9
```

— a landing marker 30px below the deck the pirate is standing on, and in the worst coarse
case a predicted **water impact at x = −345.5**, off the left edge of the map, for a drag
that actually moved him 62px. It triggered on drags as short as 11px, which is the single
most common gesture in the game.

Every existing predictor test started its path in mid-air, so nothing exercised it.

### A — surface-distance falloff was inert for every box body

`Bodies.rectangle` sets `circleRadius` to **`0`**, not `undefined`. So

```ts
const circleRadius = body.circleRadius ?? (kind === 'barrel' ? MATERIALS.barrel.radius : undefined);
if (circleRadius !== undefined) { /* circle branch */ }
```

never fell through. Units and crates took the circle branch with radius 0, which collapses
to plain centre-distance falloff; the AABB nearest-point branch below it was unreachable.
Barrels, being genuine `Bodies.circle`, were the only bodies getting the intended model.

```
unit   d=40  dmg=5.3426   centre model=5.3426   surface model=6.6541
crate  d=40  dmg=5.3426   centre model=5.3426   surface model=7.6350
barrel d=40  dmg=7.7792   centre model=5.3426   surface model=7.7792
```

Roughly 18% under-damage at mid radius horizontally, and more vertically, where a pirate's
half-extent is 15 rather than 10.

## Decision

### Resting contact is a first-class case, not an exemption

`segmentRectHit` now computes the signed penetration depth of the start point and the
outward normal of the nearest face, and distinguishes three situations:

| Start point | Behaviour |
|---|---|
| Outside the inflated shape | Normal sweep. |
| On or barely inside it (`depth <= REST_TOLERANCE_PX`) and moving out or along the face | Resting contact — no impact. |
| Anything else | Impact at `t = 0`, reported **on the surface**, not where the point is buried. |

`REST_TOLERANCE_PX` is 0.75: comfortably above Matter's measured resting slop (~0.05px)
and far below anything a player could see.

The comparison is `depth >= 0`, not `> 0`. A body asleep on a slab sits *exactly* on the
boundary, and a boundary point handed to the slab sweep returns `t = 0` — an impact at the
launch position. The overlap helpers therefore also compute a face normal at depth exactly
zero, because "is it entering through that face" is the entire question there.

Reverting the pad to 10 was rejected: it reintroduces the 5px-buried landing marker, and
it only *hides* the invisible-slab bug rather than fixing it.

### Circles are swept against a rounded rectangle

The Minkowski sum of a box and a box is an AABB with square corners, so the existing
inflation is exact for the pirate. The Minkowski sum of a *circle* and a box is a
**rounded** rectangle, and treating its corners as square reports impacts for paths that
actually clear them — measured at 136.8px of error against the arena's centre pillar
(predicted stop at `(591.0, 367.2)`, actual flight to `(720.6, 411.1)`).

Ordnance is now swept against two overlapping boxes plus four corner circles, which is
exact. `TrajectoryOptions.shape` selects between the two; `previewSling` passes `'box'`
for the pirate and `'circle'` for every projectile.

### A swept contact must survive to the frame endpoint

The rounded sweep above is *continuous*. Matter is not: `Engine.update` integrates
positions and only then tests for overlap, so it sees the world exclusively at frame
**boundaries**. That mismatch is its own defect — a path that clips a corner mid-frame and
is clear again at both ends is an impact to the predictor and a non-event to the solver.

Worst case on the shipped arena, cherryBomb from (50.1, 454.9) at 132°: a frame-0 terrain
impact reported **1.218px from the muzzle** (a two-point, zero-arc aim line) for a bomb that
flew on and detonated **43.3px away**.

So `segmentRectHit` now requires the body to still overlap at the frame **endpoint** before
it will report a swept contact — the state Matter would have to observe to react. This
cannot reintroduce tunnelling: `PHYSICS.maxSpeed` (18) is below `PHYSICS.minTerrainThickness`
(24), and slabs are inflated by the collider half-extent on both sides first, so anything
that genuinely enters a slab ends the frame inside it. The assumption it rests on —
`segmentRectHit` is only ever handed one frame's motion — holds by construction: it has a
single call site, inside `predictTrajectory`'s integration loop.

Effect on the 4-spot / 1° frame-0 parity sweep: worst divergence **45.06px → 18.21px**,
cases beyond one frame of travel **6 → 2**. The move/sling aim line is unaffected on the
metric that matters — 0 trajectory points inside solid terrain, worst depth 0.000px, before
and after.

### Box bodies get the falloff model they were supposed to have

The circle branch is gated on `circleRadius > 0`. The unreachable barrel fallback is gone,
since a barrel is a real circle and never needed it.

## Testing

`tests/predictor-parity.test.ts` is new and covers the gap that let both defects through:

- **A resting-contact sweep.** Every legal move drag *from a pirate at rest on a slab*
  (1620 of them) and every legal throw for all three thrown weapons: 0 penetrations, worst
  depth ≤ 0.5px.
- **Real parity against live Matter**, which nothing had. The Stage 0 gate's
  *"lands where the ballistic predictor says it will — 0.00px"* compares the harness to its
  **own inline predictor** (`tools/stage0/harness.mjs`), not to `src/core/ballistics.ts`,
  and never protected this. Thrown ordnance now detonates, and flung pirates now land,
  within one frame of travel (18px, the speed clamp) of the predicted point.
  The parity arena is deliberately **prop-free**: the predictor knows only about static
  terrain by design, so a barrel in the flight path is a designed divergence, and
  measuring against it would pin the wrong thing.
- **Corner behaviour**, both directions: a diagonal graze that clears the rounded corner is
  not stopped, and a head-on approach to a flat face still stops exactly at `edge − r`.

> **Note on the one-frame tolerance.** These cases start in open air and reach terrain in
> mid-flight, where one frame is the correct bound. The *frame-0* sweep in
> `tests/muzzle.test.ts` is a different geometry and honestly needs **two** frames: the
> predictor reports the mid-step touch, Matter only sees the overlap at the step end, and
> the collision drains one frame later. See ADR 0004.

`tests/regressions.test.ts` gains a `#9` block asserting that units and crates take
*more* damage than the centre model predicts, that the offset equals their half-width
exactly, that barrels are unchanged, and that a blast above a pirate hurts more than one
the same distance to his side — which is only true if the per-axis AABB branch is live.

## Consequences

- A shallow drag whose first frame is already net downward now predicts a short hop
  stopping at the pirate's feet, rather than a flight into the ocean. That under-states the
  real distance (he does skid a little way), but it never lies about terrain, and the
  honest reading of such a drag is "this does almost nothing" — which is what the player
  needs to know.
- Ordnance thrown point-blank into a wall the thrower is touching now correctly predicts an
  immediate detonation instead of drawing a line through the wall.
- The predictor is now the thing the Stage 4 AI can be built on: its agreement with the
  solver is measured, in CI, on every push.
