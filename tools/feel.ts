#!/usr/bin/env vite-node
/**
 * `npm run feel` — the measurement bench.
 *
 * Two reports:
 *   1. the slingshot response curve: for a range of drag lengths, how far and for how
 *      long a pirate actually flies;
 *   2. the weapon bench: every weapon fired under identical conditions on a flat range,
 *      so their differences are numbers rather than opinions.
 *
 * This drives the REAL `Simulation` and imports the REAL `src/config/tuning.ts`. The
 * previous version of this tool re-declared SLING/UNIT as literals, which meant it could
 * silently measure a game that no longer existed. Run through vite-node so the same
 * module graph the game uses resolves here too.
 */
import { Matter } from '../tests/helpers/matter';
import { Simulation, type SimEvent } from '../src/game/simulation';
import { createRng } from '../src/core/rng';
import { benchmarkArena, benchmarkWaveArena, type Arena } from '../src/game/arena';
import {
  MATERIALS,
  SLING,
  WEAPONS,
  WEAPON_ORDER,
  WORLD,
  type WeaponId,
} from '../src/config/tuning';

export function benchmarkGroundTop(): number {
  // Rect coordinates use the upper-left corner, so the floor surface is y, not y + height.
  return benchmarkArena().terrain[0]!.y;
}

/** A featureless flat range: nothing to bounce off but the floor. */
function rangeArena(props: Arena['props'] = []): Arena {
  const arena = benchmarkArena();
  arena.props = props;
  return arena;
}

export function createFeelBenchSimulation(props: Arena['props'] = []): Simulation {
  const sim = new Simulation({
    matter: Matter,
    rng: createRng('bench'),
    arena: rangeArena(props),
  });
  for (let i = 0; i < 200; i++) sim.step();
  return sim;
}

export function createWaveFeelBenchSimulation(startingTeam: number): Simulation {
  const sim = new Simulation({
    matter: Matter,
    rng: createRng('wave'),
    arena: benchmarkWaveArena(),
    startingTeam,
  });
  for (let i = 0; i < 240; i++) sim.step();
  return sim;
}

/** A drag of `len` px whose launch comes out at `deg` above horizontal, to the right. */
function dragFor(len: number, deg: number): { x: number; y: number } {
  const rad = (deg * Math.PI) / 180;
  return { x: -Math.cos(rad) * len, y: Math.sin(rad) * len };
}

const pad = (v: string | number, n: number): string => String(v).padStart(n);

// ------------------------------------------------------------------ slingshot response

interface Fling {
  drag: number;
  power: number;
  speed: number;
  range: number;
  apex: number;
  hang: number;
  settle: number;
}

function fling(dragLen: number, deg = 45): Fling {
  const sim = createFeelBenchSimulation();
  const unit = sim.activeUnit!;
  const drag = dragFor(dragLen, deg);
  const preview = sim.previewSling('move', drag)!;
  const startX = unit.body.position.x;
  const startY = unit.body.position.y;

  sim.performMove(drag);

  let apex = startY;
  let airborne = 0;
  let frames = 0;
  for (; frames < 60 * 15; frames++) {
    sim.step();
    apex = Math.min(apex, unit.body.position.y);
    if (unit.body.position.y < startY - 1) airborne = frames;
    if (frames > 4 && sim.turn.phase !== 'resolvingMove') break;
  }

  return {
    drag: dragLen,
    power: Number(preview.solution.power.toFixed(3)),
    speed: Number(Math.hypot(preview.solution.velocity.x, preview.solution.velocity.y).toFixed(2)),
    range: Math.round(unit.body.position.x - startX),
    apex: Math.round(startY - apex),
    hang: Number((airborne / 60).toFixed(2)),
    settle: Number((frames / 60).toFixed(2)),
  };
}

