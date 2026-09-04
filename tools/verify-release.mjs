/**
 * Release smoke test: opens `release/PirateGame.html` from `file://` in a real browser,
 * exactly as the player will, and plays a whole match.
 *
 * It is not a unit test in a headless simulation â€” the point is to prove the *artifact*
 * works: menu, audio gate, canvas, real mouse input, every weapon, and a win screen.
 *
 * To aim, it runs a small search over drags using the game's own predictor and picks the
 * one landing nearest an enemy. That is a preview of the Stage 4 AI's coarse grid, and it
 * is what makes this a real match rather than a scripted demo.
 *
 * Playwright is a devDependency and this runs in CI, because it is the only thing in the
 * project that exercises INPUT â€” hit areas, drag release, the turn rules as the player
 * actually drives them. `npm test` never renders anything, so those defects are invisible
 * to it. It prefers an installed Edge/Chrome channel and falls back to bundled Chromium.
 */
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs/promises';
import { requireCurrentArtifact } from './release-provenance.mjs';
import { describeViewport, isPhoneShaped, resolveViewport } from './viewport.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(repoRoot, 'release', 'PirateGame.html');
const shotDir = path.join(repoRoot, 'release', 'shots');
await fs.access(file);
await fs.mkdir(shotDir, { recursive: true });

// Fail closed before spending anything on a browser: if the artifact was not built from
// these sources, nothing observed below would mean what it appears to mean (DF-18).
await requireCurrentArtifact(repoRoot, file);

/** DF-14: was 1200x760 and nothing else. See tools/viewport.mjs. */
const VIEWPORT = resolveViewport();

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

const page = await browser.newPage({
  viewport: { width: VIEWPORT.width, height: VIEWPORT.height },
  hasTouch: isPhoneShaped(VIEWPORT),
});
console.log(`  viewport: ${describeViewport(VIEWPORT)}`);

const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
});

const url = pathToFileURL(file).href;
console.log(`opening ${url}`);

await page.goto(url);
await page.waitForTimeout(2200);

/**
 * Screenshots are namespaced by VIEWPORT.
 *
 * CI runs this verifier twice — once at the desktop size and once at phone landscape —
 * and the two runs used to write the same `release/shots/<name>.png` paths. The phone run
 * goes second, so it silently overwrote every desktop screenshot before the artifact
 * upload, and the desktop evidence the PR claimed to have was gone by the time anyone
 * looked. Both runs now keep their own frames.
 */
const shot = (name) =>
  page.screenshot({ path: path.join(shotDir, `${name}-${VIEWPORT.name}.png`) });

// --- boot -------------------------------------------------------------------------
const protocol = await page.evaluate(() => String(location.protocol));
const hasCanvas = await page.evaluate(() => !!document.querySelector('canvas'));
console.log(`  protocol: ${protocol}   canvas: ${hasCanvas}`);

/** Logical VIEW-space (960x540) -> page pixels, accounting for Phaser's FIT scaling. */
async function toPage(vx, vy) {
  const box = await page.locator('canvas').boundingBox();
  const size = await page.evaluate(() => {
    const g = window.__game;
    return { w: g.scale.width, h: g.scale.height };
  });
  return { x: box.x + (vx / size.w) * box.width, y: box.y + (vy / size.h) * box.height };
}

async function clickView(vx, vy) {
  const p = await toPage(vx, vy);
  await page.mouse.click(p.x, p.y);
}

/**
 * Find a button by its LABEL rather than by a coordinate, and click it.
 *
 * Every menu and overlay click in this file used to be a literal pair of numbers, which is
 * fine until a layout moves — and Session 7 moved every row in the menu and every row in
 * the pause overlay to get the touch targets above 44 CSS px. A stale coordinate lands on
 * empty canvas and the verifier reports that the game is broken, which is a false failure,
 * and this project treats those as exactly as dangerous as a false pass.
 *
 * The label lives two containers down: `makeButton` wraps its graphics and text in a
 * `content` container so hover and press motion can move them without dragging the hit area
 * around underneath the cursor.
 *
 * Throws if the label is not on screen. A click that silently hits nothing is the failure
 * mode this replaces.
 */
async function findLabel(scene, label) {
  const found = await page.evaluate(
    ([sceneKey, wanted]) => {
      const target = window.__game.scene.getScene(sceneKey);
      if (!target) return null;
      const hasLabel = (obj, text) => {
        if (!obj) return false;
        if (obj.text === text) return true;
        return Array.isArray(obj.list) && obj.list.some((child) => hasLabel(child, text));
      };
      const search = (list) => {
        for (const child of list) {
          if (child.type !== 'Container') continue;
          if (child.input && hasLabel(child, wanted)) {
            const matrix = child.getWorldTransformMatrix();
            return { x: matrix.tx, y: matrix.ty };
          }
          if (Array.isArray(child.list)) {
            const nested = search(child.list);
            if (nested) return nested;
          }
        }
        return null;
      };
      return search(target.children.list);
    },
    [scene, label]
  );
  if (!found) throw new Error(`no clickable button labelled "${label}" in scene "${scene}"`);
  return found;
}

async function clickLabel(scene, label) {
  const at = await findLabel(scene, label);
  await clickView(at.x, at.y);
  return at;
}

const sceneKey = () =>
  page.evaluate(() =>
    window.__game.scene.getScenes(true).map((s) => s.scene.key).join(',')
  );

/**
 * Wait for a CONDITION, never for the clock.
 *
 * Polls inside the page on requestAnimationFrame with a generous ceiling and throws
 * loudly on timeout, rather than sleeping and then reading whatever happens to be there.
 * Session 1 lost three checks to fixed sleeps that turned out to be measuring CI's frame
 * rate; the contract now forbids a browser check asserting a wall-clock duration.
 */
async function waitFor(label, fn, arg = undefined, timeoutMs = 8000) {
  try {
    await page.waitForFunction(fn, arg, { polling: 'raf', timeout: timeoutMs });
  } catch {
    const seen = await page.evaluate(fn, arg).catch((e) => `<evaluate failed: ${e.message}>`);
    throw new Error(
      `timed out after ${timeoutMs}ms waiting for ${label} (condition still ${JSON.stringify(seen)})`
    );
  }
}

/**
 * Let the engine process what it has just been handed, counted in FRAMES rather than
 * milliseconds. Phaser's InputPlugin queues newly interactive objects and splices them
 * into its hit-test list on its next update, so a button clicked in the same frame its
 * overlay was built is not hittable yet. This is not an assertion and nothing is measured
 * from it â€” it is the frame-based equivalent of letting the engine catch up.
 */
