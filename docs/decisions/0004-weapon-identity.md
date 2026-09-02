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

It is worth more than its 23/24 when there is gunpowder on the beach — a wave that washes
over the arena's barrels sets all four off, and in the default formation that reliably
drowns the caster's own low pirate. That is not a bug and it was not tuned away: it is the
weapon working. The counterplay is to **sling your low pirate onto the high platform first,
then cast** — a genuine two-step play that the move→fire ordering exists to allow.

## The safety assertion

`assertWeaponsAreSafe()` was extended rather than relaxed, and now also covers:

- shove impulses (`impulse * (1 + upwardBias)` against the speed clamp);
- global pushes (`hypot(pushX, pushY)`);
- **barrel blasts**, because exploding props go through the same `explode()` path as
  weapons and a barrel chain is precisely what motivated the clamp in ADR 0003;
- `fuseFrames > armFrames` for anything resolving at rest, so a weapon cannot be authored
  that never resolves and stalls the turn forever;
- placement burst sizes and ranges;
- the DESIGN.md invariant that **dynamite has the largest blast radius in the game** — if
  tuning ever breaks that, dynamite has lost its identity and startup fails.

**It caught nothing during this stage.** That is the intended outcome: `MAX_KNOCKBACK_PEAK`
is exported so weapon tuning has a budget to design *against*, and every value here was
chosen inside it rather than discovered by tunnelling a pirate through the sea floor. The
tightest fit is the boulder, whose 24px diameter is exactly `PHYSICS.minTerrainThickness` —
it is the largest projectile this game can safely have, and the assertion is what says so.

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
