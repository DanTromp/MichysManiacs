/**
 * THE BUNDLED WEB TARGET, IN A REAL BROWSER.
 *
 * `tools/build-web.mjs` checks that `dist/` has the right SHAPE. This checks that it
 * actually boots, lays out, accepts a finger, and — the part that cannot be checked any
 * other way — that the settings storage abstraction resolves DIFFERENTLY here than it does
 * in the single-file release.
 *
 * That last check is the point of this file. `src/platform/storage.ts` probes for a usable
 * `Storage` and falls back to memory; the whole reason it exists is that a platform may
 * refuse storage and the game must still run. **Which store you get is a property of the
 * BROWSER, not of the URL scheme** — a current Chromium gives `file://` pages working
 * storage, so the single-file release resolves to `web` there, while a blocked or
 * private-mode page resolves to `memory` on any scheme.
 *
 * So the cross-target contract is not "protocol decides". It is:
 *
 *   here (served over HTTP)          the store MUST be persistent, and a setting written
 *                                    before a reload must still be readable THROUGH THE
 *                                    GAME afterwards;
 *   `verify-touch.mjs` (`file://`)   whichever store the probe returns is accepted, and a
 *                                    SEPARATE context with `localStorage` rigged to throw
 *                                    must fall back to memory and still play.
 *
 * Neither half alone would catch a storage layer that always answered the same way.
 *
 * SERVED OVER HTTP, and deliberately so. `dist/` is an ES-module bundle, and a module
 * script is CORS-blocked at a `null` origin, so this target does NOT work by
 * double-clicking — that is what the single-file release is for. A native wrapper serves
 * its web assets (a local server, or a custom scheme registered by the shell), so a local
 * static server is the honest stand-in. The server here is about thirty lines and reads
 * only from `dist/`.
 *
 * NO WRAPPER IS BEING ADDED. This launches a browser at a folder. There is no native
 * project, no Capacitor config, and no packaging anywhere in this repository.
 */
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(repoRoot, 'dist');
const shotDir = path.join(repoRoot, 'dist', 'shots');

await fs.access(path.join(distDir, 'index.html')).catch(() => {
  throw new Error('dist/index.html not found — run `npm run build:web` first');
});
await fs.mkdir(shotDir, { recursive: true });

/**
 * The landscape matrix.
 *
 * One shape per ratio the gate names, plus the desktop size the other suites use so a
 * failure here is comparable with them. `expectScale` is computed the same way
 * `src/ui/safeArea.ts` computes it and is compared against what Phaser actually did — an
 * assertion that the game agrees with the arithmetic the touch-target rule is built on,
 * rather than two restatements of the same formula.
 */
const STAGE = { width: 960, height: 540 };
/** `AUDIO.startMuted` / `AUDIO.defaultVolume`, quoted so the report can say what a default looks like. */
const DEFAULT_MUTED = false;
const DEFAULT_VOLUME = 0.55;
const VIEWPORTS = [
  { name: 'android-16-9', width: 640, height: 360, ratio: '16:9' },
  { name: 'android-20-9', width: 800, height: 360, ratio: '20:9' },
  { name: 'iphone-19-5-9', width: 844, height: 390, ratio: '19.5:9' },
  { name: 'iphone-max', width: 932, height: 430, ratio: '19.5:9' },
  { name: 'ipad-4-3', width: 1024, height: 768, ratio: '4:3' },
  { name: 'ipad-pro', width: 1366, height: 1024, ratio: '4:3' },
  { name: 'desktop', width: 1200, height: 760, ratio: '~16:10' },
];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const rel = url.pathname === '/' ? '/index.html' : url.pathname;
    // Resolve inside dist/ and refuse anything that escapes it.
    const file = path.join(distDir, path.normalize(rel).replace(/^([/\\])+/, ''));
    if (!file.startsWith(distDir)) {
      res.writeHead(403).end();
      return;
    }
    const body = await fs.readFile(file);
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
console.log(`serving dist/ at ${origin}`);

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
if (!browser) {
  server.close();
  throw new Error('no usable browser found (tried msedge, chrome, bundled chromium)');
}

const results = [];
for (const viewport of VIEWPORTS) {
  console.log('');
  console.log(`=== ${viewport.name}  ${viewport.width}x${viewport.height}  (${viewport.ratio}) ===`);
  results.push(await runViewport(viewport));
}

await browser.close();
server.close();

// ------------------------------------------------------------------------- report

