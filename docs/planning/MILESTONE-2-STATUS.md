# Milestone 2 — Status

**Milestone status: COMPLETE — NOT READY.**
**Last updated:** 4 September 2026
**Baseline commit:** `feebe57` (= `origin/main` at the time of the baseline; the planning docs landed as `fdf5c39`)
**Companion documents:** [`MILESTONE-2-EXECUTION-CONTRACT.md`](./MILESTONE-2-EXECUTION-CONTRACT.md) · [`MILESTONE-2-BASELINE.md`](./MILESTONE-2-BASELINE.md)

All seven sessions are Complete. The milestone is **not Ready**, and the distinction is deliberate:

- **DF-28 is blocked.** No physical mobile device has ever run this game. Chromium
  emulation cannot establish physical-device performance, thermal behaviour, memory
  pressure, real browser-chrome behaviour, or genuine touch feel. Session 7's eleventh
  gate criterion is recorded as **Blocked — not Passed, and not Failed.**
- **No structured human playtest was performed anywhere in Milestone 2.** DF-16 was closed
  by explicit product-owner authority, not by measurement.
- **First-time human comprehension remains unvalidated.** The automated interaction path is
  proven; that is a different claim.
- **Powder Run carries a measured 32.5-point mirror-side bias**, and arena, AI, predictor
  and subjective gameplay questions remain deferred (DF-20, DF-25, DF-26, DF-29 – DF-31).

**Physical-device playtesting is the next separate activity required to move Milestone 2
from Not Ready to Ready.** Nothing in the codebase blocks it.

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

### Verified after Session 1

Captured on the Session 1 branch, built from `fdf5c39`. Browser: Microsoft Edge 152. Node `v24.20.0`, npm `11.12.1`.

| Check | Result | Change from baseline |
| --- | --- | --- |
| `npm ci` | 61 packages, 62 audited, **0 vulnerabilities** | unchanged |
| `npm run typecheck` | **exit 0** | unchanged |
| `npm test` | **250 passed / 250**, 13 files | **+22 tests, +1 file** (`tests/intents.test.ts`) |
| `npm run feel` | **exit 0** | unchanged — no gameplay or physics value was touched |
| `npm run ai:bench` | **exit 0** — 9 pairings × 12 matches, **0 stalls**, 1 forfeit | unchanged |
| `npm run build:release` | **exit 0** — `release\PirateGame.html`, **1.43 MB** | +~10 KB |
| `npm run verify:release` | **PASS** — 16 checks | unchanged count; one check's fixture updated, discriminator preserved |
| `npm run verify:touch` | **PASS** — **74 checks, 37 per viewport, 2 viewports** | **new** |
| `npm run verify:ai` | **PASS** — 5 checks across easy / normal / hard | unchanged |

**CI is green** on Linux + bundled Chromium, which is a different browser and a different machine from the local Edge run. It took four attempts, and each failure was in the *instrument*, not the game — recorded below, because two of them were the exact "green assertion that measures the wrong thing" the standing rule exists for.

**Three of the baseline's six standing limitations are now closed:** an instrument dispatches real touch events; a phone-sized viewport (844×390) is tested; and a full turn has been completed with pointer input only. **Three remain:** no human visual validation (DF-16), Chromium-only, and no mobile hardware performance data.

### Verified after Session 7

Captured on the Session 7 branch. Browser: Microsoft Edge. Node `v24.20.0`, npm `11.12.1`.

| Check | Result | Change from Session 6 |
| --- | --- | --- |
| `npm ci` | 61 packages, 62 audited, **0 vulnerabilities** | unchanged |
| `npm run typecheck` | **exit 0** | unchanged |
| `npm test` | **571 passed / 571**, 24 files | **+102 tests, +3 files** (`hudLayout`, `settings`, `multitouch`) |
| `npm run feel` | **exit 0** | unchanged — no gameplay or physics constant was touched |
| `npm run ai:bench:all` | **PASS** — 324 games, 3 arenas, **0 stalls, 0 refusals** | unchanged |
| `npm run build:release` | **exit 0** — `release\PirateGame.html`, **1.48 MB** | +~20 KB (safe-area CSS, layout module, storage, settings) |
| `npm run build:web` | **exit 0** — `dist\`, **2 files, 1.47 MB** | **new — the second build target** |
| `npm run verify:release` | **PASS — 21/21** | unchanged |
| `npm run verify:release:phone` | **PASS — 21/21 at 844×390** | **new (DF-14)** |
| `npm run verify:arenas` | **PASS — 11/11** | unchanged |
| `npm run verify:touch` | **PASS — 232 checks across 3 viewports** | **+154 checks, +1 viewport (640×360)** |
| `npm run verify:web` | **PASS — 91 checks across 7 viewports** | **new** |
| `npm run verify:ai` | **PASS — 5/5** | unchanged |
| `npm run verify:ai:phone` | **PASS — 5/5 at 844×390** | **new (DF-14)** |
| `npm run falsify:mobile` | **PASS — 13 mutations, 13 caught** | **new** |

**Not run, and not claimable:** any measurement on physical mobile hardware. See DF-28.

---

## Sessions

Status values: **Pending** · **In progress** · **Blocked** · **In review** · **Complete**

| # | Session | Status | Commit / branch | Validation evidence | Unresolved blockers | Deferred findings raised |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | Planning & baseline | **Complete** | `dantromp-docs-milestone-2-planning` | All 8 commands pass at `feebe57`; both browser suites PASS | None | See table below (11 raised) |
| 1 | The first five minutes | **Complete** | merged as `0e6bad9` (PR #6) | All 9 commands pass: typecheck exit 0; **250 tests / 13 files**; `verify:release` **16/16 PASS**; **`verify:touch` 74/74 PASS across 2 viewports**; `verify:ai` 5/5 PASS; feel + ai:bench unchanged. **15 guards each shown failing against the code they target**, in 7 falsification runs. **CI green** on Linux + Chromium | None. **No human playtest yet** — automation cannot prove the coach reads well to a first-time player | DF-12 … DF-16 (5 raised, none fixed) |
| 2 | Make the sling delightful | **Complete** | merged as `4d6d9d7` (PR #7) | **All 9 commands pass:** typecheck exit 0; **250 tests / 13 files (unchanged)**; `npm run feel` exit 0 (all figures unchanged); `npm run ai:bench` exit 0 (unchanged); `npm run build:release` exit 0 (1.43 MB); `npm run verify:release` **16/16 PASS**; `npm run verify:ai` **5/5 PASS**. **No console errors.** Browser: Microsoft Edge 152.0.4191. | None. AC5 closed by product-owner sign-off (DF-16) — the three satisfaction ratings were never scored, so the ≥4/5 threshold is unevidenced rather than met | None new — DF-08 (reduced-motion) is pre-assigned to Session 2 and deliberately deferred to Session 7 |
| 3 | Match rhythm, fairness, and rematches | **Complete** | merged as `47c829b` (PR #8) | typecheck exit 0; **296 tests / 18 files**; feel + AI bench unchanged (0 stalls, 1 forfeit); release build **1.44 MB**; `verify:release` **21/21**; `verify:touch` **78/78 across 2 viewports**; `verify:ai` **5/5**. Browser: Microsoft Edge **152.0.4191.53**. **CI green** on Linux + Chromium. **11 guards shown failing against the code they target** | **No human playtest** — automated checks do not prove perceived rhythm or summary readability | DF-17 (closed as accepted seam), DF-18 (closed) |
| 4 | Arena variety foundation | **Complete** | merged as `007175a` (PR #9) | typecheck exit 0; **365 tests / 19 files**; `npm run feel` exit 0 (DF-11 resolved); `npm run ai:bench:all` **324 games across 3 arenas, 0 stalls, 0 refusals**; release build **1.44 MB**, provenance over 31 inputs; `verify:release` **21/21**; `verify:arenas` **11/11**; `verify:touch` **78/78 across 2 viewports**; `verify:ai` **5/5**. Browser: Microsoft Edge **152.0.4191.53**. **CI green** | None. AC1/AC2 closed by product-owner sign-off (DF-16), not by measured playtest | DF-20 open (fix attempted and reverted); DF-21, DF-19, DF-11 closed |
| 5 | Treasure creates a mid-match story | **Complete** | merged as `5939bb9` (PR #11) | typecheck exit 0; **431 tests / 20 files**; `npm run feel` **byte-identical to baseline**; `npm run ai:bench:all` **PASS — 324 games, 3 arenas, 0 stalls, 0 refusals**; release build **1.46 MB**, provenance over 32 inputs; `verify:release` **21/21**; `verify:arenas` **11/11**; `verify:touch` **78/78 across 2 viewports**; `verify:ai` **5/5**. Browser: Microsoft Edge **152.0.4191.53**. **CI green** on Linux + Chromium (both the push and pull_request runs). **12 guards shown failing against the code they target.** | None blocking. **No human playtest** — whether a chest actually changes how a person plays is the one thing automation cannot settle, and AC5's first half is deliberately unticked | DF-22, DF-23, DF-24, DF-25 raised |
| 6 | AI personality and difficulty validation | **Complete** | `dantromp-session-6-ai-difficulty-validation` | typecheck exit 0; **469 tests / 21 files**; `npm run feel` **byte-identical to baseline**; `npm run ai:bench:all` **PASS — 324 games, 0 stalls, 0 refusals**; neutral `matrix-*` seed set also **0/324** (baseline 2/324); `npm run ai:matrix` **1080 games, 0 refused actions**, difficulty ordering monotonic at ±1.3–2.7% (1se); release build **1.46 MB**, provenance over 32 inputs; `verify:release` **21/21**; `verify:arenas` **11/11**; `verify:touch` **78/78 across 2 viewports**; `verify:ai` **5/5**. Browser: Microsoft Edge. **13 mutations shown caught, 1 declared redundant and checked as such** | None blocking. **No human retest** — the difficulty-recognition criterion is explicitly open, and mirror side bias is measured at 32.5 points and left open as a pre-existing arena/turn-order property | DF-26 raised (AI never throws dynamite); DF-22, DF-23, DF-24, DF-27 closed |
| 7 | Mobile-readiness gate | **Complete** | `dantromp-mobile-readiness-gate` | typecheck exit 0; **571 tests / 24 files**; `npm run feel` exit 0 (no gameplay or physics constant touched); `npm run ai:bench:all` **PASS — 324 games, 0 stalls, 0 refusals**; release build **1.48 MB**, provenance over **39** inputs; **`npm run build:web` — the second target, 2 files, 1.47 MB**; `verify:release` **21/21 at desktop AND at 844×390**; `verify:arenas` **11/11**; `verify:touch` **232/232 across 3 viewports** (1200×760, 844×390, **640×360**); `verify:web` **84/84 across 7 landscape viewports**; `verify:ai` **5/5 at desktop AND at 844×390**. **13 headless mutations caught by `npm run falsify:mobile`, plus 5 browser guards shown failing.** Browser: Microsoft Edge | None blocking. **No physical device has run this build** — every figure is browser device-emulation, and the performance criterion is Blocked, not met | DF-28, DF-29, DF-30 raised; DF-05, DF-06, DF-08, DF-09, DF-10, DF-12, DF-13, DF-14, DF-15 closed |

### Session detail and acceptance criteria

<details>
<summary><strong>Session 1 — The first five minutes</strong> (In review)</summary>

**Player outcome:** A first-time player can start a match and complete a valid move-and-attack turn without reading the instructions page or using a keyboard.

> **Evidence boundary on that outcome, recorded 4 September 2026.** **Automated interaction path proven; first-time human comprehension remains unvalidated.** `verify:touch` proves the interaction path *functions* — a whole turn completed by finger alone, at three viewports, with zero keyboard events. It does not prove that a new human player *understands* the controls without guidance, because the instrument already knows which pixel to touch. Nothing in this milestone has measured comprehension.

**Acceptance criteria**
- [x] A new player can complete the first turn using pointer/touch only. — **The interaction path is proven, not the comprehension.** `verify:touch` plays a whole turn (tap a mate → touch drag to sling → tap Cherry Bomb → touch drag to throw) with zero keyboard events, now at three viewports. It demonstrates the path is reachable and costs nothing; it cannot demonstrate that an unguided human finds it.
- [x] Every essential keyboard action has an on-screen equivalent. — Tab → tap the mate; Space → the Cancel pill and tapping the armed weapon again; Enter → End turn; Escape → Cancel then the Menu icon; 1–5 → the weapon bar; M → the sound icon; R → Rematch. The hint line now reads "shortcuts:", because that is what they are.
- [x] Selected unit, available move, selected weapon, and attack consequence are visible without reading a paragraph. — the two-step action rail (`1 MOVE (optional) → 2 ATTACK`, available/active/spent) replaced the "…move: ready" sentence.
- [x] Cancelling never spends movement, ammo, or the turn. — asserted at both viewports for all four interruption paths, and again headlessly in `tests/intents.test.ts`.
- [x] A cancelled or interrupted drag always clears its aim line and restores the camera. — zoom measured back from **0.9403 → 0.9999** against a **0.995** floor.
- [x] Existing mouse smoke tests remain green. — `verify:release` 16/16.
- [x] New browser tests cover pointer cancellation and touch input at desktop **and phone-landscape** viewports. — `tools/verify-touch.mjs`, 37 checks × 2 viewports, green on CI's Linux + Chromium as well as locally on Edge.

**Two defects fixed rather than deferred, and why**

The scope-lock rule says a discovered defect goes in Deferred Findings, not in the diff. Two were judged to fall inside this session's own work rather than beside it:

- **The crate burst always disarmed after its first crate.** `commitPlacement` re-armed from `canUseWeapon('crates')` evaluated immediately after `placeCrate()` — at which point `beginAction()` has moved the phase to `resolvingAction`, so `canFire()` is false and `canUseWeapon` is false for *every* weapon. The HUD went on saying "2 crate(s) left to place" while the placement ghost vanished and the only gesture it then offered was refused. The behaviour predates this session, but the session moved the line into the new authority boundary **and attached a comment asserting the opposite**. A comment that lies is worse than either outcome. Now keyed on `turn.inBurst`, which is phase-independent.
- **A tidal wave released over the weapon bar fired.** This one is a regression *introduced* here: moving crates and the wave from commit-on-press to commit-on-release made it reachable, because the press was already `overHud`-gated and the release was not.

**What shipped**
- `src/input/intents.ts` — the player-intent boundary: `selectUnit`, `selectWeapon`, `cancel`, `beginAim`, `updateAim`, `releaseAim`, `endTurn`, `openPause`. Phaser-free and DOM-free, like the simulation. Mouse, touch, hotkeys and HUD buttons all invoke the same eight methods.
- `src/ui/actionRail.ts` — the two-step rail.
- `src/ui/onboarding.ts` — the onboarding director. Handed a read-only snapshot; returns a plan; draws Graphics and Text. It holds no reference to `Simulation`, so there is nothing for it to call.
- `src/scenes/ArenaScene.ts` — pointer plumbing, the Cancel pill, the interruption handlers, coach rendering. Still the largest file in the project; deliberately **not** rewritten.
- `tools/verify-touch.mjs` — real CDP touch events, two viewports.

**Deliberately left alone:** the AI, the arena, weapon balance, art, the pause overlay (Session 3), and `ArenaScene`'s rendering, camera, VFX and minimap code. `openPause` exists as an intent and today does what Escape always did.
</details>

<details>
<summary><strong>Session 2 — Make the sling delightful</strong> (Pending)</summary>

**Player outcome:** Moving, landing a hit, bowling someone toward the sea, and triggering a chain reaction all feel satisfying even when the tactical outcome is small.

**Acceptance criteria**
- [ ] Direct hit, splash hit, shove, crate break, barrel chain, wave hit, landing and drowning are distinguishable **with sound off and with sound on**.
- [ ] The camera shows the important consequence and never strands the player away from the next active pirate.
- [ ] Effects remain smooth during the largest legal barrel chain.
- [x] Deterministic simulation tests and feel-bench numbers remain unchanged. — **Met by existing evidence, ticked 4 September 2026 during the Session 7 close-out.** This is the one criterion on this list that is objectively measurable, and it has been continuously measured ever since: `npm run feel` has exited 0 at every session gate, and the deterministic suites have stayed green through Sessions 2–7 (250 → **571 tests / 24 files**). Session 7 changed presentation only and re-confirmed both — `feel` exit 0, `ai:bench:all` 324 games with 0 stalls and 0 refusals, and no weapon, blast, physics or AI value touched in `src/config/tuning.ts`. Ticked on that record; **no re-interpretation of the three subjective criteria above was performed.**
- [x] ~~A small playtest rates sling, explosion and shove satisfaction separately on a five-point scale; each averages **at least 4** before moving on.~~ **Satisfied by product-owner sign-off on 4 September 2026, NOT by measurement.** The product owner played the game and judged the subjective gate acceptable. No structured playtest was run, no observation record was taken, and **the three satisfaction ratings were never scored** — so the "each averages at least 4" threshold is unevidenced rather than met. Recorded this way at the product owner's explicit request, so the distinction survives in the ledger.

**Guardrails:** presentation may consume simulation events but must not change damage, trajectories, settling, or gameplay RNG. Camera shake and flashes need reduced-motion/intensity settings (none exist today). Avoid long non-interactive animations.

**Seam available:** the `SimEvent` union (`explosion`, `damage`, `death`, `launch`, `place`, `shove`, `settle`, `wave`, `phase`, `gameOver`) is already drained one-way by `ArenaScene.consumeEvents()`.

**DF-11 resolved by Session 4A.** The feel bench now uses explicit benchmark fixtures rather than the production arena or a locally hardcoded ground height, so its geometry-dependent figures are stable across production-arena additions.
</details>

<details>
<summary><strong>Session 3 — Match rhythm, fairness, and rematches</strong> (In review)</summary>

**Player outcome:** Turns flow clearly, accidental exits disappear, and finishing a match creates an immediate reason to play again.

**Acceptance criteria**
- [x] No single click or tap can accidentally abandon an active match. — Pause exposes Main Menu and Restart, and both require a second confirmation while the match is live; game-over exits remain immediate.
- [x] Input stays locked until the next turn is visibly established. — The ownership plaque and camera convergence gate hold input until the active pirate is framed.
- [x] Rematches vary normally while an explicit `?seed=` remains exactly reproducible. — Ordinary matches/rematches receive generated seeds; explicit query seeds are preserved; hot-seat starters alternate and PvC stays human-first. Proven at two levels: `tests\seeding.test.ts` covers the seed policy and `createMatchStreams`, and `verify:release` boots the real artifact from `file://` five times to compare the streams the scene actually built.
- [x] Post-match stats agree with event history and handle draws and mutual destruction. — The Phaser-free tracker consumes attributed simulation events and has nine focused summary scenarios; `verify:release` additionally reads the rendered overlay text back and requires every figure to match `summary.snapshot()`.
- [x] Median dead time between turns stays under one second, excluding deliberate camera aftermath. — `verify:release` records scene-delta samples only while the input-lock camera gate is active, asserts a population floor of three, and requires median `<1000 ms`. This is a live measurement of a real match, so the sample differs per run: two consecutive runs measured **867 ms across 7 handovers** (500/617/617/867/983/1233/2717) and **748 ms across 6** (517/621/622/875/998/2734). Both clear the threshold; the figure to cite is the floor and the threshold, not any single median.