const settleFrames = (count = 3) =>
  page.evaluate(
    (n) =>
      new Promise((resolve) => {
        let left = n;
        const tick = () => (left-- <= 0 ? resolve() : requestAnimationFrame(tick));
        requestAnimationFrame(tick);
      }),
    count
  );

/** Wait for an overlay to be both open and hittable, then it is safe to click. */
async function overlayReady(kind) {
  await waitFor(
    `the ${kind} overlay to open`,
    (want) => {
      const scene = window.__game.scene.getScene('arena');
      return scene.overlayKind === want && Boolean(scene.overlay);
    },
    kind
  );
  await settleFrames();
}

console.log(`  scene after boot: ${await sceneKey()}`);
await shot('01-menu');

// --- instructions -----------------------------------------------------------------
await clickLabel('menu', 'How to play');
await page.waitForTimeout(700);
const onInstructions = (await sceneKey()).includes('instructions');
console.log(`  instructions screen reachable: ${onInstructions}`);
await shot('02-instructions');
await clickLabel('instructions', 'Back to the menu');
await page.waitForTimeout(600);

// --- sound controls ---------------------------------------------------------------
//
// The menu's volume pair moved to the pause screen's Settings panel in Session 7 — at
// 36x28 they were 29.3 CSS px on a 360-tall phone, two thirds of the touch rule, and
// keeping them cost a row the five real choices needed. What is left here is the mute
// icon, which is also the AudioContext unlock gesture.
const soundIcon = await page.evaluate(() => {
  const scene = window.__game.scene.getScene('menu');
  return { x: scene.soundButton.container.x, y: scene.soundButton.container.y };
});
await clickView(soundIcon.x, soundIcon.y); // mute
await page.waitForTimeout(200);
await clickView(soundIcon.x, soundIcon.y); // back on
await page.waitForTimeout(200);
const audioUnlocked = await page.evaluate(() => {
  const s = window.__game.scene.getScene('menu');
  return Boolean(s);
});

// --- play -------------------------------------------------------------------------
// HOT SEAT, explicitly. This smoke test scripts BOTH crews through the simulation API,
// so it has to be the mode where both crews are players; the menu now defaults to
// vs Computer, and letting the AI take blue's turns here would mean the test and the AI
// were fighting over the same turn. The computer is covered by tools/verify-ai.mjs.
await clickLabel('menu', 'Hot seat');
await page.waitForTimeout(300);
await shot('01b-menu-hotseat');
await clickLabel('menu', 'Play');
await page.waitForTimeout(1800);
const inArena = (await sceneKey()).includes('arena');
console.log(`  entered the arena: ${inArena}`);
if (!inArena) throw new Error('Play did not start the arena scene');
const hotSeat = await page.evaluate(
  () => window.__game.scene.getScene('arena').setup.mode === 'hotseat'
);
console.log(`  hot seat selected: ${hotSeat}`);
if (!hotSeat) throw new Error('the Hot seat button did not select hot seat');
await shot('03-arena');

const readState = () =>
  page.evaluate(() => {
    const scene = window.__game.scene.getScene('arena');
    if (!scene || !scene.sim) return null;
    const sim = scene.sim;
    return {
      frame: sim.frameCount,
      phase: sim.turn.phase,
      team: sim.turn.team,
      turnNumber: sim.turn.turnNumber,
      canMove: sim.turn.canMove(),
      canFire: sim.turn.canFire(),
      units: sim.units().length,
      settled: sim.isWorldSettled(),
      teamHp: [sim.teamHp(0), sim.teamHp(1)],
      winner: sim.turn.winner,
      draw: sim.turn.isDraw,
    };
  });

const before = await readState();
console.log('  state after boot:', JSON.stringify(before));
if (!before) throw new Error('the scene did not expose its simulation (window.__game missing?)');

// --- pause is modal and freezes gameplay -------------------------------------------
// Control, then treatment, both counted in rAF ticks INSIDE the page. The first version
// slept 350ms and asserted the frame counter had not moved â€” but on a loaded CI box "no
// frames advanced" is also what a perfectly healthy running game looks like, so it could
// pass while proving nothing. Measuring the running rate first gives the check a margin.
const advanceWhileRunning = await page.evaluate(async () => {
  const scene = window.__game.scene.getScene('arena');
  const start = scene.sim.frameCount;
  for (let i = 0; i < 30; i++) await new Promise((r) => requestAnimationFrame(r));
  return scene.sim.frameCount - start;
});
await page.keyboard.press('Escape');
await overlayReady('pause');
const paused = await page.evaluate(async () => {
  const scene = window.__game.scene.getScene('arena');
  const startFrame = scene.sim.frameCount;
  const startTurn = scene.sim.turn.turnNumber;
  for (let i = 0; i < 30; i++) await new Promise((r) => requestAnimationFrame(r));
  return {
    frames: scene.sim.frameCount - startFrame,
    turnMoved: scene.sim.turn.turnNumber !== startTurn,
    kind: scene.overlayKind,
  };
});
console.log(
  `  pause freeze: over 30 rAF ticks the sim advanced ${advanceWhileRunning} frames while running and ${paused.frames} while paused`
);
const pauseFreezesGameplay =
  advanceWhileRunning >= 10 && paused.frames === 0 && !paused.turnMoved && paused.kind === 'pause';

// "Restart match" from a live match must ASK, not act. The discriminator is that the
// match is still the same match afterwards, not merely that a dialog appeared.
const beforeRestartClick = await page.evaluate(() => {
  const scene = window.__game.scene.getScene('arena');
  return { turnNumber: scene.sim.turn.turnNumber, frame: scene.sim.frameCount };
});
await clickLabel('arena', 'Restart match');
await overlayReady('confirmRestart');
const restartGuarded = await page.evaluate((before) => {
  const scene = window.__game.scene.getScene('arena');
  return (
    scene.overlayKind === 'confirmRestart' &&
    scene.sim.turn.turnNumber === before.turnNumber &&
    scene.sim.frameCount === before.frame
  );
}, beforeRestartClick);
await clickLabel('arena', 'No, go back');
await overlayReady('pause');
await page.keyboard.press('Escape');
await waitFor(
  'the pause overlay to close',
  () => window.__game.scene.getScene('arena').overlayKind === null
);
const resumed = await page.evaluate(
  () => window.__game.scene.getScene('arena').overlayKind === null
);

