# 0007 — What the AI can see, and what it only thinks it can see

- **Status:** Accepted
- **Date:** 2026-09-02
- **Extends:** [0005-predictor-resting-contact.md](0005-predictor-resting-contact.md)
- **Trigger:** Stage 4, the computer opponent

## Context

The Stage 4 AI needs a world model. There were three options and only one of them is safe.

1. **Step the real Matter world forward and undo it.** Rejected up front by DESIGN.md, and
   correctly: `Engine.update` mutates sleeping flags, contact caches and velocities of every
   body, and snapshot/restore of Matter's internal state is not a supported operation. An AI
   that did this would leave the *player's* world subtly different after every turn.
2. **Write a second, AI-only predictor.** This is the option that looks cheapest and is
   worst. The project has already produced seven instruments that measured something other
   than the game; a private predictor is an eighth by construction, because nothing would
   ever force it to agree with `src/core/ballistics.ts`.
3. **Use `Simulation.previewSling()` — the aim line the player is already looking at.**

We took option 3. The AI's world model, the aim line and the shot are the same arithmetic,
so a shot the preview calls `blocked` is one the AI never scores, never refines and never
fires.

That decision is free for one of the five weapons and expensive for two others, and this
document is about the expensive ones.

## What the preview can and cannot see

`previewSling()` reproduces Matter's integration step for step against **static terrain
only**, and stops at the first contact. Three consequences:

| | Consequence | How the AI handles it |
|---|---|---|
| A | Dynamic bodies — pirates, crates, barrels — are invisible to it | `firstBodyHit` walks the returned trajectory against their AABBs |
| B | Nothing after the first contact is predicted | Per-weapon models, below |
| C | `blocked` is authoritative | Blocked candidates are never scored |

**A is not a second predictor.** The game is turn-based and the world is at rest while the
AI thinks, so every body's position is known exactly. Walking a trajectory that the real
predictor produced, against positions the simulation reports, adds no physics. Without it
a cherry bomb thrown straight at an enemy scores as "flew past him and landed on the sand
90px further on", which is the difference between an AI that shoots at people and one that
shoots at scenery.

## B — the two weapons whose damage happens after the first contact

### Dynamite detonates at REST

Measured on the shipped arena, 445 throws, first-impact point against the actual detonation
point reported by the `settle` event:

| Population | p50 | p90 | max |
|---|---|---|---|
| all throws | 42px | 114px | 325px |
| first contact on a slab's **top face** | 29px | 70px | 206px |
| first contact on a wall or an underside | 95px | 125px | 325px |

Against a blast radius of 168px, "all throws" is not a detonation point at all. Even the
top-face population is poor.

A first attempt gated on *top face plus 90px of run-off ahead* and declared a 70px safety
budget. That number came from sampling a single spawn position. Re-measured from all four
spawn positions over the AI's own search grid, the same gate gave **p50 21.9px, p90
138.6px** — so the declared budget was a lie, and `tests/ai.test.ts` caught it by failing.

The shipped gate has three legs, and needs all three:

- the first contact is a slab's **top face**;
- there is clear slab **on both sides** of the impact (150px ahead, 40px behind);
- the stick is **arriving slowly** (≤ 9 px/frame).

Over the 68 shots that gate admits, measured by firing them for real: **p50 34.1px,
p90 52.3px, max 55.4px**. Dropping the speed leg alone puts p90 back to 138.6px.

The residual is then priced **asymmetrically**:

```
enemy damage  computed as if the stick drifted expectedDriftPx (36) FURTHER AWAY
own   damage  computed as if the stick drifted safetyDriftPx  (60) CLOSER
```

Under-crediting an enemy wastes a turn. Over-crediting an ally kills a pirate. The two
errors do not deserve the same treatment.

`tests/ai.test.ts` re-derives this distribution on every run and fails if the shipped
constants stop describing it — so a retune of dynamite's restitution cannot silently
invalidate the AI's opinion of it.

### The boulder rolls

Measured over 338 throws:

| | value |
|---|---|
| rolls in the direction of its horizontal velocity | 86% |
| roll distance after a top-face landing | p50 36px, p90 122px |
| throws that ended with the boulder itself in the sea | 23% |

