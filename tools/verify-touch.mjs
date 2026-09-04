/**
 * TOUCH AND POINTER-CANCELLATION SMOKE TEST.
 *
 * Opens `release/PirateGame.html` from `file://` in a real browser and plays a whole turn
 * with nothing but a finger — no mouse, no keyboard — at a desktop viewport AND at a
 * phone-landscape one. Then it interrupts drags the four ways a browser actually
 * interrupts them and checks that none of them costs the player anything.
 *
 * WHY THIS FILE EXISTS. At the Milestone 2 baseline, no instrument in this project
 * dispatched a single touch event, and both browser suites ran at 1200x760 only. So
 * "works on a phone" was not a weak claim, it was an unmeasured one. `npm test` is worse
 * than useless here: it never mounts Phaser, never rasterises a frame and never dispatches
 * input, so it cannot see any of this.
 *
 * HOW THE TOUCH IS REAL. Playwright's `page.touchscreen` can only tap, and a slingshot is
 * a drag. So this drives Chromium's `Input.dispatchTouchEvent` over CDP directly, which is
 * the same call Playwright's own touchscreen uses — the browser synthesises genuine
 * `touchstart` / `touchmove` / `touchend` / `touchcancel` events, Phaser's TouchManager
 * picks them up, and `pointer.wasTouch` proves after the fact that what arrived was a
 * touch and not a mouse. That last assertion is deliberate: without it, a suite that
 * silently fell back to mouse events would report a green "touch works".
 *
 * READ THE PRECONDITIONS. Three of the checks below exist only to stop this file passing
 * while measuring nothing: touch emulation must be on, the game must have seen a TOUCH
 * pointer, and a minimum number of checks must have run at each viewport.
 *
 *   TOUCH_OFF=1   run with touch emulation disabled. Every touch check must FAIL. That is
 *                 how this instrument is shown to depend on touch actually being
 *                 delivered rather than on the mouse quietly doing the work.
 */
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs/promises';
import { requireCurrentArtifact } from './release-provenance.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(repoRoot, 'release', 'PirateGame.html');
const shotDir = path.join(repoRoot, 'release', 'shots');
await fs.access(file);
await fs.mkdir(shotDir, { recursive: true });

// Fail closed on a stale artifact before launching a browser (DF-18).
await requireCurrentArtifact(repoRoot, file);

const touchEnabled = process.env.TOUCH_OFF !== '1';
if (!touchEnabled) {
  console.log('TOUCH_OFF=1 — touch emulation disabled; every touch check is expected to FAIL');
}

/**
 * The three viewports.
 *
 * 1200x760 is what the existing suites use, so a failure here is comparable with them.
 * 844x390 is an iPhone 12/13/14 in landscape. 640x360 is the smallest landscape shape the
 * game claims to support — `TOUCH.minViewportCssWidth/Height` in `src/config/tuning.ts` —
 * and it is the shape the whole touch-target rule is calibrated against: the FIT scale
 * there is `min(640/960, 360/540)` = 0.6667, so a control needs 66 logical px to be 44 CSS
 * px. If a target is going to be too small anywhere, it is too small here.
 */
const VIEWPORTS = [
  { name: 'desktop', width: 1200, height: 760 },
  { name: 'phone-landscape', width: 844, height: 390 },
  { name: 'phone-smallest', width: 640, height: 360 },
];

/** Every check must fail by a stated margin, so thresholds are named once, here. */
const MARGINS = {
  /** Camera zoom at rest. `CAMERA.idleZoom`. */
  idleZoom: 1.0,
  /** Below this while a drag is live, the aim zoom has demonstrably engaged. */
  aimingZoomBelow: 0.99,
  /** Above this after a cancel, the camera has demonstrably come back. */
  restoredZoomAbove: 0.995,
  /** The drag the GAME held at release. Well clear of `SLING.deadZonePx` = 10. */
  minDragLenPx: 45,
  /** A move that displaced the pirate by less than this did not happen. */
  minMovePx: 25,
  /** Minimum checks per viewport. An empty run must never look like a clean one. */
  minChecksPerViewport: 60,
};

/** `HUD.weaponBar.centreFromBottom` — the weapon bar's centre line, from the bottom. */
const HUD_BAR_CENTRE_FROM_BOTTOM = 64;

const url = pathToFileURL(file).href;
let browser;
for (const channel of ['msedge', 'chrome', undefined]) {
  try {
    browser = await chromium.launch(channel ? { channel } : {});
    console.log(`launched: ${channel ?? 'bundled chromium'}`);
    break;
  } catch {
    /* try the next channel */
  }
}
if (!browser) throw new Error('no usable browser found (tried msedge, chrome, bundled chromium)');

const allResults = [];

for (const viewport of VIEWPORTS) {
  console.log('');
  console.log(`=== ${viewport.name}  ${viewport.width}x${viewport.height} ===`);
  allResults.push(await runViewport(viewport));
}

await browser.close();

// ------------------------------------------------------------------------- report

