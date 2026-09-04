/**
 * The UI kit: panels, plaques, buttons, icon buttons and portraits, drawn with Graphics
 * rather than loaded as art.
 *
 * Same reasoning as the audio: the release is one self-contained HTML file opened from
 * `file://`, so anything that would have to be fetched at runtime is a liability. These
 * are also the pieces that make the game read as a game rather than a prototype, so they
 * live in one place and are used by every scene.
 *
 * CLICKABILITY IS THE FEATURE HERE, not an afterthought. Playtesting produced "the buttons
 * are hard to click", and the cause was a genuine geometry bug: every button's hit area was
 * displaced half a button to the LEFT, because the kit described it in centred coordinates
 * while Phaser resolves a sized Container's hit area from its top-left. See `setHitArea`
 * below for the measurements. Clicking a button's visual centre armed its neighbour.
 *
 * That is the fix. Everything else here is ordinary usability work that was *also* missing,
 * and which no amount of correct geometry would have supplied:
 *
 *  - the hit area is inflated by `HUD.hitPaddingPx` beyond the art, so a near-miss still
 *    lands — worth having, but note it could never have fixed the bug above: padding only
 *    enlarges the region, it cannot move it back under the button;
 *  - the OS cursor changes to a hand over anything clickable;
 *  - hover lifts and brightens; a press visibly pushes in;
 *  - the action fires on pointer *up* over the button, like every other interface in the
 *    world, so a mis-press can be slid off and cancelled rather than committed.
 *
 * The hover/press motion moves a child container, never the button's own container. Moving
 * the container would drag the hit area around under the cursor, which produces exactly the
 * flickering-on-the-edge behaviour this is trying to remove.
 */

import Phaser from 'phaser';
import { HUD } from '../config/tuning';
import { pointerGate } from '../input/pointerGate';
import { targetRadius, targetSize } from './hudLayout';

export const PALETTE = {
  ink: '#f6e7c8',
  inkDim: '#c9b48c',
  inkFaint: '#8a7c62',
  parchment: 0x2a1f16,
  panel: 0x241a12,
  panelDark: 0x150e09,
  plank: 0x6b4420,
  plankLight: 0x8a5a2b,
  plankDark: 0x40291a,
  gold: 0xf2c14e,
  goldDim: 0x8a6a22,
  danger: 0xff6b6b,
  good: 0x9ce8a8,
} as const;

export const FONT = 'Georgia, "Times New Roman", serif';

export function textStyle(
  size: number,
  color: string = PALETTE.ink,
  extra: Partial<Phaser.Types.GameObjects.Text.TextStyle> = {}
): Phaser.Types.GameObjects.Text.TextStyle {
  return { fontFamily: FONT, fontSize: `${size}px`, color, ...extra };
}

