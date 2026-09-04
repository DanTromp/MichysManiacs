/**
 * SAFE-AREA INSETS, and the conversion nobody gets right first time.
 *
 * A notch, a punch-hole camera and a home indicator are described by CSS
 * `env(safe-area-inset-*)`, in **CSS pixels, measured from the edge of the VIEWPORT**. The
 * HUD is laid out in **logical pixels, measured from the edge of the 960x540 STAGE**. Those
 * are two different rectangles and two different units, and there are two corrections
 * between them:
 *
 *  1. `Phaser.Scale.FIT` letterboxes. The stage keeps its 16:9 shape, so on a 19.5:9 phone
 *     there are already 75 CSS px of black bar down each side — and the 47 px notch inset
 *     is entirely inside that bar. Subtracting the bar first is what stops the game
 *     indenting its own interface to avoid a notch it was never near.
 *  2. What is left is still CSS pixels. Dividing by the FIT scale turns it into the units
 *     the HUD is drawn in.
 *
 * So: `logical = max(0, cssInset - barEachSide) / scale`. Get either correction wrong and
 * the result is plausible, wrongly-sized, and invisible to every unit test — which is why
 * `insetsToLogical` is a pure function with no DOM in it and is tested against worked
 * examples for real devices.
 *
 * Nothing here reads `navigator.userAgent`. The browser is the only thing that knows where
 * the notch is, and it tells us through `env()`.
 */

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

/** The custom properties `index.html` resolves `env()` into. */
export const INSET_VARS = {
  top: '--safe-top',
  right: '--safe-right',
  bottom: '--safe-bottom',
  left: '--safe-left',
} as const;

export interface CanvasMetrics {
  /** The FIT scale actually in force: rendered CSS size / logical stage size. */
  scale: number;
  /** Letterbox bar on ONE side, in CSS px, per axis. */
  barX: number;
  barY: number;
}

/**
 * Work out the FIT geometry for a viewport.
 *
 * Exported and pure so the browser suite and the unit suite can agree on what the scale
 * *should* be at a given viewport, and so a check can compare that against what Phaser
 * actually did rather than assuming the two match.
 */
export function fitMetrics(
  viewportCssWidth: number,
  viewportCssHeight: number,
  stageWidth: number,
  stageHeight: number
): CanvasMetrics {
  const scale = Math.min(viewportCssWidth / stageWidth, viewportCssHeight / stageHeight);
  return {
    scale,
    barX: Math.max(0, (viewportCssWidth - stageWidth * scale) / 2),
    barY: Math.max(0, (viewportCssHeight - stageHeight * scale) / 2),
  };
}

/**
 * CSS-pixel viewport insets -> logical-pixel stage insets.
 *
 * `scale` of zero or a non-finite value means the canvas has not been measured yet; that
 * returns zeros rather than `Infinity`, because a HUD indented by `Infinity` renders
 * nothing at all and would look exactly like a blank frame during boot.
 */
export function insetsToLogical(css: Insets, metrics: CanvasMetrics): Insets {
  const { scale, barX, barY } = metrics;
  if (!Number.isFinite(scale) || scale <= 0) return { ...NO_INSETS };
  const convert = (value: number, bar: number): number =>
    Math.max(0, (Math.max(0, value) - bar) / scale);
  return {
    top: convert(css.top, barY),
    right: convert(css.right, barX),
    bottom: convert(css.bottom, barY),
    left: convert(css.left, barX),
  };
}

/** True when nothing needs indenting. Saves a relayout on every desktop frame. */
export function insetsEqual(a: Insets, b: Insets): boolean {
  return a.top === b.top && a.right === b.right && a.bottom === b.bottom && a.left === b.left;
}

/**
 * Read the resolved `env()` values off the document element.
 *
 * `index.html` assigns them to custom properties in a `:root` rule, because `env()` cannot
 * be read from script directly — `getComputedStyle` resolves a custom property, but there
 * is no `CSS.env` to ask. A browser that does not support `env()` leaves the fallback `0px`
 * in place, which is the correct answer for a device with no notch.
 */
export function readCssInsets(view: Window = window): Insets {
  try {
    const style = view.getComputedStyle(view.document.documentElement);
    const read = (name: string): number => {
      const value = Number.parseFloat(style.getPropertyValue(name));
      return Number.isFinite(value) ? Math.max(0, value) : 0;
    };
    return {
      top: read(INSET_VARS.top),
      right: read(INSET_VARS.right),
      bottom: read(INSET_VARS.bottom),
      left: read(INSET_VARS.left),
    };
  } catch {
    return { ...NO_INSETS };
  }
}