/**
 * "Is the simulation stepping?" â€” proved by watching the frame counter ADVANCE, rather
 * than by asserting a frame count after a fixed wall-clock sleep. The old form assumed the
 * machine got through 60 frames during the boot delay, which is a statement about the
 * runner's speed, not about the game: CI reached 41 and failed a build that was fine.
 */
const stepping = await (async () => {
  const first = (await readState()).frame;
  for (let i = 0; i < 60; i++) {
    await page.waitForTimeout(200);
    const now = (await readState()).frame;
    if (now > first + 30) return { first, now };
  }
  return null;
})();
if (!stepping) throw new Error('the simulation is not stepping (frame count never advanced)');
console.log(`  simulation is stepping: frame ${stepping.first} -> ${stepping.now}`);
if (before.units !== 4) throw new Error(`expected 4 units, got ${before.units}`);

// --- do the buttons do what they are pointing at? ---------------------------------
/**
 * REGRESSION â€” the weapon bar's hit areas were displaced half a button to the LEFT.
 *
 * Playtesting produced "the buttons are hard to click" and an earlier investigation
 * concluded the hit areas were geometrically correct. They were not. Phaser hands a
 * hit-test callback a point in the object's *origin-adjusted* local space, and a Container
 * that has had `setSize()` called on it has a display origin of half its size â€” so its
 * local coordinates run 0..width, not -width/2..+width/2. The kit passed a centred
 * rectangle, and every button answered for a region half a button to its left.
 *
 * Measured before the fix by sweeping the pointer across the bar and asking Phaser what was
 * under it: Cherry Bomb drawn at x=284 was clickable over 180..276, Dynamite at 382 over
 * 278..374, and so on â€” all displaced by -56px. Clicking the visual centre of any button
 * armed its right-hand neighbour.
 *
 * THE CENTRE ALONE IS NOT ENOUGH, and the first version of this check made exactly that
 * mistake. `makeButton` uses the same padded dimensions for `setSize` and for the hit
 * rectangle, so under the reverted centred convention the hit region is
 * `[cx - (w+2p), cx]` â€” and `Phaser.Geom.Rectangle.Contains` is INCLUSIVE on all four
 * edges, so the button's exact centre lands on the right edge and still counts as a hit.
 * Verified numerically against the shipped geometry (90x58, pad 8): the centred rect
 * contains the centre at offset 0.00 and only misses at +0.01. Whether the check caught a
 * 56px displacement came down to how the synthetic pointer rounded a fraction of a device
 * pixel â€” the same "green assertion that cannot fail" this project keeps producing.
 *
 * So each button is clicked at its centre AND a quarter of its hit width either side, and
 * all three must arm the same weapon. Under the centred convention the right-hand sample
 * is a clear ~26px outside the button, so the check fails by a real distance.
 *
 * SESSION 1 NOTE. Tapping an already-armed weapon now puts it away again â€” the on-screen
 * equivalent of the Space hotkey, which was the only way back to moving and therefore a
 * dead end on a touchscreen. That made three consecutive clicks on the same button read
 * arm / DISARM / arm, and this check reported the middle one as a miss. The fix is to
 * clear the presentation-level `armed` flag between samples so every click is an arming
 * click; the discriminator is untouched â€” the question is still "which button answers a
 * real mouse click at x", and a 56px displacement still answers with the neighbour.
 */
const buttonGeometry = await page.evaluate(() => {
  const arena = window.__game.scene.getScene('arena');
  const out = [];
  for (const [id, btn] of arena.weaponButtons.entries()) {
    out.push({
      id,
      x: btn.container.x,
      y: btn.container.y,
      // The padded hit width. A quarter of it is comfortably inside this button's own
      // half-width and comfortably short of the next button's, for any sane bar spacing.
      offset: Math.round(btn.container.width / 4),
    });
  }
  return out;
});

const clickAccuracy = [];
for (const b of buttonGeometry) {
  const samples = [];
  for (const [label, dx] of [
    ['centre', 0],
    ['right', b.offset],
    ['left', -b.offset],
  ]) {
    // Start every sample disarmed, so the click under test is unambiguously an ARM and
    // never a toggle-off of the weapon the previous sample armed.
    await page.evaluate(() => {
      window.__game.scene.getScene('arena').armed = false;
    });
    await clickView(b.x + dx, b.y);
    await page.waitForTimeout(140);
    const armed = await page.evaluate(() => {
      const a = window.__game.scene.getScene('arena');
      return { weapon: a.weapon, armed: a.armed };
    });
    samples.push({
      label,
      dx,
      got: armed.weapon,
      armedFlag: armed.armed,
      ok: armed.armed && armed.weapon === b.id,
    });
  }
  clickAccuracy.push({ ...b, samples, ok: samples.every((s) => s.ok) });
}
const buttonsHitWhatTheyShow = clickAccuracy.every((c) => c.ok);
for (const c of clickAccuracy) {
  const detail = c.samples.map((s) => `${s.label}${s.ok ? '' : `->${s.got}`}`).join(' ');
  console.log(
    `  button ${c.id.padEnd(11)} at x=${String(c.x).padStart(3)} +-${c.offset}  ${detail}` +
      (c.ok ? '' : '   MISMATCH')
  );
}
// Leave the bar in a clean state for the rest of the run.
await page.keyboard.press('Escape');
await page.waitForTimeout(200);

// --- does a drag released over the HUD still reach the scene? ---------------------
/**
 * REGRESSION â€” a slingshot drag released over a HUD button was swallowed.
 *
 * Both button kinds called `event.stopPropagation()` unconditionally in `pointerup`.
 * Phaser re-runs the hit test for the UP event, so a pointer merely *released over* a
 * button â€” one that never received the press â€” still got `GAMEOBJECT_POINTER_UP`, and
 * cancelling there stopped `processUpEvents` before it emitted the scene-level
 * `POINTER_UP`. That is the only place `ArenaScene` clears `this.drag`, so the aim line
 * stayed live and the camera stayed at aim zoom with no mouse button held, until the next
 * play-field press or Escape.
 *
 * It is a common gesture, not a corner case: aiming up-and-right means dragging DOWN,
 * straight into the 118px weapon bar.
 */
