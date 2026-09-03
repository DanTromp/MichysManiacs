# Milestone 2 — Verified Baseline

**Captured:** 3 September 2026
**Commit:** `feebe574484e9b4a2e71488f5010086f307b629a` (`feebe57`) — identical to `origin/main`
**Branch:** `dantromp-docs-milestone-2-planning`, branched from `origin/main`, no upstream at capture time
**Working tree at capture:** clean (`git status --short` produced no output)
**Companion documents:** [`MILESTONE-2-EXECUTION-CONTRACT.md`](./MILESTONE-2-EXECUTION-CONTRACT.md) · [`MILESTONE-2-STATUS.md`](./MILESTONE-2-STATUS.md)

Every figure in this document came from a command run at `feebe57` on this machine, or from a cited source file. Where something could not be verified it is marked **unverified**.

---

## 1. Environment

| Item | Value |
| --- | --- |
| OS | Windows |
| Node | `v24.20.0` |
| npm | `11.12.1` |
| Browser used for Playwright checks | Microsoft Edge `152.0.4191.53` (`msedge` channel) |
| CI runner (for comparison) | `ubuntu-latest`, Node 24, bundled Chromium — `.github\workflows\ci.yml` |

`node_modules` was **absent** at session start, so `npm ci` was required rather than optional.

---

## 2. Command results

All eight commands were run. All eight passed. No command was skipped, and no result is estimated.

| # | Command | Exit | Result |
| --- | --- | --- | --- |
| 1 | `npm ci` | 0 | `added 61 packages, and audited 62 packages in 10s` · `found 0 vulnerabilities` |
| 2 | `npm run typecheck` | 0 | `tsc --noEmit`, no output |
| 3 | `npm test` | 0 | `Test Files 12 passed (12)` · `Tests 228 passed (228)` · `Duration 43.28s` |
| 4 | `npm run feel` | 0 | Full feel report produced; excerpt in §4 |
| 5 | `npm run ai:bench` | 0 | 12 matches per pairing, 9 pairings; full table in §5 |
| 6 | `npm run build:release` | 0 | `release/PirateGame.html  1.42 MB` |
| 7 | `npm run verify:release` | 0 | `RELEASE SMOKE TEST: PASS` — 16 checks |
| 8 | `npm run verify:ai` | 0 | `AI SMOKE TEST: PASS` — 5 checks across 3 difficulties |

> **Note on command 6.** PowerShell surfaced a `NativeCommandError` record while running `build:release`. This is PowerShell treating Vite's ordinary stderr progress output as an error stream; the process exit code was `0` and the artefact was produced correctly. It is not a build failure.

---

## 3. Test count and distribution

**228 tests across 12 files.** Verified with `vitest --reporter=json`; the JSON report was written outside the repository and deleted afterwards.

| Test file | Tests |
| --- | ---: |
| `tests\weapons.test.ts` | 41 |
| `tests\ai.test.ts` | 37 |
| `tests\simulation.test.ts` | 29 |
| `tests\regressions.test.ts` | 19 |
| `tests\turn.test.ts` | 19 |
| `tests\combat.test.ts` | 18 |
| `tests\ballistics.test.ts` | 14 |
| `tests\muzzle.test.ts` | 12 |
| `tests\predictor-parity.test.ts` | 12 |
| `tests\feel.test.ts` | 10 |
| `tests\stage0-physics-gate.test.ts` | 10 |
| `tests\rng.test.ts` | 7 |
| **Total** | **228** |

> **Correction to prior figures.** The Milestone 2 task brief referred to "191 unit tests". That figure is stale. The measured count at `feebe57` is **228**, which matches the roadmap. Any future claim about test coverage should cite 228 as the Milestone 2 starting point.

**What these 228 tests do not do:** they render nothing and dispatch no input. The suite is headless, never mounts Phaser, never rasterises a frame, and never sends a pointer or key event. Both input defects found during Milestone 1 were invisible to all of them. This is the single most important limitation of the automated baseline.

---

## 4. Feel bench

`npm run feel` exits 0 and produces a full report. Key figures captured at `feebe57`:

**Boulder shove** — thrower at `x=200`, full power, lands at ~720 and rolls on:

| Victim at | In path? | Shoved | Damage | Drowned |
| ---: | --- | ---: | ---: | --- |
| 560 | over | 0 | 0.0 | no |
| 660 | over | 0 | 0.0 | no |
| 740 | roll | 275 | 20.0 | no |
| 800 | roll | 61 | 11.7 | no |
| 860 | roll | 6 | 0.0 | no |

Against a pirate on the lip of a drop at `x=700`: survives on 28 hp at 600; **drowns** at 640 and 670.

**Barrel chain** — a cherry bomb dropped on the left-hand barrel of a line of 4 (barrel hp 6, blast r138, 15.5 dmg, 7-frame fuse):

| Spacing | Detonated | Frames | Damage at far end |
| ---: | ---: | ---: | ---: |
| 60 | 4/4 | 55 | 14.0 |
| 80 | 4/4 | 59 | 10.2 |
| 110 | 1/4 | 91 | 0.0 |
| 150 | 1/4 | 31 | 0.0 |

**Tidal wave** — shipped push mode is `sweep`. Crest `y = 406` (waterline 664 − 258). Units at `y 425` are caught; units at `y 285` are safe on high ground. Cast by either team: **own losses 0, foe losses 0**, delivering the intended symmetric 23 own / 24 enemy risk. The alternative `outward` mode drowns the caster's own low-spawned pirate and is not shipped.

These numbers are the regression reference. Per the contract, an unexplained change to any of them is a regression until proven otherwise.

---

## 5. AI benchmark

`npm run ai:bench` — 12 matches per pairing, verbatim output at `feebe57`:

```
team0 vs team1        t0 wins  t1 wins  draws  stalls  avg turns  self-kills  forfeits  dmg/turn t0  t1  worst ms
------------------------------------------------------------------------------------------------------------------------
easy vs easy                7        4      1       0       12.2         2/0         0          8.6 8.2       150
easy vs normal              0       12      0       0        8.3         2/0         0          4.315.8        54
easy vs hard                0       12      0       0        6.4         3/0         0          5.819.1        36
normal vs easy             10        2      0       0       10.0         0/3         1         13.7 6.0        19
normal vs normal            6        6      0       0        7.7         0/0         0         17.9 6.7        21
normal vs hard              5        7      0       0        6.8         0/0         0         17.512.5        30
hard vs easy               11        1      0       0        6.4         0/0         0         20.7 5.7        35
hard vs normal              7        5      0       0        6.9         0/0         0         15.9 7.6        25
hard vs hard                6        6      0       0        5.3         1/0         0         21.311.8        26
```

**Readings against the roadmap's P2 finding, which this run confirms:**

- **Normal and Hard are not distinguishable by win rate.** `normal vs hard` is 5–7 and `hard vs normal` is 7–5. Across 24 matches that is 12–12. Session 6 must not treat win rate alone as evidence of difficulty identity.
- **Both dominate Easy decisively.** `easy vs normal` and `easy vs hard` are both 0–12.
- **Mirror pairings are side-neutral.** `normal vs normal` 6–6, `hard vs hard` 6–6; `easy vs easy` 7–4–1 is within noise at n=12.
- **No stalls anywhere.** One forfeit, in `normal vs easy`.
- **Easy self-kills.** Easy drowns or blasts itself 2–3 times per pairing; Normal and Hard essentially never do (one self-kill in `hard vs hard`).
- **Damage per turn separates the tiers more cleanly than wins do** — Easy ≈ 4.3–8.6, Normal ≈ 13.7–17.9, Hard ≈ 15.9–21.3. This is a more promising discriminator for Session 6 than the win column.
- **Worst-frame cost is 150 ms in `easy vs easy`**, otherwise ≤ 54 ms. Worth watching against the existing per-frame budget.

**Sample-size caveat, per the standing verification rule:** n = 12 per pairing. A 7–5 split is not a signal. Session 6 needs a materially larger seeded sample before claiming any difficulty ordering, and must state the margin as a number.

---

## 6. Release build

