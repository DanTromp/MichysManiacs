/**
 * Arena-selection smoke test against the single-file release artifact.
 *
 * Uses the real menu and game-over buttons, while ending matches directly so this stays a
 * focused flow check rather than duplicating the full-match release smoke test.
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

const page = await browser.newPage({ viewport: { width: 1200, height: 760 } });
const errors = [];
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(`console.error: ${message.text()}`);
});

await page.goto(`${pathToFileURL(file).href}?seed=arena-flow`);
await page.waitForTimeout(1200);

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

async function waitForScene(key) {
  await page.waitForFunction(
    (sceneKey) => window.__game.scene.getScenes(true).some((scene) => scene.scene.key === sceneKey),
    key
  );
  await page.waitForTimeout(250);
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

async function showCompletedMatch() {
  await page.evaluate(() => window.__game.scene.getScene('arena').showGameOver(0, false));
  await page.waitForTimeout(100);
}

// Compatibility starts on Two Sisters, then a completed implicit match promotes the menu default.
await clickView(480, 336);
await waitForScene('arena');
const initialDefault = await readIdentity();
await showCompletedMatch();
await clickView(644, 393);
await waitForScene('menu');
await clickView(480, 336);
await waitForScene('arena');
const promotedRandom = await readIdentity();
await showCompletedMatch();
await clickView(644, 393);
await waitForScene('menu');

// Deliberately choose Crow's Perch and start it.
await clickView(681, 274);
await clickView(480, 336);
await waitForScene('arena');
const named = await readIdentity();

// A deliberate named choice remains the menu default after a completed match.
await showCompletedMatch();
await clickView(644, 393);
await waitForScene('menu');
await clickView(480, 336);
await waitForScene('arena');
const namedNewMatch = await readIdentity();

// Rematch keeps the exact resolved arena and selection intent.
await showCompletedMatch();
await clickView(316, 393);
await page.waitForTimeout(500);
const rematch = await readIdentity();

// Next Arena always enters Random rotation and excludes the arena just played.
await showCompletedMatch();
await clickView(480, 393);
await page.waitForTimeout(500);
const next = await readIdentity();

// Once rotation is active, New Match returns to a menu whose default remains Random.
await showCompletedMatch();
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
