# 0004 — Weapon identity, measured

- **Status:** Accepted
- **Date:** 2026-09-02
- **Stage:** 2 and 3

## Context

The brief for Stage 2 was explicit about its own failure condition:

> **Weapons must feel meaningfully different from each other.** If dynamite just feels like
> a slightly bigger cherry bomb, that's a failure.

The five weapons in `docs/DESIGN.md` were chosen to cover five distinct *code paths*, not
five flavours of bomb. This records what each one's identity actually is, the numbers that
produce it, and how they were arrived at — because "it feels right" is not a thing a later
change can be checked against.

## Decision: identity is a rule, not a stat block

Each weapon is defined first by **how it resolves**, and only then by its numbers.

| Weapon | Input | Resolves | Damage model |
|---|---|---|---|
| Cherry bomb | slingshot | first contact | radial blast |
| Dynamite | slingshot | **when it stops moving** | radial blast, largest in the game |
| Boulder | slingshot | when it stops rolling | **displacement of the victim** |
| Crates | **click to place**, validated | immediately, ×3 | none — it is cover |
| Tidal wave | **no aiming at all** | sweeps across the map | fixed, hits everyone |

`WEAPONS` is a discriminated union on `kind` (`thrown` / `placed` / `global`) with a
`detonate` rule (`impact` / `rest` / `never`) on the thrown ones. That is deliberate: it is
impossible to add a sixth weapon that is "a bigger cherry bomb" without it being visibly a
`kind: 'thrown', detonate: 'impact'` clone in the table.

## Measurements

`npm run feel` drives the real `Simulation` on a featureless flat range. Every weapon is
thrown at full power at 30°, from the same pirate, at the same spot.

```
weapon        1st contact  finished   carry  bounces  settle  blast
Cherry Bomb           704       702      -1        0   0.98s    108
Dynamite              608       784     176        2   2.95s    168
Boulder               520       695     176        0   3.95s      -
```

**`carry` — how far past the aim line it keeps going — is the whole thing.** A cherry bomb
stops where you aimed (−1px). Dynamite bounces 176px onward over two bounces. The boulder
also travels 176px further, but by rolling, and it starts 184px shorter because it is
heavy enough to be thrown noticeably less far.

That single column is why the three do not feel alike: one is a precision instrument, one
is a bank shot, and one is a bowling ball.

### Getting there

The first pass was much worse and the bench is what showed it:

| | first attempt | shipped | why |
|---|---|---|---|
| Dynamite carry | 344px over 3.4s | 176px over 3.0s | 344px is not "bounces past cover", it is "lands somewhere". friction 0.22→0.42, frictionAir 0.006→0.010 |
| Boulder carry | 455px over 5.9s | 176px over 4.0s | a six-second turn for one stone. friction 0.26→0.44, frictionAir 0.0016→0.007 |
| Boulder shove | 21px, 1.9 damage | 275px, 20 damage | a pirate's friction is 0.85 on 0.9 terrain — he *grips*. impulse 9→12.5 with lift 0.12→0.22 to break that grip |
| Barrel chain | 1 of 4 at 80px spacing | 4 of 4 | barrel hp 10 was above the 8.4 damage a neighbouring barrel deals at that range. hp→6 |

### Boulder shove, against a pirate in the roll path

```
victim at   shoved   damage   drowned          on a ledge:
      560        0      0.0   no                 victim at 600  survived on 28 hp
      660        0      0.0   no                 victim at 640  DROWNED
      740      275     20.0   no                 victim at 670  DROWNED
      800       61     11.7   no
      860        6      0.0   no
```

A boulder that lands *on* you bowls you 275px for a capped 20 damage. One that has nearly
stopped does nothing. And near a drop it does not need damage at all — which is the point:
the maximum is deliberately below `UNIT.maxHp`, so **a boulder alone can never kill.** The
water does that part.

### Tidal wave

`crestHeightPx` 258 puts the crest at y=406 in the shipped arena:

```
  team  y      safe?
     0    425  caught
     0    285  SAFE (high ground)
     1    425  caught
     1    285  SAFE (high ground)
```