console.log('');
let failures = 0;
let totalChecks = 0;
for (const r of allResults) {
  console.log(`  --- ${r.viewport} ---`);
  for (const [label, ok] of Object.entries(r.checks)) {
    totalChecks++;
    if (!ok) failures++;
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  [${r.viewport}] ${label}`);
  }
  if (r.errors.length) {
    console.log('  console errors:');
    for (const e of r.errors) console.log(`      ${e}`);
  }
}

console.log('');
console.log(`screenshots in ${path.relative(repoRoot, shotDir)}`);
console.log(`${totalChecks} checks across ${allResults.length} viewports, ${failures} failing`);
console.log(`TOUCH SMOKE TEST: ${failures === 0 ? 'PASS' : 'FAIL'}`);
// `process.exitCode`, not `process.exit()`. The latter tears the process down before a
// piped stdout has flushed on Windows, which silently truncated the summary this whole
// file exists to produce — a report you cannot read is not evidence.
process.exitCode = failures === 0 ? 0 : 1;

// ------------------------------------------------------------------------- the run

async function runViewport(viewport) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    hasTouch: touchEnabled,
    isMobile: false,
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);

  const errors = [];
  /**
   * DF-13, now CLOSED — and this stays as the guard that it stayed closed.
   *
   * Chromium logs this when something calls `preventDefault()` on a `touchcancel` whose
   * `cancelable` is false. That call was Phaser's: `TouchManager.onTouchCancel` runs
   * `event.preventDefault()` whenever `capture` is set, which it is by default, and unlike
   * its three sibling handlers it has no `&& event.cancelable` guard. Every interrupted
   * touch produced one, and on a real device a scroll stealing a gesture produces one every
   * time.
   *
   * It used to be ALLOW-LISTED here: counted, reported, and not failed. That was honest and
   * it was still a hole, because the match is on a substring and would have swallowed a
   * genuinely new problem carrying the same text. `src/platform/touchCancelGuard.ts`
   * supplies the missing guard, so the message must no longer appear at all. Occurrences
   * are still collected separately, so the report can say WHICH failure this is — and then
   * they are counted as a failure.
   */
  const KNOWN_BENIGN = 'Ignored attempt to cancel a touchcancel event with cancelable=false';
  const benign = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    if (m.text().includes(KNOWN_BENIGN)) benign.push(m.text());
    else errors.push(`console.error: ${m.text()}`);
  });

  await page.goto(url);
  await page.waitForTimeout(2200);

  const shot = (name) =>
    page.screenshot({ path: path.join(shotDir, `touch-${viewport.name}-${name}.png`) });

  // ---------------------------------------------------------------- plumbing

  /** Logical VIEW-space (960x540) -> page pixels, through Phaser's FIT scaling. */
  async function toPage(vx, vy) {
    const box = await page.locator('canvas').boundingBox();
    const size = await page.evaluate(() => {
      const g = window.__game;
      return { w: g.scale.width, h: g.scale.height };
    });
    return { x: box.x + (vx / size.w) * box.width, y: box.y + (vy / size.h) * box.height };
  }

  const point = (x, y) => [{ x, y, id: 1, radiusX: 12, radiusY: 12, force: 1 }];
  const send = (type, touchPoints) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints });

  /** A finger down, held, and lifted at the same spot. */
  async function tapView(vx, vy) {
    const p = await toPage(vx, vy);
    await send('touchStart', point(p.x, p.y));
    await page.waitForTimeout(80);
    await send('touchEnd', []);
    await page.waitForTimeout(140);
  }

  /**
   * A finger down, dragged, and lifted — or cancelled part-way.
   * `end` is 'touchEnd' for a real release and 'touchCancel' for an interruption.
   */
  async function dragView(from, to, { end = 'touchEnd', holdMs = 380, steps = 14 } = {}) {
    await countMoves();
    const a = await toPage(from.x, from.y);
    const b = await toPage(to.x, to.y);
    await send('touchStart', point(a.x, a.y));
    await page.waitForTimeout(40);
    for (let i = 1; i <= steps; i++) {
      await send('touchMove', point(a.x + ((b.x - a.x) * i) / steps, a.y + ((b.y - a.y) * i) / steps));
      await page.waitForTimeout(16);
    }
    await page.waitForTimeout(holdMs);
    const held = await readAim();
    await send(end, []);
    await page.waitForTimeout(160);
    return held;
  }

  const sceneKey = () =>
    page.evaluate(() => window.__game.scene.getScenes(true).map((s) => s.scene.key).join(','));

  const readState = () =>
    page.evaluate(() => {
      const scene = window.__game.scene.getScene('arena');
      if (!scene || !scene.sim) return null;
      const sim = scene.sim;
      const snap = sim.turn.snapshot();
      const active = sim.activeUnit;
      return {
        phase: snap.phase,
        team: snap.team,
        turnNumber: snap.turnNumber,
        activeUnitId: snap.unitId,
        canMove: snap.canMove,
        canFire: snap.canFire,
        hasMoved: snap.hasMoved,
        hasFired: snap.hasFired,
        settled: sim.isWorldSettled(),
        armed: scene.armed,
        weapon: scene.weapon,
        ammo: sim.inventory(snap.team),
        rail: scene.actionRail ? { ...scene.actionRail.state } : null,
        overlay: scene.overlay !== null,
        cancelVisible: scene.cancelButton ? scene.cancelButton.container.visible : null,
        coach: scene.onboarding ? scene.onboarding.current.step : null,
        activeAt: active ? { x: active.body.position.x, y: active.body.position.y } : null,
      };
    });

  const readAim = () =>
    page.evaluate(() => {
      const scene = window.__game.scene.getScene('arena');
      const u = scene.sim.activeUnit;
      const drag = scene.drag;
      return {
        dragging: Boolean(drag),
        mode: drag ? drag.mode : null,
        zoom: scene.cameras.main.zoom,
        // The drag vector the GAME is holding, in world units. This is what
        // `performMove` will be handed, so it is the thing worth reporting: "the pirate
        // did not move far" and "the game never received the drag" look identical from
        // the outside, and they need different fixes.
        dragLen:
          drag && u
            ? Math.hypot(
                drag.pointer.x - u.body.position.x,
                drag.pointer.y - u.body.position.y
              )
            : 0,
        moves: window.__moveCount ?? 0,
      };
    });

  /** Count the `pointermove` events the scene actually receives. Additive, read-only. */
  const countMoves = () =>
    page.evaluate(() => {
      const scene = window.__game.scene.getScene('arena');
      if (window.__moveHooked) {
        window.__moveCount = 0;
        return;
      }
      window.__moveHooked = true;
      window.__moveCount = 0;
      scene.input.on('pointermove', () => {
        window.__moveCount++;
      });
    });

  /** A living unit of a team, in VIEW-space coordinates. */
  const unitsInView = (team) =>
    page.evaluate((t) => {
      const scene = window.__game.scene.getScene('arena');
      const v = scene.cameras.main.worldView;
      return scene.sim.units(t).map((u) => ({
        id: u.id,
        world: { x: u.body.position.x, y: u.body.position.y },
        view: {
          x: ((u.body.position.x - v.x) / v.width) * scene.scale.width,
          y: ((u.body.position.y - v.y) / v.height) * scene.scale.height,
        },
      }));
    }, team);

  /**
   * Wait for the world to come to rest and the turn to hand control back.
   *
   * Done with `requestAnimationFrame` INSIDE the page, not with a wall-clock sleep out
   * here. The first version slept 8 s and then read whatever state it found, which is an
   * assertion about how fast the runner is rather than about the game: on the CI runner
   * the pirate was still in the air when the sleep expired, and `a touch drag slings the
   * pirate` reported `displaced 8.9px` for a launch that was simply not finished. That is
   * the same class of mistake as the Milestone 1 check that asserted a frame count after
   * a fixed delay.
   *
   * Returns `{ settled, state }` so a timeout is visible instead of being read as a
   * result.
   */
  const waitSettled = async (ms = 25000) => {
    const settled = await page.evaluate(async (limit) => {
      const sim = window.__game.scene.getScene('arena').sim;
      const deadline = Date.now() + limit;
      while (Date.now() < deadline) {
        const p = sim.turn.phase;
        if (sim.isWorldSettled() && (p === 'awaitMove' || p === 'awaitAction')) return true;
        await new Promise((r) => requestAnimationFrame(r));
      }
      return false;
    }, ms);
    const state = await readState();
    if (!settled) {
      console.log(`       WARNING: not settled after ${ms}ms (phase ${state && state.phase})`);
    }
    return state;
  };

  /**
   * Wait for the camera zoom to satisfy a predicate.
   *
   * Same reasoning: the zoom lerps `CAMERA.zoomLerp` per FRAME, so "wait 1500 ms then
   * read it" measures the runner's frame rate. On CI that read 0.9910 against a 0.995
   * floor for a camera that was recovering perfectly well. Polling for convergence still
   * fails if the camera never comes back — which is the thing being guarded.
   */
  const waitForZoom = async (predicate, ms = 15000) => {
    const deadline = Date.now() + ms;
    let last = await readAim();
    while (Date.now() < deadline) {
      if (predicate(last.zoom)) return last;
      await page.waitForTimeout(120);
      last = await readAim();
    }
    return last;
  };

  /** Wait for the acting crew to have taken its weapon action, or for the turn to pass. */
  const waitFired = (fromTurn, ms = 25000) =>
    page.evaluate(
      async ([limit, turnBefore]) => {
        const sim = window.__game.scene.getScene('arena').sim;
        const deadline = Date.now() + limit;
        while (Date.now() < deadline) {
          if (sim.turn.snapshot().hasFired || sim.turn.turnNumber > turnBefore) return true;
          await new Promise((r) => requestAnimationFrame(r));
        }
        return false;
      },
      [ms, fromTurn]
    );

  /** Back to a clean turn 1, so each interruption check measures a full, unspent turn. */
  const restart = async () => {
    await page.evaluate(() => window.__game.scene.getScene('arena').scene.restart());
    // Poll for the rebuilt scene rather than sleeping: `create()` re-runs, and on a slow
    // runner a fixed sleep can return while the old scene is still tearing down.
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const s = await readState().catch(() => null);
      if (s && s.turnNumber === 1 && s.hasMoved === false && s.hasFired === false) break;
      await page.waitForTimeout(150);
    }
  };

  /** A mouse drag that is left HELD, so an interruption can arrive mid-gesture. */
  const startMouseDrag = async (from, to) => {
    const a = await toPage(from.x, from.y);
    const b = await toPage(to.x, to.y);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 12 });
    await page.waitForTimeout(320);
  };

  const checks = {};
  const note = (label, ok, detail) => {
    checks[label] = Boolean(ok);
    console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? `   ${detail}` : ''}`);
  };

  // ---------------------------------------------------------------- preconditions

  /**
   * Does the game believe it has a touchscreen at all?
   *
   * If this is false every `dispatchTouchEvent` below lands on a page that is not
   * listening, and a suite full of "nothing happened, and nothing was spent" assertions
   * would sail through. It is the first thing checked for that reason.
   */
  const touchCapable = await page.evaluate(() => ({
    device: Boolean(window.__game.device.input.touch),
    maxTouchPoints: navigator.maxTouchPoints,
  }));
  note(
    'the game sees a touchscreen',
    touchCapable.device,
    `device.input.touch=${touchCapable.device} maxTouchPoints=${touchCapable.maxTouchPoints}`
  );

  // ---------------------------------------------------------------- menu, by touch

  // Read the button positions off the running menu rather than hard-coding them. They were
  // literal coordinates, and Session 7 moved every row in the menu to make the targets
  // legal — a hard-coded tap that lands on empty canvas reports "touch does not work" for
  // what is actually a layout change.
  const menuButtons = await page.evaluate(() => {
    const scene = window.__game.scene.getScene('menu');
    // The label lives two levels down: `makeButton` wraps its graphics and text in a
    // `content` container so the hover and press motion can move them without dragging the
    // hit area around underneath the cursor. A one-level search finds nothing.
    const hasLabel = (obj, label) => {
      if (!obj) return false;
      if (obj.text === label) return true;
      return Array.isArray(obj.list) && obj.list.some((child) => hasLabel(child, label));
    };
    const find = (label) => {
      const found = scene.children.list.find((c) => c.type === 'Container' && hasLabel(c, label));
      return found ? { x: found.x, y: found.y } : null;
    };
    return { hotseat: find('Hot seat'), play: find('Play') };
  });
  note(
    'the menu exposes the controls this suite drives',
    Boolean(menuButtons.hotseat && menuButtons.play),
    `hotseat=${JSON.stringify(menuButtons.hotseat)} play=${JSON.stringify(menuButtons.play)}`
  );
  if (menuButtons.hotseat) await tapView(menuButtons.hotseat.x, menuButtons.hotseat.y);
  await page.waitForTimeout(200);
  if (menuButtons.play) await tapView(menuButtons.play.x, menuButtons.play.y);
  // Poll for the arena rather than sleeping. A fixed sleep here would make "did touch
  // reach the menu?" a question about how fast the runner boots Phaser.
  {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      if ((await sceneKey()).includes('arena')) break;
      await page.waitForTimeout(150);
    }
  }

  const inArena = (await sceneKey()).includes('arena');
  note('the menu can be driven by touch alone', inArena);
  if (!inArena) {
    // Nothing below can mean anything. Fail the remaining checks explicitly rather than
    // leaving them absent, so a broken run cannot look like a short clean one.
    for (const label of [
      'the game received a TOUCH pointer',
      'tapping a mate selects him',
      'selecting a mate spends nothing',
      'a touch drag slings the pirate',
      'the rail shows MOVE spent',
      'tapping a weapon arms it',
      'the Cancel control appears when armed',
      'tapping the armed weapon disarms it',
      'disarming spends no ammunition',
      'the Cancel control disarms',
      'a touch drag throws the weapon',
      'a whole turn was played with touch only',
      'the drag was genuinely live before the cancel',
      'touchcancel abandons the drag',
      'touchcancel spends nothing',
      'the camera returns to idle zoom after a cancel',
      'the drag was genuinely live before focus was lost',
      'losing focus abandons the drag',
      'the release after a focus loss spends nothing',
      'a hidden tab abandons the drag',
      'a hidden tab spends nothing',
      'the drag was genuinely live before the off-canvas release',
      'releasing off-canvas abandons the drag',
      'releasing off-canvas spends nothing',
      'no console errors',
      'enough checks ran to mean anything',
    ]) {
      note(label, false, 'skipped: never reached the arena');
    }

    await context.close();
    return { viewport: viewport.name, checks, errors };
  }

  // The new pause surface must be reachable and resumable by a real finger, not only by
  // Escape in the mouse suite. Its modal promise is checked by counting the simulation's
  // own frames over rAF ticks — a fixed sleep proves nothing here, because "no frames
  // advanced" is also what a running game looks like on a loaded machine.
  const runningAdvance = await page.evaluate(async () => {
    const scene = window.__game.scene.getScene('arena');
    const start = scene.sim.frameCount;
    for (let i = 0; i < 30; i++) await new Promise((r) => requestAnimationFrame(r));
    return scene.sim.frameCount - start;
  });
  await tapView(929, 30); // top-right menu icon
  await page.waitForFunction(
    () => window.__game.scene.getScene('arena').overlayKind === 'pause',
    undefined,
    { polling: 'raf', timeout: 8000 }
  );
  const pausedAdvance = await page.evaluate(async () => {
    const scene = window.__game.scene.getScene('arena');
    const start = scene.sim.frameCount;
    for (let i = 0; i < 30; i++) await new Promise((r) => requestAnimationFrame(r));
    return { frames: scene.sim.frameCount - start, kind: scene.overlayKind };
  });
  note(
    'pause is modal under touch',
    runningAdvance >= 10 && pausedAdvance.frames === 0 && pausedAdvance.kind === 'pause',
    `${runningAdvance} frames in 30 rAF ticks running, ${pausedAdvance.frames} paused`
  );
  await tapView(480, 187); // Resume
  await page
    .waitForFunction(
      () => window.__game.scene.getScene('arena').overlayKind === null,
      undefined,
      { polling: 'raf', timeout: 8000 }
    )
    .catch(() => {});
  note(
    'Resume works under touch',
    await page.evaluate(() => window.__game.scene.getScene('arena').overlayKind === null)
  );
  await shot('01-arena');

  const touchSeen = await page.evaluate(() => {
    // `Phaser.Game#input` IS the InputManager; the scene-level `input` is the plugin.
    const manager = window.__game.input;
    const pointers = manager.pointers ?? [];
    return {
      any: pointers.some((p) => p.wasTouch),
      types: pointers.map((p) => `${p.id}:${p.wasTouch ? 'touch' : 'mouse'}`).join(' '),
    };
  });
  note('the game received a TOUCH pointer', touchSeen.any, `pointers ${touchSeen.types}`);

  const start = await waitSettled();
  console.log(`       turn ${start.turnNumber}, active unit ${start.activeUnitId}, rail ${JSON.stringify(start.rail)}`);

  // The onboarding coach: it must be pointing at the pirate before anything has happened.
  note(
    'the coach points at the pirate on the first turn',
    start.coach === 'move',
    `coach step "${start.coach}"`
  );

  // ------------------------------------------------- tap a mate (the Tab equivalent)

  const mates = await unitsInView(start.team);
  const mate = mates.find((u) => u.id !== start.activeUnitId);
  if (!mate) throw new Error('the acting crew has only one living pirate; cannot test selection');
  console.log(`       mate ${mate.id} at view (${mate.view.x.toFixed(0)}, ${mate.view.y.toFixed(0)})`);
  await tapView(mate.view.x, mate.view.y);
  await page.waitForTimeout(250);
  const afterSelect = await readState();
  note(
    'tapping a mate selects him',
    afterSelect.activeUnitId === mate.id,
    `active ${start.activeUnitId} -> ${afterSelect.activeUnitId} (wanted ${mate.id})`
  );
  note(
    'selecting a mate spends nothing',
    afterSelect.turnNumber === start.turnNumber &&
      afterSelect.canMove === true &&
      afterSelect.canFire === true &&
      afterSelect.ammo.dynamite === start.ammo.dynamite,
    `turn ${afterSelect.turnNumber}, canMove ${afterSelect.canMove}, dynamite ${afterSelect.ammo.dynamite}`
  );

  // ------------------------------------------------------------- sling him, by touch

  /**
   * Back to a fresh turn first, so the sling is thrown by the crew's DEFAULT pirate.
   *
   * The mate the check above selects stands on the left high platform, which is 190px
   * wide with a drop on both sides — and the drag the game ends up holding is not
   * identical between browsers, because the camera keeps lerping towards the unit while
   * the finger is down and that moves the world point under it. Measured: 57.0px on Edge,
   * 67.6px on the CI Chromium, from the same dispatched gesture. From that platform the
   * two land very differently (107px against 8.7px), so asserting a travel distance there
   * was measuring the arena's geometry, not whether touch works. The default pirate is on
   * the 292px rock ledge, which is the same ground `verify-release.mjs` slings from.
   */
  await restart();
  const before = await waitSettled();
  const from = (await unitsInView(before.team)).find((u) => u.id === before.activeUnitId);
  // Drag back and down: a real slingshot pull. 66x24 in VIEW units is the same gesture
  // the mouse suite uses, and is comfortably beyond `INPUT.tapSlopPx`.
  const held = await dragView(from.view, { x: from.view.x - 66, y: from.view.y + 24 });
  console.log(
    `       at release the game held a ${held.dragLen.toFixed(1)}px drag (mode ${held.mode}), ` +
      `after ${held.moves} pointermove events, zoom ${held.zoom.toFixed(4)}`
  );
  note(
    'the touch drag reached the game as a real drag',
    held.dragging === true && held.dragLen > MARGINS.minDragLenPx,
    `dragLen ${held.dragLen.toFixed(1)}px (floor ${MARGINS.minDragLenPx}, dead zone 10), ` +
      `${held.moves} pointermove events for ${14} dispatched touchMoves`
  );
  await shot('02-touch-drag');
  const afterMove = await waitSettled();
  const moved = Math.hypot(
    afterMove.activeAt.x - from.world.x,
    afterMove.activeAt.y - from.world.y
  );
  note(
    'a touch drag slings the pirate',
    moved > MARGINS.minMovePx &&
      afterMove.hasMoved === true &&
      afterMove.canMove === false &&
      afterMove.turnNumber === before.turnNumber,
    `displaced ${moved.toFixed(1)}px (floor ${MARGINS.minMovePx}), hasMoved ${afterMove.hasMoved}, ` +
      `canMove ${afterMove.canMove}, phase ${afterMove.phase}, turn ${afterMove.turnNumber}, ` +
      `from a ${held.dragLen.toFixed(1)}px drag`
  );
  note(
    'the rail shows MOVE spent',
    afterMove.rail && afterMove.rail.move === 'spent',
    `rail ${JSON.stringify(afterMove.rail)}`
  );
  note(
    'the coach moves on to the attack step once the move has landed',
    afterMove.coach === 'attack',
    `coach step "${afterMove.coach}"`
  );

  // ------------------------------------------------------- arm, toggle off, cancel

  const barY = 540 - HUD_BAR_CENTRE_FROM_BOTTOM;
  const cherryX = await page.evaluate(() => {
    const scene = window.__game.scene.getScene('arena');
    return scene.weaponButtons.get('cherryBomb').container.x;
  });

  await tapView(cherryX, barY);
  await page.waitForTimeout(220);
  const armedState = await readState();
  note(
    'tapping a weapon arms it',
    armedState.armed === true && armedState.weapon === 'cherryBomb',
    `armed=${armedState.armed} weapon=${armedState.weapon}`
  );
  note(
    'the Cancel control appears when armed',
    armedState.cancelVisible === true,
    `cancel visible=${armedState.cancelVisible}`
  );
  await shot('03-armed');

  await tapView(cherryX, barY);
  await page.waitForTimeout(220);
  const toggled = await readState();
  note(
    'tapping the armed weapon disarms it',
    toggled.armed === false && toggled.weapon === 'cherryBomb',
    `armed=${toggled.armed} weapon=${toggled.weapon}`
  );
  note(
    'disarming spends no ammunition',
    toggled.canFire === true &&
      toggled.turnNumber === armedState.turnNumber &&
      toggled.ammo.dynamite === armedState.ammo.dynamite,
    `canFire=${toggled.canFire} dynamite=${toggled.ammo.dynamite}`
  );

  // The Cancel pill: arm again, then put it away with the on-screen control.
  await tapView(cherryX, barY);
  await page.waitForTimeout(220);
  const cancelPos = await page.evaluate(() => {
    const scene = window.__game.scene.getScene('arena');
    return { x: scene.cancelButton.container.x, y: scene.cancelButton.container.y };
  });
  await tapView(cancelPos.x, cancelPos.y);
  await page.waitForTimeout(220);
  const afterCancelTap = await readState();
  note(
    'the Cancel control disarms',
    afterCancelTap.armed === false && afterCancelTap.canFire === true,
    `armed=${afterCancelTap.armed} canFire=${afterCancelTap.canFire}`
  );

  // ------------------------------------------------------------- throw it, by touch

  await tapView(cherryX, barY);
  await page.waitForTimeout(220);
  const beforeThrow = await readState();
  const thrower = (await unitsInView(beforeThrow.team)).find(
    (u) => u.id === beforeThrow.activeUnitId
  );
  const side = thrower.view.x < 480 ? -1 : 1;
  await dragView(thrower.view, { x: thrower.view.x + side * 74, y: thrower.view.y + 34 });
  await waitFired(beforeThrow.turnNumber);
  await shot('04-thrown');
  const afterThrow = await readState();
  note(
    'a touch drag throws the weapon',
    afterThrow.hasFired === true || afterThrow.turnNumber > beforeThrow.turnNumber,
    `hasFired=${afterThrow.hasFired} turn ${beforeThrow.turnNumber} -> ${afterThrow.turnNumber}`
  );
  note(
    'a whole turn was played with touch only',
    afterMove.hasMoved === true &&
      (afterThrow.hasFired === true || afterThrow.turnNumber > beforeThrow.turnNumber),
    'moved and attacked without a mouse or a key'
  );

  // ------------------------------------------------ pointer cancellation, for real

  // Back to a clean turn 1 so the cancellation checks measure a full, unspent turn.
  await restart();
  const clean = await waitSettled();

  // ------------------------------- arming before moving warns, and does not block

  /**
   * "Attack now to skip your move."
   *
   * The requirement is a warning, not a gate: an experienced player fires first on
   * purpose and must not be asked to approve it every turn. So this checks BOTH halves —
   * that the caption changes, and that nothing has been taken away or put in the way.
   */
  await tapView(cherryX, barY);
  await page.waitForTimeout(250);
  const warned = await readState();
  note(
    'arming before moving warns that the move will be lost',
    warned.rail && warned.rail.caption === 'Attack now to skip your move.',
    `caption "${warned.rail ? warned.rail.caption : 'none'}"`
  );
  note(
    'that warning is non-modal and blocks nothing',
    warned.overlay === false && warned.canMove === true && warned.canFire === true,
    `overlay=${warned.overlay} canMove=${warned.canMove} canFire=${warned.canFire}`
  );
  await shot('06-skip-warning');
  await tapView(cherryX, barY); // put it away again
  await page.waitForTimeout(250);
  const unwarned = await readState();
  note(
    'the warning clears when the weapon is put away',
    unwarned.rail && unwarned.rail.caption.startsWith('Move if you want to'),
    `caption "${unwarned.rail ? unwarned.rail.caption : 'none'}"`
  );

  const cancelFrom = (await unitsInView(clean.team)).find((u) => u.id === clean.activeUnitId);

  const duringCancel = await dragView(
    cancelFrom.view,
    { x: cancelFrom.view.x - 70, y: cancelFrom.view.y + 26 },
    { end: 'touchCancel' }
  );
  await page.waitForTimeout(200);
  const afterTouchCancel = await readAim();
  const afterCancelState = await readState();
  console.log(
    `       drag live before cancel: ${duringCancel.dragging}, zoom ${duringCancel.zoom.toFixed(4)}`
  );
  note(
    'the drag was genuinely live before the cancel',
    duringCancel.dragging === true && duringCancel.zoom < MARGINS.aimingZoomBelow,
    `dragging=${duringCancel.dragging} zoom=${duringCancel.zoom.toFixed(4)} ` +
      `(needs < ${MARGINS.aimingZoomBelow}, margin ${(MARGINS.aimingZoomBelow - duringCancel.zoom).toFixed(4)})`
  );
  note(
    'touchcancel abandons the drag',
    afterTouchCancel.dragging === false,
    `dragging=${afterTouchCancel.dragging}`
  );
  note(
    'touchcancel spends nothing',
    afterCancelState.canMove === true &&
      afterCancelState.hasMoved === false &&
      afterCancelState.hasFired === false &&
      afterCancelState.turnNumber === clean.turnNumber &&
      afterCancelState.ammo.dynamite === clean.ammo.dynamite,
    `canMove=${afterCancelState.canMove} hasMoved=${afterCancelState.hasMoved} ` +
      `hasFired=${afterCancelState.hasFired} turn=${afterCancelState.turnNumber} ` +
      `dynamite=${afterCancelState.ammo.dynamite}`
  );

  await page.waitForTimeout(200);
  const restored = await waitForZoom((z) => z > MARGINS.restoredZoomAbove);
  // The threshold margin is tiny by construction — the poll stops the moment it crosses.
  // The number that means something is how much of the aim zoom was given back.
  const recovered =
    (restored.zoom - duringCancel.zoom) / (MARGINS.idleZoom - duringCancel.zoom);
  note(
    'the camera returns to idle zoom after a cancel',
    restored.zoom > MARGINS.restoredZoomAbove,
    `zoom ${duringCancel.zoom.toFixed(4)} -> ${restored.zoom.toFixed(4)} of ${MARGINS.idleZoom} ` +
      `(${(recovered * 100).toFixed(1)}% of the aim zoom given back; floor ${MARGINS.restoredZoomAbove})`
  );
  await shot('05-after-cancel');

  // ------------------------------------------------------------- losing focus

  /**
   * A REAL window `blur`, not a synthetic one.
   *
   * Playwright turns on Chromium's focus emulation by default, which pins every page to
   * "focused" so headless tests behave predictably — and which silently swallows exactly
   * the event this guard is about. Measured directly: with focus emulation on, bringing
   * another tab to the front delivers nothing at all (`[]`); with it off, the page
   * receives `window-blur`. The first version of this check passed a page that never lost
   * focus, and was therefore asserting nothing.
   */
  await restart();
  const blurState = await waitSettled();
  const blurFrom = (await unitsInView(blurState.team)).find(
    (u) => u.id === blurState.activeUnitId
  );
  await startMouseDrag(blurFrom.view, { x: blurFrom.view.x - 70, y: blurFrom.view.y + 26 });
  const beforeBlur = await readAim();

  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  const other = await context.newPage();
  await other.goto('about:blank');
  await other.bringToFront();
  await page.waitForTimeout(500);
  const afterBlur = await readAim();
  await other.close();
  await page.bringToFront();
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await page.waitForTimeout(200);
  // The button is still physically held. Letting go of a gesture the game has already
  // been told to forget must not quietly perform it after all.
  await page.mouse.up();
  await page.waitForTimeout(600);
  const stateAfterBlur = await readState();

  note(
    'the drag was genuinely live before focus was lost',
    beforeBlur.dragging === true,
    `dragging=${beforeBlur.dragging} zoom=${beforeBlur.zoom.toFixed(4)}`
  );
  note(
    'losing focus abandons the drag',
    beforeBlur.dragging === true && afterBlur.dragging === false,
    `dragging ${beforeBlur.dragging} -> ${afterBlur.dragging}`
  );
  note(
    'the release after a focus loss spends nothing',
    stateAfterBlur.hasMoved === false &&
      stateAfterBlur.canMove === true &&
      stateAfterBlur.turnNumber === blurState.turnNumber &&
      stateAfterBlur.ammo.dynamite === blurState.ammo.dynamite,
    `hasMoved=${stateAfterBlur.hasMoved} canMove=${stateAfterBlur.canMove} ` +
      `turn=${stateAfterBlur.turnNumber} dynamite=${stateAfterBlur.ammo.dynamite}`
  );

  // ----------------------------------------------------------- a hidden document

  /**
   * The tab going into the background mid-drag.
   *
   * `document.hidden` is read-only and this harness cannot make Chromium background a
   * page it is driving — the probe above showed `hidden` stays false even when focus is
   * genuinely lost. So `hidden` is overridden for the duration and a real
   * `visibilitychange` event is dispatched through the DOM. The listener under test is
   * reached the same way it would be on a phone; what is simulated is the browser's
   * decision to fire it, not the handler's behaviour.
   */
  await restart();
  const hideState = await waitSettled();
  const hideFrom = (await unitsInView(hideState.team)).find(
    (u) => u.id === hideState.activeUnitId
  );
  await startMouseDrag(hideFrom.view, { x: hideFrom.view.x - 70, y: hideFrom.view.y + 26 });
  const beforeHide = await readAim();
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForTimeout(300);
  const afterHide = await readAim();
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.mouse.up();
  await page.waitForTimeout(600);
  const stateAfterHide = await readState();
  note(
    'a hidden tab abandons the drag',
    beforeHide.dragging === true && afterHide.dragging === false,
    `dragging ${beforeHide.dragging} -> ${afterHide.dragging}`
  );
  note(
    'a hidden tab spends nothing',
    stateAfterHide.hasMoved === false && stateAfterHide.canMove === true,
    `hasMoved=${stateAfterHide.hasMoved} canMove=${stateAfterHide.canMove}`
  );

  // --------------------------------------------------------- released off-canvas

  await restart();
  const offState = await waitSettled();
  const offFrom = (await unitsInView(offState.team)).find((u) => u.id === offState.activeUnitId);
  const offStart = await toPage(offFrom.view.x, offFrom.view.y);
  const box = await page.locator('canvas').boundingBox();
  /**
   * Somewhere in the page that is definitely NOT the canvas.
   *
   * `Scale.FIT` letterboxes on one axis or the other — EXCEPT when the viewport is exactly
   * the stage's aspect ratio, which 640x360 is. There the canvas fills the window on both
   * axes and there is nowhere off it to release; the pointer cannot leave the viewport
   * either, because the browser clamps it. The previous version fell back to `x = 2`,
   * which is still ON the canvas, so it released a legal drag on the play field, the
   * pirate moved, and the check reported that releasing off-canvas had spent the move.
   *
   * When there is no room, that is recorded as such rather than measured wrongly. It is a
   * property of the viewport, not of the game: `pointerupoutside` is checked at the other
   * two viewports, where the letterbox gives the pointer somewhere to go.
   */
  const room = {
    below: box.y + box.height + 12 < viewport.height,
    left: box.x - 12 > 0,
    right: box.x + box.width + 12 < viewport.width,
    above: box.y - 12 > 0,
  };
  const offTarget = room.below
    ? { x: offStart.x, y: box.y + box.height + 12 }
    : room.left
      ? { x: box.x - 12, y: offStart.y }
      : room.right
        ? { x: box.x + box.width + 12, y: offStart.y }
        : room.above
          ? { x: offStart.x, y: box.y - 12 }
          : null;

  if (offTarget === null) {
    note(
      'releasing off-canvas is not reachable at this viewport',
      true,
      `canvas ${box.width.toFixed(0)}x${box.height.toFixed(0)} fills ` +
        `${viewport.width}x${viewport.height} exactly; no letterbox to release into. ` +
        'Covered at the other viewports.'
    );
  } else {
    await page.mouse.move(offStart.x, offStart.y);
    await page.mouse.down();
    await page.mouse.move(offTarget.x, offTarget.y, { steps: 12 });
    await page.waitForTimeout(400);
    const beforeOff = await readAim();
    await page.mouse.up();
    await page.waitForTimeout(700);
    const afterOff = await readAim();
    const stateAfterOff = await readState();
    note(
      'the drag was genuinely live before the off-canvas release',
      beforeOff.dragging === true,
      `dragging=${beforeOff.dragging}`
    );
    note(
      'releasing off-canvas abandons the drag',
      beforeOff.dragging === true && afterOff.dragging === false,
      `released at (${offTarget.x.toFixed(0)}, ${offTarget.y.toFixed(0)}) vs canvas ` +
        `(${box.x.toFixed(0)}, ${box.y.toFixed(0)}, ${box.width.toFixed(0)}x${box.height.toFixed(0)})`
    );
    note(
      'releasing off-canvas spends nothing',
      stateAfterOff.hasMoved === false && stateAfterOff.canMove === true,
      `hasMoved=${stateAfterOff.hasMoved} canMove=${stateAfterOff.canMove}`
    );
  }

  // --------------------------------------------- a wave released over the interface

  /**
   * Crates and the tidal wave now commit on RELEASE rather than on press. The press was
   * already gated on `overHud`; the release was not, and the button kit only swallows a
   * release a button actually CLAIMED. So a gesture that began on the play field and
   * finished over the 118px weapon bar reached the scene and committed — and for the wave
   * that is unconditional, because it ignores the pointer position entirely.
   *
   * Checked as a pair. The negative on its own would pass a build where the wave never
   * fires at all.
   */
  await restart();
  await waitSettled();
  const waveX = await page.evaluate(() => {
    const scene = window.__game.scene.getScene('arena');
    return scene.weaponButtons.get('tidalWave').container.x;
  });
  await tapView(waveX, barY);
  await page.waitForTimeout(250);
  const waveArmed = await readState();
  const waveFrom = (await unitsInView(waveArmed.team)).find(
    (u) => u.id === waveArmed.activeUnitId
  );
  note(
    'the tidal wave can be armed by touch',
    waveArmed.armed === true && waveArmed.weapon === 'tidalWave',
    `armed=${waveArmed.armed} weapon=${waveArmed.weapon} ammo=${waveArmed.ammo.tidalWave}`
  );

  // Drag off the pirate and let go over the weapon bar.
  await dragView(waveFrom.view, { x: waveFrom.view.x, y: 540 - HUD_BAR_CENTRE_FROM_BOTTOM });
  await page.waitForTimeout(700);
  const afterHudRelease = await readState();
  note(
    'a wave released over the interface does not fire',
    afterHudRelease.hasFired === false &&
      afterHudRelease.ammo.tidalWave === waveArmed.ammo.tidalWave,
    `hasFired=${afterHudRelease.hasFired} tidalWave ammo ` +
      `${waveArmed.ammo.tidalWave} -> ${afterHudRelease.ammo.tidalWave}`
  );

  // The positive control: the same armed wave, released on the play field, must fire.
  await tapView(waveFrom.view.x + 40, waveFrom.view.y - 60);
  await waitFired(waveArmed.turnNumber);
  const afterPlayfield = await readState();
  note(
    'that same wave fires when released on the play field',
    afterPlayfield.hasFired === true ||
      afterPlayfield.ammo.tidalWave < waveArmed.ammo.tidalWave,
    `hasFired=${afterPlayfield.hasFired} tidalWave ammo ` +
      `${waveArmed.ammo.tidalWave} -> ${afterPlayfield.ammo.tidalWave}`
  );
  await shot('07-wave');

  // ---------------------------------------------------------------- the mobile gate
  await runMobileGateChecks({
    page,
    viewport,
    note,
    toPage,
    tapView,
    readState,
    readAim,
    waitSettled,
    unitsInView,
    restart,
    send,
  });

  note('no console errors', errors.length === 0, `${errors.length} error(s)`);
  /**
   * DF-13 is fixed, so this must be zero. It used to be an allow-listed warning printed
   * for information; a message that is allowed is a message a real regression can hide
   * behind, and `src/platform/touchCancelGuard.ts` removes the need for the allowance.
   */
  note(
    'no non-cancelable touchcancel warning (DF-13)',
    benign.length === 0,
    `${benign.length} occurrence(s)`
  );

  // A run that quietly did half the work must not look like a clean one.
  const count = Object.keys(checks).length;
  note(
    'enough checks ran to mean anything',
    count >= MARGINS.minChecksPerViewport,
    `${count} checks (floor ${MARGINS.minChecksPerViewport})`
  );

  await context.close();
  return { viewport: viewport.name, checks, errors };
}

