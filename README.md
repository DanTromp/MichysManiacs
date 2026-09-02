# Michy's Maniacs

A local, two-player, turn-based pirate artillery game. You do not walk — you grab your
pirate, pull him back like a slingshot, and fling him across the map. Then you throw a
cherry bomb at someone. Then it is the other crew's turn.

Built to be played on Windows by double-clicking a single file.

> An original game. Its turn structure is inspired by Nitrome's 2008 Flash game *Mutiny*;
> no Nitrome art, audio, level layouts or branding are used. Art is CC0 — see
> [CREDITS.md](CREDITS.md).

## Play

```
npm install
npm run dev            # http://localhost:5173
```

Or build the thing you can actually give someone:

```
npm run build:release  # -> release/PirateGame.html   (1.38 MB, no server needed)
```

Copy `PirateGame.html` anywhere and double-click it.

### Controls

| | |
|---|---|
| **drag & release** | pull away from your pirate — the further you pull, the harder he goes |
| `1`–`5` | pick a weapon (or click it in the bar) |
| `space` | forget the weapon, just sling yourself |
| `tab` | switch to your other pirate (before you act) |
| `enter` | end your turn |
| `m` | mute |
| right-click / `esc` | cancel |
| `R` | rematch, once the game is over |

### The rule

**One free throw to move → one weapon action → your turn ends.**
You cannot move after you have fired. This is enforced by the simulation, not the UI.
(Crates are the one documented exception: one action places three, and the turn extends
until they are spent — but firing still costs you your move.)

### The five weapons

| | | |
|---|---|---|
| **Cherry bomb** | unlimited | Explodes on impact. Stops exactly where the aim line says. |
| **Dynamite** | 3 | **Bounces**, and goes off when it comes to *rest*. Biggest blast in the game. Throw it past cover. |
| **Boulder** | 3 | **Rolls.** No explosion at all — damage scales with how far it shoves you, so the real kill is the water. |
| **Crates** | 6 | Place three solid, stackable, destructible boxes. The only defensive item. |
| **Tidal wave** | 1 | Sweeps the low ground and hits **everyone**, your own crew included. High platforms are safe. |

Gunpowder barrels lying around the arena chain-explode when caught in any blast, and crates
break on any direct hit. Both are worth aiming at.

## Current state

Stages 0–3 of the [plan](docs/DESIGN.md) are done: **there is a complete, playable
two-player game.**

- **Stage 0 — physics gate: GO.** Phaser 4's vendored Matter was measured against every
  stacking, sleeping, tunnelling and determinism criterion before any game code was
  written: [docs/decisions/0001-physics-engine.md](docs/decisions/0001-physics-engine.md).
- **Stage 1 — the turn loop.** Slingshot movement with a predictive aim line, cherry bombs,
  28 HP, water is instant death, hot-seat two-player, last crew standing wins.
- **Stage 2 — combat feel.** Dynamite, boulder, crates; barrel chain reactions; crate
  destruction. Every number measured rather than guessed:
  [docs/decisions/0004-weapon-identity.md](docs/decisions/0004-weapon-identity.md).
- **Stage 3 — a complete game.** Tidal wave, weapon selection UI with live ammo, HUD,
  menu, instructions, rematch, sound.
- **Interface pass.** Team health as bottom-corner bars with pirate portraits, a "P1"/"P2"
  marker over the active pirate, a minimap, and corner icon controls — plus the fix for
  "the buttons are hard to click", which turned out to be a hit area displaced half a
  button to the left rather than a target-size problem:
  [docs/decisions/0006-ui-hit-areas-and-hud.md](docs/decisions/0006-ui-hit-areas-and-hud.md).

Knockback is clamped rather than applied as a force, so blasts cannot stack past the speed
ceiling: [docs/decisions/0003-impulse-clamping.md](docs/decisions/0003-impulse-clamping.md).
The aim line's agreement with the real solver is now measured in CI, not assumed:
[docs/decisions/0005-predictor-resting-contact.md](docs/decisions/0005-predictor-resting-contact.md).

Not built yet: the AI (Stage 4). See `docs/DESIGN.md`.
## Layout

```
src/config/tuning.ts     every physics and weapon number, in one place
src/core/                rng, ballistics, Matter bindings — no game rules
src/game/                arena, turn machine, combat, simulation — no rendering
src/scenes/              Phaser scenes: menu, instructions, arena
src/render/              art pipeline (procedural placeholders for now)
src/ui/                  the wood-and-paper button and panel kit
src/audio/               procedural WebAudio — nothing to fetch under file://
tools/stage0/            the physics gate harness
tools/                   feel bench, release build + full-match browser smoke test
tests/                   174 tests, all headless
docs/decisions/          why things are the way they are
```

Three rules the code sticks to:

1. **All tuning lives in `src/config/tuning.ts`.** Gameplay code hard-codes nothing, so
   the game's feel can be changed without touching game logic.
2. **All randomness goes through an injected seeded PRNG.** There is no `Math.random()` in
   gameplay code, so a seed reproduces a match exactly. `?seed=whatever` in the URL.
3. **The physics runs on a fixed 1/60 timestep.** `requestAnimationFrame` deltas are never
   fed to the solver.

The simulation has no dependency on Phaser or the DOM — the Matter namespace is injected —
so the whole game logic runs headlessly under vitest.

## Commands

| | |
|---|---|
| `npm run dev` | dev server |
| `npm test` | full test suite, including the Stage 0 physics gate |
| `npm run typecheck` | TypeScript, strict |
| `npm run spike` | re-run the physics gate and print the measured numbers |
| `npm run feel` | measure the slingshot curve AND every weapon: carry, bounces, shove, chains |
| `npm run build:release` | build and validate `release/PirateGame.html` |
| `npm run verify:release` | open the built file from `file://` in a real browser and play a whole match |

`verify:release` is the only thing in the project that exercises **input** — hit areas,
drag release, the turn rules as the player actually drives them. `npm test` runs the
simulation headlessly and never renders anything, so it cannot see those defects: both of
the input bugs found in the interface pass were invisible to all 191 tests. It therefore
runs in CI on every push, not just wherever someone happens to have a browser. Playwright
is a devDependency for that reason; `npm ci` is enough to run it locally:

```
npx playwright install chromium   # once
npm run verify:release
```
