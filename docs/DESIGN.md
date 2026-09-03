# Mutiny (Nitrome, 2008) — reverse-engineered design spec

> Research compiled 2026-09-02 for an original re-implementation.
> Mechanics only. No Nitrome art, audio, level layouts, names or dialogue.

## 1. Provenance

- Released **8 July 2008** as Flash. (Not 2013.)
- The nitrome.com "HTML5" version is **not a rewrite** — it is the original SWF run under
  **AwayFL**, embedded from Poki (`games.poki.com/458768/...`). No reachable JS/asset bundle.
- **No mobile version** found. Only a licensed MTV Arcade web port.
- **No open-source clone or decompilation exists** (GitHub code search: 0 results).
- Stage size **550 × 400 px** (`var gamewidth = 550; var gameheight = 400;` in the page JS,
  corroborated by AwayFL poki-player defaults `rt_width: 550, rt_height: 400`).

## 2. Core loop (the part that matters)

Turn-based, alternating, **one unit per team per turn**. Player chooses which unit acts.

A unit's turn has two steps, and the second does not require the first:

1. **One free throw (move) — optional.** There is *no walking*. You fling the pirate itself
   with a drag-and-release rubber band; it arcs, lands, and rights itself.
2. **One weapon action**, or forfeit.
3. Turn ends when **all ordnance comes to rest**.

