/**
 * ONE VIEWPORT, CHOSEN BY THE CALLER — DF-14.
 *
 * `verify-release.mjs` and `verify-ai.mjs` ran at 1200x760 and nothing else. Session 1
 * added a second viewport to the new touch suite and left these alone, so the full
 * five-weapon mouse match and the whole computer match were verified at exactly one
 * desktop size — and "the game works on a phone" was a claim about suites that had never
 * seen one.
 *
 * Rather than double every runtime by looping inside each verifier, the viewport is a
 * parameter and each suite is run twice: once at the desktop size, once at phone landscape.
 * The desktop run stays comparable with every previous session's evidence, which matters
 * because these suites carry measured figures — dead time, aim error — that are read across
 * sessions.
 *
 * Selected with `--viewport=844x390` rather than an environment variable, because an
 * `npm` script that sets one inline is not portable: `VIEWPORT=... node x.mjs` is a shell
 * builtin on Linux and a syntax error on Windows `cmd`, and this project is developed on
 * Windows and tested on Linux. `VIEWPORT` is still honoured if it is already set, for
 * anyone driving the tools directly.
 */

const DEFAULT = { name: 'desktop', width: 1200, height: 760 };

/** Parse `--viewport=844x390`, or the `VIEWPORT` env var. */
export function resolveViewport(argv = process.argv, env = process.env) {
  const flag = argv.find((a) => a.startsWith('--viewport='));
  const raw = flag ? flag.slice('--viewport='.length) : env.VIEWPORT;
  if (!raw) return { ...DEFAULT };
  const match = /^(\d+)x(\d+)$/.exec(String(raw).trim());
  // A malformed value is an error, never a silent fall back to the default — a suite that
  // quietly ran at the wrong size while reporting the right one is the exact failure mode
  // this project's verification rule exists for.
  if (!match) throw new Error(`viewport must look like 844x390, got "${raw}"`);
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (width < 320 || height < 240) {
    throw new Error(`viewport ${raw} is smaller than anything this game claims to support`);
  }
  return { name: `${width}x${height}`, width, height };
}

/**
 * Whether this viewport is a touchscreen shape.
 *
 * Used only to decide `hasTouch` on the browser context. The MOUSE is still the input these
 * suites drive — that is the point of them — but a phone-shaped viewport reporting no
 * touchscreen would hide the hint line's touch branch and every other
 * `device.input.touch` decision, so the emulation has to match the shape.
 */
export function isPhoneShaped(viewport) {
  return viewport.height <= 500;
}

export function describeViewport(viewport) {
  const scale = Math.min(viewport.width / 960, viewport.height / 540);
  return (
    `${viewport.width}x${viewport.height} css, FIT scale ${scale.toFixed(4)}, ` +
    `canvas ${(960 * scale).toFixed(1)}x${(540 * scale).toFixed(1)}`
  );
}