Both crews start with exactly one pirate on each side of that line, so a turn-one wave is a
clean one-for-one trade. Verified symmetric by casting it from each side in turn.

#### The wave was a self-punishing trap, and the cause was not what it looked like

Review found that although the numbers are symmetric (23 own / 24 enemy), the *outcome* was
not: the caster's own low pirate drowned while the enemy's survived on 4/28 — whichever
crew cast it. The suspicion was the knockback direction, which pushes along the front's
travel and therefore always starts on the caster's side.

Measured, on the shipped arena, both crews casting:

| props | push mode | cast by Red | cast by Blue |
|---|---|---|---|
| yes | `sweep` | own DEAD, foe 4 | own DEAD, foe 4 |
| yes | `outward` | own DEAD, foe 4 | own DEAD, foe 4 |
| no | `sweep` | own 5, **foe DEAD** | own 5, **foe DEAD** |
| no | `outward` | own DEAD, foe DEAD | own DEAD, foe DEAD |

The push direction changed nothing while the props were present, and removing the props
changed everything. **It was never the knockback.** The wave was applying `e.maxHp` to
every non-unit it washed over — obliterating both beaches' barrels and setting off two
chain reactions far larger than its designed 23/24. The asymmetry was pure arrival order:
the front reaches the caster's own crew *before* their barrels (their pirate is outboard of
them), but the enemy's barrels *before* their crew. So the caster's pirate was shoved
toward live gunpowder and the enemy's was not.

**Fix:** the wave now tumbles props instead of destroying them. It is water; soaking
gunpowder is a less silly reading than igniting it, and it keeps the weapon's outcome
governed by the numbers it was designed around. With that fixed:

```
TIDAL WAVE — push mode "sweep"  (SHIPPED)
  cast by team 0:  own 5hp   own 28hp   foe 4hp   foe 28hp   -> own losses 0, foe losses 0
  cast by team 1:  foe 4hp   foe 28hp   own 5hp   own 28hp   -> own losses 0, foe losses 0

TIDAL WAVE — push mode "outward"
  cast by team 0:  own DROWNED   own 28hp   foe 4hp   foe 28hp  -> own losses 1, foe losses 0
  cast by team 1:  foe 4hp   foe 28hp   own DROWNED   own 28hp  -> own losses 1, foe losses 0
```

Exactly the designed 23/24, no deaths, identical either way round.

**`pushMode` is kept as `sweep`.** `outward` — push away from the map's middle, which is
what a real wave does — was the intuitive candidate and is measurably *worse* here: the low
spawns sit only ~104px from their own island's outer edge, so it washes the caster's own
pirate off the map. Both modes are implemented in `wavePush`, unit-tested, and printed by
`npm run feel` on every run, so the choice stays checkable rather than remembered.

A wave that catches a pirate standing beside gunpowder is still lethal — the barrels are
simply pushed along with him rather than detonated by the water, and hitting them is a job
for a bomb.

## The safety assertion

`assertWeaponsAreSafe()` was extended rather than relaxed, and now also covers:

- shove impulses (`impulse * (1 + upwardBias)` against the speed clamp);
- global pushes (`hypot(pushX, pushY)`);
- **barrel blasts**, because exploding props go through the same `explode()` path as
  weapons and a barrel chain is precisely what motivated the clamp in ADR 0003;
- `fuseFrames > armFrames` for anything resolving at rest, so a weapon cannot be authored
  that never resolves and stalls the turn forever;
- placement burst sizes and ranges;
- **muzzle geometry** (below);
- `shove.maxDamage < UNIT.maxHp`, because "the boulder can never kill alone, the water
  does that part" is a stated design property rather than a happy accident of 20 vs 28;
- the DESIGN.md invariant that **dynamite has the largest blast radius in the game** — if
  tuning ever breaks that, dynamite has lost its identity and startup fails.

**It caught nothing during Stage 2.** That is the intended outcome: `MAX_KNOCKBACK_PEAK`
is exported so weapon tuning has a budget to design *against*, and every value here was
chosen inside it rather than discovered by tunnelling a pirate through the sea floor. The
tightest fit is the boulder, whose 24px diameter is exactly `PHYSICS.minTerrainThickness` —
it is the largest projectile this game can safely have, and the assertion is what says so.

