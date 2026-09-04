/**
 * Arena-selection smoke test against the single-file release artifact.
 *
 * Drives the real menu and game-over buttons with a real mouse, and ends each match by
 * making the SIMULATION reach game over rather than by calling the scene's private
 * `showGameOver()`. The difference matters: the private call paints a victory overlay over
 * a match that is still running, so every "after a completed match" assertion below would
 * have been made against a state the player can never actually be in.
 *
 * Three things this file is careful about, all of them lessons the project has already
 * paid for:
 *  - it refuses to run against a stale artifact (DF-18);
 *  - it waits on conditions, never on the clock (contract §5);
 *  - it opens with a CONTROL, because a harness whose clicks never landed would leave the
 *    arena on its default and most of these checks would agree with it.
 */
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs/promises';
import { requireCurrentArtifact } from './release-provenance.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(repoRoot, 'release', 'PirateGame.html');
await fs.access(file);

// Fail closed before spending anything on a browser: if the artifact was not built from
// these sources, nothing observed below means what it appears to mean.
await requireCurrentArtifact(repoRoot, file);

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

const page = await browser.newPage({ viewport: { width: 1200, height: 760 } });
const errors = [];
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(`console.error: ${message.text()}`);
});

/** Wait for a CONDITION, never for the clock. Throws loudly rather than reading on. */
async function waitFor(label, fn, arg = undefined, timeoutMs = 15000) {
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
 * Let the engine process what it has just been handed, counted in FRAMES not milliseconds.
 * Phaser splices newly interactive objects into its hit-test list on its next update, so a
 * button clicked in the same frame its scene was built is not hittable yet.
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

await page.goto(`${pathToFileURL(file).href}?seed=arena-flow`);
await waitFor(
  'the menu to boot',
  () =>
    Boolean(window.__game) &&
    window.__game.scene.getScenes(true).some((scene) => scene.scene.key === 'menu')
);
await settleFrames();

async function clickView(vx, vy) {
  const box = await page.locator('canvas').boundingBox();
  const size = await page.evaluate(() => {
    const game = window.__game;
    return { width: game.scale.width, height: game.scale.height };
  });
  await page.mouse.click(
    box.x + (vx / size.width) * box.width,
    box.y + (vy / size.height) * box.height
  );
}

const sceneKeys = () =>
  page.evaluate(() => window.__game.scene.getScenes(true).map((scene) => scene.scene.key));

async function waitForScene(key) {
  await waitFor(
    `the ${key} scene`,
    (sceneKey) =>
      window.__game.scene.getScenes(true).some((scene) => scene.scene.key === sceneKey),
    key
  );
  await settleFrames();
}

const readIdentity = () =>
  page.evaluate(() => {
    const scene = window.__game.scene.getScene('arena');
    const summary = scene.summary.snapshot();
    return {
      setup: {
        arenaId: scene.setup.arenaId,
        arenaSelection: scene.setup.arenaSelection,
        arenaRotation: scene.setup.arenaRotation,
      },
      simulation: scene.sim.arena.name,
      summary: { arenaId: summary.arenaId, arenaName: summary.arenaName },
      diagnostics: {
        arenaId: scene.diagnostics.arenaId,
        arenaName: scene.diagnostics.arenaName,
        arenaSelection: scene.diagnostics.arenaSelection,
      },
    };
  });

/**
 * End the match for real: drown one whole crew through the simulation's own bodies and
 * wait for the scene to raise its own game-over overlay. No private scene call, so the
 * "after a completed match" assertions are made against a state the player can reach.
 */
async function endMatchForReal() {
  await page.evaluate(async () => {
    const scene = window.__game.scene.getScene('arena');
    const sim = scene.sim;
    const M = sim.M;
    for (const unit of sim.units(0)) {
      M.Body.setPosition(unit.body, {
        x: unit.body.position.x,
        y: sim.bounds.waterLine + 20,
      });
    }
    const deadline = Date.now() + 15000;
    while (sim.turn.phase !== 'gameOver' && Date.now() < deadline) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
  });
  await waitFor('a real game-over overlay', () => {
    const scene = window.__game.scene.getScene('arena');
    return (
      scene.sim.turn.phase === 'gameOver' &&
      scene.overlayKind === 'gameOver' &&
      Boolean(scene.overlay)
    );
  });
  await settleFrames();
}

const freshMatchStarted = () => {
  const scene = window.__game.scene.getScene('arena');
  return scene.sim.turn.phase !== 'gameOver' && scene.sim.turn.turnNumber === 1;
};

// --- CONTROL ----------------------------------------------------------------------
// Both polarities, before anything else is believed. A click that misses must change
// nothing; a click on Play must start a match. Without this pair, a harness whose clicks
// never reached Phaser would leave every arena on its default — and most of the checks
// below would happily agree with that.
await clickView(20, 530); // dead canvas, no control there
await settleFrames();
const deadClickChangedNothing = (await sceneKeys()).includes('menu');
await clickView(480, 336); // Play
await waitForScene('arena');
const playClickStartedMatch = (await sceneKeys()).includes('arena');
console.log(
  `  control: dead click left the menu up: ${deadClickChangedNothing}; Play started a match: ${playClickStartedMatch}`
);

// Compatibility starts on Two Sisters, then a completed implicit match promotes the default.
const initialDefault = await readIdentity();
await endMatchForReal();
await clickView(644, 393);
await waitForScene('menu');
await clickView(480, 336);
await waitForScene('arena');
const promotedRandom = await readIdentity();
await endMatchForReal();
await clickView(644, 393);
await waitForScene('menu');

// Deliberately choose Crow's Perch and start it.
await clickView(681, 274);
await settleFrames();
await clickView(480, 336);
await waitForScene('arena');
const named = await readIdentity();

// A deliberate named choice remains the menu default after a completed match.
await endMatchForReal();
await clickView(644, 393);
await waitForScene('menu');
await clickView(480, 336);
await waitForScene('arena');
const namedNewMatch = await readIdentity();

// Rematch keeps the exact resolved arena and selection intent.
await endMatchForReal();
await clickView(316, 393);
await waitFor('the rematch to start a fresh match', freshMatchStarted);
await settleFrames();
const rematch = await readIdentity();

// Next Arena always enters Random rotation and excludes the arena just played.
await endMatchForReal();
await clickView(480, 393);
await waitFor('Next Arena to start a fresh match', freshMatchStarted);
await settleFrames();
const next = await readIdentity();

// Once rotation is active, New Match returns to a menu whose default remains Random.
await endMatchForReal();
await clickView(644, 393);
await waitForScene('menu');
await clickView(480, 336);
await waitForScene('arena');
const randomNewMatch = await readIdentity();

await browser.close();

const identityAgrees = (identity) =>
  identity.setup.arenaId === identity.summary.arenaId &&
  identity.setup.arenaId === identity.diagnostics.arenaId &&
  identity.setup.arenaSelection === identity.diagnostics.arenaSelection &&
  identity.simulation === identity.summary.arenaName &&
  identity.simulation === identity.diagnostics.arenaName;

const checks = {
  'a click that misses does nothing; a click on Play starts a match':
    deadClickChangedNothing && playClickStartedMatch,
  'first visit retains the Two Sisters compatibility default':
    initialDefault.setup.arenaId === 'two-sisters' &&
    initialDefault.setup.arenaSelection === 'default',
  'a completed implicit match promotes the menu default to Random':
    promotedRandom.setup.arenaSelection === 'random',
  'named arena selection starts the requested arena':
    named.setup.arenaId === 'crows-perch' && named.setup.arenaSelection === 'crows-perch',
  'named selection persists for New Match':
    namedNewMatch.setup.arenaId === 'crows-perch' &&
    namedNewMatch.setup.arenaSelection === 'crows-perch',
  'rematch retains the current arena':
    rematch.setup.arenaId === namedNewMatch.setup.arenaId &&
    rematch.setup.arenaSelection === namedNewMatch.setup.arenaSelection,
  'Next Arena rotates to a different arena':
    next.setup.arenaSelection === 'random' && next.setup.arenaId !== rematch.setup.arenaId,
  'Random remains the default after a completed rotated match':
    randomNewMatch.setup.arenaSelection === 'random',
  // Rotation is the counter the Random draw is derived from, so an assertion that never
  // reads it cannot tell a rotation that advanced from one that silently stopped.
  'arena rotation starts at zero, advances only on Next Arena, and resets on New Match':
    initialDefault.setup.arenaRotation === 0 &&
    promotedRandom.setup.arenaRotation === 0 &&
    named.setup.arenaRotation === 0 &&
    namedNewMatch.setup.arenaRotation === 0 &&
    rematch.setup.arenaRotation === namedNewMatch.setup.arenaRotation &&
    next.setup.arenaRotation === rematch.setup.arenaRotation + 1 &&
    randomNewMatch.setup.arenaRotation === 0,
  'setup, simulation, summary and diagnostics agree':
    [
      initialDefault,
      promotedRandom,
      named,
      namedNewMatch,
      rematch,
      next,
      randomNewMatch,
    ].every(identityAgrees),
  'no console errors': errors.length === 0,
};

console.log(`initial:     ${JSON.stringify(initialDefault)}`);
console.log(`promoted:    ${JSON.stringify(promotedRandom)}`);
console.log(`named:       ${JSON.stringify(named)}`);
console.log(`named next:  ${JSON.stringify(namedNewMatch)}`);
console.log(`rematch:     ${JSON.stringify(rematch)}`);
console.log(`next arena:  ${JSON.stringify(next)}`);
console.log(`random next: ${JSON.stringify(randomNewMatch)}`);
console.log('');
for (const [label, ok] of Object.entries(checks)) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}`);
}
if (errors.length > 0) errors.forEach((error) => console.log(`  ${error}`));
if (Object.values(checks).some((ok) => !ok)) process.exitCode = 1;
else console.log('\nARENA FLOW SMOKE TEST: PASS');