/**
 * THE MOBILE-READINESS GATE, in a real browser.
 *
 * Everything above this point belongs to Sessions 1 and 3: a whole turn played by touch,
 * and the four ways a browser interrupts a drag. Everything below is Session 7's gate —
 * FIT geometry, touch-target sizes, safe areas, multi-touch, rapid re-touch, the DF-12 dead
 * band, backgrounding, restart, and reduced motion. Separated only so the two are legible
 * apart; it runs inside the same page, at the same viewport.
 */
async function runMobileGateChecks(ctx) {
  const {
    page,
    viewport,
    note,
    toPage,
    tapView,
    readState,
    readAim,
    waitSettled,
    unitsInView,
    restart,
    send,
  } = ctx;

  const finger = (p, id) => ({ x: p.x, y: p.y, id, radiusX: 12, radiusY: 12, force: 1 });

  await restart();
  await waitSettled();

  // ---------------------------------------------------------------- FIT geometry
  //
  // The arithmetic every touch-target figure in this project rests on, measured rather than
  // assumed. `expected` is computed here from the viewport, `measured` is the canvas the
  // browser actually laid out, and `game` is what the running game believes. All three have
  // to agree, and the third is the one that would silently drift.
  const stage = await page.evaluate(() => ({
    w: window.__game.scale.width,
    h: window.__game.scale.height,
  }));
  const box = await page.locator('canvas').boundingBox();
  const expectedScale = Math.min(viewport.width / stage.w, viewport.height / stage.h);
  const measuredScale = box.width / stage.w;
  const gameScale = await page.evaluate(
    () => window.__game.scene.getScene('arena').diagnostics.fitScale
  );
  note(
    'the canvas is FIT-scaled to the arithmetic the touch rule uses',
    Math.abs(measuredScale - expectedScale) < 0.01,
    `expected ${expectedScale.toFixed(4)}, measured ${measuredScale.toFixed(4)}`
  );
  note(
    'the game measured the same scale the browser applied',
    Math.abs(gameScale - measuredScale) < 0.02,
    `game ${gameScale.toFixed(4)} vs browser ${measuredScale.toFixed(4)}`
  );
  note(
    'the canvas fits inside the viewport on both axes',
    box.width <= viewport.width + 1 && box.height <= viewport.height + 1,
    `canvas ${box.width.toFixed(1)}x${box.height.toFixed(1)} in ${viewport.width}x${viewport.height}`
  );

  // ---------------------------------------------------------------- touch targets
  //
  // Read off the LIVE Phaser hit areas, not off the layout module. Asking the layout module
  // how big the layout module believes its own rectangles are is an assertion between a
  // value and itself; this asks the interactive objects the browser will hit-test.
  const targets = await page.evaluate(() => {
    const scene = window.__game.scene.getScene('arena');
    const out = [];
    const measure = (id, container) => {
      if (!container || !container.input) return;
      const shape = container.input.hitArea;
      const w = shape.width ?? (shape.radius ?? 0) * 2;
      const h = shape.height ?? (shape.radius ?? 0) * 2;
      out.push({ id, w, h });
    };
    for (const [id, button] of scene.weaponButtons) measure(`weapon:${id}`, button.container);
    measure('endTurn', scene.endTurnButton.container);
    measure('cancel', scene.cancelButton.container);
    measure('sound', scene.soundButton.container);
    measure('menu', scene.menuButton.container);
    return out;
  });
  const worstCss = Math.min(...targets.map((t) => Math.min(t.w, t.h) * measuredScale));
  const undersized = targets
    .map((t) => ({ id: t.id, css: Math.min(t.w, t.h) * measuredScale }))
    .filter((t) => t.css < 43.5);
  note(
    'every HUD target is at least 44 CSS px',
    undersized.length === 0 && targets.length >= 9,
    `${targets.length} measured, worst ${worstCss.toFixed(1)}px` +
      (undersized.length
        ? `; under: ${undersized.map((u) => `${u.id} ${u.css.toFixed(1)}`).join(', ')}`
        : '')
  );

  // ---------------------------------------------------------------- safe area
  const safe = await page.evaluate(() => {
    const s = getComputedStyle(document.documentElement);
    const canvas = document.querySelector('canvas');
    return {
      vars: ['--safe-top', '--safe-right', '--safe-bottom', '--safe-left'].map((n) =>
        s.getPropertyValue(n).trim()
      ),
      meta: document.querySelector('meta[name="viewport"]')?.getAttribute('content') ?? '',
      touchAction: getComputedStyle(canvas).touchAction,
      insets: window.__game.scene.getScene('arena').diagnostics.safeInsets,
    };
  });
  note(
    'the safe-area custom properties resolve to lengths',
    safe.vars.every((v) => /px$/.test(v)),
    safe.vars.join(' ')
  );
  note(
    'the viewport meta opts into the safe area',
    safe.meta.includes('viewport-fit=cover'),
    safe.meta
  );
  note(
    'the canvas refuses browser scroll and zoom gestures',
    safe.touchAction === 'none',
    `touch-action: ${safe.touchAction}`
  );

  /**
   * A NON-ZERO safe area, injected on purpose.
   *
   * The three checks above are necessary and, on their own, close to worthless: an emulated
   * desktop browser context resolves every `env(safe-area-inset-*)` to `0px`, so a build
   * whose DOM reading was broken, or whose relayout never ran, would pass all three
   * happily. "Finite and non-negative" is satisfied by a function that always returns zero.
   *
   * So the custom properties are overridden with values chosen to survive the FIT letterbox
   * at every viewport this suite runs — 120 CSS px horizontally clears the 75.3 px bars at
   * 844x390, 80 px vertically clears the 42.5 px bars at 1200x760 — the relayout is
   * triggered, and BOTH the converted diagnostics and the actual control positions are
   * required to move. Then they are put back and required to move back.
   */
  const insetProbe = await page.evaluate(async () => {
    const scene = window.__game.scene.getScene('arena');
    const snapshot = () => ({
      insets: { ...scene.diagnostics.safeInsets },
      menuCx: scene.hudLayout.byId('menu').cx,
      weaponBarY: scene.hudLayout.weaponBarY,
      minimapX: scene.hudLayout.minimap.x,
      bannerY: scene.hudLayout.bannerY,
    });
    const set = (values) => {
      const root = document.documentElement;
      for (const [name, value] of Object.entries(values)) root.style.setProperty(name, value);
      scene.refreshSafeArea();
    };

    const before = snapshot();
    set({
      '--safe-top': '80px',
      '--safe-right': '120px',
      '--safe-bottom': '80px',
      '--safe-left': '120px',
    });
    const during = snapshot();

    const root = document.documentElement;
    for (const name of ['--safe-top', '--safe-right', '--safe-bottom', '--safe-left']) {
      root.style.removeProperty(name);
    }
    scene.refreshSafeArea();
    const after = snapshot();
    return { before, during, after };
  });

  const { before: insetBefore, during: insetDuring, after: insetAfter } = insetProbe;
  note(
    'a real inset is read from the DOM and converted to a positive logical value',
    ['top', 'right', 'bottom', 'left'].every((k) => insetDuring.insets[k] > 0),
    `t${insetDuring.insets.top.toFixed(1)} r${insetDuring.insets.right.toFixed(1)} ` +
      `b${insetDuring.insets.bottom.toFixed(1)} l${insetDuring.insets.left.toFixed(1)} logical px`
  );
  note(
    'the interface actually MOVES when the safe area appears',
    insetDuring.menuCx < insetBefore.menuCx - 1 &&
      insetDuring.weaponBarY < insetBefore.weaponBarY - 1 &&
      insetDuring.minimapX > insetBefore.minimapX + 1 &&
      insetDuring.bannerY > insetBefore.bannerY + 1,
    `menu cx ${insetBefore.menuCx.toFixed(1)}->${insetDuring.menuCx.toFixed(1)}, ` +
      `weapon bar y ${insetBefore.weaponBarY.toFixed(1)}->${insetDuring.weaponBarY.toFixed(1)}, ` +
      `minimap x ${insetBefore.minimapX.toFixed(1)}->${insetDuring.minimapX.toFixed(1)}, ` +
      `banner y ${insetBefore.bannerY.toFixed(1)}->${insetDuring.bannerY.toFixed(1)}`
  );
  note(
    'and moves back when it goes away',
    Math.abs(insetAfter.menuCx - insetBefore.menuCx) < 0.5 &&
      Math.abs(insetAfter.weaponBarY - insetBefore.weaponBarY) < 0.5 &&
      ['top', 'right', 'bottom', 'left'].every((k) => insetAfter.insets[k] === 0),
    `menu cx back to ${insetAfter.menuCx.toFixed(1)}, weapon bar y ${insetAfter.weaponBarY.toFixed(1)}`
  );

  // ---------------------------------------------------------------- storage (DF-10)
  //
  // The storage abstraction, checked against the case it exists for.
  //
  // NOTE, because the first version of this check asserted the wrong thing: Chromium DOES
  // give `file://` pages a working `localStorage`, shared across every local page on the
  // machine. So the probe in `src/platform/storage.ts` correctly reports `web` here, and a
  // check demanding `memory` from `file://` fails against a perfectly healthy build. The
  // probe asks whether storage WORKS rather than what the protocol is, and that is the
  // right question — other browsers, and other Chromium flags, throw on the same page.
  //
  // So the fallback is exercised directly: `localStorage` is made to throw before the page
  // loads, exactly as it does under those policies, and the game must still boot, still
  // reach a match, and still report settings that work in memory. That is the branch a
  // native wrapper's `file://`-origin webview may well take, and it is not reachable any
  // other way.
  const storageKind = await page.evaluate(
    () => window.__game.scene.getScene('arena').diagnostics.settingsStorage
  );
  note(
    'the storage abstraction resolves to a usable store',
    storageKind === 'web' || storageKind === 'memory',
    `settingsStorage=${storageKind} (Chromium allows localStorage on file://)`
  );

  const fallback = await checkBlockedStorage(ctx);
  note(
    'with localStorage blocked, the game still boots',
    fallback.booted,
    `scene=${fallback.scene}`
  );
  note(
    'with localStorage blocked, settings fall back to memory and still work',
    fallback.kind === 'memory' && fallback.reducedMotionRoundTrip === true,
    `kind=${fallback.kind} round-trip=${fallback.reducedMotionRoundTrip}`
  );

  // ---------------------------------------------------------------- multi-touch (DF-05)
  //
  // Two simultaneous touch points, dispatched for real over CDP. Finger 1 starts a drag;
  // finger 2 presses, slides across the screen, and lifts. The first drag must survive all
  // three, and finger 2 lifting must not fire the shot.
  await restart();
  const before = await waitSettled();
  const mate = (await unitsInView(before.team)).find((u) => u.id === before.activeUnitId);
  const from = await toPage(mate.view.x, mate.view.y);
  const away = await toPage(mate.view.x - 110, mate.view.y - 40);
  // Kept on the play field and clear of the HUD, so a rejected press is rejected by the
  // pointer gate rather than by `overHud`.
  const intruderA = await toPage(mate.view.x + 150, mate.view.y - 10);
  const intruderB = await toPage(mate.view.x + 240, mate.view.y - 10);

  await send('touchStart', [finger(from, 1)]);
  await page.waitForTimeout(60);
  await send('touchMove', [finger(away, 1)]);
  await page.waitForTimeout(180);
  const ownedDrag = await readAim();

  // Both points must be present in every event, or Chromium treats the missing one as
  // lifted and the sequence stops being multi-touch.
  await send('touchStart', [finger(away, 1), finger(intruderA, 2)]);
  await page.waitForTimeout(90);
  await send('touchMove', [finger(away, 1), finger(intruderB, 2)]);
  await page.waitForTimeout(140);
  const duringIntruder = await readAim();
  const pointers = await page.evaluate(() =>
    // `game.input` IS the InputManager; `scene.input` is the per-scene plugin that has a
    // `.manager`. Reaching for `.manager` on the game's own input is `undefined`.
    window.__game.input.pointers.map((p) => ({
      id: p.id,
      down: p.isDown,
      touch: p.wasTouch,
    }))
  );
  note(
    'the browser really delivered a SECOND touch pointer',
    pointers.filter((p) => p.touch && p.down).length >= 2,
    JSON.stringify(pointers)
  );

  // Finger 2 lifts; finger 1 is still down.
  //
  // WHICH POINTER CDP RELEASES on `touchEnd` is genuinely ambiguous from the protocol text:
  // `touchPoints` is documented as "active touch points on the touch device", which reads
  // as "the ones that remain", and the single-finger helper in this file passes `[]`, which
  // is consistent with either reading.
  //
  // MEASURED, not assumed: passing `[finger(away, 1)]` — meaning "point 1 is what is left"
  // — produced `pointerup ids: [1]`, ended the first finger's drag and committed the move.
  // So on `touchEnd` the array is the points BEING RELEASED. Getting this backwards is how
  // a multi-touch check ends up lifting the very finger it was written to protect, and
  // reporting the game as broken. The assertion below stays in so the reading is checked
  // rather than remembered.
  await page.evaluate(() => {
    const scene = window.__game.scene.getScene('arena');
    window.__ups = [];
    if (!window.__upsHooked) {
      window.__upsHooked = true;
      scene.input.on('pointerup', (p) => window.__ups.push(p.id));
    }
  });
  await send('touchEnd', [finger(intruderB, 2)]);
  await page.waitForTimeout(180);
  const liftedIds = await page.evaluate(() => window.__ups.slice());
  const afterIntruderLift = await readAim();
  const stateAfterLift = await readState();
  note(
    'the lift released the SECOND pointer, not the first',
    liftedIds.length > 0 && liftedIds.every((id) => id !== 1),
    `pointerup ids: [${liftedIds.join(', ')}]`
  );

  note(
    'the first finger had a genuinely live drag before the second arrived',
    ownedDrag.dragging === true && ownedDrag.dragLen > MARGINS.minDragLenPx,
    `dragging=${ownedDrag.dragging} dragLen=${ownedDrag.dragLen.toFixed(1)}px`
  );
  note(
    'a second finger does not steal the live drag',
    duringIntruder.dragging === true,
    `dragging=${duringIntruder.dragging}`
  );
  note(
    'a second finger does not drag the aim line',
    Math.abs(duringIntruder.dragLen - ownedDrag.dragLen) < 10,
    `dragLen ${ownedDrag.dragLen.toFixed(1)} -> ${duringIntruder.dragLen.toFixed(1)}px`
  );
  note(
    'a second finger lifting does not release the first drag',
    afterIntruderLift.dragging === true,
    `dragging=${afterIntruderLift.dragging}`
  );
  note(
    'a second finger spends nothing',
    stateAfterLift.hasMoved === false && stateAfterLift.turnNumber === before.turnNumber,
    `hasMoved=${stateAfterLift.hasMoved} turn ${before.turnNumber} -> ${stateAfterLift.turnNumber}`
  );

  // The positive control. Without it, a build that refused EVERY touch would pass all five
  // checks above.
  await send('touchEnd', [finger(away, 1)]);
  const settledAfterOwner = await waitSettled();
  note(
    'the owning finger still completes its move after the intrusion',
    settledAfterOwner.hasMoved === true,
    `hasMoved=${settledAfterOwner.hasMoved}`
  );

  // ---------------------------------------------------------------- rapid re-touch
  //
  // A double-tap is one finger twice, not two fingers. If ownership survived the first
  // release, the second tap would be silently refused and the game would feel dead.
  //
  // TWO checks, because the first version conflated two different things and CI caught it.
  //
  // It tapped alternating mates back to back and asserted each selection landed. Locally
  // that passed; on CI's slower runner it produced `0:1->2 1:2->2(wanted 1) 2:2->1
  // 3:1->1(wanted 2)` — every tap issued while the camera was still panning missed, and the
  // one after it landed because the camera had settled by then. Selecting a mate lerps the
  // camera towards him, so a screen coordinate read a moment earlier is stale, and the
  // check was measuring how fast the runner draws frames rather than whether the tap was
  // received. That is precisely the failure mode the contract forbids: *"wait for the
  // condition, not for the clock."*
  //
  // So the ALTERNATING check now waits for the camera to come to rest before reading each
  // coordinate. That costs it nothing as a guard: a stuck pointer gate stays stuck for
  // ever, so the interval between taps is irrelevant to catching it, while the alternating
  // target keeps the discriminator sharp — a refused tap leaves the WRONG unit active.
  //
  // The genuinely RAPID part moves to its own check, fired at a fixed coordinate so no
  // camera motion can invalidate it.
  await restart();
  const beforeRapid = await waitSettled();
  const crew = await unitsInView(beforeRapid.team);

  /**
   * Wait for the camera to stop moving.
   *
   * Polls `requestAnimationFrame` inside the page for five consecutive frames of stillness
   * and reports a timeout loudly rather than returning whatever it finds. The alternative —
   * a fixed sleep — is what produced the CI failure above.
   */
  const waitCameraStill = () =>
    page.evaluate(async () => {
      const cam = window.__game.scene.getScene('arena').cameras.main;
      const deadline = Date.now() + 8000;
      let last = { x: cam.scrollX, y: cam.scrollY, zoom: cam.zoom };
      let stable = 0;
      while (Date.now() < deadline) {
        await new Promise((r) => requestAnimationFrame(r));
        const now = { x: cam.scrollX, y: cam.scrollY, zoom: cam.zoom };
        const moved =
          Math.abs(now.x - last.x) + Math.abs(now.y - last.y) + Math.abs(now.zoom - last.zoom) * 100;
        last = now;
        if (moved < 0.05) {
          stable += 1;
          if (stable >= 5) return true;
        } else {
          stable = 0;
        }
      }
      return false;
    });

  if (crew.length < 2) {
    note(
      'alternating taps are all received',
      false,
      `needs at least two living crew, found ${crew.length} — check not runnable`
    );
    note('a rapid burst of taps spends nothing', false, 'skipped: no alternating pair');
  } else {
    const observed = [];
    let allLanded = true;
    let cameraSettled = true;
    for (let i = 0; i < 4; i++) {
      if (!(await waitCameraStill())) {
        cameraSettled = false;
        observed.push(`${i}:camera-never-settled`);
        allLanded = false;
        break;
      }
      // Whichever crewmate is NOT currently active. With a two-pirate crew that alternates
      // between the same two units; with a larger crew it still never targets the unit
      // already selected, which `selectUnit` would refuse for an unrelated reason.
      const state = await readState();
      const live = (await unitsInView(state.team)).filter((u) => u.id !== state.activeUnitId);
      if (live.length === 0) {
        allLanded = false;
        observed.push(`${i}:no-target`);
        break;
      }
      const wanted = live[0];
      const p = await toPage(wanted.view.x, wanted.view.y);
      await send('touchStart', [finger(p, 1)]);
      await page.waitForTimeout(30);
      await send('touchEnd', [finger(p, 1)]);
      await page.waitForTimeout(120);
      const after = await readState();
      const landed = after.activeUnitId === wanted.id;
      observed.push(
        `${i}:${state.activeUnitId}->${after.activeUnitId}${landed ? '' : `(wanted ${wanted.id})`}`
      );
      if (!landed) allLanded = false;
    }
    note(
      'alternating taps are all received',
      allLanded && cameraSettled,
      observed.join(' ') + (cameraSettled ? '' : ' [camera never settled]')
    );

    // The rapid burst: four taps in under half a second at ONE fixed coordinate, so no
    // camera motion can invalidate it. It cannot tell which tap landed — that is the
    // alternating check's job — but it can prove a burst neither spends anything nor leaves
    // the interface in an incoherent state, which is the other half of "rapid re-touch".
    await waitCameraStill();
    const burstState = await readState();
    const burstTarget = (await unitsInView(burstState.team)).find(
      (u) => u.id !== burstState.activeUnitId
    );
    const burstPoint = await toPage(burstTarget.view.x, burstTarget.view.y);
    for (let i = 0; i < 4; i++) {
      await send('touchStart', [finger(burstPoint, 1)]);
      await page.waitForTimeout(25);
      await send('touchEnd', [finger(burstPoint, 1)]);
      await page.waitForTimeout(35);
    }
    await page.waitForTimeout(250);
    const afterBurst = await readState();
    note(
      'a rapid burst of taps spends nothing',
      afterBurst.hasMoved === false &&
        afterBurst.hasFired === false &&
        afterBurst.turnNumber === beforeRapid.turnNumber &&
        afterBurst.armed === false,
      `hasMoved=${afterBurst.hasMoved} hasFired=${afterBurst.hasFired} armed=${afterBurst.armed} ` +
        `turn ${beforeRapid.turnNumber} -> ${afterBurst.turnNumber}`
    );
  }

  // ---------------------------------------------------------------- DF-12
  //
  // A press in the empty part of the old top dead band must now reach the play field.
  // Probed against the LIVE layout so it cannot drift: the gap between the minimap's right
  // edge and the action rail's left pill is the largest hole the two full-width bands used
  // to cover, and at the shipped geometry it is about 147 px wide.
  const bandProbe = await page.evaluate(() => {
    const layout = window.__game.scene.getScene('arena').hudLayout;
    const gapLeft = layout.minimap.x + layout.minimap.width;
    const gapRight = layout.byId('railMove').art.x;
    return { x: (gapLeft + gapRight) / 2, gap: gapRight - gapLeft, y: 24 };
  });
  const overHudThere = await page.evaluate(
    (p) => window.__game.scene.getScene('arena').overHud({ x: p.x, y: p.y }),
    { x: bandProbe.x, y: bandProbe.y }
  );
  note(
    'the empty part of the old top dead band is play field again (DF-12)',
    overHudThere === false && bandProbe.gap > 60,
    `probe x=${bandProbe.x.toFixed(0)} y=${bandProbe.y} gap=${bandProbe.gap.toFixed(0)}px ` +
      `overHud=${overHudThere}`
  );

  // ---------------------------------------------------------------- backgrounding
  //
  // The app going to the background, mid-drag.
  //
  // `document.hidden` is read-only and this harness cannot make Chromium background a page
  // it is driving — the hidden-tab check earlier in this file established that, and `hidden`
  // stays false even when focus is genuinely lost. So `hidden` and `visibilityState` are
  // overridden for the duration and a real `visibilitychange` is dispatched through the DOM,
  // exactly as that check does.
  //
  // What is SIMULATED is the browser's decision to fire the event. Everything asserted
  // afterwards — the pause, the dropped drag, the frozen simulation, the unspent turn — is
  // the game's own behaviour, reached the same way it would be reached on a phone.
  const setHidden = (hidden) =>
    page.evaluate((value) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => (value ? 'hidden' : 'visible'),
      });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);

  await restart();
  const beforeBg = await waitSettled();
  const bgMate = (await unitsInView(beforeBg.team)).find((u) => u.id === beforeBg.activeUnitId);
  const bgFrom = await toPage(bgMate.view.x, bgMate.view.y);
  const bgTo = await toPage(bgMate.view.x - 120, bgMate.view.y - 40);
  await send('touchStart', [finger(bgFrom, 1)]);
  await page.waitForTimeout(60);
  await send('touchMove', [finger(bgTo, 1)]);
  await page.waitForTimeout(200);
  const bgLiveDrag = await readAim();
  note(
    'the drag was genuinely live before the app was backgrounded',
    bgLiveDrag.dragging === true && bgLiveDrag.dragLen > MARGINS.minDragLenPx,
    `dragging=${bgLiveDrag.dragging} dragLen=${bgLiveDrag.dragLen.toFixed(1)}px`
  );

  await setHidden(true);
  const paused = await page.evaluate(async () => {
    const scene = window.__game.scene.getScene('arena');
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (scene.overlay !== null) return true;
      await new Promise((r) => setTimeout(r, 50));
    }
    return false;
  });
  const bgState = await page.evaluate(() => {
    const scene = window.__game.scene.getScene('arena');
    const snap = scene.sim.turn.snapshot();
    return {
      overlay: scene.overlay !== null,
      kind: scene.overlayKind,
      autoPaused: scene.diagnostics.autoPaused,
      dragging: scene.drag !== null,
      hasMoved: snap.hasMoved,
      hasFired: snap.hasFired,
      turnNumber: snap.turnNumber,
    };
  });
  note(
    'backgrounding the app pauses the match',
    paused && bgState.overlay && bgState.kind === 'pause',
    `overlay=${bgState.overlay} kind=${bgState.kind}`
  );
  note(
    'the pause is recorded as automatic, not as a player action',
    bgState.autoPaused === true,
    `autoPaused=${bgState.autoPaused}`
  );
  note('backgrounding abandons the live drag', bgState.dragging === false, `dragging=${bgState.dragging}`);
  note(
    'backgrounding spends nothing',
    bgState.hasMoved === false &&
      bgState.hasFired === false &&
      bgState.turnNumber === beforeBg.turnNumber,
    `hasMoved=${bgState.hasMoved} hasFired=${bgState.hasFired} ` +
      `turn ${beforeBg.turnNumber} -> ${bgState.turnNumber}`
  );

  // The simulation must be FROZEN while paused — not merely slow. Two separate assertions,
  // because the first version required only `resumed.advanced > frozenFrames`, and a
  // regression that keeps stepping slowly satisfies that; so does ordinary timing jitter if
  // the paused interval happens to be quieter than the running one. "Frozen" means zero.
  // The running control is a SEPARATE check, and it is necessary: zero frames is also what
  // a game that has stopped entirely looks like.
  const frozenFrames = await page.evaluate(async () => {
    const scene = window.__game.scene.getScene('arena');
    const start = scene.sim.frameCount;
    await new Promise((r) => setTimeout(r, 600));
    return scene.sim.frameCount - start;
  });
  note(
    'the simulation is completely frozen while paused',
    frozenFrames === 0,
    `${frozenFrames} frames advanced over 600ms while paused`
  );

  // The finger is still down. Lift it while hidden: that release must not commit either.
  await send('touchEnd', []);
  await page.waitForTimeout(150);

  await setHidden(false);
  await page.waitForTimeout(400);
  const afterForeground = await page.evaluate(() => {
    const scene = window.__game.scene.getScene('arena');
    const snap = scene.sim.turn.snapshot();
    return {
      overlay: scene.overlay !== null,
      hasMoved: snap.hasMoved,
      hasFired: snap.hasFired,
    };
  });
  note(
    'the match does NOT resume by itself on return',
    afterForeground.overlay === true,
    `overlay=${afterForeground.overlay}`
  );
  note(
    'the release that happened while hidden spent nothing',
    afterForeground.hasMoved === false && afterForeground.hasFired === false,
    `hasMoved=${afterForeground.hasMoved} hasFired=${afterForeground.hasFired}`
  );

  const resumed = await page.evaluate(async () => {
    const scene = window.__game.scene.getScene('arena');
    scene.closePause();
    const start = scene.sim.frameCount;
    await new Promise((r) => setTimeout(r, 600));
    return {
      overlay: scene.overlay !== null,
      advanced: scene.sim.frameCount - start,
      autoPaused: scene.diagnostics.autoPaused,
    };
  });
  note(
    'resuming clears the pause and restarts the simulation',
    resumed.overlay === false && resumed.advanced >= 10,
    `frozen ${frozenFrames} frames while paused, ${resumed.advanced} frames over 600ms after resume`
  );
  note(
    'the auto-pause flag is cleared on resume',
    resumed.autoPaused === false,
    `autoPaused=${resumed.autoPaused}`
  );

  // ---------------------------------------------------------------- scene restart
  //
  // A restart must leave nothing held. A pointer gate still owned by a finger whose release
  // was eaten during teardown would refuse every touch in the new match, and the game would
  // look frozen while running perfectly.
  await restart();
  const afterRestart = await waitSettled();
  const restartMate = (await unitsInView(afterRestart.team)).find(
    (u) => u.id !== afterRestart.activeUnitId
  );
  await tapView(restartMate.view.x, restartMate.view.y);
  await page.waitForTimeout(280);
  const restartTap = await readState();
  note(
    'touch still works after a scene restart',
    restartTap.activeUnitId === restartMate.id,
    `active ${afterRestart.activeUnitId} -> ${restartTap.activeUnitId} (wanted ${restartMate.id})`
  );
  note(
    'a restart leaves the turn unspent',
    restartTap.turnNumber === 1 && restartTap.hasMoved === false && restartTap.hasFired === false,
    `turn=${restartTap.turnNumber} hasMoved=${restartTap.hasMoved} hasFired=${restartTap.hasFired}`
  );

  // ---------------------------------------------------------------- reduced motion (DF-08)
  //
  // Checked as a PAIR. With the setting off, shake must actually happen — otherwise "no
  // shake" is indistinguishable from a build whose camera shake is broken entirely, and
  // this check would pass for the wrong reason.
  const motion = await page.evaluate(() => {
    const scene = window.__game.scene.getScene('arena');
    const cam = scene.cameras.main;
    const settings = window.__settings;
    if (!settings) return { available: false };
    const running = () => Boolean(cam.shakeEffect && cam.shakeEffect.isRunning);

    settings.update({ reducedMotion: false });
    scene.shakeCamera(300, 0.01);
    const withMotion = running();
    cam.shakeEffect.reset();

    settings.update({ reducedMotion: true });
    scene.shakeCamera(300, 0.01);
    const reduced = running();
    cam.shakeEffect.reset();

    settings.update({ reducedMotion: false });
    return { available: true, withMotion, reduced };
  });
  note(
    'camera shake can be turned off (DF-08)',
    motion.available === true && motion.withMotion === true && motion.reduced === false,
    `shake with motion=${motion.withMotion} reduced=${motion.reduced}`
  );
}

