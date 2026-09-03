# Milestone 2 — Status

**Last updated:** 3 September 2026
**Baseline commit:** `feebe57` (= `origin/main`)
**Companion documents:** [`MILESTONE-2-EXECUTION-CONTRACT.md`](./MILESTONE-2-EXECUTION-CONTRACT.md) · [`MILESTONE-2-BASELINE.md`](./MILESTONE-2-BASELINE.md)

This is the living tracker for Milestone 2. **Each session updates its own row and appends to the Decision Log and Deferred Findings before opening its PR.**

---

## Current verified baseline

Captured at `feebe57` on a clean working tree. Full evidence in [`MILESTONE-2-BASELINE.md`](./MILESTONE-2-BASELINE.md).

| Check | Result |
| --- | --- |
| `npm ci` | 61 packages, 62 audited, **0 vulnerabilities** |
| `npm run typecheck` | **exit 0** |
| `npm test` | **228 passed / 228**, 12 files, 43.28 s |
| `npm run feel` | **exit 0** — boulder shove, barrel chain and tidal-wave figures recorded |
| `npm run ai:bench` | **exit 0** — 9 pairings × 12 matches, **0 stalls**, 1 forfeit |
| `npm run build:release` | **exit 0** — `release\PirateGame.html`, **1.42 MB** (1,484,814 bytes) |
| `npm run verify:release` | **PASS** — 16 checks, real browser, real mouse, real `file://` |
| `npm run verify:ai` | **PASS** — 5 checks across easy / normal / hard |

Browser used: Microsoft Edge 152.0.4191.53. Node `v24.20.0`, npm `11.12.1`.

**Known baseline limitations** (carried forward as standing risk): no human visual validation; no touch event dispatched by any instrument; no phone-sized viewport tested; Chromium-only; no mobile hardware performance data; AI bench sample too small to rank Normal vs Hard. See `MILESTONE-2-BASELINE.md` §11.

---

## Sessions

Status values: **Pending** · **In progress** · **Blocked** · **In review** · **Complete**

| # | Session | Status | Commit / branch | Validation evidence | Unresolved blockers | Deferred findings raised |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | Planning & baseline | **Complete** | `dantromp-docs-milestone-2-planning` | All 8 commands pass at `feebe57`; both browser suites PASS | None | See table below (11 raised) |
| 1 | The first five minutes | **Pending** | — | — | — | — |
| 2 | Make the sling delightful | **Pending** | — | — | — | — |
| 3 | Match rhythm, fairness, and rematches | **Pending** | — | — | — | — |
| 4 | Arena variety foundation | **Pending** | — | — | — | — |
| 5 | Treasure creates a mid-match story | **Pending** | — | — | — | — |
| 6 | AI personality and difficulty validation | **Pending** | — | — | — | — |
| 7 | Mobile-readiness gate | **Pending** | — | — | — | — |

### Session detail and acceptance criteria

<details>
<summary><strong>Session 1 — The first five minutes</strong> (Pending)</summary>

**Player outcome:** A first-time player can start a match and complete a valid move-and-attack turn without reading the instructions page or using a keyboard.

**Acceptance criteria**
- [ ] A new player can complete the first turn using pointer/touch only.
- [ ] Every essential keyboard action has an on-screen equivalent.
- [ ] Selected unit, available move, selected weapon, and attack consequence are visible without reading a paragraph.
- [ ] Cancelling never spends movement, ammo, or the turn.
- [ ] A cancelled or interrupted drag always clears its aim line and restores the camera.
- [ ] Existing mouse smoke tests remain green.
- [ ] New browser tests cover pointer cancellation and touch input at desktop **and phone-landscape** viewports.

**Architecture guardrail:** introduce a player-intent boundary (`selectUnit`, `selectWeapon`, `cancel`, `beginAim`, `updateAim`, `releaseAim`, `endTurn`, `openPause`). Mouse, touch, hotkeys, UI buttons and future mobile adapters all invoke the same intents. **Do not turn this into a broad `ArenaScene` rewrite.** The simulation remains the authority.

**Exclusions:** no new weapons, arena, AI strategy, or balance changes; no long scripted tutorial.