/** `0xrrggbb` as the `#rrggbb` string Phaser's text styles want. */
export function hex(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

/**
 * Turn the OS cursor into a hand over an already-interactive object.
 *
 * `setInteractive({ useHandCursor: true })` only exists on the overload that takes a
 * *config*; the overload that takes an explicit hit area — which is the one every button
 * here needs — takes a shape, a callback and a `dropZone` flag. Setting the cursor on the
 * input component is what that config option does internally anyway.
 */
function setHandCursor(obj: Phaser.GameObjects.GameObject): void {
  if (obj.input) obj.input.cursor = 'pointer';
}

/**
 * Make a sized Container clickable over exactly its own extent.
 *
 * THIS IS THE FIX FOR "the buttons are hard to click", and it is not the padding.
 *
 * Phaser hands the hit-test callback a point in the object's *origin-adjusted* local
 * space: `local = pointerLocal + displayOrigin`. A Container that has had `setSize()`
 * called on it has a display origin of half its size, so its local coordinates run from
 * `0` at the left edge to `width` at the right — they are NOT centred on the container's
 * position.
 *
 * The kit used to pass `Rectangle(-w/2, -h/2, w, h)`, which is the centred convention. The
 * result was a hit area displaced half a button to the left of the button. Measured on the
 * shipped weapon bar by sweeping the pointer across it and asking Phaser what was under it:
 *
 *     button        drawn at   actually clickable
 *     Cherry Bomb        284           180..276
 *     Dynamite           382           278..374
 *     Boulder            480           376..472
 *     Crates             578           474..570
 *
 * Every one displaced by -56px, so the left half of each button did nothing and its left
 * neighbour answered instead. Padding alone would only have made the wrong region bigger.
 */
function setHitArea(container: Phaser.GameObjects.Container, w: number, h: number): void {
  container.setInteractive(new Phaser.Geom.Rectangle(0, 0, w, h), Phaser.Geom.Rectangle.Contains);
  setHandCursor(container);
}

/** A dark panel with a bright border. The dialog frame for every scene. */
export function panel(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  w: number,
  h: number,
  opts: { alpha?: number; accent?: number } = {}
): void {
  const alpha = opts.alpha ?? 0.96;
  const accent = opts.accent ?? PALETTE.gold;
  g.fillStyle(0x000000, alpha * 0.5);
  g.fillRoundedRect(x - 5, y - 5, w + 10, h + 10, 10);
  g.fillStyle(PALETTE.panel, alpha);
  g.fillRoundedRect(x, y, w, h, 7);
  g.lineStyle(3, accent, 0.95);
  g.strokeRoundedRect(x, y, w, h, 7);
  g.lineStyle(1, accent, 0.35);
  g.strokeRoundedRect(x + 5, y + 5, w - 10, h - 10, 5);
}

/** A thin inset box, for text sitting inside a panel. */
export function inset(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  w: number,
  h: number,
  accent: number = PALETTE.gold
): void {
  g.fillStyle(PALETTE.panelDark, 0.75);
  g.fillRoundedRect(x, y, w, h, 5);
  g.lineStyle(2, accent, 0.7);
  g.strokeRoundedRect(x, y, w, h, 5);
}

export interface ButtonOpts {
  width?: number;
  height?: number;
  fontSize?: number;
  accent?: number;
  /** Rendered under the label in smaller, dimmer text. */
  subtitle?: string;
  /** Keyboard shortcut, drawn as a small badge in the top-right corner. */
  badge?: string;
  /** Extra clickable margin beyond the art. Defaults to `HUD.hitPaddingPx`. */
  hitPadding?: number;
  /** Pushes the label down, to leave room for an icon above it. */
  labelOffsetY?: number;
}

export interface Button {
  container: Phaser.GameObjects.Container;
  /**
   * Anything added here rides along with the hover/press motion. Callers that want an icon
   * on a button must use this rather than `container`, or the icon stays put while the
   * plaque moves under it.
   */
  readonly content: Phaser.GameObjects.Container;
  setEnabled(enabled: boolean): void;
  setLabel(text: string): void;
  setSubtitle(text: string): void;
  setSelected(selected: boolean): void;
  destroy(): void;
}

/**
 * Make sure a scene releases the pointer gate when a gesture genuinely ends.
 *
 * WHY THIS EXISTS. A button claims the gate on `pointerdown`, and the obvious place to give
 * it back is the button's own `pointerup`. That is not enough: Phaser only emits
 * `GAMEOBJECT_POINTER_UP` while the pointer is still over the object, so a finger that
 * presses a button, slides off it and lifts somewhere else never reaches it. In `ArenaScene`
 * the scene-level handler covers that; in the menu and the instructions screen nothing did,
 * so the gate would stay held for ever and every subsequent touch would be refused — the
 * game would look frozen while running perfectly.
 *
 * The tempting shortcut is to release on `pointerout`, which the first version did. That is
 * wrong for the opposite reason: `pointerout` does not mean the finger was lifted, only that
 * it left the button. Releasing there hands ownership away while the owning finger is still
 * down, so a second finger could then claim a different button or start an arena gesture —
 * exactly the "owner until it lets go" rule the gate exists to enforce.
 *
 * So: the visual pressed state is cleared on `pointerout`, and OWNERSHIP is released only on
 * a real `pointerup` / `pointerupoutside`, at the scene level, where both are guaranteed to
 * arrive. Releasing a gate you do not own is a no-op, so this cannot take a gesture from
 * anybody.
 */
const gateReleaseBound = new WeakSet<Phaser.Scene>();

function ensurePointerRelease(scene: Phaser.Scene): void {
  if (gateReleaseBound.has(scene)) return;
  gateReleaseBound.add(scene);
  const release = (p: Phaser.Input.Pointer): void => pointerGate.release(p?.id ?? -1);
  scene.input.on('pointerup', release);
  scene.input.on('pointerupoutside', release);
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
    // Phaser reuses scene instances across `scene.restart()` and `scene.start()`, and tears
    // the input listeners down with the scene — so the registration has to be forgotten
    // here or the rebuilt scene would never re-register it.
    gateReleaseBound.delete(scene);
    pointerGate.reset();
  });
}

