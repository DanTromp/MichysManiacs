/**
 * THE HUD LAYOUT.
 *
 * Every interface rectangle in the arena, computed once, in one place, from `HUD` and the
 * safe-area insets. Three consumers read it and they must never disagree:
 *
 *   1. `ArenaScene.buildHud()`  — where the art is drawn.
 *   2. the kit's hit areas      — where a press lands.
 *   3. `ArenaScene.overHud()`   — which presses belong to the interface.
 *
 * WHY THIS EXISTS AT ALL — DF-12. `overHud()` used to be two comparisons:
 *
 *     if (p.y < HUD.topBarHeight) return true;                    // every pixel above 58
 *     if (p.y > VIEW.height - HUD.bottomBarHeight) return true;   // every pixel below 422
 *
 * Two FULL-WIDTH dead bands, 58 px and 118 px tall, in which a press did nothing at all.
 * That was tolerable while it only meant "you cannot sling from up there". It stopped being
 * tolerable when Session 1 made a tap the pointer-only way to select a mate, because a
 * pirate standing behind a band could no longer be selected — and pirates do stand there.
 * Measured on the shipped arenas: with the crow's-nest mate active on `two-sisters` the
 * camera sits at `scrollY = 0` and his mate on the rock ledge is at screen y 425, three
 * pixels inside the bottom band; on `crows-perch` a low mate puts `scrollY` at 220 and the
 * pirate in the nest is at screen y -25, entirely behind the top strip.
 *
 * And the bands were mostly empty. Of the 960 px width of the top band, the art occupies
 * about 718 px with everything visible and about 338 px is dead space — the single largest
 * gap, between the minimap and the action rail, is 147 px wide. Vertically the bottom band
 * is 118 px tall and its art is 58 px of that, so 60 px of full-width strip blocks taps
 * over nothing.
 *
 * So the bands are gone, and `overHud` now asks whether the point is inside a rectangle
 * something is actually drawn in. The list below IS that set.
 *
 * THE TOUCH RULE. Every rect marked `interactive` must be at least `MIN_TARGET_LOGICAL_PX`
 * on its short axis, which is what makes it `TOUCH.minTargetCssPx` CSS px at the smallest
 * supported viewport. `tests/hudLayout.test.ts` walks this structure and checks it, and
 * also checks that no interactive rect covers a NEIGHBOUR'S art — an oversized target that
 * fires the wrong control is worse than a small one, because a small one merely misses.
 */

import { HUD, MIN_TARGET_LOGICAL_PX, VIEW, WEAPON_ORDER } from '../config/tuning';
import { NO_INSETS, type Insets } from './safeArea';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A named piece of the interface: where it is drawn, and where it may be pressed. */
export interface HudElement {
  id: string;
  /** Centre point, which is how the kit and the scene position things. */
  cx: number;
  cy: number;
  /** The visible art. */
  art: Rect;
  /** What a finger may press. Equal to `art` for anything non-interactive. */
  hit: Rect;
  interactive: boolean;
  /**
   * False while the control is hidden (Cancel, and End turn on the computer's turn).
   * A hidden element is still laid out — its slot is reserved so nothing else moves into
   * it — but it is not part of `overHud` and is not checked for overlap.
   */
  present: boolean;
}

export interface HudLayout {
  /** The insets this layout was built for, in LOGICAL px. */
  insets: Insets;
  elements: HudElement[];
  minimap: Rect;
  /** Centre lines the scene needs directly. */
  bannerY: number;
  railY: number;
  /** Centre line the banner and the action rail share. */
  topCentreX: number;
  /** Maximum width the turn banner may use before it runs into the top-right cluster. */
  bannerMaxWidth: number;
  weaponBarY: number;
  teamBarY: number;
  /** Health-bar width after any narrowing to clear the weapon bar. */
  teamBarWidth: number;
  statusY: number;
  hintY: number;
  byId(id: string): HudElement;
}

const rectFrom = (cx: number, cy: number, width: number, height: number): Rect => ({
  x: cx - width / 2,
  y: cy - height / 2,
  width,
  height,
});

/**
 * The inflated target for a rectangular control.
 *
 * `hitPaddingPx` on every side first — that is the Fitts's-law padding the kit has always
 * applied — and then, if the result is still under the touch rule, grow it symmetrically
 * until it is not. Both axes, because a 104x36 pill fails on its height and a 36x104 one
 * would fail on its width, and the rule does not care which way round the control is.
 */
export function targetSize(
  width: number,
  height: number,
  pad: number = HUD.hitPaddingPx
): { width: number; height: number } {
  return {
    width: Math.max(width + pad * 2, MIN_TARGET_LOGICAL_PX),
    height: Math.max(height + pad * 2, MIN_TARGET_LOGICAL_PX),
  };
}