**Known starting points from baseline:** Tab and Space are the only keyboard-only actions with no UI equivalent. `pointerupoutside`, `pointercancel`, window `blur` and `visibilitychange` are unregistered. Input lives inline in `ArenaScene.bindInput()`.
</details>

<details>
<summary><strong>Session 2 — Make the sling delightful</strong> (Pending)</summary>

**Player outcome:** Moving, landing a hit, bowling someone toward the sea, and triggering a chain reaction all feel satisfying even when the tactical outcome is small.

**Acceptance criteria**
- [ ] Direct hit, splash hit, shove, crate break, barrel chain, wave hit, landing and drowning are distinguishable **with sound off and with sound on**.
- [ ] The camera shows the important consequence and never strands the player away from the next active pirate.
- [ ] Effects remain smooth during the largest legal barrel chain.
- [ ] Deterministic simulation tests and feel-bench numbers remain unchanged.
- [ ] A small playtest rates sling, explosion and shove satisfaction separately on a five-point scale; each averages **at least 4** before moving on.

**Guardrails:** presentation may consume simulation events but must not change damage, trajectories, settling, or gameplay RNG. Camera shake and flashes need reduced-motion/intensity settings (none exist today). Avoid long non-interactive animations.

**Seam available:** the `SimEvent` union (`explosion`, `damage`, `death`, `launch`, `place`, `shove`, `settle`, `wave`, `phase`, `gameOver`) is already drained one-way by `ArenaScene.consumeEvents()`.

**Gate caveat — read DF-11 before relying on "feel-bench numbers remain unchanged".** The bench is partly arena-coupled and partly not. Confirm the specific figures you gate on trace either to `src\config\tuning.ts` or to an emitted simulation event; the blast and damage figures do (they are read off `explosion` and `damage` events), the arena-geometry-dependent ones may not.
</details>

<details>
<summary><strong>Session 3 — Match rhythm, fairness, and rematches</strong> (Pending)</summary>

**Player outcome:** Turns flow clearly, accidental exits disappear, and finishing a match creates an immediate reason to play again.

**Acceptance criteria**
- [ ] No single click or tap can accidentally abandon an active match.
- [ ] Input stays locked until the next turn is visibly established.
- [ ] Rematches vary normally while an explicit `?seed=` remains exactly reproducible.
- [ ] Post-match stats agree with event history and handle draws and mutual destruction.
- [ ] Median dead time between turns stays under one second, excluding deliberate camera aftermath.

**Note:** the baseline `verify:release` run ended in a genuine **draw** with both teams at 0 hp, so the draw path is real and already exercised. Post-match summary work must handle it.
</details>

<details>
<summary><strong>Session 4 — Arena variety foundation</strong> (Pending)</summary>

**Player outcome:** The same five weapons lead to different decisions because terrain, cover, vertical safety and chain opportunities change.

**Acceptance criteria**
- [ ] Every weapon has at least one valuable use on every arena, but its relative value changes between arenas.
- [ ] Both starting crews have comparable safe opening options.
- [ ] AI completes matches on all arenas without stalls or systematic self-drowning.
- [ ] Arena selection, rematch and random rotation are covered by browser tests.

**Guardrails:** do not copy Nitrome layouts. Keep terrain static and axis-aligned for predictor parity. No arena-specific rule exceptions — differences come from data and geometry. Keep `Two Sisters` as the balanced reference. New arenas: **Powder Run** (tight lanes, barrel chains) and **Crow's Perch** (vertical routes, exposed high ground, meaningful Tidal Wave safety).

**Seam available and confirmed:** `Simulation({ arena })` already accepts an injected arena and calls `validateArena()`. This is a low-risk extension.

**Blocking prerequisite — DF-11.** Resolve the feel bench's arena coupling **before** adding arenas. `tools\feel.ts:30` restates `GROUND_TOP = 440` (the Two Sisters ledge top, `src\game\arena.ts:54` / `:62`) with no shared symbol, and the tidal-wave bench uses the real `createArena()` (line 333) while the other benches use a synthetic range. Add arenas without fixing this and feel-bench output becomes partly meaningless while still reporting green.
</details>