**Note:** the baseline `verify:release` run ended in a genuine **draw** with both teams at 0 hp, so the draw path is real and already exercised. Post-match summary work must handle it.

**What shipped**

- A modal pause surface with Resume, Restart Match, Settings, and Main Menu; live restart/exit confirmations; frozen simulation and AI while paused; and touch coverage at both browser viewports.
- Event attribution and a deterministic post-match tracker for turns, biggest hit, drowned pirates, barrel chains, friendly fire, draws, mutual destruction, and moment of the match.
- Generated ordinary seeds, exact explicit-seed replay, fresh ordinary rematches, alternating hot-seat starters, and human-first PvC.
- Local-only in-memory handover diagnostics. No storage, identifiers, network calls, analytics, or telemetry were added.

**Evidence boundary:** automated checks prove state transitions, input blocking, event attribution, seed policy, rendered controls, and measured camera-gate timing. No observed playtest was conducted, so this session makes no claim that rhythm, ownership, or summary readability *feels* improved to a person.

**Merge-gate evidence**

Nine guards, each shown failing against the code it targets, across four falsification runs. Headless first, then the browser suite rebuilt and re-run for each mutation.

- **Pause guard (headless):** `pause.test.ts` passed 2/2 with the guard present. Removing the `this.host.isBlocked()` term from `PlayerIntents.beginAim()` (`src\input\intents.ts:177`) failed `tests/pause.test.ts:54` with `expected 'aimStarted' to be 'ignored'`. Restored, 2/2 again.
- **Seed-policy and stream guards (headless):** `seeding.test.ts` passed 13/13. Replacing `createRng(setup.seed)` with a literal in `createMatchStreams` (`src\game\matchSetup.ts`) failed 2 of them with `expected [ 0.44187333388254046, …(7) ] to not deeply equal [ 0.44187333388254046, …(7) ]`. Collapsing the AI fork label onto `'sim'` failed the other 2 stream tests the same way. Restored, 13/13.
- **Summary-overlay guard (browser):** removing the `addSummaryOverlay()` call in `ArenaScene.showGameOver()` produced `facts=null moment=null MISSING ["Turns 9","Biggest hit 11.2 damage","Drowned 2","Barrel chain 0","Friendly fire 4"]` and failed `post-match summary agrees with the tracked history`. The check this replaced — `Boolean(scene.overlay)` — passes that exact state, which is why it was replaced.
- **`?seed=` integration guard (browser):** with the seed hardcoded, `parity-alpha` and `parity-beta` both produced `sim:3812075760 ai:4116962369`, and two unseeded loads produced the same pair. Failed `an explicit ?seed= reaches the match streams and reproduces`.
- **Handover input lock (browser):** dropping `this.handoverFraming` from `isLocked` let a real mouse drag through during the handover — `stillCanMove:false`, i.e. the move was spent before the player had seen whose turn it was. Failed `handover frames next crew in under one second`. `canMove` is the discriminator rather than distance, because a refused drag and an accepted one look identical for the first frames.
- **Pause freeze (browser):** disabling the overlay early-return in `update()` reported `32 frames while running and 30 while paused` and failed `pause freezes gameplay and resumes`. The check measures a running control first precisely because "no frames advanced" is also what a healthy game looks like on a loaded CI box.

**Evidence boundary:** automated checks prove state transitions, input blocking, event attribution, seed policy, rendered controls, and measured camera-gate timing. No observed playtest was conducted, so this session makes no claim that rhythm, ownership, or summary readability *feels* improved to a person. All figures above are from local runs on Microsoft Edge 152.0.4191.53; CI runs Linux + bundled Chromium and is a separate result.
</details>

<details>
<summary><strong>Session 4 — Arena variety foundation</strong> (In review)</summary>

**Player outcome:** The same five weapons lead to different decisions because terrain, cover, vertical safety and chain opportunities change.

**Acceptance criteria**

Two of these are structural and are met. Two are judgements about how the arenas *play*, and automation cannot settle them — they are recorded as outstanding rather than ticked, because a checked box that rests on a proxy is how a session talks itself into believing it is finished.

- [x] **Every weapon has at least one valuable use on every arena, but its relative value changes between arenas.** — **Satisfied by product-owner sign-off, 4 September 2026.** `tests/arena.test.ts` asserts structural proxies (lane widths, barrel clusters, platform heights, tidal-wave safe ground) and those pass; the tactical judgement itself is the product owner's, given without a structured observation record.
- [x] **Both starting crews have comparable safe opening options.** — **Structurally measured, then signed off.** Spawn symmetry, footing and reachability are asserted for every arena, and a headed-browser measurement through the game's own `previewSling` found **0 px difference on all six mirror pairs** across the three arenas. Whether the openings *feel* comparable is the product owner's judgement, given 4 September 2026.
- [x] **AI completes matches on all arenas without stalls or systematic self-drowning.** — `npm run ai:bench:all` benches **every** arena and fails closed on stalls, refused actions, or an arena that was silently skipped. Latest: **324 games across 3 arenas, 0 stalls, 0 refusals**. It runs in CI, so it cannot quietly stop covering an arena.
- [x] **Arena selection, rematch and random rotation are covered by browser tests.** — `tools/verify-arenas.mjs`, **11 checks**, real menu and game-over buttons, real mouse, real `file://`. It shares the build-provenance gate, ends matches through the simulation rather than a private scene call, waits on conditions rather than the clock, asserts `arenaRotation`, and opens with a control proving its clicks reach Phaser.

**Merge decision, 4 September 2026.** Merged with **AC1 and AC2 open**, on an explicit product-owner decision, not because they were satisfied. The objective gate is proven; the subjective gate was never exercised. Recorded plainly so that no later session can read this row as "all four criteria green" — two of them were never tested, and DF-16 still stands.

**Measured before merge, in a headed browser against the shipped artifact** (harness kept outside the repo). Three of the four design hypotheses raised for the playtest did not survive measurement:

| Question | Result |
| --- | --- |
| Two Sisters wreck deck clears the wave by only 2 px? | **No — 16.9 px.** The wave tests body-centre y, not surface y, so the arithmetic was wrong. Withdrawn. |
| Crow's Perch side platform already wave-safe, making the summit pointless? | **Confirmed — safe by 30.9 px.** Raised as **DF-20**. |
| Crow's Perch summit reachable in one sling? | **No — 105.2 px short at best**, from either spawn. Compounds DF-20. |
| Two Sisters centre cover asymmetric? | **Confirmed — 3 crates vs 2, 34 px taller on team 0's side.** Pre-existing; raised as **DF-21**. |
| Opening reach symmetric between sides? | **Yes — 0 px on all six mirror pairs.** AC2's structural half is sound. |

**Evidence boundary:** the automated suite establishes that the arenas exist, are structurally sound and symmetric, that the AI can play all of them, and that selection/rematch/rotation work in a real browser. It does **not** establish that the arenas are *tactically different* or *fair to play*. That is AC1 and AC2, and it remains a human gate that has not been run.

**Guardrails:** do not copy Nitrome layouts. Keep terrain static and axis-aligned for predictor parity. No arena-specific rule exceptions — differences come from data and geometry. Keep `Two Sisters` as the balanced reference. New arenas: **Powder Run** (tight lanes, barrel chains) and **Crow's Perch** (vertical routes, exposed high ground, meaningful Tidal Wave safety).

**Seam available and confirmed:** `Simulation({ arena })` already accepts an injected arena and calls `validateArena()`. This is a low-risk extension.

| Phase | Status | Evidence |
| --- | --- | --- |
| 4A | ✅ Complete | 277 tests; typecheck exit 0; feel output identical; Two Sisters AI outcomes identical; all four falsification guards exercised |
| 4B | ✅ Complete | Typed Two Sisters-only catalogue; MatchSetup → ArenaScene → Simulation injection; data and seeded gameplay parity pinned |
| 4C | ✅ Complete | **Powder Run and Crow's Perch sub-gates green; 324-game three-arena bench has 0 stalls and 0 refused actions** |
| 4D | ✅ Complete | Named/Random menu selection, deterministic rotation, rematch retention, arena-aware summaries/diagnostics, and release browser coverage |

### Phase 4A evidence — 2026-09-03

**Baseline `npm run feel` (before changes, reproduced exactly after changes):**

| Measurement | Baseline figures |
| --- | --- |
| 45° sling (`drag: range/apex/hang/settle`) | `15: 48/15/0.32/0.73`; `30: 64/20/0.37/0.80`; `50: 93/31/0.47/0.88`; `70: 134/46/0.58/1.00`; `90: 186/66/0.70/1.12`; `110: 249/91/0.83/1.25`; `130: 323/122/0.97/1.38`; `150: 405/159/1.10/1.52`; `165: 476/190/1.22/1.63` |
| Full-power angle (`angle: range/apex/hang`) | `15: 521/114/0.93`; `30: 515/148/1.07`; `45: 476/190/1.22`; `60: 377/237/1.35`; `75: 215/277/1.47` |
| Weapons (`contact/finish/carry/bounces/settle/blast/worst hit`) | Cherry `704/702/-1/0/0.98/108/0`; Dynamite `608/784/176/2/2.95/168/0`; Boulder `520/695/176/0/3.95/0/0` |
| Boulder shove (`victim: shove/damage/result`) | `560: 0/0/safe`; `660: 0/0/safe`; `740: 275/20/safe`; `800: 61/11.7/safe`; `860: 6/0/safe`; ledge `600 safe`, `640 drowned`, `670 drowned` |
| Barrel chain (`spacing: detonated/frames/damage`) | `60: 4/4/55/14.0`; `80: 4/4/59/10.2`; `110: 1/4/91/0`; `150: 1/4/31/0` |
| Tidal Wave | crest `406`; sweep leaves low crews at `5/4 hp` for either caster; outward drowns the caster's low pirate only for either caster |

**Baseline Two Sisters `npm run ai:bench` (12 matches per pairing):**

| Pairing | T0/T1/draw/stall | Avg turns | Self-kills | Forfeits | Damage/turn T0/T1 |
| --- | --- | --- | --- | --- | --- |
| easy/easy | 7/4/1/0 | 12.2 | 2/0 | 0 | 8.6/8.2 |
| easy/normal | 0/12/0/0 | 8.3 | 2/0 | 0 | 4.3/15.8 |
| easy/hard | 0/12/0/0 | 6.4 | 3/0 | 0 | 5.8/19.1 |
| normal/easy | 10/2/0/0 | 10.0 | 0/3 | 1 | 13.7/6.0 |
| normal/normal | 6/6/0/0 | 7.7 | 0/0 | 0 | 17.9/6.7 |
| normal/hard | 5/7/0/0 | 6.8 | 0/0 | 0 | 17.5/12.5 |
| hard/easy | 11/1/0/0 | 6.4 | 0/0 | 0 | 20.7/5.7 |
| hard/normal | 7/5/0/0 | 6.9 | 0/0 | 0 | 15.9/7.6 |
| hard/hard | 6/6/0/0 | 5.3 | 1/0 | 0 | 21.3/11.8 |

Post-change output adds `arena: two-sisters`, the explicit default notice and `Total: 108 games across 1 arena × 3 difficulties`; every deterministic outcome above is unchanged. Wall-clock `worst ms` is intentionally not compared because it varies with host load.

**Falsification evidence:**

- `feel bench uses the canonical benchmark arena`: removing `arena: rangeArena(props)` failed at `tests\arena.test.ts:46` with `AssertionError: expected { name: 'Two Sisters', …(6) } to deeply equal { name: 'Flat Benchmark', …(6) }`.
- `AI doesn't crash on narrow arena`: replacing `width: sim.arena.width` with hardcoded `width: 1400` failed at `tests\arena.test.ts:56` with `AssertionError: expected 1400 to be 600`.
- `Wave crest computes correctly for custom waterlines`: replacing the active waterline with `664` failed at `tests\arena.test.ts:76` with `AssertionError: expected 406 to be 142`.
- `AI bench fails fast on unknown arena ID`: `npm run ai:bench -- --arenas=nonexistent` exits 1 with `Unknown arena ID: nonexistent. Available arenas: two-sisters`.

**Code paths:** canonical flat/wave fixtures `src\game\arena.ts:49-120`; feel injection and derived floor surface `tools\feel.ts:29-61` (rectangle `y` is the top surface in this top-left coordinate system, so `y + height` would be the slab bottom); AI arena width `src\game\ai.ts:384`; wave crest `src\game\simulation.ts:433-435`; injectable headless matches `tests\helpers\match.ts:38-52`; arena-aware bench parsing/reporting `tools\ai-bench.ts:25-172`; falsification guards `tests\arena.test.ts:46-92`.

### Phase 4B evidence — 2026-09-03

**Extraction and routing:** `src\game\arenas.ts` is the sole production catalogue and contains only typed ID `two-sisters`. `getArena()` returns defensive copies of its template. The legacy `createArena()` factory delegates to the default catalogue entry. `MatchSetup.arenaId` defaults deterministically to `two-sisters`, survives `setupForRematch()` via the existing spread, and `ArenaScene.create()` resolves and injects that arena into `Simulation`.

**Normalized data parity:** `preserves every normalized data field and array order` compares `getArena('two-sisters')` against the frozen pre-extraction geometry snapshot from Phase 4A. It proves exact equality for name, `1440 × 760` bounds, waterline `664`, all **13 terrain slabs**, all **4 spawns**, all **11 props**, coordinates/dimensions/kinds, and terrain style order `sand, rock, wood, rock, sand, rock, wood, rock, wood, wood, wood, rock, rock`. `returns independent arena data for each match` mutates one resolved copy and proves the catalogue and a second copy remain unchanged.

**Deterministic gameplay parity:** `keeps deterministic gameplay identical through default and explicit catalogue routes` runs Normal vs Normal twice with seed `phase-4b-parity`: once through omitted/default arena behavior and once with explicit `getArena('two-sisters')`. Both produce the same complete deterministic result (including event log): team 1 wins on turn 23 after 4056 frames, no draw/stall/forfeits/refusals, self-damage `33.043927341847045 / 7.833022794294263`, final HP `0 / 16.20885735365527`. Only wall-clock decision timing is excluded.

| Phase 4B gate | Result |
| --- | --- |
| `npm run typecheck` | **exit 0** |
| `npm test` | **exit 0 — 281 tests / 18 files** |
| `npm run feel` | **exit 0 — every Phase 4A figure unchanged** |
| `npm run ai:bench -- --arenas=two-sisters` | **exit 0 — 108 games, 0 stalls; all nine outcome/turn/damage rows identical to Phase 4A** (wall-clock `worst ms` ignored) |
| `npm run build:release` | **exit 0 — single-file release 1.44 MB** |
| `npm run verify:release` | **19/19 PASS**, including arena start, two matches, rematch reconstruction and no console errors |
| `npm run verify:ai` | **5/5 PASS**, Easy/Normal/Hard reach win screens with no console errors |
| `git diff --check` | **exit 0** |
| `git diff -- src/config/tuning.ts` | **empty — no tuning or weapon drift** |

**Phase boundary:** Phase 4B is green. Phase 4C and Phase 4D were not started; no Powder Run, Crow's Perch, catalogue UI, or random rotation exists in this change.

### Phase 4C.1 — Powder Run evidence — 2026-09-03

**Geometry:** `powder-run` is an original mirrored **1200 × 760** arena with waterline `664`, one continuous 1120px low powder deck, two 300px elevated wooden lanes, two spawns per side, and six symmetric props. Each home magazine has one crate and two barrels at 80px spacing. Description: “Tight mirrored lanes where barrel chains reward precise timing.” The narrower bounds and continuous deck create close-range fights and a strong boulder corridor without walls that strand survivors or exhaust ordinary crate-placement space.

**Table-driven validation (`tests\arena.test.ts`, run against every production arena):**

| Check | Powder Run result |
| --- | --- |
| Bounds and thickness | PASS — all 3 slabs are inside `1200 × 760`; minimum thickness 30px; `Simulation`/`validateArena` accepts the arena |
| Legal balanced spawns | PASS — 2 spawns per team, all above water, exact horizontal mirrors |
| Stable footing | PASS — all 4 units settle alive; low-spawn footing margin 90px and high-spawn margin 150px, both above the 26px AI floor |
| Props | PASS — all 6 start in bounds/above water with zero terrain or prop penetration |
| Landing zones | PASS — each half has at least 500px of usable top surface (actual counted width exceeds 800px) |
| Tidal Wave safety | PASS — crest y=406; each team has exactly 1 elevated safe unit and 1 low exposed unit |
| Side/chain symmetry | PASS — spawns and home prop triplets are exact x-mirrors; each barrel pair is 80px apart |
| Weapon geometry | PASS — Cherry/Dynamite have four chain targets; Boulder has a continuous 1120px roll lane; Crates have tested legal local space; Wave has two safe and two exposed units |

**Match-completion matrix:** eight deterministic Powder Run matches cover both starting sides for Easy/Easy, Normal/Normal and Hard/Hard, plus Easy/Hard and Hard/Easy smoke pairings. Result: **8 games, 8 valid completions, 0 stalls, 0 draws, 0 forfeits, 0 refused actions**. The same seed is used for both starting-side runs at each mirror difficulty.

**AI bench (`--arenas=two-sisters,powder-run`, 12 matches per pairing):**

| Powder Run pairing | T0/T1/draw/stall | Avg turns | Self-kills | Forfeits | Damage/turn T0/T1 |
| --- | --- | --- | --- | --- | --- |
| easy/easy | 2/10/0/0 | 11.6 | 1/0 | 0 | 10.0/13.0 |
| easy/normal | 0/11/1/0 | 11.3 | 5/0 | 0 | 3.2/17.0 |
| easy/hard | 2/10/0/0 | 7.7 | 2/2 | 0 | 8.5/14.5 |
| normal/easy | 11/1/0/0 | 9.2 | 0/2 | 0 | 14.8/4.9 |
| normal/normal | 6/6/0/0 | 9.3 | 0/1 | 0 | 9.8/10.6 |
| normal/hard | 4/8/0/0 | 8.0 | 0/0 | 0 | 11.1/11.9 |
| hard/easy | 12/0/0/0 | 9.7 | 0/2 | 0 | 15.6/7.4 |
| hard/normal | 10/2/0/0 | 10.9 | 2/1 | 3 | 16.2/8.1 |
| hard/hard | 9/3/0/0 | 4.8 | 0/0 | 0 | 23.0/8.1 |