function slingReport(): void {
  console.log('SLINGSHOT — a pirate flung at 45 degrees\n');
  console.log(' drag  power  speed   range   apex    hang   settle');
  for (const drag of [15, 30, 50, 70, 90, 110, 130, 150, SLING.maxDragPx]) {
    const r = fling(drag);
    console.log(
      `${pad(r.drag, 5)}  ${pad(r.power, 5)}  ${pad(r.speed, 5)}  ${pad(r.range, 6)}  ` +
        `${pad(r.apex, 5)}  ${pad(r.hang, 5)}s  ${pad(r.settle, 5)}s`
    );
  }

  console.log('\nFull power at different angles\n');
  console.log(' angle   range   apex    hang');
  for (const deg of [15, 30, 45, 60, 75]) {
    const r = fling(SLING.maxDragPx, deg);
    console.log(`${pad(deg, 5)}  ${pad(r.range, 6)}  ${pad(r.apex, 5)}  ${pad(r.hang, 5)}s`);
  }
}

// ---------------------------------------------------------------------- weapon bench

interface Shot {
  weapon: WeaponId;
  /** Where the aim line said first contact would be, relative to the thrower. */
  predicted: number;
  /** Where it actually finished, relative to the thrower. */
  landed: number;
  /** How far past first contact it carried — the bounce/roll signature. */
  carry: number;
  bounces: number;
  frames: number;
  blastRadius: number;
  /** Peak damage this shot did to any single body. */
  worstHit: number;
}

function throwShot(weapon: WeaponId, dragLen = SLING.maxDragPx, deg = 30): Shot | null {
  const spec = WEAPONS[weapon];
  if (spec.kind !== 'thrown') return null;

  const sim = createFeelBenchSimulation();
  const startX = sim.activeUnit!.body.position.x;
  const drag = dragFor(dragLen, deg);
  const preview = sim.previewSling('throw', drag, weapon)!;

  sim.drainEvents();
  sim.performThrow(drag, weapon);
  const projectile = sim.liveEntities.find((e) => e.kind === 'projectile')!;

  let bounces = 0;
  let prevVy = projectile.body.velocity.y;
  let frames = 0;
  let lastX = projectile.body.position.x;
  const events: SimEvent[] = [];

  for (; frames < 60 * 25; frames++) {
    if (projectile.dead) break;
    lastX = projectile.body.position.x;
    const vy = projectile.body.velocity.y;
    // Downward-to-upward reversal near the floor is a bounce.
    if (prevVy > 0.6 && vy < -0.6) bounces++;
    prevVy = vy;
    sim.step();
    events.push(...sim.drainEvents());
  }
  for (let i = 0; i < 240; i++) {
    sim.step();
    events.push(...sim.drainEvents());
  }

  const boom = events.find((e) => e.type === 'explosion');
  const worstHit = events.reduce(
    (worst, e) => (e.type === 'damage' && e.amount > worst ? e.amount : worst),
    0
  );
  const predicted = (preview.trajectory.impact?.x ?? startX) - startX;

  return {
    weapon,
    predicted: Math.round(predicted),
    landed: Math.round(lastX - startX),
    carry: Math.round(lastX - startX - predicted),
    bounces,
    frames,
    blastRadius: boom && boom.type === 'explosion' ? boom.radius : 0,
    worstHit: Number(worstHit.toFixed(1)),
  };
}

function weaponReport(): void {
  console.log('\n\nWEAPON BENCH — full power, 30 degrees, flat range, no obstacles\n');
  console.log(
    'weapon        1st contact  finished   carry  bounces  settle  blast  worst hit'
  );
  for (const id of WEAPON_ORDER) {
    if (WEAPONS[id].kind !== 'thrown') continue;
    const s = throwShot(id)!;
    console.log(
      `${WEAPONS[id].name.padEnd(13)} ${pad(s.predicted, 11)}  ${pad(s.landed, 8)}  ` +
        `${pad(s.carry, 5)}  ${pad(s.bounces, 7)}  ${pad((s.frames / 60).toFixed(2), 5)}s  ` +
        `${pad(s.blastRadius, 5)}  ${pad(s.worstHit, 9)}`
    );
  }

  console.log('\n"carry" is the weapon identity: how far past the aim line it keeps going.');
  console.log('  cherry bomb ~0 (it stops where you aimed), dynamite bounces on, boulder rolls on.');
}