const dragOverHud = await (async () => {
  const u = await page.evaluate(() => {
    const a = window.__game.scene.getScene('arena');
    const v = a.cameras.main.worldView;
    const unit = a.sim.activeUnit;
    return {
      x: ((unit.body.position.x - v.x) / v.width) * a.scale.width,
      y: ((unit.body.position.y - v.y) / v.height) * a.scale.height,
    };
  });
  const from = await toPage(u.x, u.y);
  const over = await toPage(buttonGeometry[1].x, buttonGeometry[1].y);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(over.x, over.y, { steps: 20 });
  await page.waitForTimeout(220);
  await page.mouse.up();
  await page.waitForTimeout(700);
  return page.evaluate(() => {
    const a = window.__game.scene.getScene('arena');
    return { stranded: Boolean(a.drag && a.drag.active) };
  });
})();
const releaseOverHudReachesScene = dragOverHud.stranded === false;
console.log(`  drag released over a HUD button leaves it stranded: ${dragOverHud.stranded}`);
await page.waitForTimeout(2600);

// That probe was a real drag, so it spent this turn's move. Reset to a clean turn 1 so
// everything below measures what it thinks it is measuring.
await page.evaluate(() => window.__game.scene.getScene('arena').scene.restart());
await page.waitForTimeout(2600);
const baseline = await readState();
console.log('  reset after the HUD-release probe:', JSON.stringify(baseline));

// --- a real slingshot drag, with a real mouse ------------------------------------
const unitScreen = await page.evaluate(() => {
  const scene = window.__game.scene.getScene('arena');
  const cam = scene.cameras.main;
  const u = scene.sim.activeUnit;
  return {
    x: (u.body.position.x - cam.scrollX) * cam.zoom,
    y: (u.body.position.y - cam.scrollY) * cam.zoom,
    w: cam.width,
    h: cam.height,
  };
});
const box = await page.locator('canvas').boundingBox();
const sx = box.x + (unitScreen.x / unitScreen.w) * box.width;
const sy = box.y + (unitScreen.y / unitScreen.h) * box.height;
const pxPerWorld = box.width / unitScreen.w;

await page.mouse.move(sx, sy);
await page.mouse.down();
await page.mouse.move(sx - 66 * pxPerWorld, sy + 24 * pxPerWorld, { steps: 12 });
await page.waitForTimeout(250);
await shot('04-aiming');
await page.mouse.up();
await page.waitForTimeout(2600);

const afterDrag = await readState();
console.log('  after a real drag+release:', JSON.stringify(afterDrag));
const movedByMouse = afterDrag.turnNumber === baseline.turnNumber && !afterDrag.canMove;

// The no-move-after-firing rule, driven through the real API.
const ruleHeld = await page.evaluate(async () => {
  const sim = window.__game.scene.getScene('arena').sim;
  sim.performThrow({ x: -150, y: 30 }, 'cherryBomb');
  return sim.turn.canMove();
});
await page.waitForTimeout(400);
await shot('05-cherry-bomb');
await page.waitForTimeout(3200);

// --- play the match out, using every weapon ---------------------------------------
/**
 * One turn, played like a person would: close the distance first, then shoot.
 *
 * Both halves search the game's own predictor over a coarse grid of drags â€” a preview of
 * the Stage 4 AI â€” so this is a genuine match rather than a scripted demo. It prefers a
 * weapon it has not demonstrated yet, which is how the smoke test guarantees every one of
 * the five is actually fired.
 */
const playTurn = (used) =>
  page.evaluate(async (usedList) => {
    const scene = window.__game.scene.getScene('arena');
    const sim = scene.sim;
    if (sim.turn.phase === 'gameOver') return { done: true };
    let unit = sim.activeUnit;
    if (!unit) return { skipped: 'no active unit' };

    const settle = async (phase) => {
      const deadline = Date.now() + 20000;
      while (sim.turn.phase === phase && Date.now() < deadline) {
        await new Promise((r) => requestAnimationFrame(r));
      }
    };
    const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

    const foes = sim.units().filter((u) => u.team !== unit.team);
    if (foes.length === 0) return { skipped: 'no foes' };
    const nearest = foes.reduce((a, b) =>
      gap(b.body.position, unit.body.position) < gap(a.body.position, unit.body.position) ? b : a
    );
    const target = { x: nearest.body.position.x, y: nearest.body.position.y };

    // ---- 1. Move, if it meaningfully closes the distance and does not end in the sea.
    let moved = null;
    if (sim.turn.canMove()) {
      const side = target.x > unit.body.position.x ? -1 : 1;
      const startGap = gap(unit.body.position, target);
      let best = null;
      for (let deg = 8; deg <= 78; deg += 3) {
        for (let len = 40; len <= 165; len += 5) {
          const rad = (deg * Math.PI) / 180;
          const drag = { x: side * Math.cos(rad) * len, y: Math.sin(rad) * len };
          const p = sim.previewSling('move', drag);
          if (!p || p.trajectory.impactKind !== 'terrain' || !p.trajectory.impact) continue;
          const d = gap(p.trajectory.impact, target);
          if (!best || d < best.d) best = { d, drag };
        }
      }
      if (best && best.d < startGap - 30) {
        sim.performMove(best.drag);
        moved = Math.round(startGap - best.d);
        await settle('resolvingMove');
        // The greedy "get as close as possible" move sometimes flings him into the sea
        // between the islands â€” he lands on terrain as predicted, then slides off. That
        // is a real (if daft) play, not a bug; report it as what it is.
        if (!sim.activeUnit) return { moved, skipped: 'drowned during his own move' };
        unit = sim.activeUnit;
      }
    }

    // ---- 2. Fire. Prefer something not yet demonstrated.
    const order = ['dynamite', 'boulder', 'crates', 'tidalWave', 'cherryBomb'];
    const wanted = order.find((w) => !usedList.includes(w) && sim.canUseWeapon(w));
    const weapon = wanted ?? 'cherryBomb';
    if (!sim.canUseWeapon(weapon)) return { moved, skipped: 'nothing usable' };

    if (weapon === 'crates') {
      let placed = 0;
      for (let n = 0; n < 3; n++) {
        let done = false;
        for (const dx of [50, -50, 74, -74, 96, -96, 120, -120]) {
          for (const dy of [-4, -40, -76]) {
            const at = { x: unit.body.position.x + dx, y: unit.body.position.y + dy };
            if (!sim.placementAt(at).ok) continue;
            sim.placeCrate(at);
            placed++;
            done = true;
            break;
          }
          if (done) break;
        }
        if (!done) break;
        // Let it land so the next placement sees the world it just created.
        await settle('resolvingAction');
      }
      return { moved, weapon, placed };
    }

    if (weapon === 'tidalWave') {
      sim.performTidalWave();
      return { moved, weapon };
    }

    const side = target.x > unit.body.position.x ? -1 : 1;
    let best = null;
    let fallback = null;
    for (let deg = 4; deg <= 80; deg += 2) {
      for (let len = 24; len <= 165; len += 3) {
        const rad = (deg * Math.PI) / 180;
        const drag = { x: side * Math.cos(rad) * len, y: Math.sin(rad) * len };
        const p = sim.previewSling('throw', drag, weapon);
        // A blocked direction is one the game will refuse, and the preview says so. This
        // is the contract the Stage 4 AI will rely on: never score a shot you cannot take.
        if (!p || p.blocked) continue;
        if (!fallback) fallback = drag;
        if (!p.trajectory.impact || p.trajectory.impactKind === 'water') continue;
        const d = gap(p.trajectory.impact, target);
        if (!best || d < best.d) best = { d, drag };
      }
    }
    // Even a shot into the sea is a legal turn, and taking it keeps the match moving.
    const drag = best ? best.drag : fallback;
    if (!drag) return { moved, skipped: 'every direction blocked' };
    sim.performThrow(drag, weapon);
    return { moved, weapon, aimError: best ? Number(best.d.toFixed(1)) : null };
  }, used);

