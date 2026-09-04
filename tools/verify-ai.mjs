/**
 * `npm run verify:ai` — play the SHIPPED artifact against the computer, at every
 * difficulty, in a real browser, from a real `file://` URL.
 *
 * This is the only thing in the project that exercises the AI as the player meets it: the
 * menu that selects it, the driver ticking on real frame deltas, the input lock while it
 * thinks, the aim telegraph, and the victory screen at the end. `npm test` never renders
 * anything and `npm run ai:bench` never opens a browser, so neither of them can tell you
 * that the vs-Computer button works.
 *
 * The human side is played by a coarse search over the game's own `previewSling`, the same
 * way `tools/verify-release.mjs` plays hot seat. That makes each round a genuine match
 * rather than a scripted demo — and it is deliberately a WEAKER player than the AI (no
 * refinement, no self-damage weighting), so a difficulty that cannot beat it is not
 * difficult.
 *
 * `?aiPace=` divides the AI's think and telegraph pauses. It scales the PAUSES only —
 * every decision, rule check and physics frame is untouched — because at the shipping pace
 * of 1.2-1.9s a thought, three full matches is ten minutes of wall clock.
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

// Fail closed on a stale artifact before launching a browser (DF-18).
await requireCurrentArtifact(repoRoot, file);

/** DF-14: was 1200x760 and nothing else. See tools/viewport.mjs. */
const VIEWPORT = resolveViewport();

const PACE = Number(process.env.AI_PACE ?? 10);
const MAX_TURNS = Number(process.env.AI_MAX_TURNS ?? 44);
const ONLY = process.env.AI_ONLY ? process.env.AI_ONLY.split(',') : null;

/** Menu geometry, in the same 960x540 logical space the menu is composed in. */
const MENU = {
  vsComputer: { x: 480 - (236 / 2 + 6), y: 146 },
  hotSeat: { x: 480 + (236 / 2 + 6), y: 146 },
  difficulty: { xs: [356, 480, 604], y: 204 },
  play: { x: 480, y: 336 },
};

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

const url = `${pathToFileURL(file).href}?aiPace=${PACE}`;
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
  await page.waitForTimeout(160);
}
const sceneKey = () =>
  page.evaluate(() => window.__game.scene.getScenes(true).map((s) => s.scene.key).join(','));

const readState = () =>
  page.evaluate(() => {
    const scene = window.__game.scene.getScene('arena');
    if (!scene?.sim) return null;
    const sim = scene.sim;
    return {
      mode: scene.setup.mode,
      difficulty: scene.setup.difficulty,
      phase: sim.turn.phase,
      team: sim.turn.team,
      turnNumber: sim.turn.turnNumber,
      canMove: sim.turn.canMove(),
      canFire: sim.turn.canFire(),
      units: sim.units().length,
      teamHp: [sim.teamHp(0).current, sim.teamHp(1).current],
      winner: sim.turn.winner,
      draw: sim.turn.isDraw,
      aiPhase: scene.ai ? scene.ai.phase : null,
      overlay: Boolean(scene.overlay),
    };
  });

/**
 * One human turn, played through the simulation's public API. A coarse grid over
 * `previewSling`, picking the landing nearest an enemy — a plain, unrefined opponent.
 */
