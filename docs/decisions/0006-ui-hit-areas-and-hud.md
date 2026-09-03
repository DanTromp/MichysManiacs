# 0006 — The buttons were pointing at the wrong place

Status: accepted

## Context

Dan played the game and said **"the buttons are hard to click"**, and that the UI/UX could be
a lot better generally.

An earlier investigation measured the hit areas and concluded they were **geometrically
correct**, attributing the complaint to small targets, edge-to-edge hit areas, no cursor
change and weak hover feedback. A draft rewrite of `src/ui/kit.ts` was parked on that
basis: inflate every hit area by 8px, add `useHandCursor`, add hover lift and press
depress, and fire on release so a mis-press can be slid off.

Those are all real improvements. **None of them was the bug.**

## The actual defect

Phaser hands a hit-test callback a point in the object's *origin-adjusted* local space:

```
local = pointerLocalToObject + displayOrigin
```

A `Container` that has had `setSize()` called on it has a display origin of half that size.
So its local coordinates run from `0` at the left edge to `width` at the right — they are
**not** centred on the container's own position.

The kit passed the centred convention:

```ts
container.setSize(w, h);
container.setInteractive(
  new Phaser.Geom.Rectangle(-w / 2, -h / 2, w, h),   // wrong space
  Phaser.Geom.Rectangle.Contains
);
```

which displaces the clickable region by half the button's width.

### Measured, on the shipped weapon bar

Sweeping the pointer across the bar in a real browser and asking Phaser which object was
under it at each position:

| button | drawn at | actually clickable | displacement |
| --- | --- | --- | --- |
| Cherry Bomb | 284 | 180..276 | −56px |
| Dynamite | 382 | 278..374 | −56px |
| Boulder | 480 | 376..472 | −56px |
| Crates | 578 | 474..570 | −56px |
| Tidal Wave | 676 | 572..676 | −52px |

Clicking the visual centre of a button armed its **right-hand neighbour**. The left half of
every button was dead, and the region that did work sat over the gap and its neighbour.

This is the whole complaint. It is also why padding alone would not have fixed it: adding
8px of margin to a region that is 56px away from the button just makes the wrong region
bigger.

After the fix, the same sweep gives ranges centred on each button. The residual −4px is the
deliberate 8px padding overlap in the 8px gaps resolving in favour of whichever button is
drawn on top, which is fine — it means there are no dead gaps anywhere in the bar.

## Decision

`setHitArea()` in `src/ui/kit.ts` is the single place any Container is made clickable, and
it uses the origin-adjusted convention `Rectangle(0, 0, w, h)`. `makeIconButton` does the
same with `Circle(r + pad, r + pad, r + pad)`.

The parked draft's other changes were **kept**, because they are genuine improvements even
though they were not the cause:

- hit areas inflated by `HUD.hitPaddingPx` (8) beyond the art — Fitts's law, and invisible;
- the OS cursor becomes a hand over anything clickable;
- hover lifts and brightens, a press visibly pushes in;
- **fire on release**, so a mis-press can be slid off and cancelled.

Two things in the draft were **wrong and were changed**:

- `setInteractive(..., { useHandCursor: true })` does not typecheck on the overload that
  takes an explicit hit area — that config option only exists on the config overload. The
  cursor is set on the input component instead, which is what the option does internally.
  (The draft had never been typechecked or run.)
- the draft moved the button's own container on hover, which drags the hit area around
  under the cursor. The motion is applied to a child `content` container instead, so the
  target never moves.

## The guard

`tools/verify-release.mjs` gains **"buttons hit what they show"**: it reads each weapon
button's real position out of the scene, clicks it in the single-file `file://` release,
and requires that *that* weapon arms.

**The first version of this guard had zero margin, and review caught it.** It clicked only
the button's exact centre. `makeButton` uses the same padded dimensions for `setSize` and
for the hit rectangle, so under the reverted centred convention the hit region is
`[cx − (w+2p), cx]` — and `Phaser.Geom.Rectangle.Contains` is **inclusive on all four
edges**, so the centre lands exactly on the right edge and still counts as a hit. Verified
numerically against the shipped geometry (90×58, pad 8): the centred rect contains the
centre at offset **0.00** and only misses at **+0.01**. Whether it caught a 56px
displacement came down to how the synthetic pointer rounded a fraction of a device pixel —
the same shape of defect as the `atMuzzle` no-op it was written to avoid repeating.

It now samples each button at its centre **and a quarter of its hit width either side**,
requiring all three to arm the same weapon. Under the centred convention the right-hand
sample is a clear ~27px outside the button, so it fails by a real distance:

```
button cherryBomb  at x=284 +-27  centre->dynamite right->dynamite left   MISMATCH
button dynamite    at x=382 +-27  centre->boulder  right->boulder  left   MISMATCH
button boulder     at x=480 +-27  centre->crates   right->crates   left   MISMATCH
button crates      at x=578 +-27  centre->tidalWave right->tidalWave left  MISMATCH
FAIL  buttons hit what they show
```

## The second input defect: a button swallowed the drag release

Making buttons fire on release introduced a regression that `npm test` cannot see, because
nothing in the headless suite renders or dispatches pointer events.

Both button kinds called `event.stopPropagation()` **unconditionally** in `pointerup`.
Phaser re-runs the hit test for the UP event, so a pointer merely *released over* a button —
one that never received the press — still gets `GAMEOBJECT_POINTER_UP`. Cancelling there
stops `processUpEvents` before it emits the scene-level `POINTER_UP`, and that is the only
place `ArenaScene` clears `this.drag`.

So a slingshot drag started in the play field and released over any HUD button left
`drag.active` set **forever**: the rubber band, power colour and predicted arc kept
rendering with no mouse button held, and the camera stayed at `CAMERA.aimZoom`, until the
next play-field press, Escape, a weapon selection, or the turn ending. Measured:

```
mid-drag:                  {"drag":{"active":true,"mode":"move"},"zoom":0.946}
AFTER RELEASE OVER BUTTON: {"drag":{"active":true,"mode":"move"},"zoom":0.94}
after 2.5s, no button held:{"drag":{"active":true,"mode":"move"},"zoom":0.94}
control (over play field):  {"drag":null,"zoom":0.999,"phase":"resolvingMove"}
```

This is a common gesture, not a corner case: aiming up-and-right means dragging *down*,
straight into the 118px weapon bar. It was also a regression against `f735810`, where
`makeButton` registered only `pointerdown` so releases always reached the scene.

The fix is to swallow only the release the button actually claimed — `if (wasPressed)`.
`ArenaScene`'s `overHud` early-return also nulls `this.drag` as a recovery path, since a
press on the HUD can only happen with no button held.

Guarded by **"a drag released over the HUD reaches the scene"**, which drags from the
active pirate into the weapon bar, releases, and requires `drag` to be null. Reverted, it
reports `stranded: true` and fails.

## These checks now run in CI

`verify:release` is the only thing in the project that exercises **input**. `npm test` runs
the simulation headlessly and never renders anything — both input defects above were
invisible to all 191 tests. Leaving the browser checks to run only where someone happened
to have Playwright installed made them invisible to exactly the automation that would catch
a regression, so Playwright is now a devDependency and CI installs Chromium and plays the
built `file://` artifact on every push.

## The rest of the interface

The old HUD was two full-width strips: team health across the top, and a bottom strip
carrying five weapons plus Menu plus End turn. The top strip spent the most valuable space
on the least important information, and the crowded bottom strip is why everything in it
was small.

- **Team health** moved to large bottom-corner bars with the crew's pirate as a circular
  portrait endcap. In a hot-seat game the portrait is what makes a bar read as "this is
  you" at a glance; colour alone was not doing it.
- **"P1"/"P2" plaque with an arrow** above the active pirate, replacing a pulsing ring. The
  ring said "something is happening here"; it could not say *whose* turn it was, which is
  the only thing a hot-seat player actually needs. Positioned to clear his own health bar.
- **Minimap top-left.** The arena is 1440px against a 960px viewport that also zooms, so a
  third of the map is always off screen. It follows the original's colour code from
  DESIGN.md §9 — red for P1, blue for P2, yellow for loose props — and also draws the
  camera's current view rectangle.
- **Session controls top-right**: End turn, sound, menu. This frees the bottom bar for the
  five weapons alone, which is what let the weapon buttons grow.
- **Menu and instructions** restyled onto the dark-panel/bright-border treatment, with
  inset boxes for grouped content and large circular crew portraits.

### Constraint

Every layout value lives in `HUD` in `src/config/tuning.ts`, alongside the physics and
weapon tuning, per the project rule that no gameplay or interface number is hard-coded at
its use site.

## Consequences

- The HUD/camera split is unchanged and still load-bearing: the interface is drawn by
  `uiCam` because camera zoom scales `scrollFactor(0)` objects, and world input still goes
  through `cameras.main.getWorldPoint(...)` because `pointer.worldX` returns screen
  coordinates once cameras are split. Everything new is added to `uiRoot`, which is the
  container `cameras.main.ignore()` was called on — anything added elsewhere would render
  through both cameras.
- `overHud()` now also excludes the minimap rectangle, which hangs below the top strip.
- The `[m]` mute hotkey updates the corner button's icon, so the hotkey and the visible
  state cannot disagree.
- Firing on release means a button must be careful about what it cancels. Both handlers now
  cancel only when they own the gesture; anything else has to reach the scene, because the
  scene's `pointerup` is the only place the slingshot drag is cleared.
