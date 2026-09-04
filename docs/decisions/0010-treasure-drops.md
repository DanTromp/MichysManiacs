# 0010 — Treasure is a validated position, not a physics body

**Status:** Accepted
**Date:** 2026-09-04
**Session:** Milestone 2, Session 5 — Contested treasure drops
**Supersedes:** nothing.
**Activates:** [ADR 0008](./0008-simulation-randomness.md) / DF-17 — the simulation's
reserved PRNG stream now has its first consumer.

## The decision

A treasure chest is a plain value on `Simulation` — a validated `{x, y}`, a phase, and a
countdown — held in `treasure: TreasureState | null` and stepped once per frame by
`stepTreasure()`. **It has no Matter body and no `Entity` record.** Collection is an
axis-aligned box overlap test run every frame against living units in ascending entity-id
order.

The obvious alternative, and the one the feature was first sketched as, is a sensor body
with a new `EntityKind` of `'treasure'`. This ADR records why that was rejected, because
the reasoning is not obvious from the diff — the diff just looks small.

## Why not a body

A physical chest is a new entity kind, and `Simulation` has ten places that already reason
about the entity kinds it has. Every one of them would have needed a treasure branch:

| Site | What it would have done to a chest |
| --- | --- |
| `explode` (`simulation.ts`) | knocked it across the deck, and damaged it |
| `applyHit` | routed it down the `else this.kill(e, cause)` branch and destroyed it |
| `destroyProp` | or, with a branch added, made it chain like a barrel |
| `recordShove` / `resolveShoveLedger` | added it to a boulder's shove ledger as a victim |
| `stepWave` | shoved it along with the tidal wave, so the marker no longer marks it |
| `cullDrowned` | drowned it, emitting a bare `death` the summary cannot attribute |
| `forceSettle` | frozen it mid-air if the resolve phase timed out while it fell |
| `placementAt` | blocked crate placement on it (arguably right, but a decision) |
| `onContact` | fired collection from inside `Engine.update`, mid-solver |
| **`isWorldSettled`** | **held the turn open until it fell asleep** |

The last one is the one that decided it. `isWorldSettled()` counts **every** non-dead,
non-static body:

```ts
for (const e of this.entities.values()) {
  if (e.dead || e.body.isStatic) continue;
  if (e.kind === 'projectile') return false;
  if (e.body.isSleeping) continue;
  const speed = Math.hypot(e.body.velocity.x, e.body.velocity.y);
  const quiet = this.quietFrames.get(e.id) ?? 0;
  if (speed > TURN.settleSpeed || quiet < TURN.settleFrames) return false;
}
```

A chest that never quite settles — resting on a slope, creeping under the sleep motion
bias, or scripted into position by the announcement animation — would have held every turn
open for the full `TURN.maxResolveFrames` (540 frames, nine seconds) and then been frozen
by `forceSettle()` wherever it happened to be. That is the exact shape of the original
game's documented "anchor falls forever, so the turn never ends" bug that `forceSettle`
exists to guard, reintroduced through a new door.

A position and a countdown cannot do any of that. `isWorldSettled` never sees it,
`forceSettle` has nothing to freeze, `cullDrowned` has nothing to drown, and no blast,
wave or boulder can move a chest away from the spot the placement rules validated.

## What is bought, and what is given up

**Bought:**

- The chest is exactly where the rules said it could be, for its whole life. "Validated
  location" stays true after the first explosion, which it would not with a body.
- Collection during a movement sling falls out for free. A pirate in flight is a moving box
  like any other, and there is no contact to arrange.
- Atomicity is a `null` assignment, not a lock. `this.treasure` is cleared **before** the
  award is computed, so a second pirate overlapping on the same frame finds nothing.
- The same-frame tie between two pirates is resolved by lowest entity id, which is stable
  across runs and machines. Matter's `collisionStart` pair order is not something this
  project should be making gameplay depend on.
- Zero new entity kinds, so none of the ten sites above changed at all. The claim that
  combat is untouched is checkable by reading the diff, not by trusting ten new branches.

