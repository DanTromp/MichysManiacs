# ADR 0011 — The mobile-readiness gate: touch targets, safe areas, and settings storage

**Status:** Accepted
**Date:** 4 September 2026
**Session:** Milestone 2, Session 7
**Supersedes:** nothing. **Related:** [0002 — the single-file release](./0002-single-file-release.md), [0006 — UI hit areas and the HUD](./0006-ui-hit-areas-and-hud.md)

---

## Context

The first mobile release is a **native wrapper around the existing Phaser game**, landscape-only. It is not a React Native rewrite and it is not being built yet. What this ADR records is the set of decisions that had to be made *before* any packaging work could be trusted, and which will still be true afterwards.

Three of them are the kind that look like implementation detail and are not.

---

## Decision 1 — A logical pixel is not a CSS pixel, and the rule is stated in CSS pixels

### The problem

Everything in `src/config/tuning.ts` is expressed against the 960×540 logical stage. `Phaser.Scale.FIT` then rescales that stage to fit the viewport, so what a thumb actually has to hit is `logical × scale` **CSS** pixels.

At the Milestone 2 baseline the weapon buttons were described as 90×58. On an iPhone in landscape they are 65.0 × 41.9. The interface had been designed, reviewed and shipped in units nobody was ever going to touch it in.

### The decision

Two authored constants and two derived ones:

```ts
TOUCH.minTargetCssPx        = 44     // WCAG 2.5.5 (AAA), Apple HIG
TOUCH.minViewportCssWidth   = 640    // budget-Android 16:9 landscape
TOUCH.minViewportCssHeight  = 360

MIN_SUPPORTED_SCALE   = min(640/960, 360/540)      = 0.6667   // derived
MIN_TARGET_LOGICAL_PX = 44 / MIN_SUPPORTED_SCALE   = 66       // derived
```

Every interactive target is inflated to `MIN_TARGET_LOGICAL_PX` on its short axis.

### Why the derivation matters more than the number

This project's standing verification rule warns specifically about *assertions between two constants*. If the threshold were authored as `66`, a test comparing a 66 px button against a 66 px threshold would be comparing a number with itself and would pass for ever.

Because both sides are derived — the threshold from the CSS rule and the viewport floor, the measured values from `HUD` through `computeHudLayout` — they move independently. Shrink a button and the measured side drops while the threshold stays put. `tests/hudLayout.test.ts` additionally pins the derivation itself against hand-worked device arithmetic, and asserts that the *pre-session* geometry fails the rule, so the rule cannot quietly become one that everything passes.

### Why 360 and not 390

Every landscape phone is **height-bound** under FIT and every tablet is **width-bound**, so the worst case is the shortest shape rather than the narrowest: 640×360, 740×360 and 800×360 all scale to 0.6667, while 844×390 is 0.7222 and an iPad is 1.0667.

Choosing 360 costs roughly 8% of target size everywhere against choosing 390, and is the difference between supporting budget Android and not. That is a product decision, and it is recorded here because it is wearing an arithmetic disguise.

### Consequences

- Targets are inflated; **art is not**, except where the layout could no longer fit. WCAG 2.5.5 governs the target, not the drawing.
- The weapon buttons needed no change: they already passed on the 8 px hit padding, though their 58 px art is 38.7 CSS px.
- The top-right cluster did have to move, because inflated targets started covering each other's **art** — which mis-fires rather than merely missing, and is worse than a small target.
- The guard that draws the line is therefore *"no interactive rect may overlap another element's art"*, not *"no rects may overlap"*.
- The menu's volume pair was **removed** rather than resized, because making it legal cost a whole row the five real choices needed. Volume moved to the pause screen's Settings panel.

---

## Decision 2 — One computed layout feeds the drawing, the hit areas and `overHud`

### The problem

`ArenaScene.overHud()` was two comparisons:

```ts
if (p.y < HUD.topBarHeight) return true;                   // everything above y=58
if (p.y > VIEW.height - HUD.bottomBarHeight) return true;  // everything below y=422
```

Two full-width dead bands, 176 px of a 540 px stage, in which a press did nothing at all. Tolerable while it only meant "you cannot sling from up there"; not tolerable once Session 1 made a tap the pointer-only way to select a mate (DF-12). Measured on the shipped arenas, three real resting positions land inside a band, including a pirate in Crow's Perch's nest who sits at screen y −25 and cannot be selected at all.