<details>
<summary><strong>Session 5 — Treasure creates a mid-match story</strong> (Pending)</summary>

**Player outcome:** Matches develop a contested objective instead of remaining a sequence of shots from fixed defensive positions.

**Acceptance criteria**
- [ ] Treasure never spawns in water, inside terrain, outside camera bounds, or on unstable prop stacks.
- [ ] Both crews have a plausible route to each spawned treasure.
- [ ] Collection cannot occur twice or award beyond configured caps.
- [ ] AI can collect treasure and still completes valid turns.
- [ ] Playtests show treasure changes at least one movement decision in most matches **without deciding the winner by itself**.

**Guardrails:** no currency, shop, XP, loot rarity, or progression economy. No reward may remove the always-available Cherry Bomb safety net. Treasure randomness must use its **own seeded stream** (`rng.fork()` already supports this).
</details>

<details>
<summary><strong>Session 6 — AI personality and difficulty validation</strong> (Pending)</summary>

**Player outcome:** Easy feels entertaining, Normal feels fair, Hard feels deliberate. Difficulty is visible through behaviour rather than unexplained accuracy.

**Acceptance criteria**
- [ ] No difficulty stalls, takes illegal actions, or bypasses the player's predictor model.
- [ ] Mirror benchmarks remain broadly side-neutral on **every** arena.
- [ ] Higher difficulties outperform lower ones over a **sufficiently large** seeded sample.
- [ ] Human testers can usually identify the chosen difficulty from behaviour after several turns.
- [ ] Hard wins through better decisions, not privileged information or impossible aim.

**Guardrails:** preserve the current search/predictor architecture and friendly-fire weighting. Keep AI search sliced across frames within the existing single-frame budget (`previewsPerTick = 90`, ceiling `12000`).

**Baseline warning:** at n=12 per pairing, Normal vs Hard is 12–12 across both orientations — indistinguishable. Damage-per-turn separates the tiers far more cleanly than win rate (Easy ≈ 4.3–8.6, Normal ≈ 13.7–17.9, Hard ≈ 15.9–21.3). Per the standing verification rule, this session must assert a population floor and report the margin as a number.
</details>

<details>
<summary><strong>Session 7 — Mobile-readiness gate</strong> (Pending)</summary>

The mobile version is a **native wrapper around the existing Phaser game**, not a React Native rewrite. First release is **landscape-only**; portrait is a later product decision, not an automatic responsiveness task.

**Gate criteria — all must hold before any packaging work**
- [ ] All essential play is touch-complete.
- [ ] Landscape layout works at 16:9, 19.5:9, 20:9 and common tablet ratios.
- [ ] Safe-area insets protect controls around notches and home indicators.
- [ ] Interactive targets remain at least ~44 CSS px after scaling.
- [ ] Text remains readable without depending on the desktop keyboard-hint line.
- [ ] Pointer cancellation, app backgrounding, interruption and audio suspension are handled.
- [ ] Pause/resume behaviour is explicit and tested.
- [ ] Settings have a storage abstraction — memory fallback for `file://`, persistent storage for app builds.
- [ ] Build tooling emits **two** targets: the existing single-file desktop release **and** ordinary bundled web assets for the wrapper.
- [ ] Touch smoke tests cover tap, drag, cancel, rapid re-touch, multi-touch rejection, and release over HUD.
- [ ] Performance measured on a mid-range Android device during the worst barrel chain and Tidal Wave.

**Baseline distance to gate:** icon buttons are ~34 px against a 44 px target; hint text is 11 px; there is no resize handler, no persistence, no reduced-motion option, no audio resume on backgrounding, and no touch or small-viewport test anywhere.
</details>

---

## Decision log

Append one row per decision. Never rewrite history — supersede instead.

