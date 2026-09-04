# Milestone 2 — Execution Contract

**Status:** Active
**Applies to:** Sessions 1–7 of Milestone 2
**Baseline commit:** `feebe57`
**Companion documents:** [`MILESTONE-2-STATUS.md`](./MILESTONE-2-STATUS.md) · [`MILESTONE-2-BASELINE.md`](./MILESTONE-2-BASELINE.md)

This contract binds every implementation session in Milestone 2. Read it before writing code, and re-read the scope-lock rule before deciding to fix anything you were not asked to fix.

---

## 1. Product north star

> Short, readable pirate battles where every sling feels tactile, every weapon creates a distinct tactical choice, and unexpected chain reactions produce stories players want to retell.

### Experience pillars

1. **Elastic comedy** — launches, landings, shoves, near-drownings and chain explosions should feel physical and slightly mischievous.
2. **Readable tactics** — the player should understand whose turn it is, what they can do, what their shot will probably do, and why the result occurred.
3. **Crew personality** — the pirates should feel like Michy's maniacs, not interchangeable physics bodies. Personality may be purely cosmetic; it does not require class systems or stat complexity.
4. **Instant rematch value** — matches should finish quickly, restart cleanly, and vary enough that the same opening does not repeat forever.

Milestone 2 turns a robust rules implementation into a game people understand quickly, enjoy moment to moment, and want to replay. It is not a rewrite.

---

## 2. Protected foundations

These are load-bearing. Do not change them without an explicit product decision recorded in the Decision Log of `MILESTONE-2-STATUS.md`.

| Foundation | Where it lives today | Why it is protected |
| --- | --- | --- |
| Fixed 1/60 simulation step | `FIXED_DT_MS` in `src\config\tuning.ts` | Determinism and reproducibility depend on it. |
| Simulation is the authority on legal actions | `src\game\simulation.ts`, `src\game\turn.ts` | Presentation must never grant an action the rules forbid. |
| Seeded randomness with separate streams | `src\core\rng.ts`, forked as `sim` and `ai-<difficulty>` | Reproducible debugging and fair benchmarking. |
| One tuning module for gameplay and physics values | `src\config\tuning.ts` | Verified single source today. Re-declaring a constant as a literal elsewhere is how Milestone 1 produced a bench that measured nothing. |
| Shared ballistic predictor for player and AI | `src\core\ballistics.ts`, reached via `Simulation.previewSling()` | The AI must aim through the same model the player sees. |
| Static terrain plus interactive props | `src\game\arena.ts` | Predictor parity depends on static, axis-aligned terrain. |
| Separation of simulation from rendering | Simulation imports no Phaser and no DOM | Enables headless tests, the feel bench, and the AI bench. |
| The offline single-file desktop release | `tools\build-release.mjs` → `release\PirateGame.html` | A supported distribution target, not a build artefact of convenience. |

**Presentation-layer rule.** Presentation may *consume* simulation events. It must not change damage, trajectories, settling, turn legality, or any RNG stream that gameplay reads.

---

## 3. Explicit exclusions

Out of scope for Milestone 2. If one of these seems necessary to satisfy an acceptance criterion, stop and ask.

- Online multiplayer, accounts, servers, cloud saves.
- A full campaign, economy, XP, levelling, shops, or a battle pass.
- Destructible terrain.
- Recreating Nitrome art, maps, dialogue, audio, branding, or any protected expression.
- Replacing Phaser or the Matter-based simulation.
- Full mobile-store packaging.
- The complete 15-weapon roster, or content added merely to increase a count.
- Character classes or passive abilities before cosmetic personality is validated.

---

## 4. Scope-lock rule

> "Implement only the active session. If you discover adjacent work, do not fix it merely because it is related or easy. Record it under Deferred Findings, continue if safe, and ask only when it blocks an acceptance criterion or requires a product decision."

In practice:

- One session, one branch, one PR. Do not begin the next session while its predecessor has unresolved player-facing regressions.
- A discovered defect goes in **Deferred Findings** in `MILESTONE-2-STATUS.md` with a file path and a one-line description. It does not go in your diff.
- "While I was in there" is not a justification. Neither is "it was a one-line fix".
- If a finding genuinely blocks an acceptance criterion, say so explicitly and ask before widening scope.

---

## 5. The standing verification rule

Milestone 1 produced **twelve** instruments that reported success while measuring the wrong thing:

- the Stage 0 gate measured its own inline predictor rather than the shipped one;
- `npm run feel` re-declared tuning constants as literals, so it could not observe a tuning change;
- an ADR claimed `0.000px` when the real figure was `2.369px`;
- a guard passed on the exact commit it was written to target;
- a click guard's real discriminator turned out to be floating-point rounding;
- a CI check asserted runner speed rather than the game stepping;
- one guard reported `187 / 0 / Infinity` and passed three assertions having compared nothing.

The rule that emerged, and which every session must follow:

> **Every guard must be run against the code it was written to catch and shown to fail — and that applies to the guard itself, not just the code under test.**
>
> Watch for seed values that satisfy the assertion (`0` for a max, `Infinity` for a min, `[]` for a collection), zero-margin thresholds (ask *by how much* it fails, not *whether*), assertions between two constants, and empty sample sets — count *after* the same filter the metric uses and assert a population floor.

Concretely, for every new test or guard you add:

1. Break the code it targets, run the guard, and record the observed failure output in the PR.
2. Restore the code and record the pass.
3. State the margin as a number, not as a boolean.
4. If it aggregates over a sample, assert a minimum population *after* filtering, and report the sample size.

### `npm test` renders nothing and dispatches no input

Both input defects found in Milestone 1 were invisible to the entire unit suite. The suite runs headless, never mounts Phaser, never rasterises a frame, and never dispatches a pointer or key event.

> **Any new UI surface needs a browser check, not a unit test.**

Browser coverage means `tools\verify-release.mjs` / `tools\verify-touch.mjs` / `tools\verify-ai.mjs` (Playwright, real `file://`, real input) — or a new equivalent. A passing `npm test` is not evidence that a button can be clicked, that a control is reachable, or that a drag completes.

### A browser check may not assert a wall-clock duration

Added after Session 1, which produced three of these in one file and only found them because CI runs on slower hardware than the machine they were written on:

- an 8-second sleep before reading the world read a pirate who was *still in the air* as `displaced 8.9px`;
- a 1500 ms sleep before reading the camera zoom measured the **frame rate**, because the zoom lerps per frame — CI read `0.9910` against a `0.995` floor for a camera that was recovering perfectly well;
- a travel-distance assertion thrown from a 190px platform turned a difference of 11px in the drag the game held — both drags legal, the difference being how far the camera had lerped — into 107px against 8.7px of travel.

> **Wait for the condition, not for the clock.** Poll `requestAnimationFrame` *inside the page* for the state you actually want, put a generous ceiling on it, and report a timeout loudly rather than reading whatever you find. Where an assertion depends on physics, prefer a state flag the simulation owns (`hasMoved`, `hasFired`, ammunition) over a measured distance, and do not place the test where the arena's geometry is marginal.


### Known instrument caveats

Two standing caveats, verified at `feebe57` and detailed in `MILESTONE-2-BASELINE.md` §11:

- **Never cite the Stage 0 gate's parity figure as predictor parity.** `tools\stage0\harness.mjs` never imports `src\core\ballistics.ts` — it compares itself to its own inline predictor. ADR 0005 documents this; `tests\predictor-parity.test.ts` supersedes it and is the figure to cite.
- **The feel bench is partly arena-coupled (DF-11).** Its blast and damage figures are read off emitted simulation events and are trustworthy. Its arena-geometry figures restate `GROUND_TOP = 440` with no link to `src\game\arena.ts`, and the tidal-wave bench alone uses the real `createArena()`. Session 4 must resolve this before adding arenas; Session 2 must confirm which figures its gate actually covers.

---

## 6. Required validation commands

Every session must run all of these and paste the results into its PR. A command that cannot be run must be reported as **unverified evidence**, never silently skipped and never assumed to pass.

| Command | What it proves | Baseline at `feebe57` |
| --- | --- | --- |
| `npm ci` | Dependencies resolve from the lockfile | 61 packages, 0 vulnerabilities |
| `npm run typecheck` | `tsc --noEmit` is clean | exit 0 |
| `npm test` | 12 headless suites pass | 228 passed / 228 |
| `npm run feel` | Tuning-derived feel figures unchanged (or changed deliberately) | exit 0 |
| `npm run ai:bench` | AI is side-neutral, no stalls or forfeit spikes | exit 0, 12 matches per pairing |
| `npm run build:release` | The single-file offline release still builds | exit 0, 1.42 MB |
| `npm run build:web` | The bundled web target for a later native wrapper still builds | Added in Session 7; 2 files, 1.47 MB |
| `npm run verify:release` | Real browser, real mouse, real `file://` — 16 checks | PASS |
| `npm run verify:release:phone` | The same, at phone landscape (844×390) | Added in Session 7 (DF-14); PASS |
| `npm run verify:touch` | Real browser, real **touch**, at a desktop viewport, a phone-landscape one, and the smallest supported shape (640×360). Also the four ways a browser interrupts a drag, multi-touch rejection, rapid re-touch, safe areas, backgrounding, scene restart and reduced motion | Added in Session 1; **PASS, 223 checks across 3 viewports** |
| `npm run verify:web` | The bundled `dist/` target, served over HTTP, booted and tapped at 7 landscape viewports | Added in Session 7; PASS, 84 checks |
| `npm run verify:ai` | Real browser vs the computer at all 3 difficulties — 5 checks | PASS |
| `npm run verify:ai:phone` | The same, at phone landscape | Added in Session 7 (DF-14); PASS |

Additional rules:

- **Do not claim visual validation you did not perform.** If no browser was available, write "browser verification not run — no usable browser" and mark the session's evidence incomplete.
- **Do not install unrelated system software** to make a command pass.
- If `npm run feel` or `npm run ai:bench` output changes, explain *why* in the PR. An unexplained change to either is a regression until proven otherwise.
- Sessions that add a UI surface must extend browser coverage, not only unit coverage.

---

## 7. Subagent protocol

A session may use **up to three bounded subagents in parallel**. They exist to gather evidence, not to make decisions.

**Rules:**

1. Give each subagent exact files and exact questions.
2. Instruct each explicitly: **do not edit, create, or delete anything; do not run installs, builds, or mutating git commands.** Read-only.
3. Require a file path — and a symbol or line number where possible — for every claim. Require the word "unverified" where a claim could not be checked.
4. **You reconcile their evidence.** Subagents disagree; when they do, verify the disputed fact yourself and record which one was wrong. (During this baseline, two audits disagreed on the length of `src\scenes\InstructionsScene.ts`; the correct figure, 158 lines, was established by direct measurement.)
5. **Never delegate the final scope or roadmap decision.** Subagents do not decide what ships.

Suggested roles: `architecture-audit` (source seams and coupling), `test-baseline` (test and build matrix), `ux-mobile-audit` (input, HUD, lifecycle, viewport).

---

## 8. Final-report format

Every session ends with a report in exactly this shape:

1. **Outcome** — what shipped, in one paragraph.
2. **Baseline results** — the full validation table from §6, with actual output.
3. **Files created or changed** — complete list.
4. **Risks or blockers** — including anything reported as unverified evidence.
5. **Confirmation of behaviour scope** — what game behaviour changed, and what provably did not.
6. **Whether the next session is safe to begin.**

Plus, in the PR body:

- **Deferred Findings** discovered but deliberately not fixed.
- **Guard evidence** — for each new guard, the observed failure output from §5 step 1.

---

## 9. Stop conditions

Stop and ask rather than proceeding if any of these occur:

- **A protected foundation would have to change** to satisfy an acceptance criterion.
- **An excluded item** from §3 appears to be required.
- **The working tree is dirty for reasons you cannot explain.** Report the exact paths before writing anything.
- **A validation command that passed at baseline now fails** and the cause is not in your diff.
- **A guard cannot be shown to fail** against the code it targets — that guard is not yet trustworthy and must not be counted as evidence.
- **`npm run feel` or `npm run ai:bench` output moves** and you cannot explain why.
- **A cloud Copilot agent has pushed to your branch.** Rebase and reconcile by hand. **Never force-push over it.**
- **An acceptance criterion is ambiguous** in a way that changes what the player experiences.
- **A product decision is required** — difficulty identity, fairness, pacing, or anything a playtest should answer.

### Git rules — non-negotiable

- **Never push to `main`. Never merge.**
- Branch from `origin/main`. Immediately run `git branch --unset-upstream <name>` and verify with
  `git for-each-ref --format='%(refname:short) -> %(upstream:short)' refs/heads`.
- Push only with `git push -u origin <branch>`. Open a PR, hand over the URL, stop.
- Finish with `git diff --check` and `git status --short`.

---

## 10. Session sequence

Sessions are defined in the Milestone 2 roadmap and tracked in `MILESTONE-2-STATUS.md`.

| # | Session | One-line outcome |
| --- | --- | --- |
| 1 | The first five minutes | A first-time player completes a valid move-and-attack turn without instructions or a keyboard. |
| 2 | Make the sling delightful | Moving, hitting, shoving and chaining feel satisfying even when the tactical outcome is small. |
| 3 | Match rhythm, fairness, and rematches | Turns flow clearly, accidental exits disappear, finishing creates a reason to play again. |
| 4 | Arena variety foundation | The same five weapons lead to different decisions across three arenas. |
| 5 | Treasure creates a mid-match story | Matches develop a contested objective instead of a shootout from fixed positions. |
| 6 | AI personality and difficulty validation | Easy entertains, Normal feels fair, Hard feels deliberate — visible through behaviour. |
| 7 | Mobile-readiness gate | The touch, layout, lifecycle and build-target gate is met before any packaging work. |

**Begin with Session 1.** It removes the largest UX and mobile blockers while touching the fewest game rules. Do not combine it with art replacement, new maps, or AI tuning. Its success is judged entirely by whether a new player can understand and operate the game.

---

## 11. Rule-language correction (applies to all copy)

The simulation correctly permits firing before moving; doing so forfeits the move. Use one consistent explanation everywhere:

> **Move if you want to, then attack. Attacking ends your turn and gives up any unused move.**

The HUD should express this as a two-step action rail rather than prose:

`1  MOVE (optional)  →  2  ATTACK`

Each step visibly changes from available → active → spent. Note that the current instructions screen numbers its steps `1 … 2 … 3`, which reads as a mandatory order, and corrects itself only in a later footer sentence. Session 1 owns fixing that wording.