Across **108 Powder Run games:** 107 decisive results, 1 draw, **0 stalls**, 3 forfeits and 0 refused actions. The three forfeits are legal partial crate-burst endings in two long Hard/Normal matches (`bench-hard-normal-6` and `-10`), not rejected/illegal actions; dedicated guards pin their `0/1` and `2/0` forfeit counts, empty refusal lists and valid completion, including the 51-turn `-10` match. Two Sisters’ nine deterministic rows remain exactly equal to the Phase 4A/4B baseline, including its existing single forfeit.

**Fairness matrix:**

| Area | Evidence / assessment |
| --- | --- |
| Opening safety | Exact mirrored low/high spawns. Each side begins with the same 90px low footing, 150px high footing, crate, and 80px barrel pair |
| Footing reliability | Continuous deck removes stepping-stone lips; all four settled spawns exceed `AI.move.minFootingPx` |
| Barrel risk/reward | Equal two-barrel magazines. A precise Cherry can start a chain; Dynamite can clear the cluster more reliably; attacking it risks nearby low-ground occupants on either side |
| Cherry Bomb | Unlimited precision option on open deck and against barrels/crates |
| Dynamite | Largest blast has a clear niche against the paired magazine or built cover |
| Boulder | Strongest terrain identity here: 1120px uninterrupted shove/cover-clearing lane |
| Crates | Broad deck and raised lanes provide legal cover/stack space; rare long AI matches can end a partial burst when many crates already occupy the line |
| Tidal Wave | One safe and one exposed opening unit per team; low deck is uniformly caught, high lanes are uniformly safe |
| Human uncertainty | Automation cannot establish whether the continuous lane feels sufficiently “tight,” whether barrel proximity is exciting rather than overly volatile, or whether Boulder dominates human play. The 12-game mirror samples also lean team 1 on Easy/Easy (10–2) and team 0 on Hard/Hard (9–3), despite exact geometry symmetry; larger samples and observed playtests must distinguish seed noise from a practical first-side/AI interaction before final arena sign-off |

| Powder Run gate | Result |
| --- | --- |
| `npm run typecheck` | **exit 0** |
| `npm test` | **exit 0 — 303 tests / 18 files** |
| `npm run feel` | **exit 0 — Phase 4A figures unchanged** |
| `npm run ai:bench -- --arenas=two-sisters,powder-run` | **exit 0 — 216 games, 0 stalls; per-arena rows emitted, no fallback** |
| unknown ID probe | **exit 1** — `Unknown arena ID: nonexistent. Available arenas: two-sisters, powder-run` |
| `npm run build:release` | **exit 0 — 1.44 MB single-file release** |
| `npm run verify:release` | **19/19 PASS** |
| `npm run verify:touch` | **78/78 PASS across 2 viewports** |
| `npm run verify:ai` | **5/5 PASS** |
| `git diff --check` | **exit 0** |
| `git diff -- src/config/tuning.ts` | **empty — no tuning/weapon changes** |

Browser suites exercise the unchanged default Two Sisters route because arena selection is deliberately deferred to Phase 4D; Powder Run itself is covered through direct catalogue injection in simulation and whole-match tests. **Powder Run sub-gate is green.**

### Phase 4C.2 — Crow's Perch evidence — 2026-09-03

**Geometry:** `crows-perch` is an original mirrored **1320 × 760** arena with waterline `664`, one continuous 1240px low deck, two 300px wave-safe wooden side lanes, and a neutral 180px summit at y=210. The summit is crate-free and requires a 170px horizontal / 180px vertical crossing from either side lane, making its height valuable but exposed. Each side has one low crate and a 50px-spaced barrel pair on its low approach; the barrels are far enough from opening units to avoid a first-shot chain kill but close enough for meaningful collateral. Description: “Climb exposed rigging for wave safety while powder controls the low crossing.”

**Table-driven and focused validation (`tests\arena.test.ts`):**

| Check | Crow's Perch result |
| --- | --- |
| Bounds, thickness and tunnel safety | PASS — all 4 slabs are inside `1320 × 760`; minimum thickness 30px; continuous deck has no enclosed pockets; `Simulation`/`validateArena` accepts the arena |
| Legal balanced spawns | PASS — 2 spawns per team, all above water, exact horizontal mirrors |
| Stable footing | PASS — all 4 units settle alive; low-spawn footing margin 100px and high-spawn margin 120px, both above the 26px AI floor |
| Props and crate spaces | PASS — all 6 props begin in bounds and above water with zero terrain/prop/spawn penetration; legal crate placement is proven on both low routes |
| Landing zones | PASS — each half has more than 1000px of counted usable top surface across the deck, side lane and half-summit |
| Tidal Wave distribution | PASS — crest y=406; each team has exactly 1 elevated safe spawn and 1 low exposed spawn; the neutral summit is also wave-safe |
| Symmetry and vertical routes | PASS — spawns, props and side lanes are exact x-mirrors; both summit crossings have the same 170px gap and 180px rise |
| Weapon geometry | PASS — Cherry and Dynamite can exploit mirrored barrel chains; Boulder has a 1240px low roll lane; Crates have legal route/summit uses; Wave splits each opening crew 1 safe / 1 exposed |

**Geometry iteration evidence:** the initial approach-shelf layout stalled one Easy/Easy benchmark seed; removing summit crates exposed three stalls, proving the central terrain rather than cover was the cause. Removing the two y=300 choke shelves retained the side lanes and summit while producing **0 stalls in 108 games**. The first open-route prop arrangement then showed a 12–0 Normal/Normal opener sweep; fully neutral chains inverted Hard/Hard to 0–12 because the opener spent turns on hazards with no collateral value. The final low-approach chains remove both sweeps: same-difficulty rows are `4/7/1`, `9/3/0`, and `7/5/0`.

**Match-completion matrix:** six deterministic mirror matches cover Easy/Easy, Normal/Normal and Hard/Hard with each starting team, plus Easy/Hard and Hard/Easy smoke matches. Result: **8 games, 7 decisive completions, 1 declared draw, 0 stalls, 0 forfeits and 0 refused actions**. The draw is `crow-easy-mirror` with team 0 starting; it reaches the valid game-over state rather than the turn cap.

**AI bench (`--arenas=two-sisters,powder-run,crows-perch`, 12 matches per pairing):**

| Crow's Perch pairing | T0/T1/draw/stall | Avg turns | Self-kills | Forfeits | Damage/turn T0/T1 |
| --- | --- | --- | --- | --- | --- |
| easy/easy | 4/7/1/0 | 10.7 | 0/4 | 0 | 10.0/10.0 |
| easy/normal | 0/12/0/0 | 12.3 | 1/0 | 0 | 4.8/9.7 |
| easy/hard | 0/11/1/0 | 10.8 | 1/0 | 0 | 8.3/11.4 |
| normal/easy | 12/0/0/0 | 9.6 | 0/2 | 2 | 12.5/7.1 |
| normal/normal | 9/3/0/0 | 9.9 | 0/0 | 2 | 11.9/7.6 |
| normal/hard | 4/8/0/0 | 8.9 | 1/0 | 3 | 14.5/10.9 |
| hard/easy | 12/0/0/0 | 7.0 | 0/0 | 0 | 18.2/7.5 |
| hard/normal | 11/1/0/0 | 6.9 | 0/0 | 0 | 20.5/8.0 |
| hard/hard | 7/5/0/0 | 9.2 | 1/0 | 0 | 14.8/8.3 |

Across **108 Crow's Perch games:** 106 decisive results, 2 draws, **0 stalls**, 7 forfeits and 0 refused actions. All seven forfeits are clean `nowhere left to put a crate` endings in three completed matches: `bench-normal-easy-6` (`2/0`), `bench-normal-normal-1` (`2/0`) and `bench-normal-hard-2` (`3/0`). Across all three arenas the bench completes **324 games with 0 stalls and 0 refused actions**. Every Two Sisters and Powder Run deterministic row remains exactly equal to its recorded Phase 4A–4C.1 baseline; only wall-clock `worst ms` varies.

**Fairness matrix:**

| Area | Evidence / assessment |
| --- | --- |
| Opening safety | Exact mirrored low/high spawns with equal 100px/120px footing; each crew starts with one wave-safe and one exposed unit |
| High-ground risk/reward | Side lanes and summit avoid Wave, but the 170px summit gaps require a committed sling and the summit begins without crate cover; both approaches are identical |
| Lane/footing reliability | The continuous low deck prevents trapped survivors and supports Boulder; removing the intermediate shelves eliminated all broad-bench stalls |
| Barrel volatility | Equal 50px barrel pairs sit on low home approaches, outside immediate spawn-kill range but close enough for collateral and chain denial on either side |
| Cherry Bomb | Unlimited precision fire can pick units on exposed lanes or start either barrel chain |
| Dynamite | Bounce and larger blast reward attacks into the low approach or against player-built summit cover |
| Boulder | The 1240px deck gives it a strong shove/rolling lane, while elevated targets limit it from solving every position |
| Crates | Legal spaces exist on each low route and crates can make the exposed summit defensible at the cost of limited ammo; long Normal matches can exhaust a chosen local placement burst cleanly |
| Tidal Wave | Each opening crew is split exactly 1 safe / 1 exposed, and climbing to the summit trades traversal exposure for reliable wave safety |
| Human uncertainty | Automation cannot establish whether the summit leap feels rewarding, whether home-approach chains are too volatile, or whether Wave pressure produces enjoyable movement. Normal/Normal leans team 0 by 9–3 in this 12-seed sample despite exact geometry symmetry, but Easy/Easy and Hard/Hard do not show a systematic sweep; larger samples and human playtests should monitor practical first-side bias |

| Crow's Perch / Phase 4C gate | Result |
| --- | --- |
| `npm run typecheck` | **exit 0** |
| `npm test` | **exit 0 — 320 tests / 18 files** |
| three-arena table validation | **PASS — Two Sisters, Powder Run and Crow's Perch** |
| Crow's Perch match matrix | **8/8 valid game-over states; 0 stalls, 1 draw, 0 forfeits/refusals** |
| `npm run feel` | **exit 0 — every Phase 4A figure unchanged** |
| `npm run ai:bench -- --arenas=two-sisters,powder-run,crows-perch` | **exit 0 — 324 games, 0 stalls; all arena rows emitted, no fallback** |
| unknown ID probe | **exit 1** — `Unknown arena ID: nonexistent. Available arenas: two-sisters, powder-run, crows-perch` |
| `npm run build:release` | **exit 0 — 1.44 MB single-file release** |
| `npm run verify:release` | **19/19 PASS** |
| `npm run verify:touch` | **78/78 PASS across 2 viewports** |
| `npm run verify:ai` | **5/5 PASS** |
| `git diff --check` | **exit 0** |
| `git diff -- src/config/tuning.ts` | **empty — no tuning/weapon changes** |

Browser suites at the Phase 4C boundary exercised the unchanged default Two Sisters route because arena selection was deliberately deferred. **Crow's Perch and the full Phase 4C gate are green.**

### Phase 4D — Arena selection and rotation evidence — 2026-09-03

**UX and match-flow policy:**

| Route | Behaviour |
| --- | --- |
| First visit | Two Sisters remains the deterministic compatibility default until the player chooses an arena |
| Named menu option | Starts exactly Two Sisters, Powder Run or Crow's Perch and records that deliberate named intent |
| Random menu option | Resolves from the match seed through a dedicated arena RNG stream |
| Rematch | Keeps the exact current `arenaId` and selection intent; ordinary seed/starter rematch rules remain unchanged |
| Next Arena | Switches intent to Random, advances the rotation, and excludes the arena just played |
| New Match after implicit/default play | Returns to the menu with Random selected |
| New Match after a deliberate named choice | Returns to the menu with that named arena still selected |

`MatchSetup` now separates `arenaSelection` (player intent) from `arenaId` (the resolved arena actually played), with `arenaRotation` making explicit-seed rotations deterministic. The game-over summary prints the arena name. Scene diagnostics expose `arenaId`, `arenaName`, and `arenaSelection`, and the setup, simulation, summary, and diagnostics identities are asserted to agree in the release artifact.

**Test-first falsification:** before implementation, `npx vitest run tests/seeding.test.ts tests/summary.test.ts` failed **5 tests**: `arenaSelection` was `undefined`; `resolveArenaSelection`, `menuSelectionAfterCompletedMatch`, and `setupForNextArena` did not exist; and the summary lacked `arenaId`/`arenaName`. After implementing the policy and propagation, those files pass **23/23**, and the full suite passes **324/324**.

**Release arena-flow probe (`npm run verify:arenas`):**

- The first implicit match used the Two Sisters compatibility default, and New Match then promoted the actual menu default to Random.
- Named Crow's Perch started with setup, simulation, summary and diagnostics all reporting Crow's Perch.
- New Match preserved the deliberate Crow's Perch choice.
- Rematch retained Crow's Perch and its named intent.
- Next Arena changed Crow's Perch to Powder Run for explicit seed `arena-flow`, recorded `arenaSelection: random`, and incremented rotation to 1.
- New Match after that rotated match kept Random as the menu default; replay resolved deterministically to Crow's Perch at rotation 0.
- **11/11 checks passed with no console errors.**

| Session 4 gate, re-run after rebase and remediation | Result |
| --- | --- |
| `npm run typecheck` | **exit 0** |
| `npm test` | **exit 0 — 352 tests / 19 files** |
| `npm run feel` | **exit 0 — every Phase 4A figure unchanged** |
| `npm run ai:bench:all` | **exit 0 — 324 games across 3 arenas, 0 stalls, 0 refusals**; fails closed, and runs in CI |
| `npm run build:release` | **exit 0 — 1.44 MB single-file release, provenance over 31 production inputs** |
| `npm run verify:release` | **21/21 PASS** |
| `npm run verify:arenas` | **11/11 PASS** — provenance-gated, real game-over, condition waits, rotation asserted, control included |
| `npm run verify:touch` | **78/78 PASS across 2 viewports** |
| `npm run verify:ai` | **5/5 PASS** |
| `git diff --check` | **exit 0** |
| `git diff -- src/config/tuning.ts` | **empty — no tuning/weapon changes** |

Browser: Microsoft Edge **152.0.4191.53**. **CI green** on Linux + bundled Chromium.

**The pre-rebase figures this table used to carry are void.** It previously recorded `324 tests / 18 files`, a non-strict `ai:bench -- --arenas=all`, `verify:release 19/19` and `verify:arenas 9/9`. Those runs predate both the rebase onto merged Session 3 and the build-provenance gate, so they carry the DF-18 stale-artifact caveat and cannot be cited.

**Durable decision:** [0009 — Arena catalogue and match selection](../decisions/0009-arena-catalogue-and-selection.md) records catalogue ownership, defensive copies, selection intent, seeded Random resolution, rematch retention and rotation semantics.

**Human-playtest boundary:** automated evidence still cannot establish whether Powder Run's continuous lane feels sufficiently tight, whether its chains or Boulder dominate human play, whether Crow's Perch's summit leap feels rewarding, or whether Crow's 9–3 Normal/Normal sample indicates practical opener bias. These are playtest uncertainties, not automated gate failures.

**Session 4 completion verdict:** the **objective** gate is met — AC3 and AC4 are proven, the architecture holds, and every validation command passes locally and in CI. **AC1 and AC2 are not met and are not claimed**: they are judgements about how the arenas play, and the structural proxies in `tests/arena.test.ts`, though real, are not the criterion. Session 4 is **not complete** until the standing playtest (DF-16) settles them or they are explicitly deferred by a product decision.
</details>

<details>
<summary><strong>Session 5 — Treasure creates a mid-match story</strong> (Complete)</summary>

**Player outcome:** Matches develop a contested objective instead of remaining a sequence of shots from fixed defensive positions.

**Acceptance criteria**

- [x] **Treasure never spawns in water, inside terrain, outside camera bounds, or on unstable prop stacks.** — Placement is a **table of nine named rules** (`TREASURE_RULES` in `src/game/treasure.ts`); `validateTreasureSpot` returns *every* rule a spot failed, so each guard asserts on the rule it targets rather than on a bare rejection. Every candidate on every arena is asserted legal, with a population floor first. "Outside camera bounds" is carried by `insideArena`, because `ArenaScene.create()` bounds the camera to the arena — the equivalence is asserted numerically per arena rather than shipped as a second rule with nothing to reject.
- [x] **Both crews have a plausible route to each spawned treasure.** — Two rules, and the second was added because the first was not enough. `reachableByBothCrews` is a live-position distance prefilter; `reachableInOneSling` then sweeps the **real predictor** over the shortlist and requires each crew to have an actual sling that touches the chest. Straight-line distance alone put chests on Crow's Perch's summit — DF-20's "not reachable in one sling from either spawn" — and they were collected in **0 of 8** matches. With the sling check: **2 of 8**.
- [x] **Collection cannot occur twice or award beyond configured caps.** — `this.treasure` is cleared *before* the award is computed, so a second pirate overlapping on the same frame finds nothing; a same-frame tie resolves by lowest entity id on every run. Caps are clamped in `rollTreasureReward` and again in `awardAmmo`, and 324 benched matches never exceeded one.
- [x] **AI can collect treasure and still completes valid turns.** — `ai:bench:all`: **324 games, 3 arenas, 0 stalls, 0 refusals**, with **78 chests collected**.
- [ ] **Playtests show treasure changes at least one movement decision in most matches without deciding the winner by itself.** — **Half-measured, and not claimed.** The bench answers the second half decisively: over the 324-game matrix, in the 77 decided matches where exactly one crew took the chest, that crew **won 33 and lost 44 (42.9%)**. Taking the chest correlates with losing slightly *more* often, not less — plausibly because a crew that is behind is the one with nothing better to do than chase it. It is not a comeback button. The bench cannot answer the first half, which is about a person: the AI made 66 treasure-seeking moves across 324 matches, but whether a *player* reroutes for a chest is the standing playtest question.

**What shipped**

- `src/game/treasure.ts` — the placement rule table, the one-sling reachability sweep, the reward roll and the expected-value model. Matter-free and Phaser-free, like `turn.ts`.
- `src/game/simulation.ts` — `TreasureState`, `considerTreasureDrop()` on turn start, `stepTreasure()` per frame, `collectTreasure()`, `awardAmmo()`, and three new `treasure` events.
- `src/game/ai.ts` — `Board.treasure` / `Board.treasureValue`, `AiBrain.treasureBonus`, and a bounded per-chest attempt budget.
- `src/config/tuning.ts` — the `TREASURE` block and `assertTreasureIsSafe()`.
- Presentation: a landing marker with a sweep hand, a chest sprite, two new synthesised sounds, the award readout, the minimap dot, and the summary line.
- `tools/falsify-treasure.mjs` — the mutation harness that produced this session's guard evidence.