And the bands were mostly empty: about 338 px of the top band's width carries no art in the normal state, the largest single gap being 147 px.

### The decision

`src/ui/hudLayout.ts` computes every interface rectangle once, from `HUD` plus the safe-area insets, and three consumers read it:

1. `ArenaScene.buildHud()` — where the art is drawn;
2. the kit's hit areas — where a press lands;
3. `overHud()` — which presses belong to the interface.

`overHud` becomes the union of rectangles something is actually drawn in. A **hidden** control is not in the set, so the space the Cancel pill would occupy belongs to the play field until it appears — which is the whole difference between a rectangle and a band.

### Consequences

- The layout is testable arithmetic. It immediately found a defect nobody had looked for: with a 12 px inset on each side the left team-health block and the first weapon button overlapped by **1 px**, because the weapon bar was centred on the stage while the team bars were pushed in from the edges. At 31 px they overlap by 39. Invisible at zero insets, which is every desktop.
- The rule *"presentation may consume simulation events but must not change gameplay"* is unaffected: this module imports neither `Simulation` nor Phaser.

---

## Decision 3 — Settings storage is chosen by probing, not by sniffing the protocol

### The problem

The project had no persistence of any kind (DF-10), deliberately, because the supported desktop release is a single HTML file opened from `file://` where the page origin is `null`. Browsers treat that origin in one of three ways: they throw `SecurityError` on the first *access* to `window.localStorage`; they hand back a store that throws on `setItem`; or they hand back a working store shared with every other local page.

The mobile gate needs settings to survive in a bundled build without breaking that release.

### The decision

`createSettingsStore()` round-trips a **write, a read and a remove** under one `try`, and falls back to an in-memory store if any step fails or if the value read back is not the value written.

Not `location.protocol === 'file:'`. A protocol test is a guess about the browser's policy; the round trip is the question we actually care about, and it answers correctly inside a native webview — which may well serve `file://` and still have working storage, and would be penalised by a protocol check for no reason.

### The assumption this corrected

The browser check written against this originally demanded `memory` under `file://`. **Chromium does give `file://` pages a working `localStorage`**, so the probe correctly reported `web` and a perfectly healthy build failed.

The tempting fix was to change the probe. The correct fix was to change the check: the fallback is now exercised directly, by making `localStorage` throw before the page loads, and `verify-web-build.mjs` requires the same code to report *persistent* storage over HTTP with a setting surviving a reload. Either check alone would pass a storage layer that always answered the same way.

### Consequences

- One key, `michys.settings.v1`, holding mute, volume and reduced motion. No cloud, no network, no identifiers.
- Parsing falls back **per field** on a corrupt record, so a settings file written by a newer build costs one preference at worst and never a boot failure.
- Writes are immediate and undebounced. The record is a few dozen bytes, changes happen at human speed, and a deferred write is exactly what gets lost when an app is swiped away — the case this whole session exists to handle.

---

## Decision 4 — Backgrounding pauses the match explicitly

In a browser tab `requestAnimationFrame` is throttled or stopped when the page is hidden, so the game already stopped — by accident, at whatever moment the browser chose, with no state saying so. A native webview is not obliged to do that at all, and one that keeps animating would have let the computer take a whole turn in a match nobody was looking at.

`visibilitychange → hidden` now drops the live gesture **and pauses**. `visibilitychange → visible` resumes the **AudioContext** (DF-09) and re-reads the safe-area insets, and deliberately does **not** resume the match: coming back to a running physics simulation you did not restart is how an unattended turn gets spent.

`blur` keeps its Session 1 behaviour — drop the gesture, nothing more — because on desktop it fires on every alt-tab and a pause screen every time would be intolerable.

---

## What this ADR does not decide

- **Whether the game performs acceptably on a phone.** No physical device has run it. Emulation reproduces CSS pixels, DPR, viewport shape and touch events, and reproduces nothing about GPU fill rate, thermal throttling or memory pressure. Recorded as DF-28 and as an explicitly unticked gate criterion.
- **Portrait.** Landscape-only is the product decision; nothing in the game enforces it, and a wrapper's manifest is the right place for the lock (DF-30).
- **Anything about packaging.** No native project, no Capacitor, no signing, no store metadata exists in this repository, and none was added.
