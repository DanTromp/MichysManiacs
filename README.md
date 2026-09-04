# Michy's Maniacs

A local turn-based pirate artillery game for one or two players. You do not walk — you grab
your pirate, pull him back like a slingshot, and fling him across the map. Then you throw a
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

Or build one of the two things you can actually give someone:

```
npm run build:release  # -> release/PirateGame.html   (1.48 MB, one file, no server needed)
npm run build:web      # -> dist/                     (ordinary bundled assets, needs serving)
```

Copy `PirateGame.html` anywhere and double-click it. That is the supported desktop
release, and it is one file on purpose: opened from `file://` there is nothing to fetch.

`dist/` is the same game as an ordinary ES-module bundle with relative paths — the shape a
native mobile wrapper would eventually load. It needs to be *served*, because a module
script is CORS-blocked at a `null` origin; that is exactly why the single-file build
exists. **No wrapper, packaging or signing lives in this repository.**

### Two ways to play

Pick one on the menu:

- **vs Computer**, at **Easy / Normal / Hard**. You are the Red Crew; the computer takes the
  Blue Crew. Your controls are locked while it thinks, and it shows you its aim line before
  it fires, so you can see what is about to come at you.
- **Hot seat**, two players sharing one mouse.

### Controls

Everything plays with a mouse or a finger. The keys are accelerators, not requirements —
each one has a control on screen.

| | on screen | keyboard |
|---|---|---|
| **move** | drag away from your pirate and let go — the further you pull, the harder he goes | — |
| **pick a weapon** | tap it in the bar | `1`–`5` |
| **put the weapon away** | tap it again, or the **Cancel** pill (top right) | `space`, `esc`, right-click |
| **switch pirate** | tap another of your crew, before you act | `tab` |
| **end your turn** | the **End turn** pill | `enter` |
| **mute** | the speaker icon | `m` |
| **main menu** | the menu icon | `esc` |
| **rematch** | the button on the win screen | `R` |

A short tap never slings — it either picks up the mate under your finger or does nothing,
so a stray tap can't cost you a move.

### The rule

**Move if you want to, then attack. Attacking ends your turn and gives up any unused
move.** You cannot move after you have fired, and that is enforced by the simulation, not
by the interface. Firing first is a legitimate choice, not a mistake — the HUD warns you
that you are giving the move up, and does not stop you.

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

Stages 0–4 of the [plan](docs/DESIGN.md) are done: **the game is complete — playable alone
against the computer, or two-up on one mouse.**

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
- **Interface pass.** Team health as bottom-corner bars with pirate portraits, a marker
  over the active pirate, a minimap, and corner icon controls — plus the fix for "the
  buttons are hard to click", which turned out to be a hit area displaced half a button to
  the left rather than a target-size problem:
  [docs/decisions/0006-ui-hit-areas-and-hud.md](docs/decisions/0006-ui-hit-areas-and-hud.md).
- **Stage 4 — the computer opponent.** It uses the player's own aim line as its world
  model, scores shots by *outcome* rather than by distance, and weighs damage to its own
  crew 2.4× heavier than damage to yours. What it can honestly see — and what it only
  thought it could — is measured in
  [docs/decisions/0007-ai-shot-model.md](docs/decisions/0007-ai-shot-model.md).
- **Stage 5 — a contested objective.** A treasure chest lands mid-match on a validated,
  announced spot, and **either** crew can take it by touching it — including in mid-air
  during a sling. It pays out rounds of a finite weapon, up to a cap. It is a position and
  a countdown rather than a physics body, for reasons worth reading before changing it:
  [docs/decisions/0010-treasure-drops.md](docs/decisions/0010-treasure-drops.md).

Knockback is clamped rather than applied as a force, so blasts cannot stack past the speed
ceiling: [docs/decisions/0003-impulse-clamping.md](docs/decisions/0003-impulse-clamping.md).
The aim line's agreement with the real solver is now measured in CI, not assumed:
[docs/decisions/0005-predictor-resting-contact.md](docs/decisions/0005-predictor-resting-contact.md).

## Layout

```
src/config/tuning.ts     every physics, weapon, treasure and AI number, in one place
src/core/                rng, ballistics, Matter bindings — no game rules
src/game/                arena, turn machine, combat, treasure, simulation, AI — no rendering
src/scenes/              Phaser scenes: menu, instructions, arena
src/render/              art pipeline (procedural placeholders for now)
src/ui/                  the wood-and-paper button and panel kit
src/audio/               procedural WebAudio — nothing to fetch under file://
tools/stage0/            the physics gate harness
tools/                   feel bench, AI bench, release build + browser smoke tests
tests/                   431 tests, all headless
docs/decisions/          why things are the way they are
```