const playHumanTurn = () =>
  page.evaluate(async () => {
    const scene = window.__game.scene.getScene('arena');
    const sim = scene.sim;
    if (sim.turn.phase === 'gameOver') return { done: true };
    if (sim.turn.team !== 0) return { skipped: 'not our turn' };
    let unit = sim.activeUnit;
    if (!unit) return { skipped: 'no active unit' };

    const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const settle = async (phase) => {
      const deadline = Date.now() + 20000;
      while (sim.turn.phase === phase && Date.now() < deadline) {
        await new Promise((r) => requestAnimationFrame(r));
      }
    };

    const foes = sim.units().filter((u) => u.team !== 0);
    if (foes.length === 0) return { skipped: 'no foes' };
    const nearest = foes.reduce((a, b) =>
      gap(b.body.position, unit.body.position) < gap(a.body.position, unit.body.position) ? b : a
    );
    const target = { x: nearest.body.position.x, y: nearest.body.position.y };

    let moved = null;
    if (sim.turn.canMove()) {
      const side = target.x > unit.body.position.x ? -1 : 1;
      const startGap = gap(unit.body.position, target);
      // How much slab is under a landing spot, either side of it. The greedy "get as close
      // as possible" move is exactly how a pirate ends up on the end of a stepping stone
      // and slides into the sea on the next frame — measured here, three times in three
      // matches, before this check existed.
      const footing = (at) => {
        let best = 0;
        for (const t of sim.terrainRects) {
          if (at.x < t.x || at.x > t.x + t.width) continue;
          if (Math.abs(at.y - t.y) > 40) continue;
          best = Math.max(best, Math.min(at.x - t.x, t.x + t.width - at.x));
        }
        return best;
      };
      let best = null;
      for (let deg = 8; deg <= 78; deg += 3) {
        for (let len = 40; len <= 165; len += 5) {
          const rad = (deg * Math.PI) / 180;
          const drag = { x: side * Math.cos(rad) * len, y: Math.sin(rad) * len };
          const p = sim.previewSling('move', drag);
          if (!p || p.trajectory.impactKind !== 'terrain' || !p.trajectory.impact) continue;
          if (footing(p.trajectory.impact) < 45) continue;
          const d = gap(p.trajectory.impact, target);
          if (!best || d < best.d) best = { d, drag };
        }
      }
      if (best && best.d < startGap - 30) {
        sim.performMove(best.drag);
        moved = Math.round(startGap - best.d);
        await settle('resolvingMove');
        if (!sim.activeUnit) return { moved, skipped: 'drowned during his own move' };
        unit = sim.activeUnit;
      }
    }

    // The cherry bomb, deliberately. It detonates on impact, so `previewSling` predicts
    // exactly where it goes off and a plain "land nearest the target" search is a genuinely
    // competent opponent. Dynamite would make this player *worse* than Easy — it detonates
    // at rest, and a search that ignores that lobs sticks 250px wide of everything.
    const weapon = 'cherryBomb';
    if (!sim.canUseWeapon(weapon)) return { moved, skipped: 'nothing usable' };

    const side = target.x > unit.body.position.x ? -1 : 1;
    let best = null;
    let fallback = null;
    for (let deg = 4; deg <= 80; deg += 2) {
      for (let len = 24; len <= 165; len += 3) {
        const rad = (deg * Math.PI) / 180;
        const drag = { x: side * Math.cos(rad) * len, y: Math.sin(rad) * len };
        const p = sim.previewSling('throw', drag, weapon);
        if (!p || p.blocked) continue;
        if (!fallback) fallback = drag;
        if (!p.trajectory.impact || p.trajectory.impactKind === 'water') continue;
        const d = gap(p.trajectory.impact, target);
        if (!best || d < best.d) best = { d, drag };
      }
    }
    const drag = best ? best.drag : fallback;
    if (!drag) return { moved, skipped: 'every direction blocked' };
    sim.performThrow(drag, weapon);
    return { moved, weapon, aimError: best ? Number(best.d.toFixed(1)) : null };
  });

/** Wait until somebody is in control, or the match is over. */
const waitForControl = (timeoutMs = 45000) =>
  page.evaluate(async (ms) => {
    const sim = window.__game.scene.getScene('arena').sim;
    const deadline = Date.now() + ms;
    while (
      Date.now() < deadline &&
      sim.turn.phase !== 'gameOver' &&
      sim.turn.phase !== 'awaitMove' &&
      sim.turn.phase !== 'awaitAction'
    ) {
      await new Promise((r) => requestAnimationFrame(r));
    }
    return sim.turn.phase;
  }, timeoutMs);

/** Wait until it is the human's turn again, or the match ends. */
const waitForHuman = (timeoutMs = 90000) =>
  page.evaluate(async (ms) => {
    const sim = window.__game.scene.getScene('arena').sim;
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      if (sim.turn.phase === 'gameOver') return 'gameOver';
      const ready = sim.turn.phase === 'awaitMove' || sim.turn.phase === 'awaitAction';
      if (ready && sim.turn.team === 0) return 'human';
      await new Promise((r) => requestAnimationFrame(r));
    }
    return 'timeout';
  }, timeoutMs);