const waitForControl = () =>
  page.evaluate(async () => {
    const sim = window.__game.scene.getScene('arena').sim;
    const deadline = Date.now() + 30000;
    while (
      Date.now() < deadline &&
      sim.turn.phase !== 'gameOver' &&
      sim.turn.phase !== 'awaitMove' &&
      sim.turn.phase !== 'awaitAction'
    ) {
      await new Promise((r) => requestAnimationFrame(r));
    }
    return sim.turn.phase;
  });

const allWeapons = ['cherryBomb', 'dynamite', 'boulder', 'crates', 'tidalWave'];
const usedWeapons = ['cherryBomb'];
let turns = 0;
let matches = 1;
let state = await readState();

/**
 * Play until somebody wins. If the match ends before every weapon has been demonstrated â€”
 * and it does, because a well-placed dynamite in the middle of the map drowns three
 * pirates at once â€” take the rematch and carry on. Each round is still a real match at a
 * real `file://` URL; the last one is the one whose victory screen is checked.
 */
while (turns < 60) {
  if (state.phase === 'gameOver') {
    const missingNow = allWeapons.filter((w) => !usedWeapons.includes(w));
    if (missingNow.length === 0) break;
    console.log(`  match ${matches} over (winner ${state.winner}); rematch to demonstrate ${missingNow.join(', ')}`);
    await page.waitForTimeout(700);
    await page.keyboard.press('r');
    await page.waitForTimeout(1800);
    matches++;
    state = await readState();
    continue;
  }

  const turnBefore = state.turnNumber;
  const result = await playTurn(usedWeapons);
  if (result.done) {
    state = await readState();
    continue;
  }
  const movedNote = result.moved ? `moved ${result.moved}px closer, ` : '';
  if (result.weapon) {
    if (!usedWeapons.includes(result.weapon)) usedWeapons.push(result.weapon);
    const detail =
      result.aimError !== null && result.aimError !== undefined
        ? `aim error ${result.aimError}px`
        : result.placed !== undefined
          ? `${result.placed} placed`
          : 'into the sea';
    console.log(
      `  m${matches} turn ${state.turnNumber} team ${state.team}: ${movedNote}${result.weapon} ${detail}`
    );
    if (result.weapon === 'tidalWave') {
      await page.waitForTimeout(900);
      await shot('06-tidal-wave');
    }
    if (result.weapon === 'boulder') {
      await page.waitForTimeout(1100);
      await shot('07-boulder');
    }
    if (result.weapon === 'dynamite') {
      await page.waitForTimeout(1400);
      await shot('08-dynamite');
    }
    if (result.weapon === 'crates') await shot('09-crates');
  } else {
    console.log(`  m${matches} turn ${state.turnNumber} team ${state.team}: ${movedNote}${result.skipped}`);
  }

  await waitForControl();
  state = await readState();
  // Only forfeit if this team still holds the turn â€” firing usually ends it already, and
  // ending early after handover would silently skip the OTHER team's whole turn.
  if (state.phase !== 'gameOver' && state.turnNumber === turnBefore) {
    await page.evaluate(() => window.__game.scene.getScene('arena').sim.endTurnEarly());
    await waitForControl();
    state = await readState();
  }
  turns++;
}

console.log(`  played ${matches} match(es) over ${turns} turns; final: ${JSON.stringify(state)}`);
console.log(`  weapons fired: ${usedWeapons.join(', ')}`);

// If both crews are still standing after the cap, settle it the way the sea would.
if (state.phase !== 'gameOver') {
  console.log('  no winner within the turn cap â€” sinking the losing crew to reach the win screen');
  await page.evaluate(async () => {
    const scene = window.__game.scene.getScene('arena');
    const sim = scene.sim;
    const M = sim.M;
    const doomed = sim.teamHp(0).current <= sim.teamHp(1).current ? 0 : 1;
    for (const u of sim.units(doomed)) {
      M.Body.setPosition(u.body, { x: u.body.position.x, y: sim.bounds.waterLine + 20 });
    }
    const deadline = Date.now() + 12000;
    while (sim.turn.phase !== 'gameOver' && Date.now() < deadline) {
      await new Promise((r) => requestAnimationFrame(r));
    }
  });
  state = await readState();
}

await waitFor(
  'the game-over overlay to appear',
  () => {
    const scene = window.__game.scene.getScene('arena');
    return scene.sim.turn.phase === 'gameOver' && scene.overlayKind === 'gameOver';
  },
  undefined,
  12000
);
await shot('10-victory');
const reachedWinScreen = await page.evaluate(() => {
  const scene = window.__game.scene.getScene('arena');
  return Boolean(scene.overlay) && scene.sim.turn.phase === 'gameOver';
});
console.log(`  win screen shown: ${reachedWinScreen} (winner ${state.winner}, draw ${state.draw})`);