Three rules the code sticks to:

1. **All tuning lives in `src/config/tuning.ts`.** Gameplay code hard-codes nothing, so
   the game's feel can be changed without touching game logic.
2. **All randomness goes through an injected seeded PRNG.** There is no `Math.random()` in
   gameplay code. `?seed=whatever` in the URL pins the match's streams. What a seed does
   and does not fix is worth being precise about: **combat** makes no random decisions, so
   a hot-seat exchange of fire is reproducible from the *inputs* rather than from the seed.
   The seed decides the **AI**, the **presentation**, and — since Stage 5 — **when and
   where the treasure lands and what is in it**, which is the first gameplay outcome a seed
   genuinely fixes. See `docs/decisions/0008-simulation-randomness.md` and
   `docs/decisions/0010-treasure-drops.md`.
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
| `npm run ai:bench` | play whole matches at every difficulty pairing and report who wins |
| `npm run build:release` | build and validate `release/PirateGame.html` — the single-file desktop release |
| `npm run build:web` | build and validate `dist/` — ordinary bundled assets, for a later native wrapper |
| `npm run verify:release` | open the built file from `file://` in a real browser and play a whole hot-seat match |
| `npm run verify:release:phone` | the same, at a phone-landscape viewport (844×390) |
| `npm run verify:touch` | the same file, driven by a **finger**, at three viewports: desktop, 844×390, and 640×360 |
| `npm run verify:web` | serve `dist/` over HTTP and boot it at seven landscape viewports |
| `npm run verify:ai` | the same, but against the computer at all three difficulties |
| `npm run verify:ai:phone` | the same, at a phone-landscape viewport |
| `npm run falsify:mobile` | mutate the mobile guards one at a time and check each one notices |

The `verify:` scripts are the only things in the project that exercise **input** —
hit areas, drag release, the turn rules as the player actually drives them, and the lock
that stops you acting during the computer's turn. `npm test` runs the simulation headlessly
and never renders anything, so it cannot see those defects: both of the input bugs found in
the interface pass were invisible to all 191 tests at the time. They therefore run in CI on
every push, not just wherever someone happens to have a browser. Playwright is a
devDependency for that reason; `npm ci` is enough to run them locally:

```
npx playwright install chromium   # once
npm run verify:release
npm run verify:touch
npm run verify:web
npm run verify:ai
```

`verify:touch` drives Chromium's `Input.dispatchTouchEvent` over CDP, so the browser
synthesises genuine `touchstart` / `touchmove` / `touchend` / `touchcancel` events rather
than mouse events wearing a hat — and it asserts `pointer.wasTouch` afterwards, so a
silent fallback to the mouse cannot report a green "touch works". It also interrupts drags
the four ways a browser really does (a cancelled touch, a release off-canvas, losing
focus, the tab being hidden) and checks that none of them costs a move, a shot or a piece
of ammunition. `TOUCH_OFF=1` disables touch emulation, which is how the suite is shown to
depend on touch actually being delivered.

It additionally dispatches **two simultaneous touch points** and requires the second to be
ignored without disturbing the first, measures every HUD hit area in **CSS pixels** at each
viewport against a 44 px rule, and checks that backgrounding the app pauses the match
without spending anything. The smallest viewport, 640×360, is the shape the whole
touch-target rule is calibrated against: `Phaser.Scale.FIT` scales the 960×540 stage by
0.6667 there, so a control needs 66 *logical* pixels to be 44 *CSS* pixels under a thumb.
Confusing those two units is how a "90×58 button" turns out to be 65×42.

**Nothing here has run on a physical phone.** Device emulation reproduces CSS pixels,
device pixel ratio and touch events; it reproduces nothing about GPU fill rate or thermal
behaviour.

`npm run ai:bench` is the AI's measurement bench. It drives the *same* `AiDriver` the game
does, with the pauses skipped, so what it reports is what ships. Over 12 matches per pairing,
from both sides of the board:

```
Hard   vs Easy     23 / 24
Normal vs Easy     22 / 24
Hard   vs Normal   14 / 24
mirror matchups     6 / 6  — dead even, which is what says this measures skill, not seed
```
