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
npm run build:release  # -> release/PirateGame.html   (1.34 MB, no server needed)
```

Copy `PirateGame.html` anywhere and double-click it.

### Controls

| | |
|---|---|
| **drag & release** | pull away from your pirate — the further you pull, the harder he goes |
| `space` | arm the sling (move) |
| `1` | arm the cherry bomb |
| `tab` | switch to your other pirate (before you act) |
| `enter` | end your turn |
| right-click / `esc` | cancel a drag |
| `R` | rematch, once the game is over |

### The rule

**One free throw to move → one weapon action → your turn ends.**
You cannot move after you have fired. This is enforced by the simulation, not the UI.

## Current state

Stages 0 and 1 of the [plan](docs/DESIGN.md) are done.

- **Stage 0 — physics gate: GO.** Phaser 4's vendored Matter was measured against every
  stacking, sleeping, tunnelling and determinism criterion before any game code was
  written. Numbers and reasoning: [docs/decisions/0001-physics-engine.md](docs/decisions/0001-physics-engine.md).
- **Stage 1 — the turn loop.** One arena, two pirates per crew, slingshot movement with a
  predictive aim line, cherry bombs with blast falloff and knockback, 28 HP, water is
  instant death, hot-seat two-player, last crew standing wins.

Knockback is clamped rather than applied as a force, so blasts cannot stack past the speed
ceiling: [docs/decisions/0003-impulse-clamping.md](docs/decisions/0003-impulse-clamping.md).

Not built yet: the other four weapons, the AI, sound, menus. See `docs/DESIGN.md` for
stages 2–5.

## Layout

```
src/config/tuning.ts     every physics and weapon number, in one place
src/core/                rng, ballistics, Matter bindings — no game rules
src/game/                arena, turn machine, combat, simulation — no rendering
src/scenes/              Phaser rendering, input, camera, HUD
src/render/              art pipeline (procedural placeholders for now)
tools/stage0/            the physics gate harness
tools/                   feel profiler, release build + browser smoke test
tests/                   113 tests, all headless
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
| `npm run feel` | print the slingshot response curve (range, apex, hang time) |
| `npm run build:release` | build and validate `release/PirateGame.html` |
| `npm run verify:release` | open the built file from `file://` in a real browser and play a turn |

`verify:release` needs Playwright, which is deliberately not a dependency:

```
npm i -D playwright --no-save
npm run verify:release
```