/**
 * A clickable plaque. Everything the player can do with the mouse goes through this or
 * `makeIconButton`, so hover, press, disabled and selected states behave identically
 * everywhere.
 */
export function makeButton(
  scene: Phaser.Scene,
  x: number,
  y: number,
  label: string,
  onClick: () => void,
  opts: ButtonOpts = {}
): Button {
  const w = opts.width ?? 210;
  const h = opts.height ?? 46;
  const accent = opts.accent ?? PALETTE.gold;
  const pad = opts.hitPadding ?? HUD.hitPaddingPx;
  const labelY = opts.labelOffsetY ?? 0;
  /**
   * The clickable extent. `hitPaddingPx` on every side, and then grown further if that
   * still leaves the short axis under the touch rule — see `targetSize`. A 104x36 pill is
   * 120x52 with padding alone, which is 34.7 CSS px on a 360-tall phone; inflated it is
   * 120x66, which is 44. The ART does not change, so nothing moves on screen.
   */
  const target = targetSize(w, h, pad);

  const container = scene.add.container(x, y);
  const content = scene.add.container(0, 0);
  const g = scene.add.graphics();
  const text = scene.add
    .text(0, labelY + (opts.subtitle ? -7 : 0), label, textStyle(opts.fontSize ?? 19))
    .setOrigin(0.5);
  const sub = scene.add
    .text(0, labelY + 11, opts.subtitle ?? '', textStyle(12, PALETTE.inkDim))
    .setOrigin(0.5)
    .setVisible(Boolean(opts.subtitle));
  const badge = scene.add
    .text(w / 2 - 7, -h / 2 + 5, opts.badge ?? '', textStyle(11, PALETTE.inkDim))
    .setOrigin(1, 0)
    .setVisible(Boolean(opts.badge));

  content.add([g, text, sub, badge]);
  container.add(content);

  let enabled = true;
  let hovered = false;
  let pressed = false;
  let selected = false;

  const redraw = (): void => {
    g.clear();
    const alpha = enabled ? 1 : 0.35;
    const lift = enabled && hovered && !pressed ? HUD.hoverLiftPx : 0;
    content.setY(pressed ? HUD.hoverLiftPx / 2 : -lift);

    // A drop shadow that disappears on press, so the plaque reads as pushed in.
    if (!pressed) {
      g.fillStyle(0x000000, 0.45 * alpha);
      g.fillRoundedRect(-w / 2, -h / 2 + 3 + lift, w, h, 7);
    }

    const body =
      !enabled || pressed ? PALETTE.plankDark : hovered ? PALETTE.plankLight : PALETTE.plank;
    g.fillStyle(body, alpha);
    g.fillRoundedRect(-w / 2, -h / 2, w, h, 7);

    // A lighter top edge gives it thickness without needing a texture.
    if (enabled && !pressed) {
      g.fillStyle(0xffffff, hovered ? 0.16 : 0.09);
      g.fillRoundedRect(-w / 2 + 3, -h / 2 + 3, w - 6, Math.max(6, h * 0.28), 5);
    }

    g.lineStyle(selected ? 3 : 2, accent, selected ? 1 : hovered && enabled ? 0.9 : 0.55 * alpha);
    g.strokeRoundedRect(-w / 2, -h / 2, w, h, 7);
    if (selected) {
      g.lineStyle(1, accent, 0.45);
      g.strokeRoundedRect(-w / 2 - 4, -h / 2 - 4, w + 8, h + 8, 9);
    }

    text.setAlpha(alpha);
    text.setColor(enabled ? PALETTE.ink : PALETTE.inkFaint);
    sub.setAlpha(alpha * 0.95);
    badge.setAlpha(alpha * 0.9);
  };
  redraw();

  container.setSize(target.width, target.height);
  setHitArea(container, target.width, target.height);
  ensurePointerRelease(scene);

  container.on('pointerover', () => {
    hovered = true;
    redraw();
  });
  container.on('pointerout', () => {
    // Visual state only. Ownership is NOT released here — see `ensurePointerRelease`.
    hovered = false;
    pressed = false;
    redraw();
  });
  container.on(
    'pointerdown',
    (p: Phaser.Input.Pointer, _x: number, _y: number, event: Phaser.Types.Input.EventData) => {
      // A second finger while another pointer owns the interface is ignored outright —
      // not swallowed, not queued. See `src/input/pointerGate.ts`.
      if (pointerGate.isForeign(p.id)) return;
      // Stop the click also reaching the arena underneath and starting a slingshot drag.
      event?.stopPropagation?.();
      if (!enabled) return;
      pointerGate.claim(p.id);
      pressed = true;
      redraw();
    }
  );
  container.on(
    'pointerup',
    (p: Phaser.Input.Pointer, _x: number, _y: number, event: Phaser.Types.Input.EventData) => {
      if (pointerGate.isForeign(p.id)) return;
      const wasPressed = pressed;
      // Only swallow the release this button actually CLAIMED.
      //
      // Phaser re-runs the hit test for the UP event, so a pointer merely released over a
      // button — one that never received the press — still gets `GAMEOBJECT_POINTER_UP`.
      // Cancelling unconditionally made `processUpEvents` break before emitting the
      // scene-level `POINTER_UP`, which is the only place `ArenaScene` clears `this.drag`.
      // A slingshot drag released over the HUD therefore left the aim line live, and the
      // camera held at aim zoom, with no mouse button down — and aiming up-and-right means
      // dragging DOWN, straight into the weapon bar, so it was a common gesture rather than
      // a corner case.
      if (wasPressed) event?.stopPropagation?.();
      pressed = false;
      pointerGate.release(p.id);
      redraw();
      // Fire on release over the button, so a mis-press can be slid off and cancelled.
      // `wasPressed` is what makes that safe: a release over a button that never received
      // the press — the player pressed somewhere else and dragged here — does nothing.
      if (enabled && wasPressed) onClick();
    }
  );

  return {
    container,
    content,
    setEnabled(v: boolean) {
      if (enabled === v) return;
      enabled = v;
      if (!v) pressed = false;
      redraw();
    },
    setLabel(v: string) {
      text.setText(v);
    },
    setSubtitle(v: string) {
      sub.setText(v).setVisible(v.length > 0);
    },
    setSelected(v: boolean) {
      if (selected === v) return;
      selected = v;
      redraw();
    },
    destroy() {
      container.destroy();
    },
  };
}