| Item | Value |
| --- | --- |
| Artefact | `release\PirateGame.html` |
| Size | **1,484,814 bytes = 1.42 MB** |
| Gzip (reported by Vite) | 393.25 kB |
| Modules transformed | 20 |
| Build time | 960 ms |
| Form | Single file, classic script, all assets inlined, nothing fetched at runtime |
| File count in `release/` | 1 (plus `release\shots\` screenshots created later by the verify tools) |

`release/` is listed in `.gitignore`, which is why the working tree stayed clean through the build and both browser runs.

---

## 7. Browser verification — performed, not assumed

A usable browser **was** available, so both Playwright suites ran for real. This is direct evidence, not an inference from the unit suite.

### `npm run verify:release` — PASS (16 checks)

Served from `file://`, real mouse input, real canvas:

`served from file://` · `canvas rendered` · `menu reachable` · `instructions reachable` · `hot seat selectable from the menu` · `play starts the arena` · `buttons hit what they show` · `a drag released over the HUD reaches the scene` · `a real mouse drag moved the pirate` · `no move after firing` · `every weapon fired` · `reached the win screen` · `rematch rebuilds the arena` · `armed weapon cleared on handover` · `escape returns to the menu` · `no console errors`

Notable observed behaviour: all five weapons fired (`cherryBomb, dynamite, boulder, crates, tidalWave`); the run ended in a legitimate **draw** (`winner null, draw true`) with both teams at 0 hp, and the win screen handled it. Pirates drowned during their own movement slings on several turns — this is legal play, not a defect, but it is a readability signal for Sessions 1 and 2.

### `npm run verify:ai` — PASS (5 checks)

`every difficulty reached a win screen` · `the player is locked out during the computer turn` · `the computer visibly thinks before acting` · `the computer shows its aim before firing` · `no console errors`

Match outcomes: easy — player won in 10 turns (hp 32/0); normal — **computer won** in 5 turns (hp 0/38); hard — player won in 14 turns (hp 1/0).

---

## 8. Confirmed architectural seams

Each row was verified by reading the cited source. Two read-only audit subagents supplied candidate evidence; disputed items were re-checked directly.

| Seam | Status | Evidence |
| --- | --- | --- |
| Fixed 1/60 step | **Confirmed** | `FIXED_DT_MS = 1000 / 60`, `src\config\tuning.ts` ~line 20. Consumed by the accumulator in `src\scenes\ArenaScene.ts` (`while (accumulator >= FIXED_DT_MS && steps < 6)`), capped at 6 steps per frame. |
| Headless simulation | **Confirmed** | `src\game\simulation.ts` imports only `../config/tuning`, `../core/matter`, `../core/rng`, `../core/ballistics`, `./combat`, `./arena`, `./turn`. No Phaser import, no DOM access. |
| **Arena injection** | **Confirmed — ready for Session 4** | `SimOptions { matter, rng, arena?, startingTeam? }`; `this.arena = opts.arena ?? createArena()` followed by `validateArena(this.arena)`, `src\game\simulation.ts`. `Arena` interface (`name, width, height, waterLine, terrain, spawns, props`) and `createArena()` in `src\game\arena.ts`. A catalogue can pass a different arena with no simulation change. |
| Single tuning module | **Confirmed** | `src\config\tuning.ts` (1400 lines). Exported groups include `WORLD`, `VIEW`, `PHYSICS`, `BLAST`, `MATERIALS`, `UNIT`, `SLING`, `AIM`, `WEAPONS`, `TURN`, `CAMERA`, `AUDIO`, `HUD`, `TEAMS`, `DIFFICULTIES`, `AI`. Spot-grepping distinctive values (`1440`, `11.2`, `0.85`, `168`, `12.5`) found **no duplicated literals** elsewhere in `src\` or `tools\`. |
| Seeded RNG, separate streams | **Confirmed** | `src\core\rng.ts` exposes `fork(label)`. `ArenaScene` forks `sim` for the simulation and `ai-<difficulty>` for the brain. Default seed is `'michy'`; `?seed=` is parsed from `URLSearchParams` in `ArenaScene`. `?aiPace=` is also honoured. |
| Shared ballistic predictor | **Confirmed** | `src\core\ballistics.ts` (`predictTrajectory`, `solveSling`, `clearOffsetAlong`). Both the player aim line and the AI reach it through `Simulation.previewSling()`, so neither can drift from the other. |
| Simulation → presentation events | **Confirmed** | `SimEvent` union in `src\game\simulation.ts`: `explosion`, `damage`, `death`, `launch`, `place`, `shove`, `settle`, `wave`, `phase`, `gameOver`. Drained by `ArenaScene.consumeEvents()` via `sim.drainEvents()`. One-way; no back-channel into the simulation. Session 2 can hang presentation off this safely. |
| Weapon registry | **Confirmed** | `WEAPONS` record in `src\config\tuning.ts`, `satisfies Record<WeaponId, Weapon>`; union `Weapon = ThrownWeapon \| PlacedWeapon \| GlobalWeapon`. Five weapons. Per-team ammo held in `Simulation` (`cherryBomb` unlimited; dynamite 3, boulder 3, crates 6, tidalWave 1). |
| AI work slicing | **Confirmed** | `src\game\ai.ts`: `AiBrain`, resumable `AiTurnPlanner` (stages `coarse`, `refine`, `robust`, `move`, `done`), and `AiDriver.tick(dtMs)`. Budget `AI.search.previewsPerTick = 90` with a `maxPreviews = 12000` ceiling. Difficulties `easy \| normal \| hard` in `DIFFICULTIES`. |
| **Player-intent boundary** | **ABSENT — Session 1 must create it** | Input is handled inline in `ArenaScene.bindInput()` (~lines 560–718 of a 1579-line class) and calls `sim.*` directly. There is no `selectUnit` / `selectWeapon` / `cancel` / `beginAim` / `updateAim` / `releaseAim` / `endTurn` / `openPause` layer. Input and rendering share one class. |

### Source inventory (largest first)

| Lines | File |
| ---: | --- |
| 1712 | `src\game\ai.ts` |
| 1579 | `src\scenes\ArenaScene.ts` |
| 1400 | `src\config\tuning.ts` |
| 1171 | `tests\ai.test.ts` |
| 1170 | `src\game\simulation.ts` |
| 672 | `tests\weapons.test.ts` |
| 615 | `tools\verify-release.mjs` |
| 566 | `tools\verify-ai.mjs` |
| 486 | `src\core\ballistics.ts` |
| 476 | `src\ui\kit.ts` |

Remaining `src\`: `render\art.ts` 383 · `scenes\MenuScene.ts` 365 · `game\turn.ts` 299 · `audio\sfx.ts` 191 · `game\combat.ts` 170 · `scenes\InstructionsScene.ts` 158 · `core\matter.ts` 138 · `game\arena.ts` 132 · `core\rng.ts` 60 · `main.ts` 33.

---

## 9. UX, input and mobile-readiness baseline

Verified state at `feebe57`. These are **findings, not defects to fix now** — they are the raw material for Sessions 1, 3 and 7.

| Area | Verified state |
| --- | --- |
| Viewport | `960 × 540` logical (`VIEW` in tuning). `Phaser.Scale.FIT` with `CENTER_BOTH`, in `src\main.ts`. **No `resize` handler anywhere.** |
| Keyboard-only, no on-screen equivalent | **Tab** (cycle unit) and **Space** (disarm / move instead of attack). All other actions — weapons 1–5, End turn, Menu, Mute, Rematch — have clickable equivalents. |
| Pointer events registered | `pointermove`, `pointerdown`, `pointerup` only. |
| Pointer events **not** registered | `pointerupoutside`, `pointercancel`, `gameout`. No window `blur` handler, no `visibilitychange` handler, no multi-touch rejection, no `addPointer` / `maxPointers` configuration. |
| Stranded-drag risk | If a drag begins and the pointer releases outside the canvas, or the window loses focus, no handler clears `this.drag`. The aim line keeps drawing every frame while `drag.active` is true, until the next canvas `pointerdown`. |
| HUD touch targets | Weapon buttons `90 × 58` px; icon buttons (sound, menu) radius 17 → **~34 px diameter**; hit padding 8 px. Confirms the roadmap's 34 px figure. |
| HUD text sizes | Status text **13 px**, hint text **11 px**, team label 13 px, banner 17 px — at 960×540 logical. Confirms the roadmap's 11 px figure. |
| Pause / exit | **No pause overlay and no confirmation.** Escape with nothing armed calls `scene.start('menu')` directly; the Menu icon button does the same. Rematch and Main menu on the game-over overlay are also unconfirmed. |
| Onboarding | `src\scenes\InstructionsScene.ts` (158 lines), reachable from the menu. **No in-match onboarding, tutorial, or contextual teaching.** In-match hint text is contextual advice plus keyboard shortcuts. |
| Rule wording | The instructions footer is **correct**: "You may fire before or after moving — but once you have fired, your move is gone." However the screen numbers its steps `1 ONE free throw … 2 ONE weapon action … 3 Turn ends`, which reads as a mandatory order and is only corrected by that later footer. Session 1 owns unifying this to the agreed two-step rail. |
| Persistence | **None.** No `localStorage`, `sessionStorage`, or IndexedDB. `lastSetup` is a module-scope variable in `src\scenes\MenuScene.ts`, deliberately memory-only because `localStorage` is unreliable under `file://` (documented in `docs\DESIGN.md`). All state is lost on reload. |
| Audio lifecycle | `src\audio\sfx.ts` creates the `AudioContext` lazily in `unlock()` and calls `ctx.resume?.()` there. **No resume on `visibilitychange` or window focus**, so a context suspended by backgrounding is not recovered. Mute and volume are pointer-reachable. |
| Accessibility | **None found.** No reduced-motion setting, no camera-shake intensity control, no contrast option, no ARIA. Camera shake is unconditional on wave start and on explosions. |
| Existing browser tests | `tools\verify-release.mjs` and `tools\verify-ai.mjs`, both at a **1200 × 760** viewport, both **mouse-only**. **No test dispatches a touch event. No test uses a phone-sized viewport.** Pointer-outside-canvas, blur, and `visibilitychange` are untested. |

---

## 10. CI baseline

`.github\workflows\ci.yml`, `ubuntu-latest`, Node 24, 40-minute timeout, concurrency-cancelling per ref. Steps: `npm ci` → `typecheck` → `test` → `build:release` → assert `release/` contains exactly one file → install Chromium → `verify:release` → `verify:ai` (with `AI_PACE=14`, `AI_MAX_TURNS=40`) → upload screenshots and the artefact.

CI already runs the full validation matrix from the contract, including both browser suites. A session cannot pass CI while skipping browser evidence.

---

## 11. Limitations of this audit

Stated plainly, so no later session mistakes absence of evidence for evidence of absence.

1. **No human visual validation.** Both Playwright suites passed and screenshots were written to `release\shots\`, but **no human inspected a single frame**. Nothing here claims the game *looks* correct — only that it boots, renders a canvas, accepts input, and completes matches without console errors.
2. **No touch validation whatsoever.** No existing instrument dispatches a touch event. Every claim about touch behaviour in this document is a claim about *code that is absent*, verified by grep, not a claim about observed behaviour.
3. **No small-viewport validation.** Both browser suites run at 1200 × 760. Behaviour at phone-landscape ratios (16:9, 19.5:9, 20:9) is **unverified**.
4. **Single browser engine.** Verification ran on Edge 152 (Chromium). Firefox and WebKit are **unverified**. CI uses bundled Chromium, so the project has no non-Chromium evidence at all.
5. **No performance measurement on real mobile hardware.** The mobile gate requires measurement on a mid-range Android device during the worst barrel chain and Tidal Wave. This has **not** been done and cannot be done from this environment.
6. **AI benchmark sample size is 12 per pairing.** Adequate to show no stalls; **inadequate** to rank Normal against Hard. Do not cite the 5–7 / 7–5 splits as evidence of anything.
7. **The feel bench has two halves with opposite risk profiles. Do not blend them into one hedge.**

   **(a) The blast/damage side is sound — stronger than importing from tuning.** `blastRadius` is read off an emitted `explosion` **simulation event** (`boom.radius`, `tools\feel.ts:193`); `worstHit` is reduced from emitted `damage` events (lines 180–183); `predicted` comes from `preview.trajectory.impact.x`, the simulation's own preview through the shared predictor (line 184); and the printed barrel constants come from `MATERIALS.barrel.hp / .blast.radius / .blast.maxDamage / .chainDelayFrames` (lines 315–316). An observed value cannot drift from the simulation, whereas a copied constant can. This half is not exposed to the Milestone 1 restated-literals class at all.

   **(b) The arena geometry side carries a real, cited coupling risk.** `tools\feel.ts:30` declares `const GROUND_TOP = 440`. That value duplicates the top of the Two Sisters rock ledge, `src\game\arena.ts:54` and `:62` (`{ x: 74, y: 440, ... }` and `{ x: 1074, y: 440, ... }`). There is **no shared symbol** binding them — `arena.ts` does not export a ground-height constant; both files independently state `440`.

   Stated precisely, because the distinction changes who must act: the bench builds *deliberately synthetic* arenas from `GROUND_TOP` (`rangeArena()` at line 39, and a second 700-wide ledge at line 259 — "a featureless flat range: nothing to bounce off but the floor"). So this is **not** a silent-pass instrument defect in the strict Milestone 1 sense; changing Two Sisters does not make the bench *wrong*, because the bench is not trying to track Two Sisters. What it does is make the bench **silently less representative** of shipped play, while still reporting green. The `440` was evidently chosen to match the real ledge height, and that intent is undocumented and unenforced.

   **(c) A mixed-mode hazard neither half predicts, found while checking (b).** The weapon, boulder-shove and barrel-chain benches use the synthetic `rangeArena()` (lines 52, 225, 286), but the **tidal-wave bench uses the real `createArena()`** (line 333). Feel-bench output is therefore *partly* arena-coupled and *partly* not. When Session 4 adds `Powder Run` and `Crow's Perch`, the tidal-wave figures can move while the others cannot — so "feel-bench numbers remain unchanged" is ambiguous as a gate until this asymmetry is resolved.

   **Ownership:** Session 4 must resolve `GROUND_TOP` and the mixed-mode split **before** adding arenas. Session 2 must confirm that the specific figures it gates on trace either to tuning or to emitted events. Tracked as **DF-11**.
8. **The Stage 0 gate does *not* validate the shipped predictor, and its parity figure must never be quoted as if it does.** `tools\stage0\harness.mjs` imports only `MATERIALS` and `UNIT` from tuning (line 14) and **never imports `src\core\ballistics.ts` at all**. It declares its own local `WORLD` restating `gravityY: 1, gravityScale: 0.001` (lines 20–21), its own `gravityPerFrame()` (line 37), and integrates its predicted trajectory inline (lines 445–461). So the gate compares the harness against **its own inline predictor**, not against the code that draws the player's aim line. This is documented honestly in `docs\decisions\0005-predictor-resting-contact.md` (lines 153–157) and superseded by `tests\predictor-parity.test.ts`, which does import `predictTrajectory` from `src\core\ballistics` and measures real parity against live Matter. **Cite the parity test, never the Stage 0 figure, for predictor parity.** One related note, stated precisely rather than alarmingly: `errorPx` falls back to `Infinity` when a sample fails to land (line 476) and feeds `Math.max(...)` (line 480). For a *maximum* threshold that sentinel fails loudly, which is the safe direction — it is not a silent-pass hazard. It is flagged only so nobody later reuses the pattern for a minimum, where it would be.
9. **Line counts and seam claims derive from reading, not execution.** Two read-only subagents produced the candidate evidence. Where they disagreed — `src\scenes\InstructionsScene.ts`, reported as both 158 and 182 lines — the figure was re-measured directly (**158**). Other unreconciled details may carry similar small errors; cite the source file, not this document, when precision matters.
10. **No security or dependency-risk review.** `npm ci` reported 0 vulnerabilities; nothing beyond that was examined.
11. **The 228 tests render nothing and dispatch no input.** Repeated here because it is the limitation most likely to be forgotten: a green `npm test` says nothing about whether a control can be clicked, reached, or cancelled.

---

## 12. What this baseline authorises

- **Session 1 is safe to begin.** All eight validation commands pass at `feebe57`. The arena, RNG, tuning, predictor and event seams needed by later sessions are confirmed present. The player-intent boundary Session 1 must build is confirmed absent, so the work is additive rather than a rewrite.
- Every figure above is the reference point. A session that changes any of them must say which, and why.
