# 0003 — Impulses are clamped, not applied as forces

- **Status:** Accepted
- **Date:** 2026-09-02
- **Supersedes part of:** [0001-physics-engine.md](0001-physics-engine.md) ("Consequences")
- **Trigger:** code review of the Stage 0 + Stage 1 branch, finding #1

## Context

Stage 0 established that Matter has no continuous collision detection, so the only defence
against tunnelling is keeping per-frame displacement below the thinnest legal terrain
slab. Two mitigations were adopted: a 24 px minimum terrain thickness and an 18 px/frame
global speed clamp applied to every dynamic body.

The clamp was implemented at the top of `Simulation.step()`:

```ts
for (const e of entities) { if (speed > maxSpeed) Body.setVelocity(e.body, scaled); }
M.Engine.update(this.engine, FIXED_DT_MS);
```

That reads `body.velocity` **before** `Engine.update`. But knockback was applied through
`Body.applyForce`, and Matter's `Body.update` converts accumulated force into velocity
**and integrates position in the same call**
(`phaser/src/physics/matter-js/lib/body/Body.js`):

```js
body.velocity.y = (velocityPrevY * frictionAir) + (body.force.y / body.mass) * deltaTimeSquared;
body.position.y += body.velocity.y;
```

So an impulse applied during frame *N* was **invisible to the clamp on frame N** and
landed in full. The clamp only caught it on frame *N+1*, after the body had already moved.

Worse, `applyForce` **accumulates**. `explode()` is the documented entry point for chain
reactions, so a Stage 2 gunpowder barrel chain would add impulses together with no bound
at all.

## Measurements

Against the real vendored Matter, reproducing `Simulation.step()`'s loop order, applying
N cherry-bomb ground-zero knockbacks in a single frame to a crate in the arena:

| Blasts in one frame | Old: `applyForce` | New: clamped | Clamp |
|---|---|---|---|
| 1 | 0.02 px | 7.73 px | 18 |
| 2 | 0.08 px | 14.39 px | 18 |
| 3 | **50.68 px** | 16.30 px | 18 |
| 5 | **50.87 px** | 17.54 px | 18 |

(The small 1–2 blast figures for the old path are a wedged crate that could not break free;
at three blasts it broke loose and launched.) On a free-standing unit body the same test
gave 11.60 / 23.47 / 35.35 px for one / two / three blasts.

Stage 0 measured that a 20×28 unit tunnels 24 px terrain at **29 px/frame** and an r9 bomb
at **25 px/frame**. A 50 px single-frame displacement is far past both.

Single cherry bombs were latent — a body at ground zero from rest only moved ~11.6 px —
but the failure mode was one Stage 2 weapon away.

## Decision

Knockback is applied with **`addClampedVelocity`**, which reads the current velocity, adds
the delta, clamps the **result** to `PHYSICS.maxSpeed`, and writes it back with
`Body.setVelocity` — synchronously, before the solver runs.

```ts
export function addClampedVelocity(M, body, dv, maxSpeed) {
  M.Sleeping.set(body, false);
  M.Body.setVelocity(body, clampVec({ x: body.velocity.x + dv.x, y: body.velocity.y + dv.y }, maxSpeed));
}
```

This cannot be bypassed by ordering, and repeated calls in one frame **saturate** at
`maxSpeed` rather than summing. `clampVec` already existed in `core/matter.ts` and was
unused; it is now the single definition of "too fast".

`applyVelocityImpulse` (the `applyForce` wrapper) is kept for genuinely continuous forces,
with a comment pointing here.

### Second line of defence

`assertWeaponsAreSafe()` runs from the `Simulation` constructor next to `validateArena`,
and rejects the weapon table at startup if any weapon has:

- `blast.knockbackPeak * (1 + BLAST.upwardBias) > PHYSICS.maxSpeed` — it would be silently
  capped and would not behave as authored;
- a non-positive blast radius;
- a projectile diameter greater than `PHYSICS.minTerrainThickness` — past the slab
  half-thickness the resolver's minimum-translation axis flips and ejects the body out the
  far side, which is why an 18 px ball fails against an 8 px slab at a *lower* speed than
  a 14 px one does.

`MAX_KNOCKBACK_PEAK` is exported so weapon tuning has an explicit budget to design against
rather than a number to discover by tunnelling.

## Consequences

- Knockback saturates instead of accumulating. A body already at full speed is not pushed
  harder by a second blast in the same frame — it is redirected. That is the correct
  behaviour for a game with a hard speed ceiling.
- The velocity clamp in `step()` is retained as a backstop for anything that gains speed
  through the integrator itself (a long fall), which is the case it was designed for.
- Stage 2's barrel chain reactions can be built on `explode()` as planned, without
  reintroducing tunnelling.
