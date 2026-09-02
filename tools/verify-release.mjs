/**
 * Smoke test for the release artifact: opens release/PirateGame.html from file:// in a
 * real browser, exactly as the player will, and checks that it boots, renders, accepts a
 * slingshot drag, and advances the turn.
 *
 * Playwright is not a repo dependency — it uses an already-installed Edge/Chrome channel.
 * Run with:  npm i -D playwright --no-save  &&  node tools/verify-release.mjs
 */
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs/promises';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(repoRoot, 'release', 'PirateGame.html');
await fs.access(file);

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

const page = await browser.newPage({ viewport: { width: 1100, height: 700 } });

const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
});

const url = pathToFileURL(file).href;
console.log(`opening ${url}`);
await page.goto(url);
await page.waitForTimeout(2500);

const check = async (label, fn) => {
  const value = await page.evaluate(fn);
  console.log(`  ${label}: ${JSON.stringify(value)}`);
  return value;
};

const protocol = await check('page protocol (must be "file:")', () => String(location.protocol));
const hasCanvas = await check('canvas present', () => !!document.querySelector('canvas'));
const canvasSize = await check('canvas size', () => {
  const c = document.querySelector('canvas');
  return c ? { w: c.width, h: c.height } : null;
});

// Read game state straight out of the running scene.
const readState = () =>
  page.evaluate(() => {
    // eslint-disable-next-line no-undef
    const game = window.__game;
    if (!game) return null;
    const scene = game.scene.getScene('arena');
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
      activeUnit: sim.activeUnit
        ? { x: sim.activeUnit.body.position.x, y: sim.activeUnit.body.position.y }
        : null,
      teamHp: [sim.teamHp(0), sim.teamHp(1)],
    };
  });

const before = await readState();
console.log('  state after boot:', JSON.stringify(before));
if (!before) throw new Error('the scene did not expose its simulation (window.__game missing?)');
if (before.frame < 60) throw new Error(`the simulation is not stepping (frame=${before.frame})`);
if (before.units !== 4) throw new Error(`expected 4 units, got ${before.units}`);

// Drive a real slingshot drag on the *actual* unit. The camera clamps to the world
// bounds, so near the edge of the map the active unit is not at the centre of the screen.
const box = await page.locator('canvas').boundingBox();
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
const sx = box.x + (unitScreen.x / unitScreen.w) * box.width;
const sy = box.y + (unitScreen.y / unitScreen.h) * box.height;
const pxPerWorld = box.width / unitScreen.w;

await page.mouse.move(sx, sy);
await page.mouse.down();
// Pull back and down-left by ~70 world px, so the pirate hops up and to the right,
// further onto his own island.
await page.mouse.move(sx - 66 * pxPerWorld, sy + 24 * pxPerWorld, { steps: 12 });
await page.waitForTimeout(200);

// What does the game think this drag will do?
const aim = await page.evaluate(() => {
  const scene = window.__game.scene.getScene('arena');
  const unit = scene.sim.activeUnit;
  const drag = {
    x: scene.drag.pointer.x - unit.body.position.x,
    y: scene.drag.pointer.y - unit.body.position.y,
  };
  const p = scene.sim.previewSling(scene.drag.mode, drag);
  return {
    mode: scene.drag.mode,
    drag,
    power: Number(p.solution.power.toFixed(3)),
    angleDeg: Number(((p.solution.angleRad * 180) / Math.PI).toFixed(1)),
    impactKind: p.trajectory.impactKind,
    impact: p.trajectory.impact,
  };
});
console.log('  aim preview:', JSON.stringify(aim));

await page.screenshot({ path: path.join(repoRoot, 'release', 'verify-aiming.png') });
await page.mouse.up();
await page.waitForTimeout(3000);

const after = await readState();
console.log('  state after a drag+release:', JSON.stringify(after));
await page.screenshot({ path: path.join(repoRoot, 'release', 'verify-after.png') });

// Second half of the turn: throw a cherry bomb, and confirm the move is now refused.
const canMoveAfterThrow = await page.evaluate(async () => {
  const scene = window.__game.scene.getScene('arena');
  scene.sim.performThrow({ x: -150, y: 30 });
  return scene.sim.turn.canMove();
});
await page.waitForTimeout(400);
await page.screenshot({ path: path.join(repoRoot, 'release', 'verify-bomb.png') });
await page.waitForTimeout(2600);
const afterBomb = await readState();
console.log(`  after throwing: canMove=${canMoveAfterThrow}, state=${JSON.stringify(afterBomb)}`);

const progressed =
  after.frame > before.frame && (after.phase !== before.phase || after.turnNumber !== before.turnNumber);
const survived = after.units === 4;
const ruleHeld = canMoveAfterThrow === false;
const turnEnded = afterBomb.turnNumber > after.turnNumber;

await browser.close();

console.log('');
if (errors.length) {
  console.log('ERRORS:');
  for (const e of errors) console.log(`  ${e}`);
}

console.log(
  `  progressed: ${progressed}, safe throw survived: ${survived}, ` +
    `no-move-after-firing held: ${ruleHeld}, turn handed over: ${turnEnded}`
);

const ok =
  protocol === 'file:' &&
  hasCanvas &&
  canvasSize &&
  canvasSize.w > 0 &&
  progressed &&
  survived &&
  ruleHeld &&
  turnEnded &&
  errors.length === 0;
console.log(ok ? 'RELEASE SMOKE TEST: PASS' : 'RELEASE SMOKE TEST: FAIL');
process.exit(ok ? 0 : 1);