So the AI models a **corridor**: from the landing point, forward along the surface, for the
measured p90 reach. Credit for anything in the corridor decays linearly to zero across it,
and anyone the corridor pushes off the end of the terrain is scored as dead — which is the
weapon. That last part is why it reads as the most intelligent thing the AI does: it is not
aiming at a pirate, it is aiming at the drop behind him.

This model is a heuristic and is documented as one. It is not pinned to a percentile the way
dynamite is, because its errors are not dangerous in the same way: over-crediting a boulder
wastes a stone, it does not drown one of its own crew.

## Scoring

```
net = foeDamage*1.0 - selfDamage*2.4 - aimDistance*0.14  (+ kills, + graze credit)
```

from DESIGN.md's reference implementation. Two deliberate departures:

- **`aimDistance` is measured to the nearest enemy, not to one nominated target.** The
  arena is 1440px wide and holds two enemies; anchoring the gradient to a single nominated
  target makes every shot at the *other* one look terrible. Damage still dominates wherever
  damage is possible, because damage is only possible at short range, where this term is
  small.
- **A robustness pass.** Every shortlisted candidate is re-scored at the four corners of the
  error box the difficulty is about to add to it, and its score becomes the average. This
  was not in the plan; it was added because of a measured pathology. With a knife-edge shot
  available — 0.1 predicted damage onto a pirate with 0.1 HP left, which scores as a KILL
  and therefore enormously — Normal picked it four turns running and missed every time,
  because its own 0.05 rad hand tremor was larger than the margin the shot depended on. The
  offsets are fixed rather than sampled, so the pass costs no randomness and the search
  gives the same answer sliced across frames as it does in one go.

## Two things the AI is structurally forbidden from doing

**Bypassing the rules.** Every action goes through `performMove` / `performThrow` /
`placeCrate` / `performTidalWave` / `endTurnEarly`, and unit selection through
`TurnController.selectUnit` — the same call `[tab]` makes. There is no privileged path, and
`tests/ai.test.ts` asserts that a benched match produces zero refused actions.

That assertion is not decorative. It failed for real: `easy vs normal`, seed
`bench-easy-normal-2`, turn 18 produced

```
REFUSED throw: Cherry Bomb cannot be thrown that way: there is no room
between the pirate and the terrain to release it
```

A decision is made, the aim line is then shown for 620ms, and the world keeps stepping.
"Settled" only means every body has been slower than 0.14 px/frame for 24 frames, so a
pirate who has just landed against a wall creeps several pixels while being aimed, and a
direction that had clearance when it was chosen can lose it before release. `AiDriver`
therefore re-checks the preview at the moment of firing and thinks again rather than forcing
it.

**Hanging.** Every search is bounded twice: by its own grid, and by
`AI.search.maxPreviews` regardless of what the grid says. The driver caps attempts per turn
and forfeits rather than looping.

### The eighth instrument that measured nothing

The first version of the "never attempts a refused action" guard was *play some matches and
assert no refusals*. It was decoration, and it was caught the only way this kind of thing
ever is — by deleting the code it was supposed to be protecting and watching it pass anyway.
Later tuning had moved those matches off the turn where the creep happened, so the assertion
was true for a reason that had nothing to do with the fix.

It is now a **constructed** test: it waits for a real telegraphed throw, asserts the shot is
legal, shoves the pirate against a pillar so that it is not, and requires the AI to notice at
the moment of firing. With the re-check removed it fails with the original message. The
match-level population check is kept alongside it, but as a supplement, not as the guard.

### The ninth, and the tenth hiding behind it

The CI check for "the player cannot act during the computer's turn" read `scene.armed` and
`scene.drag` **after** `mouse.up()`. Both are always false at that point: the pointerup
handler opens with `if (!this.drag?.active) return; const drag = this.drag; this.drag = null;`
and its success path sets `armed = false`. So the check could not distinguish a lock that
worked from one that did not, and it printed PASS with every `cpuTurn()` guard deleted.