## The muzzle could spawn ordnance inside a wall

Found in review, and the most serious defect in the stage.

`muzzle()` offset the launch origin by `SLING.muzzleOffsetPx` (26) along the launch
direction with no check that the point was clear of terrain. A pirate's half-width is 10,
so one stood against a wall throwing into it spawned the projectile up to
`26 - 10 + radius` = **28px inside static rock**, against the 12px half-thickness at which
Matter's separation axis flips. Fighting a ~15px/frame launch velocity while ejecting an
overlapping body, the solver frequently ejected it out the **far side** — the shot passed
through the wall.

The aim line simultaneously told the exact opposite story. The predictor correctly saw the
overlap and reported a terrain impact at frame 0: a two-point, zero-length "blocked here"
line. Reachable from the shipped spawn in one ordinary move, on the left buttress:

```
unit (346.2, 399.9), muzzle (372.2, 399.9)   -- inside {356, 396, 44, 78}
aim line: 2 points, terrain impact (372.2, 387.0)
actual:   detonation      (389.1, 387.1)      -- 17px away, inside solid rock
```

That is worse for the Stage 4 AI than for a human: it will read `previewSling().trajectory`,
score the shot as blocked into a wall, and then be handed a blast on the other side.

### Fix

Two parts, and a third that the first two exposed.

1. **`Simulation.muzzle()` clamps the offset back**, using `clearOffsetAlong` in
   `core/ballistics.ts` — which shares `sweepRounded` with the predictor, so the aim line
   and the shot cannot disagree about whether a muzzle position is legal. It stops at the
   *first* blockage rather than the furthest clear point; those differ when a thin slab
   lies between, and "furthest clear" would place the muzzle on the far side of a wall.

2. **A blocked direction is refused.** Clamping alone was not enough: pulled all the way
   back, the projectile spawned inside the *thrower*, where the resolver ejected it
   arbitrarily — a cherry bomb aimed into the buttress detonated 68px behind the pirate.
   So if the clamp cannot leave `SLING.minMuzzleClearancePx` (10px, the thrower's own
   half-width), `previewSling` reports `blocked` and `performThrow` refuses. Refusing costs
   no ammo and no turn, the aim line draws a red cross instead of an arc, and — the point —
   a shot the predictor calls blocked is now literally not takeable.

3. **Zero overlap was too strict.** Requiring a completely clear muzzle refused a boulder
   thrown *straight up* merely because a pillar 10px to the side grazed it by 1.8px.
   `SLING.muzzleOverlapAllowancePx` (2.5) tolerates a graze — harmless, and well inside the
   12px half-thickness where ejection starts — while still refusing real burial. It applies
   only to the **start point**; the sweep itself stops at the same surface the predictor
   tests against.

Measured over every face of every slab in the shipped arena, every launch angle, all three
thrown weapons: **7,383 allowed throws, worst muzzle overlap 1.900px**, and 1,977
directions correctly refused (21.1%). Flush against a wall, 19.1% of directions are
refused and a vertical lob is available for all three weapons. On open ground the offset is
still exactly 26 — the clamp's back-off is only paid when terrain actually shortens the
reach, so no ordinary trajectory moved.

### The clamp and the predictor have to measure against the same surface

The first version of this fix did not, and it produced a second, subtler defect that
review caught.

`clearOffsetAlong` swept with `pad = radius - allowance`, i.e. it stopped when the
projectile was already 2.5px inside the surface the *predictor* uses (`pad = radius`), and
`MUZZLE_SKIN_PX` (1.25) backed off only half of that. Meanwhile `segmentRectHit` forgives
only `REST_TOLERANCE_PX` = 0.75px. So every muzzle whose overlap landed in **(0.75, 5]**
was simultaneously **legal** (`blocked === false`, `performThrow` fires it) *and* reported
by the predictor as a terrain impact **at frame 0** — a two-point, zero-length aim line.

On the shipped arena that was **200 of 7,393 allowed throws (2.7%)**. Consequences:

- **Visually:** with `AIM.dotEveryFrames` = 4 and two points, no arc is drawn at all, and
  the impact marker plus the full blast circle are drawn *centred on the thrower*. The
  player is told the bomb goes off in his own hands.
- **For the Stage 4 AI:** it reads `previewSling().trajectory`, scores the shot as
  self-detonation, and never takes it — for a shot the game allows and that flies away.

The fix is to make the two agree: the sweep now inflates by `radius`, exactly as the
predictor does; and the one overlap the clamp still permits — a forgiven start-point graze
— is covered by handing `contactTolerance: SLING.muzzleOverlapAllowancePx` to
`predictTrajectory` for thrown weapons.

> **Correction (this stage).** The original text here also claimed `MUZZLE_SKIN_PX` "must
> exceed `REST_TOLERANCE_PX` (1.25 > 0.75) so a clamped muzzle is genuinely outside the
> predictor's contact tolerance", and closed with *"After it: 0 allowed throws report an
> impact at the muzzle."* **Both statements were wrong**, and are corrected below under
> *The "zero at the muzzle" figure was measured with a metric that cannot fire*.
>
> The skin is not a function of `REST_TOLERANCE_PX` at all. For a throw the predictor is
> handed `SLING.muzzleOverlapAllowancePx` (2.5), which 1.25 does **not** exceed — and that
> is fine, because a clamped muzzle sits *outside* the surface and no tolerance applies to
> it. What the skin actually buys is that the muzzle is never *on* the boundary, where
> `sweepRounded` returns `t = 0`.

A floating-point trap sat underneath. The graze test asks whether the launch moves
*further into* the slab via `dir · n < 0` — but a launch straight up is
`cos(-90°)` = 6.1e-17 sideways, so a raw sign test read it as moving into a wall the pirate
merely stood beside, and silently blocked every vertical throw made from against one. The
comparison is against `-1e-9`.

### The "zero at the muzzle" figure was measured with a metric that cannot fire

The claim above — *0 allowed throws report an impact at the muzzle* — was produced by
counting impacts satisfying `hypot(impact − origin) < 1e-6`. **That count is structurally
incapable of being non-zero**, for the fixed code and for the bug alike.

The pre-fix predictor reported these impacts at `origin + normal · depth`, where `depth` is
the start-point overlap and is bounded below by the contact tolerance it had just exceeded.
The distance is therefore never zero — it was in `(0.75, 2.5]` for all 200 cases. Run
against the buggy parent `521c9dd`, the metric reads **0 there too**: the assertion passed
on precisely the code it was written to catch. It was decoration, not a guard.

The magnitude is not the discriminating quantity either, and this is the part that is easy
to get wrong twice. The clamp parks a clamped muzzle exactly `MUZZLE_SKIN_PX` short of
contact, so **a clamped aim line is ~1.25px long by construction** and is perfectly honest —
the shot really does hit immediately. Measured minimum distance from muzzle to reported
impact:

| commit | min distance |
| --- | --- |
| `521c9dd` (buggy parent) | 1.1364px |
| `f735810` (shipped) | 1.2128px |

Indistinguishable. Asserting "at least `MUZZLE_SKIN_PX`" — the obvious repair — fails on
*both*, because it is measuring a distance that the clamp sets deliberately.

What separates them is **direction**, not magnitude. A genuine frame-0 impact is the point
where the flight enters terrain, so it lies *on the first frame's segment, ahead of the
muzzle*. A muzzle that starts buried instead reports the nearest point on the *surface*,
which is sideways — or behind the thrower, drawing the aim line and the blast circle
backwards down a shot that flies forwards.

`tests/muzzle.test.ts` now measures exactly that, and the separation is total:

| metric | `521c9dd` | shipped + endpoint gate |
| --- | --- | --- |
| worst distance off the flight path | **2.3557px** | **0.0000px** |
| smallest distance along the flight path | **−1.2573px** (behind) | **+1.2128px** (ahead) |
| frame-0 impacts reported off-path | **85 of 200** | **0 of 187** |