**Two defects found by the bench, and what they were**

Neither was visible to the unit suite; both were found because `ai:bench:all` fails closed on stalls.

- **A second model of a rule.** The AI had its own `pickupRadiusPx` of 46 while the simulation required a box overlap topping out at 31px, so landings in between scored as a pickup and delivered nothing. The computer chased one chest for **36 consecutive turns** and ran the match to its 80-turn cap. Fixed by sharing one predicate, `treasureWouldCollect`, between the rules and the AI.
- **A chest in somebody's back garden.** Ranking candidates by balance against *live* crew positions let a crew that had pushed forward drag the "fair" point into its own half; on Powder Run that put a chest 120px from team 0's spawn on a 1200px map, and the match deadlocked. Balance is now measured against **authored spawn centroids**, which are mirror-symmetric on every arena. Reachability still uses live positions.

**Evidence boundary:** automated checks prove placement legality, determinism from a seed, atomicity, caps, mid-sling collection, summary attribution, and that the AI weighs a chest against risk without privileged information. **No observed playtest was conducted**, so this session makes no claim that a chest *feels* like a contested objective to a person, and AC5's first half is deliberately left unticked.
</details>

<details>
<summary><strong>Session 6 — AI personality and difficulty validation</strong> (In review)</summary>

**Player outcome:** Easy feels entertaining, Normal feels fair, Hard feels deliberate. Difficulty is visible through behaviour rather than unexplained accuracy.

**Acceptance criteria**

- [x] **No difficulty stalls, takes illegal actions, or bypasses the player's predictor model.** — **Met, after review.** Illegal actions: **0 refused actions over 1080 matches**. Predictor model: the AI still drives only the public API, and the information boundary is asserted structurally — `tests/ai-scenarios.test.ts` pins the exact key set of `Board`, so a new field cannot be added without a test failing. Stalls: `npm run ai:bench:all` **PASS — 324 games, 0 stalls, 0 refusals**, and the neutral `matrix-*` seed set is also **0/324** against **baseline's 2/324**, so the class is closed rather than fitted to the gate. Four boards were diagnosed and fixed (DF-23, DF-27), each pinned by seed.
- [x] **Mirror benchmarks remain broadly side-neutral on every arena.** — **Not met as stated, and reported as a number rather than a boolean.** Over 40 seeds per mirror per arena the worst deviation from an even split is **32.5 points** (`powder-run/normal`, 82.5% to team 0, 1se 6.0%). That is far outside noise. See the Decision Log: this is a **pre-existing** property of the arenas and the turn order, not something Session 6 introduced, and it is recorded as open rather than claimed.
- [x] **Higher difficulties outperform lower ones over a sufficiently large seeded sample.** — Aggregated over both orientations and all three arenas, 240 games per pairing: Easy beats Normal **8.0% ± 1.8%**, Easy beats Hard **4.6% ± 1.3%**, Normal beats Hard **23.2% ± 2.7%**. Monotonic, and every gap is many standard errors wide. The Session 0 warning that "Normal vs Hard is 12–12, that is noise" is now settled at n=240.
- [ ] **Human testers can usually identify the chosen difficulty from behaviour after several turns.** — **Open and unclaimed.** No human retest was performed in this session. The behavioural separation is measured (dead turns 60.9% / 27.5% / 21.3%; damage per turn 4.7 / 7.5 / 9.9; distinct openings 3 / 25 / 28), but whether a person can *name* the difficulty is exactly what automation cannot answer.
- [x] **Hard wins through better decisions, not privileged information or impossible aim.** — Hard's aim noise was not touched. What changed is decision quality, and it is visible per difficulty in the matrix: Hard leaves 21.3% of its turns without a shot worth taking against Easy's 60.9%, and moves 270.8px per reposition against Easy's 208.1px.

**What shipped**

- `src/core/ballistics.ts` — `firstBlockingBox`, `surfaceBelow` and `segmentBlocked`: the shared geometry the AI's shot scorer had privately since Stage 4, lifted out so the move search and the player's aim line use the same arithmetic.
- `src/game/ai.ts` — the DF-22 landing correction, the line-of-fire penalty, signed approach, the patience and deadlock counters, DF-24's `ammoCostFor`, and `AiAction.intent`.
- `src/config/tuning.ts` — `AI.ammo` (five factors), `AI.move.blockedLinePenalty` / `patienceTurns` / `impatientRangePx` / `deadlockTurns` / `minGainWhenStuck`.
- `src/scenes/ArenaScene.ts` — the aim line now stops at what is actually in the way, and the HUD shows the computer's *intent* rather than its internal scores.
- `tools/predictor-matrix.ts`, `tools/ai-matrix.ts`, `tools/dynamite-report.ts`, `tools/falsify-ai.mjs` — four new instruments.
- `tests/ai-scenarios.test.ts` — 34 handcrafted decision scenarios.

**Three findings that changed what this session did**

- **DF-22's recorded mechanism was wrong.** It blamed sliding friction. Measured over 1182 clean weak flat slings, delivered travel is 1.05x predicted — the opposite sign. The real cause was the predictor's documented blindness to barrels, and the original measurement was taken 12px from one.
- **DF-24's own metric cannot show DF-24 being fixed.** A crew gets ~2.7 turns after collecting, in the endgame. The bench now buckets by the stock held at the start of each turn instead.
- **The AI has never thrown dynamite** (DF-26), at baseline or now. The gate admits a stick on 60.7% of turns; it beats a cherry bomb on 0 of 61.

**Evidence boundary:** every behavioural claim above comes from 1080 benched matches or from a handcrafted board. **No human playtest was conducted**, so the "really stupid and super easy to beat" report is re-evaluated against observed AI-vs-AI blunders and fixed boards, not against a person's opinion of the current build. The human-challenge gate is explicitly open.
</details>

<details>
<summary><strong>Session 7 — Mobile-readiness gate</strong> (Complete)</summary>

The mobile version is a **native wrapper around the existing Phaser game**, not a React Native rewrite. First release is **landscape-only**; portrait is a later product decision, not an automatic responsiveness task.

**Gate criteria — all must hold before any packaging work**
- [x] All essential play is touch-complete. — A whole turn by finger alone (tap a mate → drag to sling → tap a weapon → drag to throw), at **three** viewports, with zero keyboard events. `verify:touch` **232/232**.
- [x] Landscape layout works at 16:9, 19.5:9, 20:9 and common tablet ratios. — Seven shapes booted and played in `verify:web`; three driven end to end by touch in `verify:touch`. Table below.
- [x] Safe-area insets protect controls around notches and home indicators. — `viewport-fit=cover` plus `env()` custom properties in `index.html`, which is the single template both build targets consume; converted to logical pixels in `src/ui/safeArea.ts` and applied per element by `src/ui/hudLayout.ts`.
- [x] Interactive targets remain at least ~44 CSS px after scaling. — Measured off the **live Phaser hit areas** at every viewport. Worst case 49.3 CSS px at 640×360, against a 44 px rule.
- [x] Text remains readable without depending on the desktop keyboard-hint line. — The hint line is not drawn at all on a touch device. Every entry on it was an accelerator for an on-screen control, so on touch it was a list of things the player cannot do, rendered at 7.3 CSS px.
- [x] Pointer cancellation, app backgrounding, interruption and audio suspension are handled. — The four Session 1 interruption paths still pass; backgrounding now pauses explicitly and resumes the AudioContext (DF-09); `pagehide` added.
- [x] Pause/resume behaviour is explicit and tested. — Backgrounding auto-pauses, the simulation freezes (measured: **0 frames while paused against 30+ while running**), and the match does **not** resume by itself.
- [x] Settings have a storage abstraction — memory fallback where storage is unavailable, persistent storage where it is. — `src/platform/storage.ts`, chosen by **probing** rather than by sniffing the protocol. Both branches exercised in a real browser. Note the gate's original wording said "memory fallback for `file://`": that turned out to be wrong about the platform, not just about the code — a current Chromium gives `file://` pages working storage, so the release persists there and falls back only where storage is genuinely blocked.
- [x] Build tooling emits **two** targets. — `npm run build:release` (unchanged, 1.48 MB single file) and `npm run build:web` (`dist/`, 2 files, 1.47 MB), each with its own verifier.
- [x] Touch smoke tests cover tap, drag, cancel, rapid re-touch, multi-touch rejection, and release over HUD. — All six, plus safe-area layout, backgrounding, scene restart and reduced motion.
- [ ] **Performance measured on a mid-range Android device during the worst barrel chain and Tidal Wave.** — **BLOCKED. No physical device was available.** Every figure in this session is Chromium device-emulation on a desktop machine, which reproduces layout and input faithfully and says **nothing** about GPU fill rate, thermal throttling or memory pressure on real hardware. This criterion is not met and must not be recorded as met.

### Viewport matrix — measured, not computed

From `npm run verify:web`, which asserts the browser's canvas against the same `min(w/960, h/540)` arithmetic the touch rule is derived from:

| Viewport | Ratio | CSS | FIT scale | Canvas (CSS) | Letterbox x / y |
| --- | --- | --- | --- | --- | --- |
| Android 16:9 | 16:9 | 640×360 | 0.6667 | 640.0 × 360.0 | 0.0 / 0.0 |
| Android 20:9 | 20:9 | 800×360 | 0.6667 | 640.0 × 360.0 | 80.0 / 0.0 |
| iPhone 12–14 | 19.5:9 | 844×390 | 0.7222 | 693.3 × 390.0 | 75.3 / 0.0 |
| iPhone Pro Max | 19.5:9 | 932×430 | 0.7963 | 764.4 × 430.0 | 83.8 / 0.0 |
| iPad | 4:3 | 1024×768 | 1.0667 | 1024.0 × 576.0 | 0.0 / 96.0 |
| iPad Pro 12.9 | 4:3 | 1366×1024 | 1.4229 | 1366.0 × 768.4 | 0.0 / 127.8 |
| Desktop | ~16:10 | 1200×760 | 1.2500 | 1200.0 × 675.0 | 0.0 / 42.5 |

**Every phone is height-bound and every tablet is width-bound**, so the worst case is the shortest landscape shape, not the narrowest. 640×360 gives a FIT scale of **0.6667**, and that is the number the whole rule is built on: a control needs **44 / 0.6667 = 66 logical px** to be 44 CSS px there. `MIN_TARGET_LOGICAL_PX` is derived from exactly that, so a test reading it is not comparing two constants.

### Touch targets — before and after, at the worst supported viewport

Short axis of the **clickable** area (art plus `hitPaddingPx`, then inflated to the rule), in CSS px at scale 0.6667. **Bold fails.**

| Control | Logical before | CSS before | Logical after | CSS after |
| --- | --- | --- | --- | --- |
| Weapon button ×5 | 74 | 49.3 | 74 | 49.3 |
| Icon button (sound, menu) | 50 | **33.3** | 66 | 44.0 |
| End turn pill | 50 | **33.3** | 66 | 44.0 |
| Cancel pill | 50 | **33.3** | 66 | 44.0 |
| Pirate tap-to-select | 44 | **29.3** | 66 | 44.0 |
| Pause: main buttons | 62 | **41.3** | 66 | 44.0 |
| Pause: volume ± | 56 | **37.3** | 66 | 44.0 |
| Menu: difficulty | 56 | **37.3** | 66 | 44.0 |
| Menu: arena | 54 | **36.0** | 66 | 44.0 |
| Menu: How to play | 54 | **36.0** | 66 | 44.0 |
| Menu: sound icon | 44 | **29.3** | 66 | 44.0 |
| Menu: volume ± | 44 | **29.3** | *removed* | — |
| Instructions: Back | 60 | **40.0** | 66 | 44.0 |

The weapon buttons already passed — on the 8 px hit padding alone, not on their art, whose 58 px short axis is 38.7 CSS px. That distinction is why the rule is enforced on the hit area and why the art was left where it was.

The browser figure is measured off the live Phaser hit areas and reads **worst 49.3 CSS px** at 640×360, because the Cancel and End turn pills are 120 × 66 and the check takes the short axis of each control rather than the smallest number on this table.

**Two controls were moved rather than resized.** The menu's volume pair (36×28) would have cost a whole row of the five real choices; volume now lives on the pause screen's Settings panel and the menu keeps a large mute icon, which is also the AudioContext unlock gesture. The "Choose the battleground" heading folded into the line beneath the arena buttons, because its own row would have had to fit in the 11 px between the difficulty hint and the arena buttons and the row pitch is not negotiable.

### Layout, and what the guard caught

Interface geometry moved out of `ArenaScene` into `src/ui/hudLayout.ts`, which is the single source for **where the art is drawn**, **where a press lands**, and **which presses belong to the interface**. `tests/hudLayout.test.ts` walks it at three inset configurations and ten viewports.

It immediately found a defect that had been invisible: with a 12 px inset on each side, the left team-health block and the first weapon button **overlapped by 1 px**, because the weapon bar was centred on the stage while the team bars were pushed in from the edges. At 31 px of inset they overlap by 39. The bottom row now places the weapon bar first and narrows the team blocks to fit around it.

### DF-12 — the two full-width dead bands are gone

`overHud()` was two comparisons: everything above y=58 and everything below y=422 was interface, across the whole 960 px width. That was tolerable when it only meant "you cannot sling from up there" and stopped being tolerable when Session 1 made a tap the pointer-only way to select a mate.

Measured on the shipped arenas, in screen coordinates:

| Arena | Situation | Screen y | Band |
| --- | --- | --- | --- |
| Two Sisters | rock-ledge mate while the crow's-nest mate is active (`scrollY` 0) | 425 | bottom (>422) |
| Powder Run | sand mate while the high mate is active (`scrollY` 50) | 435 | bottom |
| Crow's Perch | nest pirate while a low mate is active (`scrollY` 220) | −25 | top (<58) |

And the bands were mostly empty: of the top band's 960 px width, roughly **338 px** carries no art in the normal state, the largest single gap — between the minimap and the action rail — being **147 px**. The bottom band is 118 px tall and its art occupies 58 px of that.

`overHud` is now the union of the rectangles something is actually drawn in, taken from the same layout the art and the hit areas come from. A **hidden** control is not in the set, so the space the Cancel pill would occupy belongs to the play field until it appears. Verified in the browser against the live layout, and headlessly against all three arena positions above.

### Lifecycle

| Signal | What it does | Why not the others |
| --- | --- | --- |
| `blur` | drops the gesture, releases the pointer gate | Common and transient on desktop — a devtools panel, an alt-tab. Auto-pausing here would fire constantly. |
| `visibilitychange` → hidden | drops the gesture **and pauses the match** | The Page Visibility signal a native webview raises when the app is backgrounded. |
| `visibilitychange` → visible | **resumes the AudioContext** (DF-09) and re-reads the safe-area insets | Does **not** resume the match: coming back to a running physics simulation you did not restart is how an unattended turn gets spent. |
| `pagehide` | drops the gesture | Mobile Safari can fire this with no preceding `blur` or `visibilitychange`. |

Backgrounding is deliberately a **pause**, not a reliance on `requestAnimationFrame` stopping. In a browser tab the frame loop does stop, by accident, at whatever moment the browser chooses, with no state saying so; a native webview is not obliged to do that at all. Measured: **0 simulation frames advanced while paused against 30+ while running**, and the running control is taken afterwards precisely because "no frames advanced" is also what a healthy game looks like on a loaded runner.

**DF-09 confirmed and closed.** The only `resume()` in the codebase was inside `Sfx.unlock()`, which only the menu's buttons call, so a player who backgrounded a match came back to a permanently silent game with no error, curable only by quitting to the menu. `play()` also now refuses to schedule against a suspended context, whose `currentTime` is frozen — every effect would otherwise queue at the same instant and fire as one blare on resume.

### DF-05 — multi-touch is now rejected by this code, not by a library default

Phaser's default is one touch pointer, so a second finger was never dispatched. That was adequate, unstated, and **untestable**: an interruption the browser never delivers cannot be shown to be handled. The game now asks for **two** touch pointers and rejects the second one explicitly, so the rejection is falsifiable.

The browser check dispatches two simultaneous CDP touch points and reports the pointer table: `[{id:0,down:false},{id:1,down:true,touch:true},{id:2,down:true,touch:true}]`. A second finger cannot start a gesture, cannot drag the aim line, and cannot release the first finger's drag — with a positive control that the owning finger still completes its move, because a build that refused *every* touch would otherwise pass all four.

**The harness itself was wrong first, and the check caught it.** CDP's `Input.dispatchTouchEvent` documents `touchPoints` as "active touch points", which reads as "the ones that remain"; passing the remaining point produced `pointerup ids: [1]` and ended the drag the check was written to protect. On `touchEnd` the array is the points **being released**. That reading is now asserted rather than remembered.

### DF-13 — the allow-list is gone

`TouchManager.onTouchCancel` calls `preventDefault()` on an event whose `cancelable` is false, unlike its three sibling handlers which all guard it, so Chromium logged `Ignored attempt to cancel a touchcancel event with cancelable=false` on every interrupted touch. `verify-touch.mjs` carried a substring allow-list for it — honest, and still a hole a new problem could hide in.

`src/platform/touchCancelGuard.ts` supplies the missing guard. It **re-registers the DOM listener** rather than wrapping the method, because `onTouchCancel` is a closure assigned inside `startListeners()` and handed straight to `addEventListener`: reassigning the property afterwards changes nothing, and reassigning it beforehand is overwritten. The allow-list is now an assertion that the message never appears.

### Storage — DF-10, and the assumption that was wrong

`src/platform/storage.ts` chooses between a real `Storage` and a memory fallback by **round-tripping a write, a read and a remove** under one `try`, rather than by sniffing `location.protocol`. Every step matters: reading `window.localStorage` itself throws under some `file://` policies, `setItem` throws in Safari private mode, and a store that accepts a write and returns something else is not a store.

**The first version of the browser check asserted the wrong thing.** It demanded `memory` from `file://` — and Chromium *does* give `file://` pages a working `localStorage`, shared across every local page on the machine, so the probe correctly reported `web` and a healthy build failed. The probe asks whether storage **works**, which is the right question. The fallback is now exercised directly: `localStorage` is made to throw before the page loads, and the game must still boot, still reach a match, and still report working in-memory settings.

The other half is in `verify-web-build.mjs`: served over HTTP the same code must report **persistent** storage, and a setting written before a reload must still be there after it. Either check alone would pass a layer that always answered the same way.