export interface IconButton {
  container: Phaser.GameObjects.Container;
  setTexture(key: string): void;
  setEnabled(enabled: boolean): void;
  destroy(): void;
}

/**
 * A round icon button for the corner controls. Deliberately given the same hit padding as
 * everything else even though it is the smallest thing on screen — which is precisely why
 * it needs it most.
 */
export function makeIconButton(
  scene: Phaser.Scene,
  x: number,
  y: number,
  texture: string,
  onClick: () => void,
  opts: { radius?: number; accent?: number; tooltip?: string; hitPadding?: number } = {}
): IconButton {
  const r = opts.radius ?? HUD.iconButton.radius;
  const accent = opts.accent ?? PALETTE.gold;
  const pad = opts.hitPadding ?? HUD.hitPaddingPx;
  /**
   * The clickable radius, inflated to the touch rule. This is the control the rule bit
   * hardest: at radius 17 plus 8 of padding the target was 50 logical px across, which is
   * 33.3 CSS px on a 360-tall phone — three quarters of the minimum, on the two buttons
   * that mute the game and open the pause menu.
   */
  const hitR = targetRadius(r, pad);

  const container = scene.add.container(x, y);
  const content = scene.add.container(0, 0);
  const g = scene.add.graphics();
  const icon = scene.add.image(0, 0, texture).setDisplaySize(r * 1.25, r * 1.25);
  const tip = scene.add
    .text(0, r + 7, opts.tooltip ?? '', textStyle(10, PALETTE.inkDim))
    .setOrigin(0.5, 0)
    .setVisible(false);
  content.add([g, icon]);
  container.add([content, tip]);

  let hovered = false;
  let pressed = false;
  let enabled = true;

  const redraw = (): void => {
    g.clear();
    const alpha = enabled ? 1 : 0.35;
    const lift = enabled && hovered && !pressed ? HUD.hoverLiftPx : 0;
    content.setY(pressed ? HUD.hoverLiftPx / 2 : -lift);

    if (!pressed) {
      g.fillStyle(0x000000, 0.5 * alpha);
      g.fillCircle(0, 3 + lift, r);
    }
    g.fillStyle(
      !enabled || pressed ? PALETTE.plankDark : hovered ? PALETTE.plankLight : PALETTE.plank,
      alpha
    );
    g.fillCircle(0, 0, r);
    g.lineStyle(2, accent, enabled && hovered ? 0.95 : 0.6 * alpha);
    g.strokeCircle(0, 0, r);
    icon.setAlpha(enabled ? (hovered ? 1 : 0.88) : 0.4);
    tip.setVisible(hovered && Boolean(opts.tooltip));
  };
  redraw();

  const size = hitR * 2;
  container.setSize(size, size);
  // Same origin-adjusted local space as `setHitArea`: the circle's centre sits at the
  // middle of the container's size, not at its position.
  container.setInteractive(
    new Phaser.Geom.Circle(hitR, hitR, hitR),
    Phaser.Geom.Circle.Contains
  );
  setHandCursor(container);
  ensurePointerRelease(scene);
  container.on('pointerover', () => {
    hovered = true;
    redraw();
  });
  container.on('pointerout', () => {
    // Visual state only. Ownership is NOT released here — see `ensurePointerRelease`.
    hovered = false;
    pressed = false;
    redraw();
  });
  container.on(
    'pointerdown',
    (p: Phaser.Input.Pointer, _x: number, _y: number, event: Phaser.Types.Input.EventData) => {
      if (pointerGate.isForeign(p.id)) return;
      event?.stopPropagation?.();
      if (!enabled) return;
      pointerGate.claim(p.id);
      pressed = true;
      redraw();
    }
  );
  container.on(
    'pointerup',
    (p: Phaser.Input.Pointer, _x: number, _y: number, event: Phaser.Types.Input.EventData) => {
      if (pointerGate.isForeign(p.id)) return;
      const wasPressed = pressed;
      // Only swallow the release this button claimed — see `makeButton` for why.
      if (wasPressed) event?.stopPropagation?.();
      pressed = false;
      pointerGate.release(p.id);
      redraw();
      if (enabled && wasPressed) onClick();
    }
  );

  return {
    container,
    setTexture(key: string) {
      icon.setTexture(key);
    },
    setEnabled(v: boolean) {
      if (enabled === v) return;
      enabled = v;
      if (!v) pressed = false;
      redraw();
    },
    destroy() {
      container.destroy();
    },
  };
}