// The post-match summary, read off the overlay the player is actually looking at.
// The previous form asked only whether SOME overlay existed, so deleting the entire
// summary â€” or rendering figures that disagreed with the tracker â€” left it green.
const summaryOnScreen = await page.evaluate(() => {
  const scene = window.__game.scene.getScene('arena');
  const texts = (scene.overlay?.list ?? [])
    .filter((o) => typeof o.text === 'string' && o.text.length > 0)
    .map((o) => o.text);
  return { snap: scene.summary.snapshot(), texts };
});
const snap = summaryOnScreen.snap;
const factsLine = summaryOnScreen.texts.find((t) => t.includes('Turns '));
const momentLine = summaryOnScreen.texts.find((t) => t.startsWith('Moment of the match:'));
const expectedFacts = [
  `Turns ${snap.turnsPlayed}`,
  `Biggest hit ${snap.biggestHit ? `${snap.biggestHit.amount.toFixed(1)} damage` : 'no damage'}`,
  `Drowned ${snap.piratesDrowned}`,
  `Barrel chain ${snap.longestBarrelChain}`,
  `Friendly fire ${snap.friendlyFireIncidents}`,
];
const missingFacts = factsLine ? expectedFacts.filter((f) => !factsLine.includes(f)) : expectedFacts;
console.log(
  `  summary on screen: turnsPlayed=${snap.turnsPlayed} facts=${JSON.stringify(factsLine ?? null)} moment=${JSON.stringify(momentLine ?? null)}${
    missingFacts.length ? ` MISSING ${JSON.stringify(missingFacts)}` : ''
  }`
);
// turnsPlayed > 0 is the population floor: a summary of a match that never happened
// would otherwise satisfy every equality above with zeroes on both sides.
const summaryAgreesWithHistory =
  snap.turnsPlayed > 0 &&
  Boolean(factsLine) &&
  missingFacts.length === 0 &&
  momentLine === `Moment of the match: ${snap.moment.label}`;

// --- rematch, straight off the victory screen -------------------------------------
const beforeRematchSetup = await page.evaluate(() => {
  const scene = window.__game.scene.getScene('arena');
  return { ...scene.setup, deadTimes: [...scene.diagnostics.turnDeadTimeMs] };
});
const sortedDeadTimes = [...beforeRematchSetup.deadTimes].sort((a, b) => a - b);
const medianDeadTime =
  sortedDeadTimes.length === 0
    ? null
    : sortedDeadTimes.length % 2 === 1
      ? sortedDeadTimes[Math.floor(sortedDeadTimes.length / 2)]
      : (sortedDeadTimes[sortedDeadTimes.length / 2 - 1] +
          sortedDeadTimes[sortedDeadTimes.length / 2]) /
        2;
console.log(
  `  turn handover dead time: n=${sortedDeadTimes.length}, median=${
    medianDeadTime === null ? 'n/a' : `${medianDeadTime.toFixed(0)}ms`
  }, samples=${sortedDeadTimes.map((n) => n.toFixed(0)).join('/')}`
);
// The rematch is driven by the keyboard. The victory screen's buttons are laid out
// relative to the panel and the click below was already documented as approximate; `r` is
// the sure path and both routes reach the same intent.
await page.keyboard.press('r');
await page.waitForTimeout(1800);
const restart = await page.evaluate(() => {
  const fresh = window.__game.scene.getScene('arena');
  return {
    views: fresh.views.size,
    units: fresh.sim.units().length,
    turnNumber: fresh.sim.turn.turnNumber,
    // Entity ids must restart from 1, not keep climbing across instances.
    minEntityId: Math.min(...fresh.sim.allEntities.map((e) => e.id)),
    armed: fresh.armed,
    weapon: fresh.weapon,
    ammo: fresh.sim.inventory(0),
    seed: fresh.setup.seed,
    startingTeam: fresh.sim.turn.team,
  };
});
console.log('  rematch:', JSON.stringify(restart));
await shot('11-rematch');

// --- regression: an armed weapon must not leak across the turn boundary -----------
// Input during the handover gate, driven by a REAL mouse over CDP.
//
// Two earlier versions of this probe were wrong, and both were caught rather than shipped:
//
//  1. Race. It ended the turn and then sent a CDP drag. That won locally every time and
//     lost on CI, where one handover measured 47ms — shorter than four CDP round-trips.
//     The drag landed after the gate closed, the `2` after it armed dynamite for real, and
//     the next Escape disarmed instead of opening the pause overlay. One racy probe took
//     out three checks downstream.
//  2. Vacuous. Replacing CDP with synthesised PointerEvents dispatched inside the page
//     removed the race but proved nothing: a control drag during an ordinary turn did not
//     sling either (`canMoveAfter: true, movedPx: 0`), so Phaser never saw those events.
//     The control is what caught it, and it stays below for exactly that reason.
//
// So: real CDP input, and the gate is held open for the duration instead of raced. The
// gate closes when the camera converges on the next pirate, so a page-side rAF loop keeps
// shoving the camera target away. That touches presentation only — `isLocked()` is
// untouched — and the probe still asserts the gate was open when it read the result.
//
// The dead time this turn records is deliberately inflated by the hold, so it is NOT used
// as an AC5 sample. The median comes from the handovers before this probe.
const gateOpened = await page.evaluate(async () => {
  const scene = window.__game.scene.getScene('arena');
  const sim = scene.sim;
  scene.weapon = 'dynamite';
  scene.armed = true;
  const teamBefore = sim.turn.team;
  sim.endTurnEarly();

  const deadline = Date.now() + 9000;
  while (!scene.handoverFraming && Date.now() < deadline) {
    await new Promise((r) => requestAnimationFrame(r));
  }
  if (!scene.handoverFraming) return { openedGate: false };

  window.__holdHandoverGate = true;
  const hold = () => {
    if (!window.__holdHandoverGate) return;
    // Keep the camera from ever converging, so the gate cannot close mid-probe.
    scene.cameraTargetX = Math.max(0, scene.cameraTargetX - 400);
    requestAnimationFrame(hold);
  };
  requestAnimationFrame(hold);

  const unit = sim.activeUnit;
  return {
    openedGate: true,
    teamChanged: sim.turn.team !== teamBefore,
    canMove: sim.turn.canMove(),
    turnNumber: sim.turn.turnNumber,
    ammo: sim.inventory(sim.turn.team).dynamite,
    armed: scene.armed,
    x: unit ? unit.body.position.x : null,
    y: unit ? unit.body.position.y : null,
  };
});
if (!gateOpened.openedGate) {
  throw new Error(
    'the handover gate never opened, so the input-lock probe measured nothing — ' +
      'refusing to report a pass for a check that did not run'
  );
}