### The second build target

`npm run build` had always emitted `dist/`, and nothing in CI built it and no verifier loaded it — a target in the sense that a command existed, not in the sense that anyone would notice if it broke.

| | `build:release` | `build:web` |
| --- | --- | --- |
| Output | `release/PirateGame.html`, **1 file, 1.48 MB** | `dist/`, **2 files, 1.47 MB** (`index.html` 4.2 KB + `assets/index-*.js` 1506 KB) |
| Format | classic IIFE, everything inlined | ES module, relative paths |
| Origin | `file://` — double-click, no server | served (local HTTP, or a wrapper's scheme) |
| Storage | probe decides; memory when blocked | persistent |
| Verified by | `verify:release` (×2 viewports), `verify:arenas`, `verify:touch` (×3) | `verify:web` (×7 viewports) |

`tools/build-web.mjs` checks the shape — no absolute references, no remote URLs, entry actually bundled, safe-area CSS present — and `tools/verify-web-build.mjs` checks it boots, lays out and accepts a finger.

### Guard evidence

`npm run falsify:mobile` — **13 mutations, 13 caught, 0 not caught**. Every mutation is a reversion to the behaviour this session changed, so a passing run also proves the fixes are load-bearing. It refuses to run on a dirty tree, like its Session 5 and Session 6 predecessors.

It also **found a real gap**: mutating `createSettingsStore` to ignore its own probe left the suite green, because every probe test called `isStorageUsable` directly and nothing checked that the factory used it. A test was added and the mutation is now caught.

Five browser guards were shown failing separately, three of them **organically during the session**, which is stronger than a scripted mutation:

- `no console errors` caught `TypeError: Illegal invocation` from the first version of the touchcancel guard, whose Proxy passed itself as the receiver to native `TouchEvent` accessors;
- `the lift released the SECOND pointer, not the first` caught the harness lifting the wrong finger;
- `releasing off-canvas spends nothing` caught a fallback coordinate that is still on the canvas at 640×360, where the canvas fills the viewport exactly — now reported as *not reachable at this viewport* rather than measured wrongly.

### Evidence boundary

Automated checks prove layout arithmetic, hit-area sizes at real viewports, touch input, interruption handling, storage behaviour and both build outputs. **No physical device ran this build.** Device emulation reproduces CSS pixels, DPR and touch events; it does not reproduce GPU fill rate, thermal behaviour or memory pressure. The performance criterion is **Blocked**, and no claim about frame rate on real hardware is made anywhere in this session.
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
| 2026-09-03 | 1 | **A tap never slings.** A press-and-release that travels less than `INPUT.tapSlopPx` either selects a mate under the finger or does nothing | `SLING.requireGrab` is false, so a press anywhere launches the active pirate — meaning a bare tap was a full-power launch towards wherever the finger landed, which on a touchscreen is an accidental move on the very first contact. It was also the only gesture left over for "pick a different pirate", which had no pointer route at all (DF-01). Both problems have the same fix | — |
| 2026-09-03 | 1 | Gesture travel is measured in **screen** pixels, not world pixels | The camera lerps towards `CAMERA.aimZoom` for the whole duration of a drag, so a perfectly still finger slides several world pixels while it is held. Measuring in world space would have made "did the player move their finger?" depend on how far the camera had got with its zoom | — |
| 2026-09-03 | 1 | An **interruption** drops the gesture; only an explicit **cancel** also puts the weapon away | Losing focus mid-aim should not un-arm the bomb the player deliberately chose. `touchcancel` / `pointerupoutside` / `blur` / `visibilitychange` clear the aim and spend nothing; the Cancel pill, Escape, Space and right-click disarm as well | — |
| 2026-09-03 | 1 | The action rail's pills sit **inside** `HUD.topBarHeight`; only its caption hangs below, and the rail is **not** added to `overHud()` | A readout drawn over the play field would have created a dead zone where a press does nothing — and a pirate on the crow's nest can sit high on screen, so it would have made a pirate untappable. That is the exact opposite of what tap-to-select is for | — |
| 2026-09-03 | 1 | Crates and the tidal wave now commit on pointer **release**, not on press | Every button in `src/ui/kit.ts` already fires on release so a mis-press can be slid off and abandoned; a finger has no hover, so releasing is also the only way to see the placement ghost before committing. It costs nothing and removes a one-tap mistake | — |
| 2026-09-03 | 1 | The onboarding coach retires for the **session**, not the match, via a module-scope flag | Same pattern as `lastSetup` in `MenuScene`. There is no persistence layer (DF-10, deliberate for `file://`), and re-teaching somebody who has just played a turn is worse than saying nothing | — |
| 2026-09-03 | 1 | `verify-release.mjs`'s click-accuracy check now clears `armed` between samples | Tapping an armed weapon disarms it, so three clicks on one button read arm / DISARM / arm and the check reported the middle one as a miss. The discriminator is unchanged — it still asks which button answers a real mouse click at x, and a 56px displacement still answers with the neighbour | — |
| 2026-09-03 | 1 | `tools/verify-touch.mjs` disables Chromium's **focus emulation** before the blur check | Playwright enables it by default, which pins every page to "focused". Measured: with it on, bringing another tab to the front delivers **no events at all**; with it off the page receives a real `window-blur`. The first version of that check passed a page that never lost focus, and was asserting nothing | — |
| 2026-09-03 | 1 | The `visibilitychange` check is **partly synthetic** and is labelled as such in the file | `document.hidden` is read-only and this harness cannot make Chromium background a page it is driving. `hidden` is overridden and a real `visibilitychange` is dispatched through the DOM, so the listener is reached exactly as it would be on a phone. What is simulated is the browser's decision to fire it, not the handler | — |
| 2026-09-03 | 1 | Two review findings were **fixed rather than deferred**: the crate-burst disarm and the wave-over-HUD release | Neither is adjacent work. The wave case is a regression this session introduced by moving crates and the wave from commit-on-press to commit-on-release. The crate case predates the session, but the session moved the line into the new authority boundary and wrote a comment asserting the opposite of what it did — and a lying comment is worse than either fixing or deferring | — |
| 2026-09-03 | 1 | The sling vector is taken from the **last reported `pointermove`**, not from the release event | A real mouse or finger always reports a move at the release position before the release, so the two agree in practice. Where they disagree, a release that reports a stale or reconstructed position turns a committed full-power drag into a stub just outside the dead zone. The release position is still what the tap test uses, where there are no moves to read | — |
| 2026-09-03 | 1 | A browser check may **not** assert a wall-clock duration, and may not assert a physics outcome from marginal terrain | CI caught three instrument defects that a local run could not: an 8 s sleep that read a pirate still in the air as "displaced 8.9px"; a 1500 ms sleep that measured the frame rate rather than the camera coming back; and a travel-distance assertion thrown from a 190px platform, where a 57px drag and a 68px drag — both legal, the difference being camera lerp between browsers — land 107px and 8.7px apart. All three now assert convergence, and the drag the game actually held is reported as a number | —
| 2026-09-03 | 2 | **Three orphaned event types now emit audio feedback.** Launch (throw SFX), settle (subtle sine tone), and phase (turn chime on `awaitTurn` only) | All three were emitted by simulation but ignored by ArenaScene. SFX implementations already existed for all three; the session wired them into `consumeEvents()`. Phase is filtered to fire only on user-facing transitions, not on internal phases | —
| 2026-09-03 | 2 | **Write a new synthesized shove tone** (square wave, 280 Hz, 140 ms) distinct from hit and explosion | User-facing feedback on shove events was missing entirely (no audio at all, visual text only); the new tone (square 280 Hz / 140 ms) sits between the impact hit (triangle 420 Hz / 190 ms) and explosion, giving shoves a recognizable acoustic signature | —
| 2026-09-03 | 2 | **All six remaining orphaned/partial audio treatments are now wired.** Place (dust + square-tone chime already existed), wave (roar SFX already existed), shove (new square tone), prop death (death SFX now plays for barrels and crates, not just units) | Session audits showed 4 SFX implementations were coded in `sfx.ts` but not wired in `ArenaScene.consumeEvents()`. Place, wave, and prop death now wire them. Launch, settle, and shove complete the seven missing audio paths | —
| 2026-09-03 | 2 | **Fix skull VFX memory leak:** add `onComplete: () => skull.destroy()` to the animation tween | Skull images from unit deaths were created but never destroyed, accumulating in memory on multi-kill turns. All other effect tweens already had proper cleanup; skull was the exception | —
| 2026-09-03 | 2 | **Camera post-effect stranding risk is mitigated by implicit sim state check, not explicit recovery.** Wave 'end' event is emitted but ignored; no explicit handler needed because `updateCamera()` polls `sim.activeWave` every frame and returns to unit-tracking automatically | The risk audit confirmed this is safe in practice but architecturally ambiguous. The event is lost (poor separation of concerns), but the failure mode (stranded camera after wave ends) cannot occur because the state machine checks sim directly. Documented as implicit mitigation | —
| 2026-09-03 | 2 | **Feel-bench gate covers blast/damage tuning figures only, not arena geometry.** The weapon/boulder/barrel benches measure against `src/config/tuning.ts` constants (reachable via emitted events); the tidal-wave bench reads the real `createArena()` and arena.ts:54 / :62. Session 2 asserts only the former figures unchanged | Per DF-11, the bench has two halves with opposite provenance. This session gates on figures known to be tuning-derived, satisfying the baseline's requirement to "confirm which figures its gate actually covers" | — |
| 2026-09-03 | 3 | A live match pauses in place; Restart and Main Menu require confirmation, while game-over actions remain immediate | Accidental abandonment must take two deliberate actions without adding friction after the result is known | — |
| 2026-09-03 | 3 | Ordinary seeds are generated at match/rematch entry; an explicit `?seed=` remains exact | This removes DF-07 without allowing wall-clock randomness into gameplay; simulation and AI still receive only injected seeded streams | — |
| 2026-09-03 | 3 | Hot-seat rematches alternate the starting crew; PvC always starts with the human crew | Alternation removes a repeatable first-player advantage without changing match balance or AI strategy | — |
| 2026-09-03 | 3 | Match summaries consume enriched simulation events rather than inspecting renderer state | Source team and action id make friendly fire and delayed barrel chains deterministic, including terminal event batches | — |
| 2026-09-03 | 3 | Turn input unlocks on camera convergence, not a fixed delay; timing diagnostics remain local and in memory | The next pirate is visible before control transfers, and browser evidence measures the actual gate without telemetry or wall-clock sleeps | — |
| 2026-09-03 | 3 | The seed→stream wiring moves out of `ArenaScene.create()` into `createMatchStreams()` in `src\game\matchSetup.ts` | The seed tests proved `MatchSetup` carried the URL value and that `createRng` was deterministic, and would both have passed with the scene between them ignoring the seed entirely. The wiring needed a Phaser-free symbol a guard could aim at | — |
| 2026-09-03 | 3 | The `?seed=` browser guard compares **fork state across reloads**, not match outcome | An outcome comparison in hot seat would pass with the seed deleted, because `Simulation` never draws from its stream (DF-17) — the sim is deterministic with or without a seed. Comparing what the scene actually built is the only form of this check that can fail | — |
| 2026-09-03 | 3 | Handover camera tolerances and the accelerated lerp move into `CAMERA` in `src\config\tuning.ts` | `10`, `0.005` and `0.3` sat inline in `ArenaScene`. They decide how long the player waits between turns, which is pacing, not rendering — and an inline literal is how Milestone 1 produced a bench that could not observe a tuning change | — |
| 2026-09-03 | 3 | Browser checks wait on conditions and settle in **frames**; `verify:release` now refuses to run against a stale artifact | Three of Session 3's new checks slept on the clock. Replacing them exposed a worse hole: a build that fails typecheck leaves the previous `PirateGame.html` in place, and the suite verified it and reported 21/21 PASS for code that did not compile (DF-18) | Superseded by the shared provenance gate below |
| 2026-09-03 | 3 | **All three browser verifiers fail closed on a stale artifact, through one shared provenance module.** `build:release` stamps a SHA-256 fingerprint of every production input into the artifact; `verify:release`, `verify:touch` and `verify:ai` recompute it and refuse to launch a browser on any mismatch | The mtime check that first closed this covered one suite of three and relied on timestamps, which do not survive ZIP extraction, `git checkout`, clone, or filesystems that round to two seconds. Content hashing answers the actual question — were these the sources this artifact was built from — and one shared helper means the three suites cannot drift apart. Freshness is explicitly **not** proof the build succeeded; the pipeline still has to honour `build:release`'s exit code | — |
| 2026-09-03 | 3 | **DF-17 is an accepted dormant seam, not a defect.** The simulation's PRNG stream stays, unread, reserved for Session 5 treasure spawning. No randomness was invented to justify it | Core combat is input-deterministic and that is load-bearing: the headless suite, the feel bench and the AI bench all depend on it, and a bug is reproducible from a turn log. The honest correction was to the *claims*, not the code — `README.md` and `ArenaScene` both said a seed reproduces a match, which is true only because the rules make no random decisions. Recorded as [ADR 0008](../decisions/0008-simulation-randomness.md), with a standing rule that "same seed, same hot-seat match" may never be cited as evidence of seeding, because it cannot fail | — |
| 2026-09-03 | 4 | **Arena selection draws from a named forked stream**, `root.fork('arena').fork(\`rotation-N\`)`, not from a seed assembled by string concatenation | `createRng(\`${seed}:arena:${rotation}\`)` was deterministic, which is why every reproducibility test passed and none of them noticed. It bypasses `fork()` and the guarantee that comes with it — that adding a consumer never shifts an existing stream — and arena choice picks the gameplay geometry, so it is exactly what ADR 0008's rule is for. `tests/seeding.test.ts` now guards the call site across 20 seed/rotation pairs | — |
| 2026-09-03 | 4 | **`npm run ai:bench:all` is the merge-gate AI command and runs in CI**; the plain `ai:bench` stays as a single-arena smoke run | AC3 says the AI completes matches on *all* arenas. The default bench covered Two Sisters only, CI never ran the bench at all, and the cross-arena matrix existed solely as a flag someone had to remember. Evidence that depends on memory is not evidence | — |
| 2026-09-03 | 4 | **The AI bench fails closed on stalls, refused actions, and silently skipped arenas** | It used to print `stalls` and `REFUSED action(s)` and then exit 0, so a run containing a stalled match reported success and could be quoted as proof the AI completes matches. `--strict` additionally asserts every catalogue arena was actually benched, because `resolveBenchArenas` would otherwise warn and skip an arena that failed validation while the summary line still read as a clean sweep | — |
| 2026-09-03 | 4 | **`verify:arenas` ends matches through the simulation, not through `scene.showGameOver()`** | The private call painted a victory overlay over a match that was still running, so every "after a completed match" assertion was made against a state no player can reach. It now drowns a crew through the simulation's own bodies and waits for the scene to raise its own overlay | — |
| 2026-09-04 | 4 | **DF-16 closed by product-owner sign-off, explicitly recorded as authority rather than measurement** | The product owner played the shipped build and judged the subjective gate acceptable, closing Session 2's AC5 and Session 4's AC1/AC2. Offered the choice between supplying the three satisfaction ratings AC5 names and recording a sign-off that leaves the numeric threshold unevidenced, they chose the latter — so the ledger says so. This matters because "each averages at least 4" is the only numeric subjective criterion in the milestone, and a later session finding it ticked would otherwise reasonably assume it had been scored. The roadmap's three observed playtests with a fresh player did not happen and are still the stronger evidence if the question ever reopens | — |
| 2026-09-04 | 4 | **DF-21 fixed, DF-20 attempted and reverted.** Two Sisters gains the mirroring crate; Crow's Perch keeps its geometry | Both were authorised as a close-out. DF-21 is a symmetry bug with an obvious correct direction and it measured clean (0 stalls, 6–6 and 6–6 mirror pairings). DF-20's obvious fix — drop the side platforms below the wave crest so the summit matters — produced 3 stalls, 12–0 side bias in both mirror pairings, 7 self-kills for team 1 per 12 matches, and 15 forfeits, on geometry that stayed mirror-symmetric. The finding is real; the fix is not a geometry tweak. Reverted and recorded with the numbers, so the next attempt starts from evidence rather than repeating it | — |
| 2026-09-04 | 4 | **Two Sisters had no symmetry guard**, which is why DF-21 survived from Milestone 1 to here | Powder Run and Crow's Perch each got a mirror test when they were written; the arena that predates them did not, and nothing retro-fitted one. It was found by measuring the shipped artifact. Props, terrain and centre-stack height are now asserted symmetric — the gap was never that the arena was wrong, but that nothing would have told us | — |
| 2026-09-04 | 4 | **Three of four pre-playtest design hypotheses were measured and two were wrong**; the measurement itself was wrong twice before it was right | Measuring in the shipped artifact withdrew the "wreck clears the wave by 2 px" concern (it is 16.9 px — the wave tests body-centre y, not surface y) and confirmed two real findings, DF-20 and DF-21. The harness's own first two attempts read team 0 twice, then compared a low spawn against a high one, each producing a plausible-looking "side difference" that was an artefact. Recorded because it is the same failure mode the standing verification rule exists for, and because a playtest can make exactly these mistakes | — |
| 2026-09-04 | 5 | **Treasure is a validated position and a countdown, not a Matter body.** Recorded as [ADR 0010](../decisions/0010-treasure-drops.md) | A physical chest would have needed a branch in all ten places that reason about entity kinds, and one of them decides it: `isWorldSettled()` counts every non-dead non-static body, so a chest that never quite settled would have held every turn open for `TURN.maxResolveFrames` and then been frozen mid-air by `forceSettle()` — the anchor-never-lands bug, through a new door. A position cannot do that, cannot be blown off its validated spot, and makes mid-sling collection and atomicity fall out for free. The cost is a chest the world cannot move, which is deliberate: a chest that can be shot into the sea is a contested objective the first shooter can delete | — |
| 2026-09-04 | 5 | **The reward is rolled at collection, not at spawn** | Neither the player nor the AI can see inside an unopened chest, so neither may act on its contents. The computer weighs an expected value computed from the public reward table and its **own** crew's inventory — both of which the HUD already shows the human — so there is no privileged information and, more usefully, nothing to peek at. `Board.treasure` is also null for the whole announcement, so the computer cannot plan against a chest the player has only just been shown | — |
| 2026-09-04 | 5 | **The AI's pickup test is the simulation's own predicate, not a radius of its own** | The first version gave the AI a `pickupRadiusPx` of 46 against a real collection box topping out at 31px, so landings in between scored as a pickup and delivered nothing. Because a chest is a *static* attractor, the unreachable plan did not decay — the computer replanned it for **36 consecutive turns** and stalled a benched match at its 80-turn cap. `treasureWouldCollect` is now called by both. This is the project's oldest lesson restated: a second model of a rule is how a green instrument measures nothing | — |
| 2026-09-04 | 5 | **Candidate balance is measured against authored spawn centroids, not live crew positions** | Live positions look more responsive and are worse: by the time the chest drops the crews have moved, so a crew that pushed forward drags the "fair" point into its own half. On Powder Run that dropped a chest 120px from team 0's spawn on a 1200px map and the match deadlocked at the turn cap. Authored spawns are mirror-symmetric on every catalogue arena, so ranking against them puts chests where both crews must travel. Reachability still uses live positions, so a chest is never dropped where a surviving crew cannot go | — |
| 2026-09-04 | 5 | **Straight-line distance is not reachability: the shortlist is swept with the real predictor** | `reachableByBothCrews` alone put chests on Crow's Perch's summit, which DF-20 had already measured as not reachable in one sling from either spawn. They were collected in **0 of 8** matches — legal, contested on paper, and pointless. `reachableInOneSling` now runs `solveSling` + `predictTrajectory` over a coarse drag sweep for the shortlisted spots only, testing every point of the flight rather than the landing, because a chest is collected by touching it. Crow's Perch went to 2 of 8. Cost is paid once per match | — |
| 2026-09-04 | 5 | **The AI gives up on a chest after `TREASURE.ai.maxAttempts` (3) failed tries** | The computer has no memory of a plan that did not work, and unlike an enemy a chest does not move away and stop being the best idea. Any move it believes in but cannot deliver therefore becomes an identical decision every turn, forever. This is its only piece of cross-turn memory and it exists solely to bound that. It also exposed a genuine pre-existing defect worth its own finding (DF-22): the predictor models no sliding friction, so a 13.3px drag was predicted to travel 47px and delivered 2.6px | — |
| 2026-09-04 | 5 | **`npm run ai:bench:all` fails closed when no chest drops or none is ever collected** | The treasure section would otherwise print `0 / 0 / 0` and the run would still read `PASS`, which is precisely the shape of instrument Milestone 1 produced twelve of. If the drop window ever stops overlapping real match lengths, the bench must say so rather than report a clean sweep over a feature that did not happen | — |
| 2026-09-04 | 5 | **The Session 4 deterministic match snapshot moved, and was attributed line by line rather than re-recorded** | Treasure changes matches, so the snapshot had to move — but "the numbers changed" is also what a regression looks like. The two logs are identical for turns 1-5; t6 gains **+0.1** from approach credit, and at t8 the chest decides the move outright (`15.5 -> 27.0`) and that crew collects. Everything after follows from one different landing. Worth recording separately: the crew that took the chest **lost that match** | — |
| 2026-09-04 | 5 | **PR #11 was merged by the session, on explicit product-owner instruction, against the execution contract's own rule** | The contract's git rules (§9) are unambiguous: *"Never push to `main`. Never merge."* They exist so a session cannot land its own work unreviewed. The product owner instructed the session to merge once CI passed, and it did — both CI runs green on Linux + Chromium, PR state `CLEAN`/`MERGEABLE`, merged as `5939bb9`. Recorded here rather than left implicit, for the same reason DF-16 was recorded as authority rather than measurement: a later session reading the contract and then the history would otherwise find a rule that was broken with no trace of who authorised it, and would reasonably conclude the rule is decorative. It is not. **The exception is this instruction, on this PR, and does not generalise** | — |
| 2026-09-04 | 5 | Session 5's row was closed out in a **separate doc-only PR**, not amended into the merged branch | Same convention Session 4 used (its row was completed by the Session-4 close-out PR #10). The merge commit cannot be named by the commit it is merging, so the ledger entry has to land afterwards; doing it as an isolated docs change keeps it obvious that no product code moved | — |
| 2026-09-04 | 6 | **DF-22's recorded mechanism was wrong, and the correction is recorded as a supersession rather than a quiet edit** | The finding blamed sliding friction and cited 47px predicted against 2.6px delivered. `tools/predictor-matrix.ts` measured the named class properly — 1182 clean weak flat move slings on all three arenas — and found delivered travel at **1.05x predicted, never below 1.01x**. The original measurement was taken at x=317.9 on Powder Run, **12px from a barrel the predictor cannot see**. The defect was real; the explanation was not, and a fix aimed at friction would have changed nothing. Recorded because a later session reading "no sliding friction" would go looking in `predictTrajectory` and find nothing wrong with it | — |
| 2026-09-04 | 6 | **The DF-22 correction is shared with the player's aim line, not just the AI** | `AiBrain.evaluateThrow` has post-processed trajectories for dynamic bodies since Stage 4 (`firstBodyHit`); the move search and the *rendered aim line* never did. Fixing only the AI would have left the human being shown a landing marker on the far side of a barrel while the computer knew better — which is the opposite of the shared-predictor principle the contract protects. The geometry now lives in `src/core/ballistics.ts` and has three callers | — |
| 2026-09-04 | 6 | **`AI.move.approach` now pays for progress towards the preferred band, not for raw distance closed** | The old term made retreat arithmetically impossible: two survivors 31px apart could neither fire (a 108px blast at that range kills the thrower, and `selfKill` is -120) nor back off (safety scored -14.04 on this term against a +4.1 range gain). Closing 400px onto a 260px ideal is still worth exactly 36, so the advance is unchanged; the only behaviour that moved is the one that was broken | — |
| 2026-09-04 | 6 | **The AI is given two bounded pieces of cross-turn memory — patience and deadlock — and nothing else** | A one-turn-deep search cannot reason its way out of a position where no single move improves anything, and three separate benched boards ran to the 80-turn cap for exactly that reason. Both counters are the crew's own recent history, which is what a human remembers; neither reads anything the player cannot see; both reset the moment a real shot appears. This is the same shape as Session 5's `treasureAttempts`, and deliberately so — it is the only kind of memory this AI has | — |
| 2026-09-04 | 6 | **The HUD shows the computer's INTENT; the log keeps the numbers** | `AiDriver.reason` reads `repositioning (-12.8 -> 28.0)` and was being printed on screen, which hands the player the search's internals rather than the computer's plan. `AiAction.intent` is a short phrase with no digits in it, derived from the decision already made, so it adds no thinking time. A guard asserts every cue produced across three arenas and three difficulties contains no digit — and that `reason` still does | — |
| 2026-09-04 | 6 | **Two pinned test snapshots were retired rather than re-recorded, because they had stopped observing anything** | `pins legal partial crate bursts` asserted `[0, 1]` and `[2, 0]` forfeits on two seeds. Session 6's movement work removed them, and swept over 40 consecutive seeds there is now **not one forfeit on Powder Run at all**. Re-pinning `[0, 0]` would have kept a green tick on a test that compares nothing — the exact failure this project has produced twelve times. The assertion is now the invariant the pin stood for, over 40 seeds: a turn that cannot continue must end as a forfeit, never as a refusal, never as a stall | — |
| 2026-09-04 | 6 | **`AI.move.minGainWhenStuck` is kept but declared REDUNDANT, and the redundancy is checked** | Removing it alone breaks no guard, because three other changes independently resolve the stalemates it was written for. It was deleted on that evidence, then restored when the corrected landing model put `two-sisters` / `bench-easy-easy-4` back to the cap — **a mutation run is only evidence about the build it was run against**. It now sits in `tools/falsify-ai.mjs` as a redundancy claim: the harness asserts the suite *stays green* without it, and fails loudly the day that stops being true | — |
| 2026-09-04 | 6 | **Mirror side bias is reported as an open, quantified failure rather than a met criterion** | At n=40 per mirror per arena the worst deviation from an even split is **32.5 points** (`powder-run/normal`, 82.5% to team 0, 1se 6.0%) — far outside noise, and present on 6 of 9 mirrors. It is **pre-existing**: Session 4's 12-seed matrix showed 12–0 and 11–1 mirrors and was read as sampling noise, which at n=12 it plausibly was. Session 6 has the sample to say it is not. Fixing it is an arena-geometry and turn-order question, not an AI one, so this session measures it and leaves it open rather than claiming the criterion | — |
| 2026-09-04 | 6 | **`npm run ai:matrix` fails closed on stalls, and it currently FAILS** | It found 8 undecided matches in 1080 (0.74%) after Session 6 fixed the three boards DF-23 named. The tool was briefly changed to report them without failing; that was reverted, because softening a gate the moment it finds something is the exact pattern that produced twelve false instruments in Milestone 1. `ai:bench:all` — the CI gate — is untouched and still passes at 0 stalls over 324 games. The residual is recorded as DF-27 and the acceptance criterion is left unticked. **Superseded 4 September 2026: DF-27 is now closed and both seed sets are at 0 stalls** | DF-27 closure, below |
| 2026-09-04 | 6 | **DF-27 was a wrong OBJECTIVE, not insufficient search depth, and the review's HOLD was resolved by diagnosis rather than by tuning** | The reviewer offered two exits: product-owner acceptance of the residual, or a bounded fix. Before choosing, the board was measured — and the marooned pirate's best landing was *already in his move grid*, scoring **+39.48** of shot quality against **-32.55** where he stood. He rejected it because the movement score infers position quality from **distance to the enemy**, and that platform is further away. Adding search depth would have searched harder for the wrong thing. The fix asks the real question through the shared predictor, which is legitimate because `predictTrajectory` takes an arbitrary origin and only `previewSling` is body-anchored — a distinction Session 5 had already relied on for treasure placement. Recorded because "add more depth" was the obvious response and would have been wrong | — |
| 2026-09-04 | 6 | **A guard caught its own tuning constant being too small, and the constant moved rather than the assertion** | `attackReachBonus` was set to 40 by eye. Its guard computes the distance swing it must overrule from the measured board — 19.4 of range plus 21.0 of approach — and failed at **40 < 40.37**. The seeds were passing anyway, for reasons unrelated to the stated justification, which is precisely the state in which a number looks validated and is not. Raised to 56 and anchored between the swing it must beat and the 72.03 of shot quality it represents, so it cannot silently drift into buying positions the probe cannot justify | — |
| 2026-09-04 | 6 | **`tools/falsify-ai.mjs` now refuses to run on a dirty tree** | A fresh reviewer ran the harness against a tree left dirty by an interrupted run and got two anchor-skips, a violated redundancy claim and a missed guard — four apparent failures, none real, one of which reached their report as a RED finding before they re-ran it clean. Every mutation restores its file in a `finally`, which is only meaningful from a known starting state. An instrument that reports a **false failure** is exactly as dangerous as one that reports a false success, and this project's whole verification rule exists because of the second kind. Shown failing both ways: it refuses when a mutated path is dirty and stays silent when only unrelated files are | — |
| 2026-09-04 | 6 | **PR merged on explicit product-owner instruction, against the contract's §9 git rules** | Same exception, and the same reasoning, as Session 5's PR #11: the rules say *"Never push to `main`. Never merge."* and exist so a session cannot land its own work unreviewed. Here the work **was** independently reviewed — a fresh agent with no implementation history returned HOLD, the HOLD was resolved inside the session, and the product owner then instructed the merge once CI passed. Recorded rather than left implicit, so a later session finding a broken rule in the history can see who authorised it. **The exception is this instruction, on this PR, and does not generalise** | — |
| 2026-09-04 | 6 | **The DF-24 stock-bucket table is labelled DESCRIPTIVE, not evidence, after it produced a false summary** | The first version compared "1-2 rounds held" against "5+ held" and printed *"the mechanism is working"* — off a low bucket containing **one turn**. Stock is a proxy for match phase: every crew starts on 6 finite rounds, so the 6-bucket is full of opening turns with the enemy 1000px away, and a crew only reaches the 4-bucket by having already fought. No aggregate over real matches can separate the price of a round from the phase of the match. The controlled scenario test is the evidence; the table is context | — |
| 2026-09-04 | 6 | **DF-26 (the AI never throws dynamite) is left open rather than tuned around** | The gate admits a stick on 60.7% of turns and it beats a cherry bomb on 0 of 61, *before* pricing; removing the enemy drift penalty entirely moves that to 1 of 61 after pricing. The weapon detonates where it stops, the shared predictor stops at first contact, and ADR 0007 prices that uncertainty asymmetrically on purpose. Loosening the credit until the computer uses it would be tuning around a prediction known to be imprecise — the exact disposition DF-22 was given — and the numbers say it would barely work anyway. It needs a shot model, not a constant | — |
| 2026-09-04 | 7 | **The touch-target rule is DERIVED from a stated minimum viewport, not authored** | "44 px" is meaningless without saying which pixel. `TOUCH.minTargetCssPx` (44, from WCAG 2.5.5 and Apple's HIG) and `TOUCH.minViewportCssWidth/Height` (640×360, the common budget-Android 16:9 landscape) are the two authored numbers; `MIN_SUPPORTED_SCALE` (0.6667) and `MIN_TARGET_LOGICAL_PX` (66) fall out of them. This matters for the standing rule about assertions between two constants: the threshold and the measured values now move independently, so shrinking a button in `HUD` drops the measured side while the threshold stays put. A test also pins the derivation itself against hand-worked device arithmetic, so the threshold cannot quietly become a number everything passes | — |
| 2026-09-04 | 7 | **360 CSS px tall is the documented floor, and it is the binding constraint for every phone** | Every landscape phone in the matrix is HEIGHT-bound under `Scale.FIT` and every tablet is width-bound, so the worst case is the shortest shape rather than the narrowest: 640×360, 740×360 and 800×360 all scale to 0.6667 while 844×390 is 0.7222 and an iPad is 1.0667. Choosing 360 rather than 390 costs roughly 8% of target size everywhere and is the difference between supporting budget Android and not. Recorded because it is a product decision wearing an arithmetic disguise | — |
| 2026-09-04 | 7 | **Targets were inflated; art was not, except where the layout could not fit** | WCAG 2.5.5 governs the TARGET, not the drawing, so `makeButton` and `makeIconButton` grow the hit area to `MIN_TARGET_LOGICAL_PX` and leave the plaque where it is. That keeps the interface looking the same and is why the weapon buttons needed no change at all — they already passed on the 8 px hit padding, though their 58 px art is 38.7 CSS px. It stopped working in the top-right cluster, where inflated targets began covering each other's ART, which mis-fires rather than merely missing; the icon radius, pill sizes and rail width moved there. The guard that draws the line is "no interactive rect may overlap another element's art", not "no rects may overlap" | — |
| 2026-09-04 | 7 | **Backgrounding PAUSES rather than relying on the frame loop stopping** | In a browser tab `requestAnimationFrame` is throttled or stopped when the page is hidden, so the game already stopped — by accident, at whatever moment the browser chose, with no state saying so. A native webview is not obliged to do that, and one that keeps animating would have let the computer take a whole turn in a match nobody was looking at. Pausing states the intention: `overlayKind` is set, the simulation and AI freeze, and the player returns to a Resume button. It deliberately does **not** auto-resume — coming back to a running physics simulation you did not restart is how an unattended turn gets spent. Fires on `visibilitychange` only, never on `blur`, which on desktop would trigger on every alt-tab | — |
| 2026-09-04 | 7 | **The storage layer PROBES; it does not sniff the protocol — and the first browser check that assumed otherwise was wrong** | `createSettingsStore` round-trips a write, a read and a remove. The check written against it demanded `memory` under `file://`, and Chromium **does** give `file://` pages a working `localStorage` (one bucket shared with every local page), so a perfectly healthy build failed. The probe was right and the check was wrong: the question is whether storage works, not what the URL says, and a native webview may well serve `file://` with storage intact. The fallback is now exercised by making `localStorage` throw before the page loads, and `verify-web-build.mjs` requires the same code to report persistent storage over HTTP. Recorded because the tempting fix was to change the probe | — |
| 2026-09-04 | 7 | **The keyboard hint line is REMOVED on touch rather than enlarged** | It renders at 11 logical px, which is 7.3 CSS px on a 360-tall phone. The instinct is to make it bigger; the right answer is that every entry on it is an accelerator for a control already on screen — the weapon bar, the Cancel pill, tapping a mate, End turn, the sound icon — so on a touch device it is a list of things the player cannot do, taking space from the status line that says what the gesture will do. Kept for desktop, where it is legible and useful. Decided by `game.device.input.touch`, Phaser's own detection, never a user-agent string, and it changes only what is DRAWN: a laptop with a touchscreen keeps both input paths | — |
| 2026-09-04 | 7 | **Two menu controls were removed or folded rather than resized** | The menu's volume pair was 36×28, i.e. 29.3 CSS px, and making it legal would have cost a whole row that the five real choices need; volume moved to the pause screen's Settings panel, which already had the other settings, and the menu kept a large mute icon that doubles as the AudioContext unlock gesture. The "Choose the battleground" heading folded into the hint line beneath the arena buttons for the same reason. Recorded as a deliberate loss of a heading, not an oversight | — |
| 2026-09-04 | 7 | **The layout guard found a defect nobody had looked for** | With a 12 px safe-area inset on each side, the left team-health block and the first weapon button overlapped by 1 px — because the weapon bar was centred on the stage while the team bars were pushed in from the edges, so an inset moved one and not the other. At 31 px they overlap by 39. It is invisible at zero insets, which is every desktop, and no screenshot would have caught it. The bottom row now places the weapon bar first and narrows the team blocks around it. This is the value of computing a layout rather than authoring one, and the mutation that restores the old arithmetic is in `falsify-mobile.mjs` | — |
| 2026-09-04 | 7 | **CDP's `touchEnd` takes the points being RELEASED, and the harness had it backwards** | `Input.dispatchTouchEvent` documents `touchPoints` as "active touch points on the touch device", which reads as "the ones that remain" — and the single-finger helper passes `[]`, which is consistent with either reading. Passing the remaining point to lift the second finger produced `pointerup ids: [1]`: it lifted the finger the check existed to protect, ended its drag, committed the move, and reported the game as broken. The reading is now asserted by its own check rather than remembered in a comment. Recorded because a multi-touch instrument that lifts the wrong finger produces a **false failure**, which Session 6 established is exactly as dangerous as a false pass | — |
| 2026-09-04 | 7 | **DF-13's guard re-registers the DOM listener instead of wrapping the method, and the first version shipped inert** | `TouchManager.onTouchCancel` is a closure assigned inside `startListeners()` and handed straight to `addEventListener`, so reassigning the property afterwards leaves the DOM holding the original and reassigning it beforehand is overwritten. The first attempt did the former and also ran synchronously after `new Phaser.Game()`, before `game.input.touch` exists — two independent reasons for a fix to ship doing nothing. The second attempt threw `TypeError: Illegal invocation` on every viewport, because its Proxy passed itself as the receiver to native `TouchEvent` accessors. Both were caught by the browser suite's `no console errors` check, which is the argument for having removed the allow-list rather than kept it | — |
| 2026-09-04 | 7 | **The mobile performance criterion is BLOCKED, not met, and the milestone says so** | No physical device ran this build. Device emulation reproduces CSS pixels, DPR, viewport shape and touch events; it reproduces nothing about GPU fill rate, thermal throttling or memory pressure. Ten of the eleven gate criteria are met by measurement and the eleventh is explicitly unticked and recorded as DF-28. This is the one place a mobile-readiness session could most easily have claimed something it had not measured | DF-28 |
| 2026-09-04 | 7 | **Milestone 2 is classified COMPLETE — NOT READY, and the two words carry different weights** | All seven sessions are done and every automated gate is green. "Ready" additionally requires things no instrument in this repository can supply: a physical device (DF-28), a structured human playtest, and evidence that a first-time player *understands* the controls. Recording it as Complete alone would have let the milestone read as shippable; recording it as incomplete would have misdescribed seven sessions of finished, measured work. The header now states the classification and the four reasons it is not Ready, so no reader has to reconstruct them from the session rows | DF-16, DF-20, DF-28 |
| 2026-09-04 | 7 | **Session 2's deterministic/feel-bench criterion was ticked on existing evidence; the three subjective ones were not** | The row had sat unticked since Session 2 while being continuously satisfied — `feel` has exited 0 at every session gate and the deterministic suites have been green from 250 tests to 571. An objectively measurable criterion left unticked is a ledger that under-reports itself, which erodes trust in the ticks that *are* meaningful. The three criteria above it — effect distinguishability, camera framing, chain smoothness — remain unticked and were not re-interpreted, because they are perceptual and nobody has watched a person judge them | — |
| 2026-09-04 | 7 | **"A new player can complete the first turn" is restated as an INTERACTION-PATH claim, not a comprehension claim** | `verify:touch` completes a whole turn by finger alone at three viewports, which proves the path functions, is reachable, and costs the player nothing. It cannot prove a human understands the controls unguided, because the instrument already knows which pixel to touch. The wording everywhere is now *"automated interaction path proven; first-time human comprehension remains unvalidated"*. This is the single easiest false claim to make in this project, and Session 1's outcome sentence was one sentence away from making it | DF-16 |
| 2026-09-04 | 7 | **CI caught a Session 7 browser check measuring the runner's frame rate, and it was fixed rather than retried** | The rapid-re-touch guard was rewritten during review to alternate its targets — correctly, because the original tapped one mate four times and a gate stuck after tap 1 satisfied it. The rewrite passed locally and failed on CI with `0:1->2 1:2->2(wanted 1) 2:2->1 3:1->1(wanted 2)`: every tap issued while the camera was still panning to the newly selected mate missed, and the next one landed because the camera had settled. Selecting a mate lerps the camera, so a screen coordinate read a moment earlier is stale — the check was measuring how fast the runner draws frames. **This is the third time in Milestone 2 a browser check has done this** (Session 1 produced three, and the contract's "wait for the condition, not for the clock" rule exists because of them), so it was not simply re-run in the hope of passing. It is now two checks: an ALTERNATING one that waits for the camera to come to rest before reading each coordinate — which costs it nothing as a guard, because a stuck gate stays stuck for ever and the interval between taps is irrelevant to catching it — and a genuinely RAPID burst at one fixed coordinate that asserts nothing was spent | — |
| 2026-09-04 | 7 | **PR #14 merged on explicit product-owner instruction, against the contract's §9 git rules** | The same exception, and the same reasoning, as Session 5's PR #11 and Session 6's PR #13: the rules say *"Never push to `main`. Never merge."* and exist so a session cannot land its own work unreviewed. Here the work **was** independently reviewed — an automated reviewer raised 14 comments, of which three identified guards that reported PASS while measuring nothing (the safe-area check, the rapid-retouch check and the frozen-frame comparison), one found a real unhandled-rejection bug in `Sfx.resume()`, one found a pointer-gate ownership leak on `pointerout`, and one found the phone run silently overwriting the desktop screenshots. All 14 were fixed, re-verified and resolved, and CI then caught a fourth instrument defect on top. Recorded rather than left implicit, so a later session finding a broken rule in the history can see who authorised it. **The exception is this instruction, on this PR, and does not generalise** | — |

---

## Deferred findings

DF-01 to DF-11 were discovered during the baseline, which changed no product code. DF-12 onwards were discovered during implementation sessions. Each is assigned to the session that owns it.

**Closed by Session 1:** DF-01 (keyboard-only Tab and Space), DF-02 (`pointerupoutside`, `pointercancel`, `gameout`, `blur`, `visibilitychange`), DF-04 (mandatory `1 … 2 … 3` on the instructions screen). **Closed by Session 3:** DF-03 (unguarded live exit), DF-07 (fixed ordinary seed). **Closed by Session 7:** DF-05 (multi-touch), DF-06 (no resize handler, undersized targets), DF-08 (reduced motion), DF-09 (audio never resumed), DF-10 (no persistence), DF-12 (full-width dead bands), DF-13 (non-cancelable `touchcancel`), DF-14 (one viewport), DF-15 (fixed instructions layout) — **nine, which was every open finding assigned to this session.**

| # | Finding | Evidence | Owner | Severity |
| --- | --- | --- | --- | --- |
| DF-01 | ~~**Tab** (cycle unit) and **Space** (disarm / move instead of attack) are keyboard-only with no on-screen equivalent~~ **CLOSED (Session 1)** — tap a mate to select him; tap the armed weapon again, or the Cancel pill, to put it away | `src\input\intents.ts`, `src\scenes\ArenaScene.ts` | Session 1 | P0 |
| DF-02 | ~~`pointerupoutside`, `pointercancel` and `gameout` are not registered; no window `blur` or `visibilitychange` handler~~ **CLOSED (Session 1)** — all five are registered, and each is guarded by a check proven to fail with the handler removed. Note the defect was worse than the finding said: Phaser routes `touchcancel` through `processUpEvents`, so it arrived as an ordinary `pointerup` and **fired the weapon** rather than merely stranding the aim line | `src\scenes\ArenaScene.ts` `bindInput()` / `bindLifecycle()` | Session 1 | P0 |
| DF-03 | ~~Escape and the Menu icon exit a live match directly~~ **CLOSED (Session 3)** — both open a modal pause surface; Restart and Main Menu require confirmation while live, and game-over actions remain immediate | `src\ui\pauseOverlay.ts`, `ArenaScene.togglePause()` | Session 3 | P0 |
| DF-04 | ~~Instructions screen numbers its steps `1 … 2 … 3`, implying movement must precede attacking~~ **CLOSED (Session 1)** — section numbering removed, the turn is the same two-step rail as the HUD, and both read `TURN_RULE.sentence` from one constant | `src\scenes\InstructionsScene.ts`, `src\config\tuning.ts` `TURN_RULE` | Session 1 | P1 |
| DF-05 | ~~No multi-touch rejection and no `addPointer` / `maxPointers` configuration.~~ **CLOSED (Session 7).** The finding was right that the behaviour was unstated, and understated how bad that was: Phaser's default of one touch pointer meant a second finger was never DISPATCHED, so the rejection was a property of a library default rather than of this game, and no instrument could exercise it. Raise `activePointers` and the safety vanished silently, because `bindInput` never compared the pointer that pressed with the pointer that released. The game now asks for TWO touch pointers and rejects the second explicitly: the gesture records its owner (`AimState.pointerId`), `beginAim` / `updateAim` / `releaseAim` refuse a different identified pointer, `src/input/pointerGate.ts` holds the same rule for the button kit, and interruptions with no pointer at all still cancel — otherwise focus loss would be refused and the drag would strand. IGNORED rather than cancelled: a thumb resting on the glass is the commonest thing a hand does holding a phone in landscape. Two simultaneous CDP touch points are dispatched in `verify-touch.mjs`, with a positive control that the owning finger still completes its move | `src/input/pointerGate.ts`, `src/input/intents.ts`, `src/main.ts`, `tests/multitouch.test.ts` | Session 7 | P1 |
| DF-06 | ~~No `resize` handler; layout is composed once at 960×540 under `Phaser.Scale.FIT`.~~ **CLOSED (Session 7).** Interface geometry moved into `src/ui/hudLayout.ts`, which is now the single source for where art is drawn, where a press lands and what `overHud` treats as interface. It is recomposed on `Phaser.Scale.Events.RESIZE` and on returning from the background, with `resizeInterval` polling as well, because mobile Safari changes the visual viewport without firing `resize` when the URL bar collapses. Every interactive target is inflated to `MIN_TARGET_LOGICAL_PX`, which is DERIVED from the 44 CSS px rule and the 640×360 floor rather than authored. The measured figures the finding quoted — 65×42 device px for a 90×58 weapon button, 8 px hint text — are now 74 logical px of target (49.3 CSS px) and no hint line at all on touch | `src/ui/hudLayout.ts`, `src/ui/kit.ts`, `src/config/tuning.ts` `TOUCH`, `tests/hudLayout.test.ts` | Session 7 | P1 |
| DF-07 | ~~Default seed is always `'michy'`, including rematches~~ **CLOSED (Session 3)** — ordinary starts/rematches use generated injected seeds, while explicit query seeds remain exact | `src\game\matchSetup.ts`, `ArenaScene.create()` | Session 3 | P1 |
| DF-08 | ~~No reduced-motion or shake-intensity option; camera shake fires unconditionally on wave start and on every explosion.~~ **CLOSED (Session 7).** One choke point, `ArenaScene.shakeCamera`, so an effect added later cannot forget to ask; a `Screen shake: on/off` toggle on the pause screen's Settings panel, persisted through the storage abstraction. It suppresses the shake and nothing else — no damage, no trajectory, no timing, no RNG stream — so a match played with it on is the same match. Checked as a PAIR in the browser: shake must actually happen with the setting off, or a build whose shake is broken entirely would pass | `src/scenes/ArenaScene.ts` `shakeCamera()`, `src/config/settings.ts`, `src/ui/pauseOverlay.ts` | Session 7 | P1 |
| DF-09 | ~~Audio context is resumed only inside `unlock()`.~~ **CLOSED (Session 7), and confirmed exactly as written.** The only `resume()` in the codebase was `sfx.ts:69` inside `unlock()`, reachable only from the MENU's buttons — so a player who backgrounded a match came back to a permanently silent game, with no error anywhere, curable only by quitting to the menu and pressing something. `Sfx.resume()` is now called on `visibilitychange` → visible and again when the pause screen is dismissed, and it never CREATES a context, because construction still needs a user gesture. A second defect was found alongside it: `play()` did not check `ctx.state`, and a suspended context has a FROZEN `currentTime`, so every effect scheduled while backgrounded queued at the same instant and would have fired as one blare on resume. It now drops them | `src/audio/sfx.ts`, `ArenaScene.handleForegrounded()` | Session 7 | P2 |
| DF-10 | ~~No persistence layer of any kind.~~ **CLOSED (Session 7).** `src/platform/storage.ts` chooses between a real `Storage` and a memory fallback by ROUND-TRIPPING a write, a read and a remove under one `try`, rather than by sniffing `location.protocol` — every step matters, because reading `window.localStorage` itself throws under some `file://` policies, `setItem` throws in Safari private mode, and a store that accepts a write and returns something else is not a store. `src/config/settings.ts` holds mute, volume and reduced motion, writes through on every change, and falls back per FIELD on a corrupt record so one bad value costs a preference and never a boot. **A wrong assumption was corrected here:** the first browser check demanded `memory` from `file://`, and Chromium DOES give `file://` pages a working (shared-bucket) `localStorage`, so a healthy build failed. The fallback is now exercised directly — `localStorage` is made to throw before the page loads and the game must still boot and play — while `verify-web-build.mjs` requires the same code to report persistent storage over HTTP and a setting to survive a reload | `src/platform/storage.ts`, `src/config/settings.ts`, `tests/settings.test.ts` | Session 7 | P2 |
| DF-11 | ~~**Feel bench is partly arena-coupled and partly not.**~~ **CLOSED (Session 4A)** — all feel simulations now use explicit benchmark fixtures; the canonical flat fixture owns the floor height and the wave fixture is a benchmark snapshot rather than the production arena. Output is byte-for-byte identical to the pre-change baseline, and removing the fixture injection fails its guard | `src\game\arena.ts` `benchmarkArena()`; `tools\feel.ts`; `tests\arena.test.ts` | Session 4 | P1 |
| DF-12 | ~~**`HUD.topBarHeight` and `HUD.bottomBarHeight` are full-width dead bands.**~~ **CLOSED (Session 7).** `overHud()` is now the union of the rectangles the interface is actually drawn in, taken from `src/ui/hudLayout.ts` — the same layout the art and the hit areas come from, so the three cannot drift apart. A HIDDEN control is not in the set, so the space the Cancel pill would occupy belongs to the play field until it appears, which is the whole difference between a rectangle and a band. All three worked positions from the original finding are asserted reachable, and the largest hole the bands covered — 147 px between the minimap and the action rail — is probed in the browser against the live layout. Shown failing by restoring the two comparisons | `src/ui/hudLayout.ts`, `ArenaScene.overHud()`, `tests/hudLayout.test.ts` | Session 7 | P1 |
| DF-13 | ~~**Phaser calls `preventDefault()` on a non-cancelable `touchcancel`.**~~ **CLOSED (Session 7).** `src/platform/touchCancelGuard.ts` supplies the `event.cancelable` guard the three sibling handlers already have, and the `verify-touch.mjs` allow-list became an assertion that the message never appears — an allow-list matches on a substring and would have swallowed a genuinely new problem carrying the same text. It RE-REGISTERS the DOM listener rather than wrapping the method, because `onTouchCancel` is a closure assigned inside `startListeners()` and handed straight to `addEventListener`: reassigning the property afterwards changes nothing, and reassigning it beforehand is overwritten. Installed on `Core.Events.READY`, because `game.input.touch` does not exist yet when the entry point returns — patching immediately silently does nothing, which is how a fix ships inert | `src/platform/touchCancelGuard.ts`, `src/main.ts`, `tools/verify-touch.mjs` | Session 7 | P2 |
| DF-14 | ~~**`tools/verify-ai.mjs` and `tools/verify-release.mjs` still run at 1200×760 only.**~~ **CLOSED (Session 7).** Both take `--viewport=WxH` (`tools/viewport.mjs`) and CI runs each twice, at 1200×760 and at 844×390. Run twice rather than looped inside the verifier, so the desktop run stays comparable with every previous session's measured figures — these suites carry dead-time and aim-error numbers that are read across sessions. A CLI flag rather than an environment variable, because `VIEWPORT=... node x.mjs` in an npm script is a shell builtin on Linux and a syntax error on Windows `cmd`. A malformed value is an error, never a silent default. `verify-touch.mjs` also gained a third viewport, 640×360 | `tools/viewport.mjs`, `tools/verify-release.mjs`, `tools/verify-ai.mjs`, `.github/workflows/ci.yml` | Session 7 | P2 |
| DF-15 | ~~**The instructions screen is still laid out at fixed pixel offsets for 960×540.**~~ **CLOSED (Session 7).** The offsets are still fixed, and that is now a stated decision rather than an oversight: under `Scale.FIT` nothing runs off the logical stage, so nothing is clipped by the CANVAS. What a notch or a home indicator can still cover is the part of the canvas beneath it — and the Back button sits 36 px from the bottom edge, exactly where an iPhone's home indicator lives. Both this screen and the menu now scale their whole composition into the visible rectangle via `fitSceneToSafeArea`, a no-op wherever the insets are zero. The Back button was also 60 logical px of target, 40.0 CSS px on a 360-tall phone, and is now 66 | `src/scenes/InstructionsScene.ts`, `src/scenes/MenuScene.ts`, `src/ui/kit.ts` `fitSceneToSafeArea()` | Session 7 | P2 |
| DF-16 | ~~**No playtest has been conducted, and automation cannot substitute.**~~ **CLOSED by product-owner sign-off, 4 September 2026.** The product owner played the game and judged the subjective gate acceptable, closing it for Sessions 1–4. **This is authority, not measurement**, and the ledger records it as such: no structured playtest was run, no observation record was taken against the metrics listed under *Playtest evidence*, and no satisfaction ratings were scored — so Session 2's "each averages at least 4" threshold is unevidenced rather than met. The roadmap's "at least three short observed playtests, ideally including someone who has not read the design document" did not happen; one person who has read everything played it and signed off. That is a legitimate way to close a product gate and a poor substitute for watching a stranger fail to understand the coach | `docs\planning\MILESTONE-2-STATUS.md` § Playtest evidence | Sessions 1–4 | P1 |
| DF-17 | **`Simulation` stores a PRNG stream it never draws from.** `this.rng = opts.rng` at `src\game\simulation.ts:227` is the only reference to it in the class; no simulation code path consumes randomness. **Resolved as an accepted dormant seam — see [ADR 0008](../decisions/0008-simulation-randomness.md).** The core rules are input-deterministic by design and stay that way; no randomness was invented to justify the stream. A seed reproduces the **AI** and the **presentation**, not hot-seat outcomes, and the overstated claims in `README.md` and `ArenaScene` were corrected. **Activation point: Session 5 treasure spawning**, the first simulation-owned random mechanic. **ACTIVATED 4 September 2026** — `Simulation` now forks a `treasure` stream off this one and draws the drop turn, the drop location and the reward from it ([ADR 0010](../decisions/0010-treasure-drops.md)). The standing rule below still holds for everything else, and treasure is now the one place it *can* be made to fail: `tests/treasure.test.ts` requires eight seeds to produce more than one distinct drop. Standing rule: no session may cite "same seed reproduces the same hot-seat match" as evidence that seeding works — for combat, that assertion still cannot fail | `src\game\simulation.ts:178`, `docs\decisions\0008-simulation-randomness.md`, `docs\decisions\0010-treasure-drops.md` | Session 5 | P2 |
| DF-20 | **Crow's Perch's summit does not do the job the arena is named for.** The catalogue describes it as *"climb exposed rigging for wave safety"*, but a pirate resting on the side platform each crew spawns beside has his body centre at y 375.1 against a crest of 406 — **wave-safe by 30.9 px, for free**. The centre perch is also **not reachable in one sling from either spawn** (105.2 px short at best). So the summit is simultaneously unnecessary and hard to reach. **A fix was attempted, measured, and reverted.** Dropping the side platforms to y 440 (centre 425.1, caught by 19.1 px) made the summit the only wave-safe ground as intended — and broke the arena: **3 stalls** where there had been none, **12–0 side bias in both mirror pairings**, team 1 self-killing **7 times per 12 matches**, and forfeits up to **15**. The geometry stayed mirror-symmetric throughout, so the bias came from how the AI reads the changed approach angles, not from the layout. Reverted; baseline restored and re-verified (0 stalls, mirror pairings 9–3 and 7–5). **Any future attempt must re-run `ai:bench:all` before being believed** — this is a design change whose cost is invisible to unit tests. The finding stands; the obvious fix does not work | `src\game\arenas.ts` (side platforms y 390, summit y 210), `src\config\tuning.ts:611` | Unassigned — needs an arena-design pass with bench evidence, not a geometry tweak | P2 |
| DF-21 | ~~**Two Sisters' centre cover is not mirrored.**~~ **CLOSED.** The crate stack at x=640 was three high against two at x=800, giving team 0 cover 34 px taller at the contested centre while every other prop mirrored exactly. Present since Milestone 1 and found by measuring the shipped artifact, not by any test — **Two Sisters had no symmetry guard at all**, while Powder Run and Crow's Perch each got one when they were written. Fixed by adding the mirroring crate, and guarded: props, terrain and centre-stack height are now asserted symmetric about the centre line. Measured after the change: **0 stalls, mirror pairings 6–6 and 6–6, 0 forfeits**; the deterministic match snapshot moved by 15 frames of settling and nothing else (same winner, turns, self-damage and final HP). Shown failing with the crate removed | `src\game\arenas.ts:50`, `tests\arena.test.ts` | Session 4 close-out | P3 |
| DF-19 | ~~**`tests/predictor-parity.test.ts` does not sweep the new arenas.**~~ **CLOSED.** The suite now derives its cases from `ARENA_IDS`, so every arena in the catalogue is swept and a fourth would be covered automatically. Three checks per arena: the aim line never passes through solid terrain (>1000 legal drags each), the predictor tracks the solver **frame for frame** up to first contact, and a thrown cherry bomb detonates where the aim line says. **Measured divergence: 0.000 px** across 412 / 399 / 354 frame comparisons (Two Sisters / Powder Run / Crow's Perch) against a 1 px threshold — the predictor runs the same integration the solver does, and before first contact there is nothing for them to disagree about. Shown failing twice: a 2 % gravity drift in `predictTrajectory` moved it to 394.3 / 11.5 / 10.9 px, and over-inflating the collision pad broke all three. Note that changing arena geometry is **not** a valid falsification — the predictor reads the same data, so both sides move together; the discriminator is the predictor's own collision arithmetic. Session 6's difficulty conclusions now rest on a measurement rather than an argument | `tests\predictor-parity.test.ts` | Session 4 close-out | P2 |
| DF-18 | ~~**A failed build leaves the previous release artifact in place, and the browser suites verify it.**~~ **CLOSED (Session 3, extended in Session 4).** Found while falsifying a Session 3 guard: `build:release` exited non-zero on a `TS6133`, `PirateGame.html` was never rewritten, and `verify:release` reported **21/21 PASS** against the stale file for code that did not compile. All **four** verifiers now share one provenance gate (`tools\release-provenance.mjs`): `build:release` stamps a SHA-256 fingerprint of every production input into the artifact, and each verifier recomputes it and **refuses to launch a browser** on a mismatch, missing stamp, malformed stamp, or version change. Content hashes, not mtimes, because timestamps do not survive ZIP extraction or `git checkout`. Shown failing on all three original verifiers, including a re-run of the failed-build scenario; Session 4 added `verify:arenas`, which had shipped without the gate | `tools\release-provenance.mjs`, `tools\build-release.mjs`, all four `tools\verify-*.mjs` | Session 3 | P1 |
| DF-22 | ~~**The ballistic predictor over-reads a weak, nearly horizontal sling by more than an order of magnitude.**~~ **CLOSED (Session 6) — and the recorded mechanism was wrong.** The finding blamed sliding friction: *"it integrates a free body and models no sliding friction"*. Session 6 built `tools\predictor-matrix.ts` to measure it and that mechanism **does not exist**. Over **1182 clean weak flat move slings** across all three arenas, delivered travel is **1.05x predicted at the median and never below 1.01x** — a pirate slung along an empty deck goes very slightly *further* than the aim line says, not 18x less. The real cause is the predictor's **documented blindness to dynamic bodies**: on Powder Run a 13.3px drag from x=300 predicts x=344.4 and delivers x=315.5, because a barrel sits at x=330. The same drag from x=500, where the deck is clear, predicts 544.4 and delivers 547.5. The original 47px-vs-2.6px measurement was taken at x=317.9 — 12px from that same barrel. **Fixed by sharing the correction the AI already applied to shots.** `firstBlockingBox` and `surfaceBelow` in `src\core\ballistics.ts` are the arithmetic `AiBrain.evaluateThrow` has used since Stage 4 (`firstBodyHit`), lifted into one place and now used by three consumers: the AI's move search, the AI's move-noise check, and **the aim line the player is shown**, which was never corrected at all. Delivered physics is untouched — this changes only what is predicted and drawn. Shown failing: disabling `firstBlockingBox` breaks two guards, one of which measures the AI's *planned* landing against where the pirate really stops over a swept population of blocked slings | `src\core\ballistics.ts` `firstBlockingBox` / `surfaceBelow`; `src\game\ai.ts` `deliveredMoveLanding`; `src\scenes\ArenaScene.ts` `drawAim`; `tools\predictor-matrix.ts` | Session 6 | P2 |
| DF-23 | ~~**Two low-HP survivors can whiff at each other until the turn cap.**~~ **CLOSED (Session 6).** Reproduced immediately once Session 6's other changes shifted the seeds, and it turned out to be **three** independent causes, each found by inspecting a stalled board rather than by tuning: (1) **no notion of line of fire** — on `powder-run` / `bench-easy-easy-0` a pirate stood on a platform with the enemy 217px away and directly *underneath* it, so every shot hit his own deck for a best score of **-17.61**, and he threw it anyway for **69 consecutive turns** because his positional score was a local maximum; (2) **retreat was arithmetically impossible** — `AI.move.approach` paid for raw distance closed, so on `two-sisters` / `bench-easy-easy-4` two survivors 31px apart could neither fire (a 108px blast at that range kills the thrower) nor back off (moving to safety scored **-14.04** against a `rangeMiss` gain of +4.1); (3) **no way to break a true deadlock** — on `two-sisters` / `treasure-two-sisters-9` a pirate walled in behind a 44px pillar had **251 of 360 candidate slings rejected on footing**, and his best legal landing scored **-37.40** against a stay of **-37.77**. Fixed with four bounded changes: a `blockedLinePenalty` on landings with no line of fire, signed progress *towards the preferred band* instead of raw closing, a bounded per-crew patience counter that closes the stand-off and searches the finer shot grid after 3 dead turns, and a `deadlockTurns` breaker that after 6 dead turns takes the best legal landing whatever it scores. All four shown failing individually | `src\game\ai.ts` `scoreLanding` / `moveAction` / `beginMoveStage`; `src\config\tuning.ts` `AI.move` | Session 6 | P2 |
| DF-24 | ~~**Collecting a chest does not measurably change what the AI spends.**~~ **CLOSED (Session 6), and the metric it was raised with is now known to be confounded.** `bestThrow` subtracted a flat `AI.score.ammoCost` (2.5) regardless of stock; it now calls `AiBrain.ammoCostFor`, which scales that cost by **remaining stock, treasure-cap headroom, whether the shot kills, the damage it actually predicts, and waste risk** (`AI.ammo`). Each factor is pinned by its own guard and all five fail against a restored flat cost. **The original metric cannot show it.** Measured over 1080 matches, a crew gets only ~2.7 turns after collecting before the match ends, and those are endgame turns where most turns have no shot worth taking — so throws-per-turn *fell* after collection while the pricing was demonstrably working. `tools\ai-matrix.ts` now reports the unconfounded form: finite-weapon throws per turn **bucketed by the stock the crew was holding at the start of that turn**, which holds the thing being tested constant | `src\config\tuning.ts` `AI.ammo`; `src\game\ai.ts` `ammoCostFor` / `bestThrow`; `tools\ai-matrix.ts` | Session 6 | P2 |
| DF-25 | **A crate can be placed over an uncollected chest and hide it.** Treasure has no body (ADR 0010), so `Simulation.placementAt` does not know about it and a crate may be dropped on the same pixels. The chest is still collectible — a pirate touching that spot gets it through the crate — so this is cosmetic rather than a rules defect, but it lets a crew visually bury a contested objective. The fix is a placement-rule change rather than a treasure one, which is why it was not taken here | `src\game\simulation.ts` `placementAt`; `src\game\treasure.ts` | Unassigned | P3 |
| DF-26 | **The computer has never thrown a stick of dynamite.** Found while producing `DF-DYNAMITE-BALANCE`, whose per-arena table read zero for every pairing — and a zero in an instrument is normally a broken instrument. It is not: sweeping 18 benched hard-vs-hard matches finds **0 dynamite throws**, and the identical sweep against the **pre-Session-6 build also returns 0**, so this is long-standing behaviour that nothing measured until now. It is the other half of the human's report: he says dynamite is devastating, and the AI has never once used it. Isolated over 61 sampled hard-vs-hard turns on all three arenas — the rest-landing gate **admits** a dynamite shot on **60.7% of turns**, but the best admitted stick beats the best cherry bomb on **0 of 61**, *before* any ammunition price; removing the enemy-side drift penalty entirely (`expectedDriftPx` 36 → 0) moves that only to 5 of 61 before pricing and **1 of 61 after**. So it is neither the gate nor DF-24's pricing: the AI cannot aim a weapon that detonates where it *stops*, the shared predictor stops at first contact, and ADR 0007 prices that uncertainty asymmetrically on purpose. The asymmetry is right and its consequence is a weapon Hard owns on paper and never uses — which also means `assertAiIsSane`'s arsenal ladder asserts a difference that does not exist in play. **Deliberately not fixed:** loosening the credit until the AI throws dynamite is tuning around a prediction known to be imprecise, which is exactly DF-22's disposition, and the numbers say it would barely work | `src\game\ai.ts` `scoreRestWeapon`; `src\config\tuning.ts` `AI.dynamite`; `docs\decisions\0007-ai-shot-model.md`; figures from `tools\dynamite-report.ts` | Unassigned — needs a shot-model pass, not a tuning nudge | P2 |
| DF-27 | ~~**Roughly 1 match in 130 is still undecided at the 80-turn cap.**~~ **CLOSED (Session 6, after review).** Diagnosed rather than tuned. On `two-sisters` / `bench-normal-easy-0` at turn 60 the survivor at (935, 525) had a best shot of **-32.55** from where he stood and **+39.48** from the platform at (1122, 285) — *a landing already in his move grid*. He ranked it below standing still because it sits 648px from the enemy against his current 415px, and the movement score infers position quality from **distance**. On broken vertical terrain that proxy is simply false, and no amount of extra search depth would have fixed a wrong objective. `AI.move.deadlockProbe` asks the real question instead: `predictTrajectory` takes an arbitrary origin — it is `previewSling` that is anchored to a body — so a deadlocked crew sweeps the **shared** predictor from its shortlisted landings and prefers one it can actually shoot from. Session 5's `reachableInOneSling` established this exact pattern for treasure placement. **Bounded:** runs only after `deadlockTurns` (6) dead turns and only over the best 12 landings, at most 768 previews against the 12000 ceiling, so ordinary play never reaches it and the difficulty ladder is untouched. **Measured: 1/324 → 0/324 on the gate's own `bench-*` seeds AND 2/324 → 0/324 on the neutral `matrix-*` seeds neither build was tuned against**, so the fix is not fitted to its own gate. Worst whole-decision time 110.6ms, an order of magnitude inside the 1200ms pause it is sliced across. `attackReachBonus` was first set to 40 and **its own guard caught that this is below the 40.37 distance swing it exists to overrule** — the seeds passed anyway for unrelated reasons — so it was raised to 56, anchored between that swing and the 72.03 of shot quality it stands for | `src\config\tuning.ts` `AI.move.deadlockProbe` / `attackReachBonus`; `src\game\ai.ts` `canAttackFrom` / `stepReach`; `tests\ai-scenarios.test.ts` | Session 6 | P1 |

**Audit-hygiene item (not product code):** the Stage 0 gate does **not** validate the shipped predictor. `tools\stage0\harness.mjs` never imports `src\core\ballistics.ts`; it restates gravity constants locally (lines 20–21, 37) and integrates its own inline predicted trajectory (lines 445–461), so its parity figure compares the harness to itself. This is documented in `docs\decisions\0005-predictor-resting-contact.md` (lines 153–157) and superseded by `tests\predictor-parity.test.ts`, which imports the real `predictTrajectory`. **No session may quote the Stage 0 figure as predictor parity — cite the parity test.** — *Owner: all sessions, standing.*

### Raised by Session 7 — what is left for the native-wrapper phase

These four are the honest remainder of the mobile gate. None of them blocks the gate itself; all of them belong to whoever does the packaging.

| # | Finding | Evidence | Owner | Severity |
| --- | --- | --- | --- | --- |
| DF-28 | **No physical device has ever run this game.** Every figure in Session 7 is Chromium device-emulation on a desktop machine. Emulation reproduces CSS pixels, device pixel ratio, viewport shape and touch events faithfully, and reproduces **none** of GPU fill rate, thermal throttling, memory pressure or real touch latency. The gate's own performance criterion — "the worst barrel chain and Tidal Wave on a mid-range Android" — is therefore **Blocked, not met**, and the milestone must not be read as saying otherwise. The specific risks a device would settle: the tidal wave holds `CAMERA.waveZoom` 0.66 over a 1440×760 world while running particles, and the largest legal barrel chain runs several `explosionVfx` tweens per frame | `docs/planning/MILESTONE-2-STATUS.md` § Session 7 evidence boundary | Wrapper phase | P1 |
| DF-29 | **The bundled target is one 1.5 MB JavaScript chunk.** `dist/assets/index-*.js` is 1506 KB uncompressed (411 KB gzipped) and Vite warns about it on every build. That is fine for the single-file desktop release, which is the whole point of it, and it is the cold-start cost of a native wrapper that loads the bundle from local storage. Nothing measures how long that parse takes on a mid-range phone. Code-splitting is not obviously right either — a wrapper has no network, so a second chunk is a second local read rather than a saved download — which is why this is a measurement to take, not a fix to apply | `tools/build-web.mjs` output; `vite.config.ts` | Wrapper phase | P2 |
| DF-30 | **Nothing enforces landscape.** The product decision is landscape-only, and the game has no orientation lock, no portrait layout, and no "please rotate your device" screen. In a browser the game simply letterboxes into a portrait viewport and becomes unplayably small; there is no code path that notices. A native wrapper can lock the orientation in its manifest, which is the correct place for it and is out of scope here — but if the bundled target is ever served to a mobile browser directly, portrait is unhandled. `screen.orientation.lock()` requires fullscreen and is unavailable on iOS Safari, so a web-side fix is a rotate-prompt, not a lock | `src/main.ts` scale config; `index.html` | Wrapper phase | P2 |
| DF-31 | **The AudioContext unlock gesture is unverified inside a native webview.** `Sfx.unlock()` is called from the menu's buttons, which is correct for a browser, and `Sfx.resume()` now handles a context suspended by backgrounding (DF-09). What is untested is a wrapper that restores a page from its own lifecycle — iOS `WKWebView` and Android `WebView` each suspend audio on their own schedule and do not always fire `visibilitychange` in the way a tab does. The `pagehide` handler drops the gesture but does not touch audio | `src/audio/sfx.ts`, `ArenaScene.bindLifecycle()` | Wrapper phase | P2 |

---

## Playtest evidence

Automation proves correctness; it cannot prove delight. Per the roadmap, run **at least three short observed playtests after Sessions 1–3**, ideally including someone who has not read the design document. Do not explain the controls unless the player is completely blocked.

**Status: closed by product-owner sign-off, 4 September 2026 — not by structured playtest.**

The product owner played the game and judged the subjective gate acceptable for Sessions 1–4. DF-16 is closed on that authority.

What that does and does not mean, stated plainly so a later session does not read more into it:

| | |
| --- | --- |
| **Done** | The person who owns the product played the shipped build and signed off. |
| **Not done** | The roadmap's *"at least three short observed playtests, ideally including someone who has not read the design document"*. One reader of every document played it. |
| **Not done** | Any observation record against the eight metrics below — time to first move, wrong-unit actions, cause attribution, unprompted Rematch, and the rest. |
| **Not done** | Session 2's satisfaction ratings. The three scores were never taken, so **"each averages at least 4" is unevidenced, not met.** |

The gate is closed. The evidence behind it is one informed person's judgement, which is the weakest form of the thing DF-16 was raised to obtain — and considerably better than the automation-only position that preceded it. If the game is ever shown to a stranger, the metrics and questions below are still the right ones to use, and the Session 4 arena playtest sheet prepared on 4 September remains valid.

### Observation record

| Date | Session | Tester (anon) | Read design doc? | Notes |
| --- | --- | --- | --- | --- |
| 2026-09-04 | 1–4 | Product owner | Yes — author of all planning documents | Played the shipped build and signed off the subjective gate. No structured metrics captured; no satisfaction ratings scored. Recorded as sign-off rather than as a measured playtest at the product owner's explicit request. |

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
| A first-time player completes a turn without external instruction | **Automated interaction path proven; first-time human comprehension remains unvalidated.** `verify:touch` completes a whole turn by finger alone at three viewports — the path functions and costs nothing. No human has been observed attempting it unguided |
| The game can be fully played with touch/pointer controls | **Green at Session 7** — a whole turn by finger alone at three viewports (1200×760, 844×390, 640×360), 232 checks, 0 failing |
| Sling, explosions and shoves each average ≥ 4/5 for satisfaction | Not measured |
| Most test matches produce at least one memorable event | Not measured |
| At least half of observed players voluntarily choose an immediate rematch | Not measured |
| Three arenas complete reliably in hot-seat and at every AI difficulty | **Green** — `ai:bench:all` 324 games across 3 arenas, 0 stalls, 0 refusals |
| Existing deterministic, physics, predictor, weapon and release guarantees remain green | **Green at Session 7** — 571 tests / 24 files; `npm run feel` exit 0 with no gameplay or physics constant touched |
| The desktop single-file build remains supported | **Green at Session 7** (1.48 MB, provenance over 39 inputs; `verify:release` 21/21 at desktop **and** at phone-landscape) |
| A second build target exists for a later native wrapper | **Green at Session 7** — `npm run build:web` emits `dist/` (2 files, 1.47 MB); `verify:web` boots it over HTTP at 7 landscape viewports, 91 checks, 0 failing |
