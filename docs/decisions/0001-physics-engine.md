# 0001 — Physics engine: Phaser 4 + vendored Matter

- **Status:** Accepted
- **Date:** 2026-09-02
- **Stage:** 0 (go/no-go gate)
- **Verdict:** **GO** — Phaser 4.2.1 with its vendored matter-js 0.20.0.
- **Reproduce:** `npm run spike` (or `npm run spike -- --json`). Also enforced by
  `tests/stage0-physics-gate.test.ts` on every `npm test`.

## Context

The design spec recommends Phaser 4.2.1 + built-in Matter, with a known risk: Matter's
sequential-impulse solver is weaker than Box2D at resting contacts, and tall stacks can
jitter or creep. The fallback was PixiJS 8.20.1 + planck.js 1.5.0 (a Box2D port), at the
cost of hand-rolling input, audio, asset and scene glue.

The gate had to be settled **before** any game code was written on top.

## What was measured

The harness (`tools/stage0/`) loads **Phaser's own vendored copy** of Matter by
filesystem path (`node_modules/phaser/src/physics/matter-js/lib/**`), not the standalone
`matter-js` npm package, so the numbers describe exactly the solver the game ships with.
Phaser's `exports` map blocks deep subpath imports, hence the path-based load.

Everything runs headless in Node at a fixed 16.6667 ms timestep. Nothing was eyeballed.

Scene: 6 crates (28×28, spawned exactly touching — the worst case for a sequential
solver) stacked on static ground, plus a rotation-locked 20×28 unit body.

World config under test:

| Setting | Value |
|---|---|
| `gravity.y` / `gravity.scale` | 1 / 0.001 (⇒ 0.2778 px/frame²) |
| position / velocity / constraint iterations | 8 / 6 / 3 |
| `enableSleeping` | true, `sleepThreshold` 60 |
| crate friction / staticFriction / restitution / density | 0.6 / 0.9 / 0.02 / 0.0016 |
| crate `slop` | 0.05 |
| unit `inertia` | `Infinity` (locked rotation) |

## Results

| # | Criterion | Threshold | Measured | |
|---|---|---|---|---|
| 1 | Resting stack drift over 30 s (shipping config) | < 1 px | **0.000000 px** | PASS |
| 2 | Resting stack drift over 30 s, **sleeping disabled** | < 1 px | **0.000000 px** (max angle 0 rad) | PASS |
| 3 | Jitter at rest — worst single-frame delta, sleeping disabled | < 0.05 px | **1.7 × 10⁻¹³ px/frame** | PASS |
| 4 | Bodies report `isSleeping` | must be reliable | settles unprompted in < 5 s; re-sleeps 3.52 s after a hard shove | PASS |
| 5 | Explosion response + re-settle | moves, re-settles ≤ 3 s | moved **160.3 px**, re-settled in **2.05 s** | PASS |
| 6 | Rotation-locked throw at 26 px/frame vs 8 px platform, 24-angle fan | 0 tunnels | **0 / 24** | PASS |
| 7 | Impact-speed tunnelling threshold vs 24 px slab | ≥ 18 px/frame | unit **28**, r7 bomb **19**, r9 bomb **24** px/frame | PASS |
| 8 | Zero tunnels with shipping mitigations, 40-shot fan with long falls | 0 tunnels | **0 / 40** | PASS |
| 9 | Thrown body lands where the ballistic predictor says | < 8 px | **8.2 × 10⁻¹² px** worst of 4 speeds | PASS |
| 10 | Two identical runs are bit-identical | required | **identical** | PASS |

Criterion 2 exists because criterion 1 is trivially satisfied once bodies fall asleep —
a sleeping body cannot move. Re-running with `enableSleeping: false` forces the
integrator to hold the stack up on its own. It does: the stack converges to an exact
floating-point fixed point and the residual per-frame motion is 1.7 × 10⁻¹³ px, which is
double-precision noise, not creep. The feared Matter stacking weakness simply does not
appear at 6 bodies with 8 position iterations.

## The one real problem the spike found: tunnelling

Matter has **no continuous collision detection**. The only protection is that a body's
per-frame displacement stays smaller than the body itself.

The naive test (criterion 6) passes because a 28 px-tall unit thrown at 26 px/frame still
overlaps a slab on some frame. But a first pass that swept *launch* speed produced a
nonsense result — a 14 px cherry bomb appeared to tunnel at a launch speed of 5 px/frame.
The cause was that **gravity accelerates a projectile far past its launch speed**: a 280 px
fall adds ~12.5 px/frame. Impact speed, not launch speed, is the variable that matters.

Re-measured properly (gravity off, body fired straight at a slab at a known constant
speed), first-tunnel impact speeds are:

| Body | vs 8 px slab | vs 16 px slab | vs 24 px slab |
|---|---|---|---|
| unit 20×28 | 20 | 25 | 29 |
| cherry bomb r7 (14 px) | 17 | 20 | 20 |
| cherry bomb r9 (18 px) | 11 | 20 | 20+ |

(px/frame at which the first tunnel occurs; safe speed is one below.)

Note the r9-vs-8 px anomaly: the **larger** ball fails *earlier* against the **thinnest**
slab. Once penetration in a single step exceeds the slab half-thickness, the resolver's
minimum-translation axis flips and it ejects the body out the far side. Thin static
geometry is therefore hazardous out of proportion to its thickness.

### Mitigations adopted (now encoded in `src/config/tuning.ts`)

1. **Minimum authored terrain thickness of 24 px.** Terrain is static and hand-authored,
   so this costs nothing. No thin ledges.
2. **Global per-frame speed clamp of 18 px/frame** (1080 px/s) applied to every dynamic
   body before each solver step.
3. **Cherry bomb radius 9 px, not 7.** Against the 24 px minimum slab, r9 is safe to
   24 px/frame vs r7's 19 — comfortably above the clamp.

With all three applied, a 40-shot fan of long-falling projectiles and unit throws at a
22 px/frame launch speed produced **0 tunnels** (criterion 8).

## Consequences

- Phaser 4.2.1 + vendored Matter is adopted. planck.js is **not** needed; the fallback is
  withdrawn.
- Forces are never authored as raw Matter forces. All impulses are expressed as a desired
  **velocity delta in px/frame** and converted via `F = m · Δv / dt²`, because Matter's
  `accel = F/m · dt²` is unusable by hand. The first draft of this spike applied a force
  that produced ~250 px/frame of acceleration and launched the stack 21 000 px.
- `isSleeping` is trustworthy enough to drive turn handover, with the documented caveat
  that a body in permanent free-fall never sleeps — which is exactly the original game's
  anchor-in-the-water bug. The turn controller must therefore also kill/settle anything
  that falls below the water line, and carry a wall-clock safety timeout.
- Determinism is exact, so seeded replay tests are viable.
- The ballistic predictor in `src/core/ballistics.ts` reproduces Matter's Verlet update
  step-for-step and is accurate to ~10⁻¹² px against static terrain. The aim line is not
  an approximation; it is the same maths the solver runs.

## Rejected

- **planck.js / Box2D** — not needed. The gate passed with margin, and switching costs the
  whole Phaser input/asset/scene layer.
- **Rapier** — ships as ~2.7 MB of WASM loaded by async `fetch`, which cannot work from
  `file://`. That breaks the single-file distribution, which is the entire delivery model.
- **Sub-stepping the solver** to defeat tunnelling — changes the `dt²` term and therefore
  every tuning number, for a problem already solved by a clamp plus a terrain rule.