/** The inflated target radius for a round control. */
export function targetRadius(radius: number, pad: number = HUD.hitPaddingPx): number {
  return Math.max(radius + pad, MIN_TARGET_LOGICAL_PX / 2);
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

export function rectContains(r: Rect, x: number, y: number): boolean {
  return x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;
}

export interface LayoutOptions {
  /** Logical-pixel safe-area insets. */
  insets?: Insets;
  /** Minimap height, which `ArenaScene` derives from the arena's aspect ratio. */
  minimapHeight?: number;
  /** Whether the Cancel pill and End turn are currently shown. */
  cancelVisible?: boolean;
  endTurnVisible?: boolean;
}

/**
 * Compose the whole interface.
 *
 * Laid out from the EDGES INWARD, with the safe-area insets applied to the edges rather
 * than to the individual controls. That is what makes a notch cost the interface a strip
 * rather than rearranging it: nothing reflows, everything slides.
 */
export function computeHudLayout(opts: LayoutOptions = {}): HudLayout {
  const insets = opts.insets ?? NO_INSETS;
  const cancelVisible = opts.cancelVisible ?? true;
  const endTurnVisible = opts.endTurnVisible ?? true;

  const left = insets.left;
  const right = VIEW.width - insets.right;
  const top = insets.top;
  const bottom = VIEW.height - insets.bottom;

  const elements: HudElement[] = [];
  const add = (
    id: string,
    cx: number,
    cy: number,
    artW: number,
    artH: number,
    hitW: number,
    hitH: number,
    interactive: boolean,
    present = true
  ): HudElement => {
    const element: HudElement = {
      id,
      cx,
      cy,
      art: rectFrom(cx, cy, artW, artH),
      hit: rectFrom(cx, cy, hitW, hitH),
      interactive,
      present,
    };
    elements.push(element);
    return element;
  };

  // ------------------------------------------------------------------ top-right cluster
  //
  // Placed first and from the right edge, because it is the only cluster whose size is
  // fixed by the touch rule rather than by its content. Everything else in the top strip
  // gets the space that is left.
  const icon = HUD.iconButton;
  const iconHitR = targetRadius(icon.radius);
  const iconY = top + icon.y;

  const menuCx = right - icon.marginRight - iconHitR;
  // Centre-to-centre, so the two hit circles touch and neither covers the other's art.
  const soundCx = menuCx - (icon.radius * 2 + icon.gap);

  const endTurnTarget = targetSize(HUD.endTurn.width, HUD.endTurn.height);
  const cancelTarget = targetSize(HUD.cancel.width, HUD.cancel.height);
  const soundHitLeft = soundCx - iconHitR;
  const endTurnCx = soundHitLeft - endTurnTarget.width / 2;
  const cancelCx = endTurnCx - endTurnTarget.width / 2 - cancelTarget.width / 2;

  add('cancel', cancelCx, iconY, HUD.cancel.width, HUD.cancel.height, cancelTarget.width, cancelTarget.height, true, cancelVisible);
  add('endTurn', endTurnCx, iconY, HUD.endTurn.width, HUD.endTurn.height, endTurnTarget.width, endTurnTarget.height, true, endTurnVisible);
  add('sound', soundCx, iconY, icon.radius * 2, icon.radius * 2, iconHitR * 2, iconHitR * 2, true);
  add('menu', menuCx, iconY, icon.radius * 2, icon.radius * 2, iconHitR * 2, iconHitR * 2, true);

  // ------------------------------------------------------------------ minimap
  const minimap: Rect = {
    x: left + HUD.minimap.x,
    y: top + HUD.minimap.y,
    width: HUD.minimap.width,
    height: opts.minimapHeight ?? HUD.minimap.height,
  };
  // Drawn, not pressed — but it must swallow presses, or a drag begun on it would sling
  // the pirate towards wherever the minimap happens to be.
  add(
    'minimap',
    minimap.x + minimap.width / 2,
    minimap.y + minimap.height / 2,
    minimap.width,
    minimap.height,
    minimap.width,
    minimap.height,
    false
  );

  // ------------------------------------------------------------------ action rail
  //
  // Two pills and an arrow. Centred on the stage where there is room, and pushed only as
  // far as it has to be to clear the minimap and the top-right cluster. The gutter is
  // measured against Cancel's RESERVED slot whether or not Cancel is currently shown,
  // because a rail that shifted sideways the moment a weapon was armed would draw the eye
  // to the movement rather than to the step that just changed.
  const rail = HUD.actionRail;
  const railY = top + rail.y;
  const railHalfWidth = rail.stepWidth + rail.gap / 2;
  const railGutterLeft = minimap.x + minimap.width;
  const railGutterRight = cancelCx - cancelTarget.width / 2;
  const topCentreX = clamp(
    (left + right) / 2,
    railGutterLeft + railHalfWidth,
    railGutterRight - railHalfWidth
  );
  const railLeftCx = topCentreX - rail.gap / 2 - rail.stepWidth / 2;
  const railRightCx = topCentreX + rail.gap / 2 + rail.stepWidth / 2;
  add('railMove', railLeftCx, railY, rail.stepWidth, rail.stepHeight, rail.stepWidth, rail.stepHeight, false);
  add('railAttack', railRightCx, railY, rail.stepWidth, rail.stepHeight, rail.stepWidth, rail.stepHeight, false);

  // ------------------------------------------------------------------ bottom bar
  //
  // The WEAPON BAR is placed first, because it is the only thing down here anybody presses
  // and it must never move for a readout. The team health blocks then take whatever is left
  // between the edge and the weapon bar's target, and are NARROWED if that is less than
  // they would like.
  //
  // Centring the weapon bar on the stage and pushing the team bars in from the edges
  // independently — which is what the shipped code did — is fine at zero insets and wrong
  // the moment there are any: a 12 px inset on each side moves both team blocks 12 px
  // inward and the weapon bar not at all, and at the shipped widths they then overlap by
  // 1 px. At 31 px they overlap by 39. Found by `tests/hudLayout.test.ts`, not by eye,
  // which is the entire reason this is computed rather than authored.
  const weapon = HUD.weaponBar;
  const weaponBarY = bottom - weapon.centreFromBottom;
  const count = WEAPON_ORDER.length;
  const weaponTarget = targetSize(weapon.buttonWidth, weapon.buttonHeight);
  const totalW = count * weapon.buttonWidth + (count - 1) * weapon.gap;
  const weaponCentre = (left + right) / 2;
  const weaponStartCx = weaponCentre - totalW / 2 + weapon.buttonWidth / 2;
  WEAPON_ORDER.forEach((id, i) => {
    add(
      `weapon:${id}`,
      weaponStartCx + i * (weapon.buttonWidth + weapon.gap),
      weaponBarY,
      weapon.buttonWidth,
      weapon.buttonHeight,
      weaponTarget.width,
      weaponTarget.height,
      true
    );
  });

  const teamBar = HUD.teamBar;
  const teamBarY = bottom - teamBar.centreFromBottom;
  const teamNominalW = teamBar.portraitRadius * 2 + teamBar.gap + teamBar.width;
  const teamBlockH = Math.max(teamBar.portraitRadius * 2, teamBar.height);
  // Measured against the weapon bar's TARGET, not its art: an interactive rectangle that
  // reaches over a readout is the mis-fire case the layout test forbids.
  const weaponTargetLeft = weaponCentre - totalW / 2 - (weaponTarget.width - weapon.buttonWidth) / 2;
  const weaponTargetRight = weaponCentre + totalW / 2 + (weaponTarget.width - weapon.buttonWidth) / 2;
  const teamBlockW = Math.max(
    teamBar.portraitRadius * 2,
    Math.min(
      teamNominalW,
      weaponTargetLeft - left - teamBar.marginX,
      right - weaponTargetRight - teamBar.marginX
    )
  );
  /** What is left for the bar itself once the portrait and its gap are taken out. */
  const teamBarWidth = Math.max(0, teamBlockW - teamBar.portraitRadius * 2 - teamBar.gap);
  // The health bars are readouts, not controls, but they occupy the bottom corners and a
  // press on one must not sling.
  add('teamBar:0', left + teamBar.marginX + teamBlockW / 2, teamBarY, teamBlockW, teamBlockH, teamBlockW, teamBlockH, false);
  add('teamBar:1', right - teamBar.marginX - teamBlockW / 2, teamBarY, teamBlockW, teamBlockH, teamBlockW, teamBlockH, false);

  const statusY = bottom - HUD.statusFromBottom;
  const hintY = bottom - HUD.hintFromBottom;

  const byId = (id: string): HudElement => {
    const found = elements.find((e) => e.id === id);
    if (!found) throw new Error(`no HUD element '${id}'`);
    return found;
  };

  return {
    insets,
    elements,
    minimap,
    bannerY: top + HUD.bannerY,
    railY,
    topCentreX,
    // The banner is centred on `topCentreX` and grows both ways, so the room it has is
    // twice the distance to whichever side is nearer.
    bannerMaxWidth: Math.max(
      120,
      2 * Math.min(topCentreX - railGutterLeft, railGutterRight - topCentreX)
    ),
    weaponBarY,
    teamBarY,
      teamBarWidth,
      statusY,
    hintY,
    byId,
  };
}

function clamp(value: number, lo: number, hi: number): number {
  // `lo > hi` means the gutter is narrower than the thing going in it. Centring on the
  // gutter is the least-bad answer, and the layout test asserts it never happens.
  if (lo > hi) return (lo + hi) / 2;
  return Math.min(hi, Math.max(lo, value));
}

/**
 * Every rectangle a press belongs to the interface.
 *
 * Hidden elements are excluded: pressing where the Cancel pill *would* be, while it is not
 * there, must reach the play field. That is the whole difference between this and a band.
 */
export function hudBlockingRects(layout: HudLayout): Rect[] {
  return layout.elements.filter((e) => e.present).map((e) => e.hit);
}

export function pointOverHud(layout: HudLayout, x: number, y: number): boolean {
  for (const element of layout.elements) {
    if (!element.present) continue;
    if (rectContains(element.hit, x, y)) return true;
  }
  return false;
}