/**
 * A circular portrait: a framed disc with a pirate inside it, used as the endcap of a team
 * health bar and as the crew picker on the menu.
 *
 * The "clip" is done the cheap way — disc behind, sprite scaled to sit inside it, ring
 * drawn over the join — rather than with a geometry mask. Masks are render-target state and
 * interact badly with being parented into arbitrary containers across two cameras, which is
 * exactly the situation the HUD is in. At portrait size the difference is invisible.
 */
export function makePortrait(
  scene: Phaser.Scene,
  x: number,
  y: number,
  texture: string,
  radius: number,
  ringColor: number
): Phaser.GameObjects.Container {
  const c = scene.add.container(x, y);
  const g = scene.add.graphics();
  g.fillStyle(0x000000, 0.55);
  g.fillCircle(0, 3, radius);
  g.fillStyle(PALETTE.panelDark, 1);
  g.fillCircle(0, 0, radius);
  g.fillStyle(ringColor, 0.22);
  g.fillCircle(0, 0, radius - 2);

  // The pirate texture is 24x38; keep that ratio and sit him low in the disc so the
  // framing reads as head-and-shoulders rather than a full body in a hole.
  const sprite = scene.add.image(0, radius * 0.16, texture);
  const h = radius * 1.7;
  sprite.setDisplaySize(h * (24 / 38), h);

  const ring = scene.add.graphics();
  ring.lineStyle(3, ringColor, 1);
  ring.strokeCircle(0, 0, radius);
  ring.lineStyle(1, 0x000000, 0.5);
  ring.strokeCircle(0, 0, radius - 2);

  c.add([g, sprite, ring]);
  return c;
}

