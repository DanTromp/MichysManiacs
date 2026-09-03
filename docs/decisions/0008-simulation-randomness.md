# 0008 — The simulation's random stream is a dormant seam, not a defect

**Status:** Accepted
**Date:** 2026-09-03
**Session:** Milestone 2, Session 3 (recorded); activation planned for Session 5
**Supersedes:** nothing. Corrects overstated reproducibility claims in `README.md` and
`src/scenes/ArenaScene.ts`.
**Tracked as:** DF-17

## What was found

`Simulation` takes an `Rng` and stores it:

```ts
// src/game/simulation.ts:227
this.rng = opts.rng;
```

That assignment is the **only** reference to `this.rng` in the class. No simulation code
path draws from it. Grepping the whole of `src/game` for a consuming call returns six
sites, all of them in `ai.ts`, plus the presentation-side particle scatter in
`ArenaScene`.

So the `sim` fork exists, is correctly separated, is threaded through properly — and has
no observable effect on anything.

## Why that matters more than it first appears

It quietly invalidates a claim the project had been making. `README.md` said "a seed
reproduces a match exactly", and `ArenaScene` carried a comment saying "a match is
reproducible from the seed either way". Both are true only by accident: a hot-seat match
*is* reproducible, but because the core rules make no random decisions, not because the
seed did any work. Delete the seed entirely and hot-seat outcomes are unchanged.

The practical consequence was a near-miss in Session 3. The obvious way to prove `?seed=`
works is "same seed, same match" — and in hot seat that assertion **cannot fail**. It
would have passed with the seed hardcoded, with the seed ignored, or with the whole
`createRng` call deleted. It is precisely the shape of green-but-measuring-nothing
instrument the execution contract's standing verification rule exists to catch.

## Decision

**Keep the stream. Do not invent randomness to justify it.**

1. **Core combat stays input-deterministic.** No random spread, no critical hits, no
   physics jitter, no scatter on damage, no arbitrary draws added to make the seed look
   busy. Determinism here is a feature: it is what makes the headless suite, the feel
   bench and the AI bench trustworthy, and what makes a reported bug reproducible from a
   turn log.

2. **Say accurately what a seed reproduces.** Today:

   | Layer | Consumes seeded randomness? | Reproduced by `?seed=` |
   | --- | --- | --- |
   | Core simulation — rules, damage, trajectories, settling | **No** | Deterministic from player inputs regardless of seed |
   | AI — aim error, power error, fluff chance, think pacing | **Yes** (`src/game/ai.ts`, 6 sites) | Yes |
   | Presentation — particle scatter, debris drift | **Yes** (`ArenaScene`, via the root stream) | Yes |
   | Treasure — spawn placement and contents | Not built yet | Planned, Session 5 |

3. **The `sim` stream is reserved,** and its first real consumer is the planned Session 5
   treasure mechanic: spawn placement and reward selection are genuinely random gameplay
   decisions owned by the simulation rather than by presentation. The roadmap already
   requires treasure randomness to use its own seeded stream, so the seam is the right
   shape for it.

4. **All future randomness continues through named injected streams.** `rng.fork(label)`
   derives from the parent's state without advancing it, so adding a consumer never
   shifts an existing stream's sequence. No `Math.random()` in gameplay code, ever.

5. **Until then, guard the wiring, not the outcome.** Session 3's browser check compares
   the fork *states* the scene actually built across reloads of the real artifact:
   identical for the same `?seed=`, different for a different one, varying with no seed.
   That is falsifiable today — shown failing with the seed hardcoded — where an outcome
   comparison would not be.

## Status of DF-17

**Accepted dormant seam**, deferred to **Session 5**, with treasure spawning as the
activation point. It is not a bug to fix and not a stream to delete.

The one thing that must not happen is a future session citing "same seed reproduces the
same hot-seat match" as evidence that seeding works. It does not test seeding. When
Session 5 lands the first simulation-owned random mechanic, that assertion becomes
meaningful and should be added then — against treasure, with the seed shown to change the
outcome.

## Alternatives rejected

- **Delete the `sim` fork.** Cheapest today, wrong next month. Session 5 needs exactly
  this seam, and re-threading a stream through the constructor later is a bigger change
  than leaving a documented dormant one.
- **Add randomness now to make the seed observable.** Backwards: it would damage a real
  property of the codebase to make a test easier to write, and every bench in the project
  depends on that property.
- **Leave the claim as it stood.** The claim was wrong, and it had already produced one
  assertion that could not fail.