/**
 * Load the artifact again in a page where `localStorage` throws, and check the game copes.
 *
 * This is the `file://` policy that `src/platform/storage.ts` was written for and that
 * Chromium happens not to apply: reading the property itself raises `SecurityError`. It is
 * injected with `addInitScript` so it is in place before any of the bundle runs, which is
 * when the settings singleton is constructed.
 *
 * A separate page in a separate context, so the poisoned `localStorage` cannot leak into
 * the rest of the run.
 */
async function checkBlockedStorage(ctx) {
  const { page } = ctx;
  const context = await page.context().browser().newContext({
    viewport: page.viewportSize(),
    hasTouch: true,
  });
  const blocked = await context.newPage();
  await blocked.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('SecurityError: storage is disabled', 'SecurityError');
      },
    });
  });
  const result = { booted: false, scene: 'none', kind: 'unknown', reducedMotionRoundTrip: null };
  try {
    await blocked.goto(page.url());
    result.booted = await blocked
      .waitForFunction(() => Boolean(window.__game && window.__settings), null, { timeout: 20000 })
      .then(() => true)
      .catch(() => false);
    if (result.booted) {
      const probe = await blocked.evaluate(() => {
        const s = window.__settings;
        s.update({ reducedMotion: true });
        return {
          kind: s.storageKind,
          persistent: s.persistent,
          roundTrip: s.reducedMotion,
          scenes: window.__game.scene.getScenes(true).map((x) => x.scene.key).join(','),
        };
      });
      result.kind = probe.kind;
      result.reducedMotionRoundTrip = probe.roundTrip;
      result.scene = probe.scenes;
    }
  } finally {
    await context.close();
  }
  return result;
}