The ordering constraint is one-way: you **cannot move after firing**, but you may fire
without having moved — doing so simply forfeits the move. Said the way the interface says
it: *move if you want to, then attack; attacking ends your turn and gives up any unused
move*. (JIG review lists the one-way rule as a complaint: *"I miss being able to move after
flinging my weapon."*)

Evidence the end-of-turn condition is "all active ordnance settled": the documented anchor bug —
*"If an anchor falls into the water, the player's turn will never end, because the water never
ends, and thus the anchor never stops falling."*

**Multi-shot weapons extend the turn** — Pieces of Eight is 8 sequential sub-throws.

- **No wind.** (The only air-push is the player-controlled fan cursor on parachute bombs.)
- **No turn timer** documented — inferred, not verified.

## 3. Aiming

Not angle+power sliders, not click-to-target. A **click-drag rubber-band slingshot with a
predictive aim line**. The *same* input drives both movement and weapons — one integrator, one
collision path, two uses.

## 4. Numbers (the only hard ones documented)

| Value | Number |
|---|---|
| Unit max HP (all units, both teams, captains included) | **28** |
| Cherry bomb direct hit | **11.2** (3 hits kills) |
| Tidal wave — own team | **23** |
| Tidal wave — enemy team | **24** |

- Damage **falls off with distance** from blast centre.
- Captains and soldiers have **identical HP**; they differ only in starting inventory.
- Per-team **aggregate health bar** in the HUD.
- **No health pickups exist.**
- Everything else (blast radii, gravity, throw power scaling, masses) is **undocumented**.

Relative ordering that *is* documented: dynamite = largest blast radius; banana = large blast +
big knockback; pieces of eight = highest knockback, lowest per-hit damage; anchor and mine = high
damage; boulder damage scales with push distance; voodoo doll = **zero** direct damage.

## 5. Weapons (15)

| # | Weapon | Behaviour |
|---|---|---|
| 1 | Cherry bomb | Thrown arc, explodes on impact. Weak, common, often infinite. 11.2 direct. |
| 2 | Boulder | Thrown, then **rolls along terrain** until it stops. Knockback; damage scales with push distance. |
| 3 | Dynamite | Thrown, **bounces**, explodes **when it comes to rest**. Largest blast radius. |
| 4 | Pieces of eight | **8 separate coin throws in one turn.** Low damage, very high knockback. Usable as self-propulsion. |
| 5 | Rum bottle | Molotov. On platform hit, ignites — spawns 6 flames (3 left, 3 right) that spread. |
| 6 | Banana | Very bouncy, long range. **Player-detonated: click to explode.** Auto-explodes at rest. |
| 7 | Parachute bomb | Thrown very high; chute deploys; cursor becomes a **fan**, hold LMB to push it sideways. |
| 8 | Crates | Places **3** crates. Solid obstacles. Destroyed by any hit, no explosion. X cursor = invalid spot. |
| 9 | Gunpowder barrels | Places **2**. Explode with very large blast when hit. Chainable. |
| 10 | Seagull | Set flight height; flies straight across; **click repeatedly to drop bombs.** |
| 11 | Mine | Thrown, then static. **Proximity-triggered** (either team). |
| 12 | Cannon | Two-stage: drag body within a white radius circle, then drag rear pin to rotate + set power. Direct fire. |
| 13 | Anchor | Click anywhere → huge anchor drops straight down. Cannot pass through floors. |
| 14 | Voodoo doll | Click an enemy to bind, then throw the doll — **the enemy mirrors the trajectory**. Zero direct damage; kills via water/hazard. |
| 15 | Tidal wave | Sweeps the **bottom** of the stage. Fixed height — high platforms are safe. **Hits everyone.** |

No melee. No firearms. Everything is thrown, placed, or dropped. **Friendly fire is fully on.**

## 6. Units

Two archetypes, mechanically near-identical: **soldier** and **captain** (eyepatch + tricorn).
Same HP; the captain just starts with stronger or infinite-ammo weapons. Inventory is **per-unit
and level-scripted**. Out of ammo → only resupply is treasure chests.

14 enemy factions across the campaign — cosmetic reskins with scripted loadouts and AI quirks
(boys, squids, blind pirates, navy, monkeys, retired pirates, big hat pirate boss, parrots,
rainbow pirates, female pirates, crabs, skeletons, hammerhead sharks, masked natives).

**No progression economy at all** — no gold, shop, XP, levelling, or unlocks.

## 7. Terrain

**NOT destructible.** This is the single biggest divergence from Worms and it hugely simplifies
implementation — no pixel masks, no marching squares. Only *placed* objects (crates, barrels) are
destructible.

Hand-authored freeform static geometry: ships, islands, beaches, mountains, floating platforms,
caves. Levels **scroll** (wider than the 550px viewport). Tile grid / logical resolution
undocumented.

- **Water at the bottom is instant death** and effectively bottomless.
- Corpses leave a persistent skull-and-crossbones prop.
- Three time-of-day palettes: day (L1–5), evening (L6–10), night (L11–15).

## 8. Chests

Announced by a **trumpet fanfare**, fall from the sky, collected by touching (including catching
mid-air). Max **3 ammo** for any one weapon. Yellow on the minimap.

## 9. HUD

Minimap top-left. **P1 = red, P2/CPU = blue, chests = yellow.**

## 10. Win condition

**Pure elimination.** Last team standing. No capture, no goal tile, no survive-N-turns.

Edge case worth *fixing* rather than replicating: in single player, if the last unit of both teams
dies on the same turn, the player **fails** the level.

## 11. Modes

- Single-player campaign: 15 levels, fixed order, bosses at 7 and 15.
- **Local hot-seat 2P only.** No online. No level editor.
- MP map pool = all campaign maps + 3 exclusives: King of the Hill (6v6), One on One (1v1),
  Blast Caverns (8v8, every unit gets 1 of all 15 weapons).
- In MP both teams get **identical** loadouts; in SP they differ.

## 12. AI target quality

JIG: *"reasonable, but seems to fluctuate between flawless play and utter stupidity. One turn you
will look on in envy as they bounce a banana clear across the stage to take out one of your units,
and the next, they'll toss a cherry bomb right into the ocean."*

That fluctuation is worth deliberately reproducing — it's what makes it fun rather than punishing.

---

# Implementation plan

## Stack

**Phaser 4.2.1 + built-in Matter physics.** Phaser vendors and maintains its own Matter copy in
`src/physics/matter-js`, so we are not exposed to upstream matter.js being dormant (last commit
2024-06-23, zero releases).

Arcade physics is **disqualified** — AABB/circle only, no rotation, no true restitution. It cannot
do bouncing bananas or stacked crates.

| Requirement | Covered by |
|---|---|
| Bouncing dynamite / bananas | Matter `restitution` |
| Throw-based unit movement | Same body, same integrator as projectiles |
| Explosion + boulder knockback | `applyForce`, scaled by `clamp(1 - dist/radius, 0, 1)` |
| Placed crates / mines / cannons | `isStatic: true` |
| Pushable, stackable crates | Dynamic bodies |
| Static terrain | Polygon / edge colliders |

**Risk:** Matter's solver is weaker than Box2D at resting contacts; tall crate stacks can jitter.
Mitigated by the game being turn-based (the sim settles between turns) and stacks being 3–6 bodies.
**Gate this with a one-day prototype: 6 crates shoved by an explosion impulse.** If it drifts,
fall back to **PixiJS 8.20.1 + planck.js 1.5.0** (Box2D port, best-in-class stacking) at the cost
of hand-rolling input/audio/asset/scene glue.

Rejected: **Rapier** — technically strongest and most active, but ships as WASM (~2.7 MB, async
`fetch`) which breaks the single-file `file://` distribution below. We have dozens of bodies, not
thousands; we don't need it.

### Physics hygiene
- **Fixed timestep (1/60).** Never feed rAF deltas into the solver.
- Poll body `isSleeping` as the **"turn settled"** signal.
- Lock unit rotation (`inertia: Infinity`) so thrown pirates don't spin wildly.

## Distribution — the thing that actually matters here

**Vite + `vite-plugin-singlefile` → one `PirateGame.html` on the desktop.** Double-click, it opens
in the browser. No server, no install, no terminal, no SmartScreen prompt, no firewall dialog.

Requires: emit a **classic** script (not ESM), inline all assets as base64 data URIs, and generate
terrain/levels **in code** rather than loading JSON.

What breaks under `file://` (origin is `null`):
- `<script type="module">` is **blocked by CORS** — the killer, and Vite's default output.
- `fetch()`/XHR of local assets fail → breaks atlases, level JSON, `decodeAudioData`.
- Images taint the canvas → `getImageData` throws.
- `localStorage` unreliable — keep state in memory.
- Audio needs a user gesture → add a "Click to start" screen (needed on http:// too).

Rejected: bundled server + .bat (unsigned exe → SmartScreen + firewall popups), Tauri (needs Rust
+ MSVC, unsigned installer), Electron (~80–130 MB), itch.io app (requires a client + login).

## AI

Reference implementation: **`lospolosadwords-dev/squeak-and-destroy` → `js/ai.js`** (verified real;
a complete, well-commented Worms-style AI).

Pipeline: pick target → coarse angle×power×facing grid → simulate → score by outcome → local
hill-climb refine → add difficulty noise → animate.

**Critical integration note:** do **not** fast-forward the Matter world to predict shots — stepping
the real world has side effects and snapshot/restore is painful. Run a **cheap standalone ballistic
predictor** against *static terrain only*, using the **identical** muzzle offset, speed formula and
gravity as the real projectile. Score primarily on **first impact point**, which pure ballistics
predicts exactly; accept divergence after the first bounce.

Score by outcome, not distance — this is what reads as intelligent:
```js
const net = foe*1.0 - self*2.4 - aimD*0.14;
```
The `-self*2.4` weight is why it doesn't kill its own team. Closest-approach along the path grants
"graze credit" so near-misses beat air shots.

Difficulty layered three ways — noise magnitude, search resolution, and whether the refine pass
runs at all:
```js
const angErr = [0.13, 0.05, 0.011][level];  // radians: ~7deg / ~2.9deg / ~0.6deg
const pwErr  = [0.13, 0.028, 0.012][level];
```
Easy should occasionally fluff on purpose — that reproduces the original's charm.

**Reuse the same solver for movement throws**, scoring landing position (near cover, away from
water, closer to a target) instead of blast damage. One solver, two uses — mirrors the physics
architecture.

Pace the AI: idle 1.2–1.9 s "thinking" before acting. An AI that fires instantly reads as broken.

## Art — legally clean

**Pixel Frog "Treasure Hunters"** — https://pixelfrog-assets.itch.io/treasure-hunters
**Verified CC0**, licence text read directly: *"distribute, remix, adapt, and build upon the
material in any medium or format, even for commercial purposes. Attribution is not required."*

Contains almost exactly what we need: pirate crew characters, enemy crew, pirate ship, merchant
ship, palm-tree island tileset, **crates / barrels / treasure chests**, treasure, and a
**wood-and-paper pirate UI pack**. Ships editable `.aseprite` sources.

Companion pack, also verified CC0: **Pirate Bomb** — https://pixelfrog-assets.itch.io/pirate-bomb
(a bomb-throwing pirate with enemies that react to bombs).

Editor: **Pixelorama v1.2.1** (2026-08-19, active, free, open source, desktop + web).

⚠️ Kenney's Pirate Pack is probably CC0 but the licence text could not be fetched — verify before
use. OpenGameArt licences are per-submission and mixed.

## Legal posture

Game **mechanics are not copyrightable** — a Mutiny-inspired pirate artillery game is fine.
Do not trace, recolour, or redraw from Nitrome sprites. Avoid the name "Mutiny", their character
designs, their level layouts, and their dialogue. Weapon names like "cherry bomb" and "pieces of
eight" are generic nouns, but the specific set-plus-presentation is Nitrome's expression — rename.

## Reference implementations

- **Sorcerers** — https://github.com/lorgan3/sorcerers — TS + PixiJS Worms-like, local MP + P2P,
  map builder. Closest to our stack; strongest browser reference.
- **Hedgewars** — https://github.com/hedgewars/hw — most complete open-source Worms-like (GPL-2.0
  code, GFDL art — do **not** reuse assets).
- **Warmux** — https://github.com/warmux/warmux — archived, but a clean reference for turn state
  machines and weapon inventories.
- **Worms World Party Browser Edition** — https://github.com/NirDiamant/worms-world-party —
  dependency-free canvas turn loop.

---

# AGREED SCOPE — Milestone 1 (locked 2026-09-02)

> The target is **a small but complete, enjoyable game**, not a physics demo. It must resemble a
> real game rather than a prototype.

## In scope

- **One polished, fully playable arena.**
- **Hot-seat local 2P** and **PvC** with a basic but functional AI.
- The original turn structure: **slingshot move → one weapon action → turn ends.**
  **No movement after firing.**
- Health, damage falloff, knockback, deaths, clear win condition.
- Static terrain with **physically interactive crates and barrels**.
- **Five weapons** (below).
- Clear aiming, trajectory and power feedback.
- Instructions / tutorial screen.
- Restart, rematch, sound controls, return to main menu.

## Explicitly out of scope

The full 15-weapon roster · online multiplayer · multiple maps · campaign or progression ·
accounts/servers/cloud · destructible terrain · any reproduction of Nitrome's protected art,
branding, audio or level design.

## The five weapons

Chosen to cover five distinct code paths rather than five similar bombs.

| Weapon | Why it's in | Code path proven |
|---|---|---|
| **Cherry bomb** | Infinite ammo, weak, always available — a player is never stuck with nothing. Core to the game's identity. | Impact detonation + blast falloff |
| **Dynamite** | Bounces, detonates **at rest**, largest blast. | Restitution + settle-detection + delayed trigger |
| **Boulder** | **Rolls** along terrain, pure knockback, damage scales with push distance. Showcases the water-death rule. | Rolling kinematics + knockback-as-damage |
| **Crates** | Places 3 solid, stackable, destructible boxes. Gives the stacking physics an actual gameplay purpose and enables defensive play. | Static/dynamic placement + validity cursor + destruction |
| **Tidal wave** | Sweeps the bottom of the stage at fixed height, **hits everyone including your own team**. High platforms are safe. Dramatic, symmetric risk, and it makes vertical positioning meaningful. Core to identity. | Global area effect + friendly fire |

The arena also ships with **pre-placed barrels and crates** so physics interaction exists before
anyone spends a crate item.

## Priority order (as agreed)

1. Slingshot movement and aiming **feel satisfying**.
2. Collisions, knockback and explosions behave **consistently**.
3. Turn rules are **correct and impossible to bypass**.
4. Hot-seat multiplayer is **genuinely fun**.
5. AI takes **valid** turns and offers some resistance — strategic depth not yet required.
6. Presentation is **cohesive and polished**.

## Engineering constraints

- **All physics and weapon values live in one tuning module** (`src/config/tuning.ts`) — gravity,
  launch power curve, max drag length, blast radius, damage falloff curve, knockback scale,
  restitution, per-weapon damage. Tunable without touching gameplay code.
- **All randomness goes through an injected seeded PRNG** (mulberry32 or similar) so tests can pin
  a seed and get deterministic runs. No bare `Math.random()` in gameplay code.
- **Fixed timestep 1/60** into the solver.
- Repository keeps **normal TypeScript sources, assets, tests and build tooling**. The single-file
  `PirateGame.html` is a **generated release artifact only** — it is not the source of truth.

## Staged plan

### Stage 0 — Physics spike (go/no-go gate)  ✅ DONE — GO
Prove Matter before building on it. Harness: 6 stacked crates + a unit body, hit with an explosion
impulse, fixed timestep, run 60 s.

**Go criteria — all must hold:**
- Resting stack drifts **< 1 px** over 30 s with no external force.
- No visible jitter at rest.
- Stack responds plausibly to an explosion impulse and **re-settles within 3 s**.
- Bodies reliably report `isSleeping` so it can drive turn handover.
- A thrown unit body with locked rotation lands predictably and does not tunnel through thin
  platforms at max launch speed.

**No-go → switch to PixiJS 8.20.1 + planck.js 1.5.0 before writing any game code.**
Record the outcome in the repo (`docs/decisions/0001-physics-engine.md`) either way.

### Stage 1 — The turn loop (the spine)  ✅ DONE
Single arena, 2 units per side, throw-to-move with aim line and power feedback, water death,
turn handover on settle, **cherry bomb only**. Proves move→act→end end-to-end and that the rules
cannot be bypassed. Hot-seat from the start — it costs nothing extra at this point.

### Stage 2 — Combat feel  ✅ DONE
Dynamite, boulder, crates. Blast falloff, knockback, barrel chains, crate destruction. Tune until
priority 1 and 2 are satisfied. **This is where the game becomes fun or doesn't.**

Measured rather than guessed — see
[decisions/0004-weapon-identity.md](decisions/0004-weapon-identity.md).

### Stage 3 — Complete hot-seat game  ✅ DONE
Tidal wave, win/lose detection, HUD (per-unit HP + per-team bar), weapon selection UI, rematch and
restart. **← A complete, playable 2P game exists here.**

### Stage 4 — AI  ✅ DONE
Built on `previewSling()` — the player's own aim line — rather than on a second predictor
or a fast-forwarded Matter world. Coarse grid over drag angle × power, local hill-climb
refine, outcome scoring with a 2.4× friendly-fire penalty, difficulty layered as noise
*plus* search resolution *plus* whether the refine pass runs at all. The same solver picks
the movement throw, scored on where the pirate lands instead of on what explodes. Paced at
1.2–1.9 s, with the search sliced across the frames of that pause so it is real thinking
rather than a sleep.

What that model can honestly see — and what it only *thought* it could, which is dynamite's
detonation point — is measured in
[decisions/0007-ai-shot-model.md](decisions/0007-ai-shot-model.md).

### Stage 5 — Presentation
Menu, instructions screen, sound + volume controls, audio, camera polish, particles, death VFX,
"Click to start" gesture gate. Ship the single-file build.

Fix the mutual-destruction bug rather than replicating it: if both teams are wiped on the same
turn, that's a **draw**, not a player loss.