const heldFrom = await toPage(430, 300);
const heldTo = await toPage(560, 300);
await page.mouse.move(heldFrom.x, heldFrom.y);
await page.mouse.down();
await page.mouse.move(heldTo.x, heldTo.y, { steps: 8 });
await page.mouse.up();
await page.keyboard.press('2');

const handoverProbe = await page.evaluate((before) => {
  const scene = window.__game.scene.getScene('arena');
  const sim = scene.sim;
  const unit = sim.activeUnit;
  const result = {
    framingStillOpen: scene.handoverFraming,
    // An accepted sling spends the move, so `canMove` STAYING true is the discriminator.
    // Distance alone is not: for the first frames an accepted and a refused drag look
    // identical, because the pirate has not accelerated yet.
    stillCanMove: before.canMove === true && sim.turn.canMove() === true,
    movedPx:
      unit && before.x !== null
        ? Math.hypot(unit.body.position.x - before.x, unit.body.position.y - before.y)
        : 0,
    turnHeld: sim.turn.turnNumber === before.turnNumber,
    ammoHeld: sim.inventory(sim.turn.team).dynamite === before.ammo,
    armedHeld: scene.armed === before.armed,
  };
  window.__holdHandoverGate = false;
  return result;
}, gateOpened);
console.log('  input during handover:', JSON.stringify(handoverProbe));

const armLeak = await page.evaluate(async () => {
  const scene = window.__game.scene.getScene('arena');
  const sim = scene.sim;
  const deadline = Date.now() + 9000;
  while (scene.handoverFraming && Date.now() < deadline) {
    await new Promise((r) => requestAnimationFrame(r));
  }
  return {
    armedAfterHandover: scene.armed,
    weaponAfterHandover: scene.weapon,
    canMove: sim.turn.canMove(),
    handoverFraming: scene.handoverFraming,
    deadTimeMs: scene.diagnostics.turnDeadTimeMs.at(-1) ?? null,
  };
});
console.log('  arm-leak check:', JSON.stringify(armLeak));

// CONTROL: the very same CDP gesture, on a fresh turn with the gate shut, must actually
// sling. Without this the treatment above is unfalsifiable — a drag that never reached the
// game looks exactly like a drag the lock refused, and that is not hypothetical: the
// synthesised-event version of this probe failed exactly that way. It takes its own turn
// rather than reusing the probe's, so it holds whether or not the treatment spent a move.
await page.evaluate(async () => {
  const scene = window.__game.scene.getScene('arena');
  scene.armed = false;
  scene.sim.endTurnEarly();
  const deadline = Date.now() + 12000;
  while ((scene.handoverFraming || !scene.sim.turn.canMove()) && Date.now() < deadline) {
    await new Promise((r) => requestAnimationFrame(r));
  }
});
await waitFor(
  'a fresh turn with the gate closed for the control drag',
  () => {
    const scene = window.__game.scene.getScene('arena');
    return scene.handoverFraming === false && scene.sim.turn.canMove() === true;
  },
  undefined,
  15000
);
const controlBefore = await page.evaluate(() => {
  const scene = window.__game.scene.getScene('arena');
  scene.armed = false;
  return { canMove: scene.sim.turn.canMove() };
});
await page.mouse.move(heldFrom.x, heldFrom.y);
await page.mouse.down();
await page.mouse.move(heldTo.x, heldTo.y, { steps: 8 });
await page.mouse.up();
const controlDrag = await page.evaluate(
  (before) => ({
    canMoveBefore: before.canMove,
    canMoveAfter: window.__game.scene.getScene('arena').sim.turn.canMove(),
  }),
  controlBefore
);
console.log('  control drag on a fresh turn, gate closed:', JSON.stringify(controlDrag));
if (controlDrag.canMoveBefore !== true || controlDrag.canMoveAfter !== false) {
  throw new Error(
    `the control drag did not sling with the gate closed (${JSON.stringify(controlDrag)}), ` +
      `so the gesture never reached the game and the handover probe proves nothing`
  );
}

// --- back to the menu -------------------------------------------------------------
// Escape disarms before it pauses (Session 1's cancel semantics), so a weapon left armed
// here would eat the first Escape and the pause overlay would never open. Make that
// precondition explicit rather than assuming it: CI proved the assumption can be wrong.
await waitFor(
  'no weapon to be left armed before the menu exit',
  () => window.__game.scene.getScene('arena').armed === false
);
const beforeMenuClick = await page.evaluate(() => ({
  turnNumber: window.__game.scene.getScene('arena').sim.turn.turnNumber,
}));
await page.keyboard.press('Escape');
await overlayReady('pause');
await clickLabel('arena', 'Main menu');
await overlayReady('confirmMenu');
const menuExitGuarded = await page.evaluate((before) => {
  const scene = window.__game.scene.getScene('arena');
  return (
    scene.overlayKind === 'confirmMenu' &&
    scene.sim.turn.phase !== 'gameOver' &&
    // The match is still here: asking did not abandon it.
    scene.sim.turn.turnNumber === before.turnNumber
  );
}, beforeMenuClick);
await clickLabel('arena', 'Yes, abandon');
await waitFor('the menu scene to take over', () =>
  window.__game.scene
    .getScenes(true)
    .map((s) => s.scene.key)
    .includes('menu')
);
const backAtMenu = (await sceneKey()).includes('menu');
console.log(`  guarded menu exit: ${menuExitGuarded}; returns to the menu: ${backAtMenu}`);
await shot('12-back-to-menu');