const results = [];

for (const [index, difficulty] of ['easy', 'normal', 'hard'].entries()) {
  if (ONLY && !ONLY.includes(difficulty)) continue;
  console.log(`\n=== ${difficulty.toUpperCase()} ===`);

  // Back to the menu, and choose from it with a real mouse.
  if (!(await sceneKey()).includes('menu')) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(900);
    if (!(await sceneKey()).includes('menu')) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(900);
    }
  }
  await clickView(MENU.vsComputer.x, MENU.vsComputer.y);
  await clickView(MENU.difficulty.xs[index], MENU.difficulty.y);
  await shot(`ai-${index}0-menu-${difficulty}`);
  await clickView(MENU.play.x, MENU.play.y);
  await page.waitForTimeout(1800);

  let state = await readState();
  if (!state) throw new Error('the arena did not start');
  if (state.mode !== 'cpu' || state.difficulty !== difficulty) {
    throw new Error(
      `menu selected ${state.mode}/${state.difficulty}, expected cpu/${difficulty}`
    );
  }
  console.log(`  arena: ${JSON.stringify({ mode: state.mode, difficulty: state.difficulty })}`);

  /**
   * An observer that accumulates from inside the page, rather than a polling loop.
   *
   * Polling from Node cannot see a phase reliably: each `page.evaluate` is a round trip,
   * and on a slow CI runner the AI can pass through `thinking` entirely between two of
   * them. That is exactly what happened — `thinks before acting: false` on the CI machine
   * and true on mine, which is a statement about the runner rather than about the game.
   * This runs on the page's own rAF, so it cannot miss a frame.
   */
  await page.evaluate(() => {
    const scene = window.__game.scene.getScene('arena');
    const obs = { thinking: false, telegraph: false, telegraphOk: true, aiActed: false };
    window.__aiObs = obs;
    const tick = () => {
      const ai = scene.ai;
      if (ai) {
        if (ai.phase === 'thinking') obs.thinking = true;
        if (ai.phase === 'watching') obs.aiActed = true;
        const t = ai.telegraph;
        if (t) {
          obs.telegraph = true;
          // The line it shows must be the shot it is about to take: one the game accepts.
          const p = scene.sim.previewSling(t.mode, t.drag, t.weapon);
          if (!p || (t.mode === 'throw' && p.blocked)) obs.telegraphOk = false;
        }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  // --- the input lock ---------------------------------------------------------------
  // Hand the turn to the computer, then try to play with a real mouse drag from the
  // active pirate. Nothing may happen: no move, no thrown weapon, no turn consumed.
  //
  // This whole section runs at SHIPPING pace. The lock and the aim telegraph are both
  // things the player experiences in real time, and accelerated the 620ms telegraph is
  // only ~44ms wide — a polling loop across a browser round trip cannot reliably see it.
  // The first version of this check ran accelerated and failed for exactly that reason,
  // which was a defect in the instrument and not in the game.
  await page.evaluate(() => {
    window.__game.scene.getScene('arena').aiPace = 1;
  });
  await page.evaluate(() => window.__game.scene.getScene('arena').sim.endTurnEarly());
  await page.evaluate(async () => {
    const sim = window.__game.scene.getScene('arena').sim;
    const deadline = Date.now() + 20000;
    while (sim.turn.team !== 1 && Date.now() < deadline) {
      await new Promise((r) => requestAnimationFrame(r));
    }
  });

  const lockProbe = await page.evaluate(async () => {
    const scene = window.__game.scene.getScene('arena');
    // WAIT FOR THE CAMERA. It lerps towards the active pirate at CAMERA.lerp per frame, and
    // handover has just moved the turn to the far side of a 1440px arena — so for the first
    // second or so the computer's pirate is off the right-hand edge of the 960px viewport.
    // Without this wait the probe below computed a click at x=1620 on a 1200px canvas, i.e.
    // OUTSIDE it, so the press never reached Phaser at all and the check passed whatever
    // the lock did. That is the same class of defect as the one this test exists to catch.
    const deadline = Date.now() + 15000;
    const onScreen = () => {
      const c = scene.cameras.main;
      const u = scene.sim.activeUnit;
      if (!u) return false;
      const x = (u.body.position.x - c.scrollX) * c.zoom;
      const y = (u.body.position.y - c.scrollY) * c.zoom;
      return x > 60 && x < c.width - 60 && y > 60 && y < c.height - 60;
    };
    while (!onScreen() && Date.now() < deadline) {
      await new Promise((r) => requestAnimationFrame(r));
    }

    const cam = scene.cameras.main;
    const u = scene.sim.activeUnit;
    return {
      team: scene.sim.turn.team,
      turnNumber: scene.sim.turn.turnNumber,
      onScreen: onScreen(),
      hp: [scene.sim.teamHp(0).current, scene.sim.teamHp(1).current],
      x: u ? (u.body.position.x - cam.scrollX) * cam.zoom : 0,
      y: u ? (u.body.position.y - cam.scrollY) * cam.zoom : 0,
      w: cam.width,
      h: cam.height,
    };
  });
  if (!lockProbe.onScreen) {
    throw new Error('the computer pirate never came on screen; the lock probe cannot aim at him');
  }
  const box = await page.locator('canvas').boundingBox();
  const sx = box.x + (lockProbe.x / lockProbe.w) * box.width;
  const sy = box.y + (lockProbe.y / lockProbe.h) * box.height;
  const pxPerWorld = box.width / lockProbe.w;

  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx - 90 * pxPerWorld, sy + 40 * pxPerWorld, { steps: 10 });

  /**
   * THE DISCRIMINATOR, sampled WHILE THE BUTTON IS STILL DOWN.
   *
   * The first version of this check read `armed` and `drag` *after* `mouse.up()`. That
   * cannot fail. `ArenaScene`'s pointerup handler opens with `if (!this.drag?.active)
   * return; const drag = this.drag; this.drag = null;` and its success path sets
   * `this.armed = false` — so after ANY release both are false, whether or not the drag
   * reached the simulation.
   *
   * Mid-drag is the only moment the two states differ: with the lock, pointerdown returns
   * early and `scene.drag` is never created; without it, `scene.drag` is
   * `{ active: true, ... }` and the computer's move is spent.
   *
   * PROVEN, by deleting every `cpuTurn()` layer gating the drag path in `ArenaScene`
   * (pointerdown, pointerup, `inputMode`, `slingMode`), rebuilding, and re-running:
   *
   *   guards in place  -> {"dragCreated":false,"blueCanMove":true}   PASS
   *   guards removed   -> {"dragCreated":true, "blueCanMove":false}  FAIL
   *
   * Doing that also exposed a SECOND way this check measured nothing, which no amount of
   * choosing the right field would have fixed — see the camera wait in `lockProbe` above.
   */
  const midDrag = await page.evaluate(() => {
    const scene = window.__game.scene.getScene('arena');
    return {
      dragCreated: Boolean(scene.drag),
      dragActive: Boolean(scene.drag && scene.drag.active),
      team: scene.sim.turn.team,
    };
  });
  await shot(`ai-${index}1-locked-${difficulty}`);
  await page.mouse.up();
  await page.waitForTimeout(400);
  // Also try the keyboard paths that change state.
  await page.keyboard.press('Digit2');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);

  const afterLock = await page.evaluate(() => {
    const scene = window.__game.scene.getScene('arena');
    return {
      team: scene.sim.turn.team,
      turnNumber: scene.sim.turn.turnNumber,
      armed: scene.armed,
      // If the drag had reached the simulation, the computer's move would be spent.
      blueCanMove: scene.sim.turn.canMove(),
      // ...but so it would be if the COMPUTER moved, which it is entitled to do while
      // this probe is running, and does on a slow machine. That is why the verdict below
      // only holds `blueCanMove` against the press when the computer has not acted.
      aiActed: window.__aiObs.aiActed,
    };
  });

  const lockHeld =
    // The computer really did hold the turn throughout, or none of this measured anything.
    lockProbe.team === 1 &&
    midDrag.team === 1 &&
    afterLock.team === 1 &&
    // THE DISCRIMINATOR: the press never became a drag.
    midDrag.dragCreated === false &&
    // The move is unspent — unless the computer spent it itself, which is its right.
    (afterLock.blueCanMove === true || afterLock.aiActed) &&
    // [enter] did not end the computer's turn out from under it.
    afterLock.turnNumber === lockProbe.turnNumber &&
    // And [2] did not arm a weapon on the player's behalf.
    afterLock.armed === false;

  console.log(
    `  input locked during the computer's turn: ${lockHeld} ` +
      `${JSON.stringify({ ...midDrag, ...afterLock })}`
  );

  // --- did it think, and did it show its aim? ----------------------------------------
  // Still at shipping pace: wait for the observer to have seen both, so the screenshot
  // catches a real 620ms telegraph rather than an accelerated 44ms one. The verdict below
  // is read from the same observer at the END of the match, so a slow frame here cannot
  // turn into a false failure.
  await page.evaluate(async () => {
    const scene = window.__game.scene.getScene('arena');
    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
      const o = window.__aiObs;
      if (o.thinking && o.telegraph) return;
      if (scene.sim.turn.phase === 'gameOver') return;
      await new Promise((r) => requestAnimationFrame(r));
    }
  });
  const seenSoFar = await page.evaluate(() => ({ ...window.__aiObs }));
  if (seenSoFar.telegraph) await shot(`ai-${index}2-telegraph-${difficulty}`);
  await page.evaluate((p) => {
    window.__game.scene.getScene('arena').aiPace = p;
  }, PACE);

  // --- play it out ------------------------------------------------------------------
  let turns = 0;
  let mouseMoveDone = false;

  while (turns < MAX_TURNS) {
    state = await readState();
    if (state.phase === 'gameOver') break;

    if (state.team === 0) {
      // The first move of each match is made with a REAL MOUSE, pressed on the pirate and
      // dragged, exactly as the player does it. The rest go through the simulation API for
      // aiming precision — but "I played this in a browser" should be literally true, and
      // the mouse path is the one that can break without any test noticing.
      if (!mouseMoveDone) {
        mouseMoveDone = true;
        const aimed = await page.evaluate(() => {
          const scene = window.__game.scene.getScene('arena');
          const sim = scene.sim;
          const cam = scene.cameras.main;
          const u = sim.activeUnit;
          if (!u || !sim.turn.canMove()) return null;
          const foes = sim.units().filter((f) => f.team !== 0);
          if (!foes.length) return null;
          const to = foes[0].body.position;
          const side = to.x > u.body.position.x ? -1 : 1;
          let best = null;
          for (let deg = 20; deg <= 60; deg += 4) {
            for (let len = 60; len <= 150; len += 10) {
              const rad = (deg * Math.PI) / 180;
              const drag = { x: side * Math.cos(rad) * len, y: Math.sin(rad) * len };
              const p = sim.previewSling('move', drag);
              if (!p || p.trajectory.impactKind !== 'terrain' || !p.trajectory.impact) continue;
              const d = Math.hypot(p.trajectory.impact.x - to.x, p.trajectory.impact.y - to.y);
              if (!best || d < best.d) best = { d, drag };
            }
          }
          if (!best) return null;
          return {
            drag: best.drag,
            x: (u.body.position.x - cam.scrollX) * cam.zoom,
            y: (u.body.position.y - cam.scrollY) * cam.zoom,
            w: cam.width,
            h: cam.height,
          };
        });
        if (aimed) {
          const b = await page.locator('canvas').boundingBox();
          const scale = b.width / aimed.w;
          const ox = b.x + (aimed.x / aimed.w) * b.width;
          const oy = b.y + (aimed.y / aimed.h) * b.height;
          await page.mouse.move(ox, oy);
          await page.mouse.down();
          await page.mouse.move(ox + aimed.drag.x * scale, oy + aimed.drag.y * scale, { steps: 12 });
          await page.waitForTimeout(220);
          await shot(`ai-${index}4-aiming-${difficulty}`);
          await page.mouse.up();
          await waitForControl();
          console.log(`  t${state.turnNumber} you: slung with a real mouse drag`);
        }
      }

      const result = await playHumanTurn();
      if (!result.done && !result.skipped) {
        console.log(
          `  t${state.turnNumber} you: ${result.moved ? `moved ${result.moved}px, ` : ''}` +
            `${result.weapon} (aim error ${result.aimError})`
        );
      }
      await waitForControl();
      const now = await readState();
      if (now.phase !== 'gameOver' && now.turnNumber === state.turnNumber && now.team === 0) {
        await page.evaluate(() => window.__game.scene.getScene('arena').sim.endTurnEarly());
        await waitForControl();
      }
      turns++;
      continue;
    }

    // The computer's turn. Watch it rather than driving it.
    const before = await readState();
    const outcome = await waitForHuman();
    const after = await readState();
    const why = await page.evaluate(() => {
      const scene = window.__game.scene.getScene('arena');
      return scene.ai ? scene.ai.reason : '';
    });
    console.log(
      `  t${before.turnNumber} cpu: hp ${before.teamHp.map(Math.round).join('/')} -> ` +
        `${after.teamHp.map(Math.round).join('/')}  [${why}]  (${outcome})`
    );
    if (outcome === 'timeout') throw new Error('the computer never finished its turn');
    turns++;
  }

  state = await readState();
  await page.waitForTimeout(900);
  await shot(`ai-${index}3-result-${difficulty}`);

  // The observer has been running on the page's own rAF for the whole match, so this is
  // "did it EVER think / telegraph", not "was it thinking at the instant Node happened to
  // ask". The polling version of this reported false on a slow CI runner and true on my
  // machine, which is a statement about the runner rather than about the game.
  const watched = await page.evaluate(() => ({ ...window.__aiObs }));
  const sawThinking = watched.thinking;
  const sawTelegraph = watched.telegraph && watched.telegraphOk;
  console.log(
    `  thinks before acting: ${sawThinking}   shows its aim first: ${sawTelegraph}` +
      `${watched.telegraph && !watched.telegraphOk ? ' (SHOWED AN ILLEGAL SHOT)' : ''}`
  );

  const finished = state.phase === 'gameOver' && state.overlay;
  console.log(
    `  ${difficulty}: ${finished ? 'win screen' : 'NO WIN SCREEN'} after ${turns} turns; ` +
      `winner ${state.winner} draw ${state.draw} hp ${state.teamHp.map(Math.round).join('/')}`
  );

  results.push({
    difficulty,
    finished,
    winner: state.winner,
    draw: state.draw,
    turns,
    hp: state.teamHp.map((v) => Math.round(v)),
    lockHeld,
    sawThinking,
    sawTelegraph,
  });
}

await browser.close();

console.log('\n');
if (errors.length) {
  console.log('ERRORS:');
  for (const e of errors) console.log(`  ${e}`);
}

const checks = {
  'every difficulty reached a win screen': results.every((r) => r.finished),
  'the player is locked out during the computer turn': results.every((r) => r.lockHeld),
  'the computer visibly thinks before acting': results.every((r) => r.sawThinking),
  'the computer shows its aim before firing': results.every((r) => r.sawTelegraph),
  'no console errors': errors.length === 0,
};

for (const r of results) {
  const who = r.draw ? 'draw' : r.winner === 0 ? 'you won' : 'computer won';
  console.log(`  ${r.difficulty.padEnd(7)} ${who.padEnd(13)} ${r.turns} turns  hp ${r.hp.join('/')}`);
}
console.log('');
for (const [label, ok] of Object.entries(checks)) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}`);
}

const ok = Object.values(checks).every(Boolean) && results.length > 0;
console.log(`\nscreenshots in release/shots/`);
console.log(ok ? 'AI SMOKE TEST: PASS' : 'AI SMOKE TEST: FAIL');
process.exit(ok ? 0 : 1);