/**
 * Fit a whole-stage composition inside the safe area.
 *
 * The menu and the instructions screen are static 960x540 compositions with no play field
 * to protect, so the honest response to a notch is to shrink the whole picture into the
 * rectangle that is actually visible rather than to move eleven elements individually. The
 * camera viewport is set to the safe box and the zoom is whatever makes 960x540 fit inside
 * it — which is 1 and a no-op on every device with no insets, i.e. all of them on desktop.
 *
 * The ARENA does not use this. There the play field wants every pixel of canvas, and it is
 * only the HUD that has to move; `src/ui/hudLayout.ts` insets the controls and leaves the
 * arena alone.
 *
 * Returns the zoom applied, so a caller can report it.
 */
export function fitSceneToSafeArea(
  scene: Phaser.Scene,
  insets: { top: number; right: number; bottom: number; left: number },
  stageWidth: number,
  stageHeight: number
): number {
  const width = Math.max(1, stageWidth - insets.left - insets.right);
  const height = Math.max(1, stageHeight - insets.top - insets.bottom);
  const cam = scene.cameras.main;
  cam.setViewport(insets.left, insets.top, width, height);
  const zoom = Math.min(width / stageWidth, height / stageHeight);
  cam.setZoom(zoom);
  cam.centerOn(stageWidth / 2, stageHeight / 2);
  return zoom;
}

/** A horizontal rule with a diamond in the middle, for section breaks. */
export function rule(g: Phaser.GameObjects.Graphics, x: number, y: number, w: number): void {
  g.lineStyle(1, PALETTE.gold, 0.35);
  g.lineBetween(x, y, x + w / 2 - 8, y);
  g.lineBetween(x + w / 2 + 8, y, x + w, y);
  g.fillStyle(PALETTE.gold, 0.5);
  g.fillTriangle(x + w / 2, y - 5, x + w / 2 + 5, y, x + w / 2, y + 5);
  g.fillTriangle(x + w / 2, y - 5, x + w / 2 - 5, y, x + w / 2, y + 5);
}

/**
 * A chunky title, faked with a stroke and a stacked shadow rather than a webfont — the
 * release has to be one self-contained file, so there is nothing to load.
 */
export function title(
  scene: Phaser.Scene,
  x: number,
  y: number,
  label: string,
  size = 40
): Phaser.GameObjects.Container {
  const c = scene.add.container(x, y);
  const shadow = scene.add
    .text(0, 4, label, textStyle(size, '#1a1008'))
    .setOrigin(0.5)
    .setAlpha(0.7);
  const main = scene.add.text(0, 0, label, textStyle(size, hex(PALETTE.gold))).setOrigin(0.5);
  main.setStroke('#7a2626', 6);
  main.setShadow(0, 3, '#3a1a0a', 0, true, true);
  c.add([shadow, main]);
  return c;
}