console.log('');
console.log('  viewport            css        fit scale   canvas css        letterbox x/y');
for (const r of results) {
  if (!r.metrics) continue;
  const m = r.metrics;
  console.log(
    `  ${r.viewport.padEnd(18)} ${`${m.viewportW}x${m.viewportH}`.padEnd(10)} ` +
      `${m.actualScale.toFixed(4).padEnd(11)} ${`${m.canvasW.toFixed(1)}x${m.canvasH.toFixed(1)}`.padEnd(17)} ` +
      `${m.barX.toFixed(1)}/${m.barY.toFixed(1)}`
  );
}

console.log('');
let failures = 0;
let total = 0;
for (const r of results) {
  console.log(`  --- ${r.viewport} ---`);
  for (const [label, ok] of Object.entries(r.checks)) {
    total++;
    if (!ok) failures++;
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  [${r.viewport}] ${label}`);
  }
  for (const e of r.errors) console.log(`      console: ${e}`);
}

console.log('');
console.log(`screenshots in ${path.relative(repoRoot, shotDir)}`);
console.log(`${total} checks across ${results.length} viewports, ${failures} failing`);
console.log(`BUNDLED WEB BUILD: ${failures === 0 ? 'PASS' : 'FAIL'}`);
process.exitCode = failures === 0 ? 0 : 1;

// ------------------------------------------------------------------------- the run

async function runViewport(viewport) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    hasTouch: true,
    isMobile: false,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
  });

  const checks = {};
  const note = (label, ok, detail) => {
    checks[label] = Boolean(ok);
    console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? `   ${detail}` : ''}`);
  };

  await page.goto(origin);

  // Wait for the game object, not for a clock. A slow runner must fail loudly rather than
  // be read as a game that did not boot.
  const booted = await page
    .waitForFunction(() => Boolean(window.__game && window.__game.scale), null, { timeout: 20000 })
    .then(() => true)
    .catch(() => false);
  note('the bundled build boots', booted);

  if (!booted) {
    await context.close();
    return { viewport: viewport.name, checks, errors, metrics: null };
  }

  // ---------------------------------------------------------------- fit geometry
  const expectedScale = Math.min(viewport.width / STAGE.width, viewport.height / STAGE.height);
  const box = await page.locator('canvas').boundingBox();
  const actualScale = box.width / STAGE.width;
  const metrics = {
    viewportW: viewport.width,
    viewportH: viewport.height,
    actualScale,
    canvasW: box.width,
    canvasH: box.height,
    barX: Math.max(0, (viewport.width - box.width) / 2),
    barY: Math.max(0, (viewport.height - box.height) / 2),
  };
  note(
    'the canvas is FIT-scaled to the arithmetic the touch rule uses',
    Math.abs(actualScale - expectedScale) < 0.01,
    `expected ${expectedScale.toFixed(4)}, measured ${actualScale.toFixed(4)}`
  );
  note(
    'the canvas fits inside the viewport on both axes',
    box.width <= viewport.width + 1 && box.height <= viewport.height + 1,
    `canvas ${box.width.toFixed(1)}x${box.height.toFixed(1)} in ${viewport.width}x${viewport.height}`
  );

  // ---------------------------------------------------------------- safe area
  const safe = await page.evaluate(() => {
    const s = getComputedStyle(document.documentElement);
    return {
      top: s.getPropertyValue('--safe-top').trim(),
      right: s.getPropertyValue('--safe-right').trim(),
      bottom: s.getPropertyValue('--safe-bottom').trim(),
      left: s.getPropertyValue('--safe-left').trim(),
      viewportMeta:
        document.querySelector('meta[name="viewport"]')?.getAttribute('content') ?? '',
      touchAction: getComputedStyle(document.querySelector('canvas')).touchAction,
    };
  });
  note(
    'the safe-area custom properties resolve',
    ['top', 'right', 'bottom', 'left'].every((k) => /px$/.test(safe[k])),
    `t${safe.top} r${safe.right} b${safe.bottom} l${safe.left}`
  );
  note(
    'the viewport meta opts into the safe area',
    safe.viewportMeta.includes('viewport-fit=cover'),
    safe.viewportMeta
  );
  note(
    'the canvas refuses browser gestures',
    safe.touchAction === 'none',
    `touch-action: ${safe.touchAction}`
  );

  // ---------------------------------------------------------------- storage
  //
  // The whole reason `src/platform/storage.ts` exists. Served over http this MUST resolve
  // to persistent web storage; `verify-touch.mjs` requires the same code to resolve to
  // memory from `file://`. One of the two checks without the other proves nothing.
  const storage = await page.evaluate(() => {
    const key = 'michys.settings.v1';
    try {
      localStorage.setItem(key, JSON.stringify({ muted: true, volume: 0.25, reducedMotion: true }));
      const back = localStorage.getItem(key);
      return { usable: back !== null, back };
    } catch (e) {
      return { usable: false, back: String(e) };
    }
  });
  note('localStorage is usable when served over http', storage.usable, storage.back ?? '');

  // Reload and let the GAME read what was written. The point is the application read path,
  // not the browser's: an earlier version read `localStorage` back directly after the
  // reload, which stays green even if `Settings` stops loading or parsing the record,
  // because the raw string is still sitting there. `window.__settings` is the object the
  // pause screen and the audio layer actually consult.
  await page.reload();
  const loaded = await page
    .waitForFunction(() => Boolean(window.__game && window.__settings), null, { timeout: 20000 })
    .then(() =>
      page.evaluate(() => ({
        reducedMotion: window.__settings.reducedMotion,
        muted: window.__settings.muted,
        volume: window.__settings.volume,
        kind: window.__settings.storageKind,
        persistent: window.__settings.persistent,
      }))
    )
    .catch(() => null);
  note(
    'the GAME reads back settings written before a reload',
    Boolean(loaded) &&
      loaded.reducedMotion === true &&
      loaded.muted === true &&
      Math.abs(loaded.volume - 0.25) < 1e-9,
    loaded
      ? `reducedMotion=${loaded.reducedMotion} muted=${loaded.muted} volume=${loaded.volume} ` +
        `(defaults are false / ${DEFAULT_MUTED} / ${DEFAULT_VOLUME})`
      : 'settings never became available'
  );
  note(
    'and reports itself as persistent on this target',
    Boolean(loaded) && loaded.kind === 'web' && loaded.persistent === true,
    loaded ? `storageKind=${loaded.kind} persistent=${loaded.persistent}` : 'n/a'
  );

  // ---------------------------------------------------------------- a real finger
  const started = await startWithTouch(page);
  note('a touch tap starts a match in the bundled build', started.inArena, started.detail);

  if (started.inArena) {
    const state = await page.evaluate(() => {
      const scene = window.__game.scene.getScene('arena');
      return {
        storageKind: scene.diagnostics.settingsStorage,
        fitScale: scene.diagnostics.fitScale,
        insets: scene.diagnostics.safeInsets,
      };
    });
    note(
      'the game reports PERSISTENT storage on this target',
      state.storageKind === 'web',
      `settingsStorage=${state.storageKind}`
    );
    note(
      'the game measured the same FIT scale the browser applied',
      Math.abs(state.fitScale - actualScale) < 0.02,
      `game ${state.fitScale.toFixed(4)} vs browser ${actualScale.toFixed(4)}`
    );
  }

  await page.screenshot({ path: path.join(shotDir, `web-${viewport.name}.png`) });
  note('no console errors', errors.length === 0, `${errors.length} error(s)`);

  await context.close();
  return { viewport: viewport.name, checks, errors, metrics };
}