Sampling **mid-drag** is the fix — with the lock, `scene.drag` is never created; without it,
it is `{ active: true }` — and the discriminator the old code had already computed and thrown
away, `blueCanMove`, is now part of the verdict rather than only the log line.

Proving *that* exposed a second, larger problem in the same probe, and this one no choice of
field would have fixed. The probe clicks on the computer's active pirate. Handover has just
moved the turn to the far side of a 1440px arena, and the camera lerps at `CAMERA.lerp` per
frame — so for the first second the pirate is off the right-hand edge of the 960px viewport.
The computed click landed at **x = 1620 on a 1200px canvas**: outside it. The press never
reached Phaser at all, so *the drag path was never exercised in the first place*, with or
without the lock. It now waits for the pirate to come on screen and fails loudly if he never
does.

Measured both ways, after both fixes:

```
guards in place  -> {"dragCreated":false,"blueCanMove":true}   PASS
guards removed   -> {"dragCreated":true, "blueCanMove":false}  FAIL
```

The second line is the player stealing the computer's move, which is exactly the defect the
check is for.

## Two things the AI can do to itself

**Drowning during its own move.** `scoreLanding` penalises landing near a slab edge, but the
penalty is capped at `AI.move.edgePenalty` (26) while closing 400px of distance is worth 36
on the approach term alone — so the lip of a stepping stone out-scored safe ground. Seen in
the browser: `verify:ai`, Normal, turn 10, the computer's own repositioning drowned its last
pirate and ended the match. Footing is now a **hard filter**, `AI.move.minFootingPx`, applied
both to the search and to the shake that follows it. Applying it to only one of the two is
not enough: the search picked safe ground and Easy's 0.13 rad tremor then moved the landing
back onto the lip, which is how the test found the second half of the bug.

**Blowing up its own crew while fluffing.** Easy is meant to miss — the original's AI
"tosses a cherry bomb right into the ocean" — but a 0.455 rad fluff was dropping bombs on its
own pirates in three of four benched games. The perturbed drag is now scored, and reverted if
it would kill one of its own. Missing is the charm; conceding the match is not.

**Crediting the same victim twice with a boulder.** A unit struck in flight is credited for
the shove, and the corridor walk then starts from the body-hit point — but the victim's
centre sits ~22px beyond that entry point on his own inflated AABB, inside `probeStepPx` and
well inside the corridor's height, so he was caught by the walk as well. `credit()` adds a
kill per call. Swept finely on a flat board with one enemy in reach: **54 shots credited
29.2 damage to a 28 HP pirate**, and across eight boards 329 did. The walk's exclusion list
is now seeded with the mid-air victim, and kept separate from the list it pays out, since the
seeded entry must be excluded from both. `impactVelocity` was also wrong here — it is taken
from the end of the whole trajectory, which is the terrain impact somewhere past the body
hit, so both the roll direction and the `minRollSpeed` gate were using the wrong velocity;
`velocityAtFrame` is used when there is a body hit.

## Pacing, and why the search is sliced

The whole search on Hard is a few thousand trajectory evaluations. Run in one frame it
measured **883ms** — a browser that stops for most of a second reads as a game that has
crashed, which is the exact impression the 1.2-1.9s "thinking" pause exists to avoid.

`AiTurnPlanner` is therefore resumable: `step(budget)` does at most `budget` evaluations and
returns whether it is finished, and the scene feeds it `AI.search.previewsPerTick` per
frame. Worst single decision is now **under 30ms**, and the thinking pause is real work
rather than a sleep. The headless bench and the tests pass `Infinity` and get the identical
answer in one call — pinned by a test that runs the same search both ways and compares.

## Difficulty

Three layers, as DESIGN.md calls for, plus two the arena forced on us:

| | Easy | Normal | Hard |
|---|---|---|---|
| angle error (rad) | 0.13 | 0.05 | 0.011 |
| power error | 0.13 | 0.028 | 0.012 |
| elevation step | 10° | 6° | 4° |
| power samples | 8 | 12 | 18 |
| refine passes | **0** | 1 | 3 |
| deliberate fluff | 30% | 7% | 0% |
| picks which pirate acts | no | yes | yes |
| weapons | cherry bomb | + dynamite, boulder, crates | + tidal wave |

