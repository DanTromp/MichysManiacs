/**
 * A tiny wood-and-paper UI kit, drawn with Graphics rather than loaded as art.
 *
 * Same reasoning as the audio: the release is one self-contained HTML file opened from
 * `file://`, so anything that would have to be fetched at runtime is a liability. These
 * are also the pieces that make the game read as a game rather than a prototype, so they
 * live in one place and are used by every scene.
 */

import Phaser from 'phaser';

export const PALETTE = {
  ink: '#f6e7c8',
  inkDim: '#c9b48c',
  inkFaint: '#8a7c62',
  parchment: 0x2a1f16,
  plank: 0x6b4420,
  plankLight: 0x8a5a2b,
  plankDark: 0x40291a,
  gold: 0xf2c14e,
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

/** A parchment panel with a plank frame. Drawn into the supplied Graphics. */
export function panel(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  w: number,
  h: number,
  opts: { alpha?: number; accent?: number } = {}
): void {
  const alpha = opts.alpha ?? 0.94;
  g.fillStyle(0x1a120b, alpha);
  g.fillRoundedRect(x - 3, y - 3, w + 6, h + 6, 9);
  g.fillStyle(PALETTE.plank, alpha);
  g.fillRoundedRect(x, y, w, h, 7);
  g.fillStyle(PALETTE.parchment, alpha);
  g.fillRoundedRect(x + 4, y + 4, w - 8, h - 8, 5);
  g.lineStyle(1.5, opts.accent ?? PALETTE.gold, 0.45);
  g.strokeRoundedRect(x + 4, y + 4, w - 8, h - 8, 5);
}

export interface ButtonOpts {
  width?: number;
  height?: number;
  fontSize?: number;
  accent?: number;
  /** Rendered under the label in smaller, dimmer text. */
  subtitle?: string;
}

export interface Button {
  container: Phaser.GameObjects.Container;
  setEnabled(enabled: boolean): void;
  setLabel(text: string): void;
  setSubtitle(text: string): void;
  setSelected(selected: boolean): void;
  destroy(): void;
}

/**
 * A clickable plank button. Everything the player can do with the mouse goes through
 * this, so hover, disabled and selected states behave the same everywhere.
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

  const container = scene.add.container(x, y);
  const g = scene.add.graphics();
  const text = scene.add
    .text(0, opts.subtitle ? -7 : 0, label, textStyle(opts.fontSize ?? 19))
    .setOrigin(0.5);
  const sub = scene.add
    .text(0, 12, opts.subtitle ?? '', textStyle(12, PALETTE.inkDim))
    .setOrigin(0.5)
    .setVisible(Boolean(opts.subtitle));

  container.add([g, text, sub]);

  let enabled = true;
  let hovered = false;
  let selected = false;

  const redraw = (): void => {
    g.clear();
    const alpha = enabled ? 1 : 0.4;
    g.fillStyle(0x1a120b, 0.85 * alpha);
    g.fillRoundedRect(-w / 2 - 2, -h / 2 - 2, w + 4, h + 4, 8);
    g.fillStyle(hovered && enabled ? PALETTE.plankLight : PALETTE.plank, alpha);
    g.fillRoundedRect(-w / 2, -h / 2, w, h, 6);
    // Plank grain, so it does not read as a flat rectangle.
    g.lineStyle(1, 0x53381b, 0.55 * alpha);
    for (let py = -h / 2 + 9; py < h / 2 - 4; py += 11) {
      g.lineBetween(-w / 2 + 5, py, w / 2 - 5, py);
    }
    g.lineStyle(selected ? 3 : 1.5, accent, selected ? 0.95 : 0.5 * alpha);
    g.strokeRoundedRect(-w / 2, -h / 2, w, h, 6);
    text.setAlpha(alpha);
    sub.setAlpha(alpha * 0.9);
  };
  redraw();

  container.setSize(w, h);
  container.setInteractive(
    new Phaser.Geom.Rectangle(-w / 2, -h / 2, w, h),
    Phaser.Geom.Rectangle.Contains
  );
  container.on('pointerover', () => {
    hovered = true;
    redraw();
  });
  container.on('pointerout', () => {
    hovered = false;
    redraw();
  });
  container.on('pointerdown', (
    _p: Phaser.Input.Pointer,
    _x: number,
    _y: number,
    event: Phaser.Types.Input.EventData
  ) => {
    // Stop the click also reaching the arena underneath and starting a slingshot drag.
    event?.stopPropagation?.();
    if (enabled) onClick();
  });

  return {
    container,
    setEnabled(v: boolean) {
      enabled = v;
      redraw();
    },
    setLabel(v: string) {
      text.setText(v);
    },
    setSubtitle(v: string) {
      sub.setText(v).setVisible(v.length > 0);
    },
    setSelected(v: boolean) {
      selected = v;
      redraw();
    },
    destroy() {
      container.destroy();
    },
  };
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