// --- ?seed= actually reaches the streams the match runs on ------------------------
// `tests/seeding.test.ts` proves MatchSetup carries the URL seed and that createRng is
// deterministic, but nothing headless can see the scene in between. This drives the real
// artifact from file:// and compares the fork states the scene actually built. It needs
// no oracle: same seed must converge, different seed must diverge, no seed must vary.
//
// Worth stating plainly, because it bounds what this check can mean: `Simulation` stores
// its stream and never draws from it (src/game/simulation.ts:227), so today the only
// consumer of seeded randomness is the AI. Comparing fork STATE rather than match outcome
// is what makes this check falsifiable at all â€” an outcome comparison in hot seat would
// pass with the seed deleted entirely. Recorded as DF-17.
async function bootIntoArena(query) {
  await page.goto(`${url}${query}`);
  await waitFor(
    `the menu after booting ${query || '(no query)'}`,
    () =>
      Boolean(window.__game) &&
      window.__game.scene.getScenes(true).some((s) => s.scene.key === 'menu'),
    undefined,
    20000
  );
  await settleFrames();
  await clickLabel('menu', 'Hot seat');
  await settleFrames();
  await clickLabel('menu', 'Play');
  await waitFor(
    `the arena after booting ${query || '(no query)'}`,
    () => {
      const scene = window.__game.scene.getScene('arena');
      return Boolean(scene && scene.sim && scene.diagnostics);
    },
    undefined,
    20000
  );
  return page.evaluate(() => {
    const scene = window.__game.scene.getScene('arena');
    return {
      seed: scene.diagnostics.seed,
      explicitSeed: scene.diagnostics.explicitSeed,
      streams: { ...scene.diagnostics.streams },
    };
  });
}

const alphaFirst = await bootIntoArena('?seed=parity-alpha');
const alphaSecond = await bootIntoArena('?seed=parity-alpha');
const beta = await bootIntoArena('?seed=parity-beta');
const freshFirst = await bootIntoArena('');
const freshSecond = await bootIntoArena('');
console.log(
  `  seed streams: alpha=${JSON.stringify(alphaFirst)} / repeat=${JSON.stringify(
    alphaSecond
  )} / beta=${JSON.stringify(beta)}`
);
console.log(
  `  fresh seeds vary: ${freshFirst.streams.sim} vs ${freshSecond.streams.sim} (explicit ${freshFirst.explicitSeed}/${freshSecond.explicitSeed})`
);
const sameSeedReproduces =
  alphaFirst.seed === 'parity-alpha' &&
  alphaFirst.explicitSeed === true &&
  alphaSecond.seed === 'parity-alpha' &&
  alphaFirst.streams.sim === alphaSecond.streams.sim &&
  alphaFirst.streams.ai === alphaSecond.streams.ai;
const differentSeedDiverges =
  beta.seed === 'parity-beta' &&
  beta.streams.sim !== alphaFirst.streams.sim &&
  beta.streams.ai !== alphaFirst.streams.ai;
const freshSeedVaries =
  freshFirst.explicitSeed === false &&
  freshSecond.explicitSeed === false &&
  freshFirst.streams.sim !== freshSecond.streams.sim;
const seedReachesTheStreams = sameSeedReproduces && differentSeedDiverges && freshSeedVaries;

await browser.close();

console.log('');
if (errors.length) {
  console.log('ERRORS:');
  for (const e of errors) console.log(`  ${e}`);
}

const missing = allWeapons.filter((w) => !usedWeapons.includes(w));
// `handoverProbe.teamChanged` is the measured one. The later read used to carry a literal
// `teamChanged: true`, which meant both of these checks were AND-ing against a constant
// and the turn boundary was no longer part of either discriminator.
const armCleared = gateOpened.teamChanged && armLeak.armedAfterHandover === false;
const inputHeldDuringHandover =
  gateOpened.openedGate &&
  handoverProbe.framingStillOpen &&
  handoverProbe.stillCanMove &&
  handoverProbe.movedPx < 2 &&
  handoverProbe.turnHeld &&
  handoverProbe.ammoHeld &&
  handoverProbe.armedHeld &&
  // The control proves the same gesture does reach the game when the gate is shut.
  controlDrag.canMoveBefore === true &&
  controlDrag.canMoveAfter === false;
const handoverFramed =
  gateOpened.teamChanged &&
  inputHeldDuringHandover &&
  armLeak.handoverFraming === false &&
  // This turn's dead time is deliberately inflated by the gate hold, so it is not an AC5
  // sample — only its existence is asserted. The median comes from the handovers before.
  armLeak.deadTimeMs !== null &&
  sortedDeadTimes.length >= 3 &&
  medianDeadTime < 1000;
const restartClean =
  restart.views > 0 &&
  restart.units === 4 &&
  restart.turnNumber === 1 &&
  restart.minEntityId === 1 &&
  restart.ammo.dynamite === 3;
const rematchVaries =
  beforeRematchSetup.explicitSeed
    ? restart.seed === beforeRematchSetup.seed
    : restart.seed !== beforeRematchSetup.seed &&
      restart.startingTeam !== beforeRematchSetup.hotseatStartingTeam;

const checks = {
  'served from file://': protocol === 'file:',
  'canvas rendered': hasCanvas,
  'menu reachable': audioUnlocked,
  'instructions reachable': onInstructions,
  'hot seat selectable from the menu': hotSeat,
  'play starts the arena': inArena,
  'pause freezes gameplay and resumes': pauseFreezesGameplay && restartGuarded && resumed,
  'buttons hit what they show': buttonsHitWhatTheyShow,
  'a drag released over the HUD reaches the scene': releaseOverHudReachesScene,
  'a real mouse drag moved the pirate': movedByMouse,
  'no move after firing': ruleHeld === false,
  'every weapon fired': missing.length === 0,
  'reached the win screen': reachedWinScreen,
  'rematch rebuilds the arena': restartClean,
  'ordinary hot-seat rematch changes seed and starter': rematchVaries,
  'an explicit ?seed= reaches the match streams and reproduces': seedReachesTheStreams,
  'post-match summary agrees with the tracked history': summaryAgreesWithHistory,
  'armed weapon cleared on handover': armCleared,
  'handover frames next crew in under one second': handoverFramed,
  'live menu exit requires confirmation': menuExitGuarded && backAtMenu,
  'no console errors': errors.length === 0,
};

for (const [label, ok] of Object.entries(checks)) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}`);
}
if (missing.length) console.log(`        (never fired: ${missing.join(', ')})`);
if (!buttonsHitWhatTheyShow) {
  for (const c of clickAccuracy.filter((x) => !x.ok)) {
    for (const s of c.samples.filter((x) => !x.ok)) {
      console.log(
        `        (clicking ${c.id} at x=${c.x + s.dx} [${s.label}] armed ` +
          `${s.armedFlag ? s.got : `nothing (weapon=${s.got})`} instead)`
      );
    }
  }
}

const ok = Object.values(checks).every(Boolean);
console.log(`\nscreenshots in release/shots/`);
console.log(ok ? 'RELEASE SMOKE TEST: PASS' : 'RELEASE SMOKE TEST: FAIL');
process.exit(ok ? 0 : 1);