/** Tap Play with a real touch, and wait for the arena scene rather than for a clock. */
async function startWithTouch(page) {
  const cdp = await page.context().newCDPSession(page);
  const box = await page.locator('canvas').boundingBox();
  const size = await page.evaluate(() => ({
    w: window.__game.scale.width,
    h: window.__game.scale.height,
  }));
  // `MENU.playY`. Read from the running game so a layout change cannot leave this tapping
  // empty canvas and reporting a failure the game does not have.
  const play = await page.evaluate(() => {
    const scene = window.__game.scene.getScene('menu');
    // Two levels down: `makeButton` wraps its graphics and text in a `content` container.
    const hasLabel = (obj, label) => {
      if (!obj) return false;
      if (obj.text === label) return true;
      return Array.isArray(obj.list) && obj.list.some((child) => hasLabel(child, label));
    };
    const found = scene.children.list.find(
      (c) => c.type === 'Container' && hasLabel(c, 'Play')
    );
    return found ? { x: found.x, y: found.y } : null;
  });
  if (!play) return { inArena: false, detail: 'no Play button found in the menu scene' };

  const toPage = (vx, vy) => ({
    x: box.x + (vx / size.w) * box.width,
    y: box.y + (vy / size.h) * box.height,
  });
  const p = toPage(play.x, play.y);
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: p.x, y: p.y, id: 1, radiusX: 12, radiusY: 12, force: 1 }],
  });
  await page.waitForTimeout(70);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

  const inArena = await page.evaluate(async () => {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const scene = window.__game.scene.getScene('arena');
      if (scene && scene.sim && scene.scene.isActive()) return true;
      await new Promise((r) => requestAnimationFrame(r));
    }
    return false;
  });
  return { inArena, detail: `Play at view (${play.x.toFixed(0)}, ${play.y.toFixed(0)})` };
}