// ------------------------------------------------------------------------ shove bench

function shoveReport(): void {
  console.log('\n\nBOULDER SHOVE — thrower at x=200, full power: it lands at ~720 and rolls on\n');
  console.log('  victim at   in the   shoved   damage   drowned');
  console.log('              path?');

  for (const victimX of [560, 660, 740, 800, 860]) {
    const arena = rangeArena();
    arena.spawns = [
      { team: 0, x: 200, y: 400 },
      { team: 1, x: victimX, y: 400 },
    ];
    const sim = new Simulation({ matter: Matter, rng: createRng('shove'), arena });
    for (let i = 0; i < 200; i++) sim.step();

    const victim = sim.units(1)[0]!;
    const before = victim.body.position.x;
    const hpBefore = victim.hp;
    const drag = dragFor(SLING.maxDragPx, 30);
    const landing = sim.previewSling('throw', drag, 'boulder')!.trajectory.impact;

    sim.performThrow(drag, 'boulder');
    for (let i = 0; i < 60 * 25 && sim.turn.phase === 'resolvingAction'; i++) sim.step();

    const moved = victim.dead ? NaN : victim.body.position.x - before;
    const past = landing ? victimX >= landing.x - 20 : false;
    console.log(
      `${pad(victimX, 11)}   ${past ? 'roll ' : 'over '}    ` +
        `${pad(Number.isNaN(moved) ? '-' : moved.toFixed(0), 6)}  ` +
        `${pad((hpBefore - victim.hp).toFixed(1), 6)}   ${victim.dead ? 'YES' : 'no'}`
    );
  }

  console.log('\n  ...and the same boulder against a pirate on the lip of a drop at x=700:\n');
  console.log('  victim at   result');
  for (const victimX of [600, 640, 670]) {
    const arena: Arena = {
      name: 'ledge',
      width: WORLD.width,
      height: WORLD.height,
      waterLine: WORLD.waterLine,
      terrain: [{ x: 0, y: benchmarkGroundTop(), width: 700, height: 200, style: 'rock' }],
      spawns: [
        { team: 0, x: 200, y: 400 },
        { team: 1, x: victimX, y: 400 },
      ],
      props: [],
    };
    const sim = new Simulation({ matter: Matter, rng: createRng('ledge'), arena });
    for (let i = 0; i < 200; i++) sim.step();
    const victim = sim.units(1)[0]!;
    sim.performThrow(dragFor(SLING.maxDragPx, 22), 'boulder');
    for (let i = 0; i < 60 * 25 && sim.turn.phase === 'resolvingAction'; i++) sim.step();
    console.log(
      `${pad(victimX, 11)}   ${victim.dead ? 'DROWNED' : `survived on ${victim.hp.toFixed(0)} hp`}`
    );
  }
}

// ------------------------------------------------------------------------- chain bench