Both assertions were run against `521c9dd` and **confirmed to fail there** before being
shipped. (The only change needed to run them was adding `export` to two constants; no
behaviour was touched.)

> **And then the guard itself nearly went vacuous again.** The first version counted its
> "did we measure anything?" total *before* filtering to terrain impacts. Review caught it.
> Under a degenerate condition — frame-0 impacts that are all water rather than terrain —
> the counter reads 187 while `worstOffPath` stays at its `0` seed and `minAlongPath` stays
> at `Infinity`, so `> 50`, `< 1e-4` and `> 0` **all pass having compared nothing**.
> Measured by inverting the terrain filter:
>
> | | before the fix | after |
> | --- | --- | --- |
> | vacuity counter | `187` — passes | `0` — fails |
> | `worstOffPath < 1e-4` | `0` — passes | — |
> | `minAlongPath > 0` | `Infinity` — passes | `isFinite` — fails |
>
> The counter now increments only after the same terrain filter the metrics use, and
> `minAlongPath` must be finite. A seed value that satisfies the assertion is the same
> failure mode as the `1e-6` metric, one level up.

### The sweep is continuous; the solver is not

A second defect survived the surface fix, and it is the reason a "blocked-looking" frame-0
aim line was still reachable.

`sweepRounded` is a *continuous* test: it finds contact anywhere along a frame's motion,
including a corner clipped *between* two frame boundaries. `Engine.update` integrates
positions and only then tests for overlap, so it sees the world **exclusively at frame
boundaries**. A path that clips a slab corner mid-frame and is clear again at both ends is
an impact to the predictor and a complete non-event to the solver.

Traced on the shipped arena — cherryBomb from (50.1, 454.9) at 132°, beside the sand
island's inside-left face: predicted a frame-0 terrain impact **1.218px from the muzzle**,
while the real bomb flew on and detonated **43.3px away**. That was the worst
predictor/solver divergence on the map, and the Stage 4 AI reads this same preview — it
would refuse a shot that in fact works.

The fix: a swept contact counts only if the body is **still overlapping at the frame
endpoint**, which is the state Matter would have to observe to react at all. It cannot
reintroduce tunnelling — `PHYSICS.maxSpeed` (18) caps one frame's displacement below
`PHYSICS.minTerrainThickness` (24), and slabs are inflated by the collider half-extent on
both sides first, so anything that genuinely enters a slab still ends the frame inside it.
Only enter-and-leave-within-one-frame paths are dropped, which are exactly the ones the
solver ignores. `segmentRectHit` is reached from one call site only, always with a single
frame's motion, which is what makes the endpoint the right thing to test.

Measured over the 4-spot / 1° parity sweep (cherryBomb, every frame-0 prediction fired into
the real solver):

| commit | cases beyond one frame | worst divergence |
| --- | --- | --- |
| `521c9dd` (buggy parent) | 18 of 402 | 47.16px |
| `f735810` (shipped) | 6 of 376 | 45.06px |
| with the endpoint gate | 2 of 372 | **18.21px** |

### The parity tolerance was one frame; it is honestly two

The old bound was `PHYSICS.maxSpeed`, justified as "detonation resolves the frame after the
predicted impact". That accounts for only one of the two gaps. Traced frame by frame,
cherryBomb at (1029.9, 454.9), 92°:

```
muzzle    (1030.81, 428.92)   v = (0.43, -12.36)
predicted (1031.00, 423.53)   <- swept circle first touches, MID-step
frame 1   (1031.24, 416.93)   <- where Matter first SEES the overlap, at the step end
frame 2   (1031.49, 405.32)   <- queued collision drains; it detonates
```

The honest ceiling is the remainder of the contact frame **plus** one whole frame — two
clamped steps, 36px. The one-frame claim held only because the old sampling (2 spots per
slab, 12° steps, `expect(checked).toBeGreaterThan(5)`) never landed on a case where both
gaps stacked. Sharing the 4-spot generator and stepping 2° takes it from 28 cases checked
to 188, and the worst observed divergence from 4.1px to 18.2px — with the code held fixed.