**Given up:**

- A chest cannot be blown up, shoved, or washed away. It is furniture the world cannot
  move. That is a real loss of physical comedy, and it is deliberate: a chest that can be
  knocked into the sea is a chest whose contested objective can be deleted by whoever
  shoots first, which is the opposite of what the session is for.
- A chest does not block crate placement, so a crate can be placed over one and hide it
  cosmetically. Recorded as a deferred finding rather than fixed, because the chest is
  still collectible through the crate and the fix is a placement-rule change, not a
  treasure one.

## The placement rules are a table

`TREASURE_RULES` in `src/game/treasure.ts` is a list of nine named predicates, and
`validateTreasureSpot` returns **every** rule a spot failed rather than a boolean. That is
not tidiness. A chain of `if`s lets two rules cover for each other, and a rule that never
has to fire alone is a rule nobody would notice deleting — which is the failure mode the
execution contract's standing verification rule is about. Reporting rule ids means each
guard in `tests/treasure.test.ts` can assert that *the rule it targets* rejected the spot,
so each has a real discriminator.

One rule is documented as subsumed rather than shipped: the acceptance criterion says
treasure must never spawn "outside camera bounds", and `ArenaScene.create()` sets the
camera bounds to the arena's own size, so in-arena and on-camera are the same constraint.
`insideArena` carries both, and a test asserts the arithmetic per arena rather than
shipping a second rule with nothing to reject.

## The reward is rolled at collection, not at spawn

Neither the player nor the AI can see inside an unopened chest, so neither may act on its
contents. The computer weighs `expectedTreasureValue()`, computed from the public reward
table and its **own** crew's inventory — both of which the HUD already shows the human. It
never reads the enemy's lockers, and there is no pre-rolled prize to peek at.

This also settles the announcement window. `Board.treasure` is null while the chest is
still being announced, so the computer cannot plan against a chest the human has only just
been shown.

## The AI term is bounded by construction

`AiBrain.treasureBonus` returns `TREASURE.ai.maxBonus` multiplied by five factors, each in
`[0, 1]`: expected ammo value, how much of the prize the landing claims, whether the enemy
will get there first, footing, and distance from the water. Two of them are hard zeros —
landing inside `TREASURE.ai.enemyReachPx` of a living foe, and a chest worth nothing
because every awardable weapon is capped.

Because every factor is a multiplier, the whole term is bounded by `maxBonus` (22), which
`assertTreasureIsSafe` holds far below `AI.move.waterPenalty` (400). The hard
`AI.move.minFootingPx` filter in `stepMove` runs *before* `scoreLanding` is called at all,
so the worst landings are never scored. That bound is the mechanical form of "it must not
sacrifice a pirate merely because treasure exists".

Attack quality is deliberately **not** priced here. `beginMoveStage` does not even search
for a move when the best available shot already scores `AI.score.holdPosition`, so a shot
worth taking cannot be gambled away for a chest whatever this function returns. Pricing it
again in `scoreLanding` would double-count it.

## Consequence for seeded reproducibility

ADR 0008's standing rule was that "same seed, same hot-seat match" may never be cited as
evidence that seeding works, because with no random gameplay decisions that assertion
cannot fail. Treasure is the first mechanic for which a seed genuinely decides an outcome,
so that assertion can now fail — and `tests/treasure.test.ts` makes it fail on purpose, by
requiring eight seeds to produce more than one distinct drop turn and location.

The rule itself still stands for everything else. Core combat remains input-deterministic;
the treasure stream is a `fork()` off `Simulation.rng`, and `fork` derives from the
parent's state without advancing it, so no existing stream shifted.

## Consequence for the benches

`npm run feel` is unaffected: its fixtures run single scripted actions on turn 1, and the
drop window opens on turn 3.

`npm run ai:bench:all` **moved**, and had to. Treasure changes matches. The change was
attributed rather than re-recorded — see the Session 5 notes in
`docs/planning/MILESTONE-2-STATUS.md` for the turn-by-turn comparison that locates the
first divergence at the first turn after the chest becomes collectible.