function chainReport(): void {
  console.log('\n\nBARREL CHAIN — a cherry bomb dropped on the left-hand barrel of a line\n');
  console.log('barrels  spacing   detonated   frames   damage to a pirate at the far end');

  for (const spacing of [60, 80, 110, 150]) {
    const props: Arena['props'] = [];
    for (let i = 0; i < 4; i++) props.push({ kind: 'barrel', x: 600 + i * spacing, y: 420 });
    const arena = rangeArena(props);
    arena.spawns = [
      { team: 0, x: 140, y: 400 },
      { team: 1, x: 600 + 3 * spacing + 60, y: 400 },
    ];
    const sim = new Simulation({ matter: Matter, rng: createRng('chain'), arena });
    for (let i = 0; i < 200; i++) sim.step();

    const victim = sim.units(1)[0]!;
    const hpBefore = victim.hp;
    sim.drainEvents();
    sim.explode({ x: 600, y: 420 }, WEAPONS.cherryBomb.blast, 'cherryBomb');

    let bangs = 0;
    let frames = 0;
    for (; frames < 60 * 12; frames++) {
      sim.step();
      for (const e of sim.drainEvents()) {
        if (e.type === 'explosion' && e.source === 'barrel') bangs++;
      }
      if (sim.isWorldSettled() && frames > 30) break;
    }

    const taken = victim.dead ? hpBefore : hpBefore - victim.hp;
    console.log(
      `${pad(4, 7)}  ${pad(spacing, 7)}  ${pad(`${bangs}/4`, 9)}  ${pad(frames, 7)}   ` +
        `${taken.toFixed(1)}${victim.dead ? ' (dead)' : ''}`
    );
  }
  console.log(`\nbarrel hp ${MATERIALS.barrel.hp}, blast r${MATERIALS.barrel.blast.radius}, ` +
    `${MATERIALS.barrel.blast.maxDamage} dmg, ${MATERIALS.barrel.chainDelayFrames}-frame fuse`);
}

// -------------------------------------------------------------------------- wave bench

function waveReport(): void {
  // The balance question, answered with numbers: does the wave hit both crews the same?
  // `pushMode` is the shipped answer; both candidates are measured here so the choice
  // stays checkable rather than remembered.
  for (const mode of ['sweep', 'outward'] as const) {
    console.log(
      `\n\nTIDAL WAVE — push mode "${mode}"${mode === WEAPONS.tidalWave.pushMode ? '  (SHIPPED)' : ''}\n`
    );
    for (const startingTeam of [0, 1]) {
      const sim = createWaveFeelBenchSimulation(startingTeam);

      if (mode === 'sweep' && startingTeam === 0) {
        const crest = sim.waveCrestY;
        console.log(
          `  crest y = ${crest} (waterline ${sim.arena.waterLine} - ${WEAPONS.tidalWave.crestHeightPx})`
        );
        for (const u of sim.units()) {
          console.log(
            `    team ${u.team} at y ${u.body.position.y.toFixed(0)}  ` +
              `${u.body.position.y < crest ? 'SAFE (high ground)' : 'caught'}`
          );
        }
        console.log('');
      }

      sim.setWavePushMode(mode);
      sim.performTidalWave();
      for (let i = 0; i < 60 * 30 && sim.turn.phase === 'resolvingAction'; i++) sim.step();

      const line = sim.allEntities
        .filter((e) => e.kind === 'unit')
        .map((u) => {
          const tag = u.team === startingTeam ? 'own' : 'foe';
          return `${tag} ${u.dead ? 'DROWNED' : `${u.hp.toFixed(0)}hp`}`;
        })
        .join('   ');
      const ownDead = sim
        .allEntities.filter((e) => e.kind === 'unit' && e.team === startingTeam && e.dead).length;
      const foeDead = sim
        .allEntities.filter((e) => e.kind === 'unit' && e.team !== startingTeam && e.dead).length;
      console.log(
        `  cast by team ${startingTeam}:  ${line}   -> own losses ${ownDead}, foe losses ${foeDead}`
      );
    }
  }
  console.log(
    '\n  Both crews are meant to take the same risk (23 own / 24 enemy). "sweep" delivers\n' +
      '  exactly that: 5 hp and 4 hp, nobody lost, whichever crew casts it. "outward" sounds\n' +
      '  more physical, but the low spawns sit only ~104px from their own island\'s outer\n' +
      '  edge, so it washes the caster\'s own pirate off the map.\n' +
      '\n' +
      '  The asymmetry this originally showed was NOT the push direction. The wave used to\n' +
      '  destroy every prop it caught, detonating both beaches\' barrels — and the front\n' +
      '  reaches the caster\'s crew before their barrels, but the enemy\'s barrels before\n' +
      '  their crew. Props are now tumbled, not destroyed.'
  );
}

if (!process.env.VITEST) {
  slingReport();
  weaponReport();
  shoveReport();
  chainReport();
  waveReport();
}