| Date | Session | Decision | Rationale | Superseded by |
| --- | --- | --- | --- | --- |
| 2026-09-03 | 0 | Begin Milestone 2 with **Session 1 — The first five minutes** | Removes the largest UX and mobile blockers while touching the fewest game rules; success is judged purely on whether a new player can operate the game | — |
| 2026-09-03 | 0 | Treat the **228-test** figure as the Milestone 2 starting count; retire the stale "191" | Measured directly via `vitest --reporter=json` at `feebe57`; matches the roadmap | — |
| 2026-09-03 | 0 | Record browser verification as **performed**, not assumed | Edge 152 was available; `verify:release` (16 checks) and `verify:ai` (5 checks) both ran and passed for real | — |
| 2026-09-03 | 0 | Session 1 must build the **player-intent boundary**; it is confirmed absent, not merely undocumented | Input is inline in `ArenaScene.bindInput()`; making the work additive avoids an `ArenaScene` rewrite | — |
| 2026-09-03 | 0 | Do **not** rank Normal vs Hard from the current AI bench | n=12 per pairing gives 12–12 across both orientations; that is noise, not a signal | — |
| 2026-09-03 | 0 | Keep the desktop single-file release as a first-class target through Milestone 2 | It is the shipped distribution and CI already guards it (asserts `release/` contains exactly one file) | — |
| 2026-09-03 | 0 | Record the feel bench as **two halves with opposite risk profiles**, not one hedge | The blast/damage figures are read off emitted simulation events, which is stronger than importing constants; the arena-geometry figures restate `440` with no shared symbol. Blending them into a single "partly audited" note hid an actionable defect behind an unquantified suspicion | — |
| 2026-09-03 | 0 | **Session 4 must resolve DF-11 before adding arenas**; Session 2 must confirm which feel figures its gate covers | The tidal-wave bench uses the real `createArena()` while the others use a synthetic range, so new arenas would move some feel figures and not others with nothing failing | — |
| 2026-09-03 | 0 | The Stage 0 gate's parity figure may **never** be cited as predictor parity | `tools\stage0\harness.mjs` compares itself to its own inline predictor and never imports `src\core\ballistics.ts`; ADR 0005 documents this and `tests\predictor-parity.test.ts` supersedes it | — |

---

## Deferred findings

Discovered during baseline. **None were fixed** — the baseline changed no product code. Each is assigned to the session that owns it.

| # | Finding | Evidence | Owner | Severity |
| --- | --- | --- | --- | --- |
| DF-01 | **Tab** (cycle unit) and **Space** (disarm / move instead of attack) are keyboard-only with no on-screen equivalent | `src\scenes\ArenaScene.ts`, `bindInput()` | Session 1 | P0 |
| DF-02 | `pointerupoutside`, `pointercancel` and `gameout` are not registered; no window `blur` or `visibilitychange` handler. A drag released off-canvas or interrupted by focus loss leaves `this.drag` set and the aim line drawing every frame | `src\scenes\ArenaScene.ts` pointer registrations | Session 1 | P0 |
| DF-03 | Escape and the Menu icon exit a live match **directly** to the menu, with no pause layer and no confirmation | `src\scenes\ArenaScene.ts` Escape handler and menu button | Session 3 | P0 |
| DF-04 | Instructions screen numbers its steps `1 … 2 … 3`, implying movement must precede attacking; corrected only by a later footer sentence | `src\scenes\InstructionsScene.ts` | Session 1 | P1 |
| DF-05 | No multi-touch rejection and no `addPointer` / `maxPointers` configuration | `src\main.ts` game config | Session 1 / 7 | P1 |
| DF-06 | No `resize` handler; layout is composed once at 960×540 under `Phaser.Scale.FIT`. Icon buttons ~34 px against the 44 px touch target; hint text 11 px | `src\main.ts`, `HUD` group in `src\config\tuning.ts` | Session 7 | P1 |
| DF-07 | Default seed is always `'michy'`, including rematches, so ordinary matches repeat the same AI and presentation randomness | `src\scenes\ArenaScene.ts` seed parsing | Session 3 | P1 |
| DF-08 | No reduced-motion or shake-intensity option; camera shake fires unconditionally on wave start and on every explosion | `src\scenes\ArenaScene.ts` | Session 2 | P1 |
| DF-09 | Audio context is resumed only inside `unlock()`. A context suspended by tab backgrounding is never resumed | `src\audio\sfx.ts` | Session 7 | P2 |
| DF-10 | No persistence layer of any kind (no `localStorage` / `sessionStorage` / IndexedDB); `lastSetup` is a module-scope variable. Deliberate for `file://`, but the mobile gate requires a storage abstraction | `src\scenes\MenuScene.ts` | Session 7 | P2 |
| DF-11 | **Feel bench is partly arena-coupled and partly not.** `tools\feel.ts:30` declares `const GROUND_TOP = 440`, duplicating the Two Sisters rock-ledge top at `src\game\arena.ts:54` and `:62` with **no shared symbol** binding them. The weapon, boulder-shove and barrel-chain benches build synthetic arenas from it (lines 39, 259; used at 52, 225, 286), but the **tidal-wave bench uses the real `createArena()`** (line 333). Adding arenas can therefore move some feel figures and not others, with nothing failing. Not a silent-pass defect today — the synthetic range is intentional — but the "matches the shipped ledge height" intent is undocumented and unenforced | `tools\feel.ts:30`, `:39`, `:259`, `:333`; `src\game\arena.ts:54`, `:62` | **Session 4** (resolve before adding arenas); **Session 2** (confirm which figures its gate covers) | P1 |