`assertAiIsSane()` enforces that each level is strictly better than the one below on every
axis, because it is very easy to retune one and quietly leave Hard aiming worse than Normal.

Two findings worth recording:

- **Easy must be allowed to move.** The crews start ~1040px apart and a full-power cherry
  bomb only just carries that far in still air. A static Easy measured **0.3 damage per
  turn** — that is not an easy opponent, it is no opponent, and matches ran to the 80-turn
  cap with no winner.
- **Fluffing is allowed to miss; it is not allowed to be suicide.** With a 0.455 rad fluff
  the AI dropped bombs on its own crew in three of four benched games. The noise is now
  re-checked against the preview and reverted if it would kill one of its own. Missing is
  the charm the original had; conceding the match is not.

## What it actually plays like

`npm run ai:bench` plays whole matches at every pairing. Over 12 matches per pairing, played
from both sides of the board (24 matches per matchup):

| matchup | wins for the stronger side |
|---|---|
| Hard vs Easy | **23 / 24** |
| Normal vs Easy | **22 / 24** |
| Hard vs Normal | 14 / 24 |

Hard against Normal is the narrowest gap, and that is mostly the board rather than the AI. A
good turn removes ~20 of a crew's 56 HP, so whoever shoots first is a long way ahead: the
mirror matchups (`hard vs hard`, `normal vs normal`) come out 6–6, i.e. exactly even, which
is the sanity check that says these numbers are measuring skill and not seed.

> These were re-measured twice: once after the weapon-ladder fix below, and again after the
> blast-model fixes. The first set was taken while Easy and Normal could still cast the tidal
> wave, so "Easy is beatable" had never actually been measured against the Easy that was
> designed.

The gradient a *person* feels is clearer, because a human opponent is a fixed quantity.
`npm run verify:ai` plays the shipped artifact against all three with the same scripted
player. Those are single matches with a lot of variance, so read them as anecdotes and the
table above as the measurement.

## The weapon ladder, and the axis nothing was watching

`DifficultyTuning.weapons` is what makes "Easy: cherry bomb only" true. It was consulted by
`usableWeapons()` — and *only* by `usableWeapons()`, which the planner then filters down to
`kind === 'thrown'`. The two weapons that are not thrown never saw it: `evaluateWave` and
`evaluateCrates` gated on `sim.canUseWeapon(...)` alone.

That is a *simulation* check — turn rules, burst lock, ammunition — and every team starts
with `tidalWave: 1` and `crates: 6`, so it says yes at every difficulty. Measured on the
`wave-yes` board before the fix:

```
easy    -> wave (tidal wave: 2 enemy drowned on the low ground, 0 of ours)
normal  -> wave (tidal wave: 2 enemy drowned on the low ground, 0 of ours)
hard    -> wave (tidal wave: 2 enemy drowned on the low ground, 0 of ours)
```

Worse than an ordinary scoring slip. The wave is **not aimed**, so no amount of hand tremor
degrades it, and `AI.wave.minEnemyDeaths` means it only ever fires as an outright multi-kill.
It was the one weapon on which Easy played at *exactly* Hard's strength.

Both now go through `mayUse()`, which requires the difficulty's arsenal **and** the
simulation's permission, and `assertAiIsSane` gained a subset check: level *n*'s weapons must
contain level *n−1*'s, so the arsenal is a ladder that fails at startup if it stops being one.

## Consequences

- The AI is only as good as `previewSling`. That is the point: improving the predictor
  improves the aim line and the AI together, and neither can drift from the other.
- Dynamite is used rarely, and only from positions where it is genuinely sound. That is the
  honest consequence of a weapon whose detonation point cannot be predicted, and it is
  preferable to an AI that thinks it knows where the stick lands.
- Bounces off *dynamic* bodies remain unmodelled. A cherry bomb that would ricochet off a
  crate is scored as detonating on the crate — which is what actually happens, because it
  detonates on impact — but dynamite bouncing off a crate is scored as unusable rather than
  guessed at.