That sweep is **cherryBomb only**, deliberately. Dynamite rests before it detonates
(`detonate: 'rest'`) and a boulder never detonates (`detonate: 'never'`), so "where did it
go off" is not comparable to "where did the aim line say it would first touch" for either.
A 195.8px dynamite "divergence" is the fuse working as designed.

**A note on the assertion review asked for.** The proposal was
*"for every allowed throw, `impactFrame !== 0`"*. That is too strong, and shipping it would
have been wrong: a wall genuinely 3px ahead **is** hit on the first frame, and the solver
agrees exactly — 187 such cases remain on the shipped arena, and firing them for real
reproduces the predicted point every time. What is actually pathological is an impact
reported **off the flight path** — sideways or behind the muzzle — because that is the case
where the predictor claims a detonation the solver does not perform. `tests/muzzle.test.ts`
asserts that, and separately fires every surviving frame-0 prediction into the real solver
to confirm it.

### A note on the assertion

Review proposed asserting
`SLING.muzzleOffsetPx - UNIT.width/2 + maxRadius <= PHYSICS.minTerrainThickness/2`,
observing correctly that the shipped numbers give `26 - 10 + 12 = 28` against `12` and
that it **fails today**.

That inequality is the right diagnosis of the *unclamped* geometry, and it is why this bug
existed. It is not shipped as written, because the only way to satisfy it by tuning is
`muzzleOffsetPx <= 10` — which puts the muzzle inside the pirate on every throw and makes
the game worse. The hazard is removed structurally instead, so what is asserted is the
residual that remains reachable *given* the clamp:

- `muzzleOverlapAllowancePx <= minTerrainThickness / 2` — the one overlap the clamp
  permits (a forgiven start-point graze) can never reach ejection depth. It is also the
  `contactTolerance` handed to the predictor, so both sides agree by construction;
- `minMuzzleClearancePx + maxRadius - min(UNIT.width, UNIT.height)/2 <= minTerrainThickness/2`
  — even with the clamp bypassed entirely, a muzzle at the refusal floor cannot reach past
  the half-thickness. Shipped: `10 + 12 - 10 = 12 <= 12`.
- `minMuzzleClearancePx < muzzleOffsetPx` — or every throw is either blocked or unclamped.

`MUZZLE_SKIN_PX` cannot be pinned in the tuning module (it would import ballistics, which
imports tuning), so it is pinned by a test instead. That test now asserts what the skin
actually does — a clamped muzzle sits exactly `MUZZLE_SKIN_PX` short of contact — rather
than the earlier `MUZZLE_SKIN_PX > REST_TOLERANCE_PX`, which was a true comparison between
two constants that pinned nothing about the case it named.

`tests/muzzle.test.ts` pins the behaviour itself, which is the part that actually matters:
the reported case, the arena-wide sweep, frame-0 impacts required to lie ahead of the muzzle
and on the flight path, predictor/solver agreement for every surviving frame-0 prediction,
and allowed throws fired from beside a minimum-thickness wall.

## Two bugs the measurement found

Both were latent before this stage and neither had a test:

1. **`isWorldSettled()` let the turn hand over while ordnance was still live.** A weapon's
   own `restFrames` is allowed to differ from `TURN.settleFrames`, and the boulder's 30
   exceeds the world's 24 — so the turn ended before its shove ledger was ever paid out,
   the victim took no damage, and the stone stayed in the world for the rest of the match
   blocking shots and absorbing explosions. Live projectiles now block settlement outright.

2. **`forceSettle()` abandoned live projectiles on timeout**, with the same consequences
   plus permanently unresolved damage. It now resolves ordnance, drains queued chain
   blasts and finishes any wave in flight *before* freezing anything.

## Consequences

- A boulder turn is the longest in the game at ~4s. That is the cost of a weapon whose
  entire point is that it keeps going, and it is why `frictionAir` was raised twice.
- Barrels at hp 6 are extremely fragile. Intentionally: the interesting thing a barrel does
  is go off, and a chain that does not chain is just scenery.
- Crate placement is range-limited (300px) where the original allowed anywhere valid. That
  is a deliberate divergence: unlimited range makes crates a way to wall the enemy in from
  across the map rather than a local, tactical decision.