**Audit-hygiene item (not product code):** the Stage 0 gate does **not** validate the shipped predictor. `tools\stage0\harness.mjs` never imports `src\core\ballistics.ts`; it restates gravity constants locally (lines 20–21, 37) and integrates its own inline predicted trajectory (lines 445–461), so its parity figure compares the harness to itself. This is documented in `docs\decisions\0005-predictor-resting-contact.md` (lines 153–157) and superseded by `tests\predictor-parity.test.ts`, which imports the real `predictTrajectory`. **No session may quote the Stage 0 figure as predictor parity — cite the parity test.** — *Owner: all sessions, standing.*

---

## Playtest evidence

Automation proves correctness; it cannot prove delight. Per the roadmap, run **at least three short observed playtests after Sessions 1–3**, ideally including someone who has not read the design document. Do not explain the controls unless the player is completely blocked.

**Status: none conducted.** No playtest has been run at any point in Milestone 2.

### Observation record

| Date | Session | Tester (anon) | Read design doc? | Notes |
| --- | --- | --- | --- | --- |
| — | — | — | — | *No playtests conducted yet* |

### Metrics to record per playtest

1. Time from menu to first legal movement.
2. Time from movement landing to first weapon selection.
3. Whether the player understands that firing forfeits an unused move.
4. Number of wrong-unit, wrong-weapon and accidental-cancel actions.
5. Whether damage and deaths are attributed to the correct cause.
6. Any moment producing laughter, surprise, or an unsolicited comment.
7. Match duration and perceived dead time.
8. Whether the player chooses Rematch without being prompted.

### Questions to ask only after the match

- What did you think you could do on a turn?
- Which weapon felt best, and why?
- Was any result surprising in a bad way?
- **What moment do you remember most?**
- **Would you play another match immediately?**

The last two are the true Milestone 2 measurements.

### Satisfaction scores (Session 2 gate — each must average ≥ 4/5)

| Dimension | n | Mean | Meets ≥ 4? |
| --- | ---: | ---: | --- |
| Sling | 0 | — | Not measured |
| Explosion | 0 | — | Not measured |
| Shove | 0 | — | Not measured |

---

## Milestone 2 success criteria

| Criterion | Status |
| --- | --- |
| A first-time player completes a turn without external instruction | Not started |
| The game can be fully played with touch/pointer controls | Not started |
| Sling, explosions and shoves each average ≥ 4/5 for satisfaction | Not measured |
| Most test matches produce at least one memorable event | Not measured |
| At least half of observed players voluntarily choose an immediate rematch | Not measured |
| Three arenas complete reliably in hot-seat and at every AI difficulty | Not started (1 arena today) |
| Existing deterministic, physics, predictor, weapon and release guarantees remain green | **Green at `feebe57`** |
| The desktop single-file build remains supported | **Green at `feebe57`** (1.42 MB) |
