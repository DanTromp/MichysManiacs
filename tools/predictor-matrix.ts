#!/usr/bin/env vite-node
/**
 * `npm run predictor:matrix` — the DF-22 instrument.
 *
 * DF-19 asked "does the predictor integrate the same arithmetic the solver does, up to
 * first contact?" and `tests/predictor-parity.test.ts` answered it: 0.000px on every
 * arena. DF-22 asks a different question, and it is the one a player actually cares about:
 *
 *   > The aim line ends at a marker. Does the thing I slung END UP there?
 *
 * Those are not the same question, and the existing parity test says so in a comment:
 * *"First touchdown only. Sliding afterwards is friction, not the predictor."* That is a
 * fair description of the predictor's contract and a poor description of what the player
 * is shown, because the marker is drawn at the predicted contact point and the pirate is
 * then delivered somewhere else.
 *
 * So this bench reports BOTH, side by side, for the same sample:
 *
 *  - `touchdown` — predicted impact against the FIRST point of contact. This is DF-19's
 *    figure, and it should stay at zero. If it moves, the predictor's integration broke.
 *  - `delivered` — predicted impact against where the body finally COMES TO REST. This is
 *    DF-22's figure. It is not expected to be zero; it is expected to be small, and the
 *    question is which throw classes make it large.
 *
 * Splitting them is the whole point. A single number would hide which half moved, and
 * "the predictor is wrong" and "the predictor is right about a thing the player is not
 * being told" need completely different fixes.
 *
 * Every sample runs on a real production arena from `ARENA_IDS`, through
 * `Simulation.previewSling` and `Simulation.performMove` / `performThrow` — the shipping
 * API, the shipping predictor, the shipping solver. Nothing here re-implements physics.
 *
 * Usage:
 *   npm run predictor:matrix               # summary tables
 *   npm run predictor:matrix -- --json     # machine-readable, for a diff
 *   npm run predictor:matrix -- --worst=20 # list the 20 worst samples
 */
import { Simulation } from '../src/game/simulation';
import { createRng } from '../src/core/rng';
import { ARENA_IDS, getArena } from '../src/game/arenas';
import { SLING, WEAPONS, type WeaponId } from '../src/config/tuning';
import { Matter } from '../tests/helpers/matter';
import type { Vec2 } from '../src/core/matter';

// --------------------------------------------------------------------- sample classes

/**
 * Power bands, as a fraction of `SLING.maxDragPx`.
 *
 * "Weak" is the band DF-22 was measured in: a 13.3px drag on a 165px scale. It gets its
 * own band rather than being averaged into "short" because that is the whole finding.
 */
const POWER_BANDS = [
  { id: 'weak', minPx: SLING.deadZonePx + 1, maxPx: 34 },
  { id: 'medium', minPx: 60, maxPx: 100 },
  { id: 'strong', minPx: 130, maxPx: SLING.maxDragPx },
] as const;

/**
 * Elevation bands, in degrees of drag below horizontal. The launch comes out OPPOSITE the
 * drag, so a small elevation is a flat sling and a large one is a lob.
 */
const ANGLE_BANDS = [
  { id: 'flat', minDeg: 2, maxDeg: 14 },
  { id: 'upward', minDeg: 30, maxDeg: 70 },
  { id: 'downward', minDeg: 74, maxDeg: 88 },
] as const;

type PowerId = (typeof POWER_BANDS)[number]['id'];
type AngleId = (typeof ANGLE_BANDS)[number]['id'];

interface Sample {
  arena: string;
  mode: 'move' | 'throw';
  weapon: WeaponId | null;
  power: PowerId;
  angle: AngleId;
  side: 1 | -1;
  unitIndex: number;
  dragPx: number;
  elevationDeg: number;
  /** Predicted contact point from the shared predictor. */
  predicted: Vec2;
  /** Where the body first touched anything. */
  touchdown: Vec2 | null;
  /** Where the body finally stopped (move), or detonated (throw). */
  delivered: Vec2 | null;
  touchdownErrPx: number | null;
  deliveredErrPx: number | null;
  /** How far the predictor said the body would travel from its launch point. */
  predictedTravelPx: number;
  /** How far it actually travelled. */
  deliveredTravelPx: number | null;
  /** Peak rise above the launch point along the PREDICTED path. */
  predictedRisePx: number;
  /** True when the flight path started or ended against a slab edge within 12px. */
  edgeSensitive: boolean;
  /** True when a dynamic body sat on the predicted path. */
  obstructed: boolean;
  /** What the predictor said the path ended against. */
  impactKind: 'terrain' | 'water' | 'none';
  note: string;
}

function dragFor(side: 1 | -1, elevationDeg: number, lengthPx: number): Vec2 {
  const rad = (elevationDeg * Math.PI) / 180;
  return { x: side * Math.cos(rad) * lengthPx, y: Math.sin(rad) * lengthPx };
}

function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function makeSim(arenaId: string, startingTeam = 0): Simulation {
  const arena = getArena(arenaId);
  if (!arena) throw new Error(`unknown arena "${arenaId}"`);
  return new Simulation({
    matter: Matter,
    rng: createRng(`matrix-${arenaId}`),
    arena,
    startingTeam,
  });
}

function settle(sim: Simulation, frames = 240): void {
  for (let i = 0; i < frames; i++) sim.step();
}

/** Is this point within `pad` px of the end of the slab it is standing on? */
function nearSlabEdge(sim: Simulation, p: Vec2, pad = 12): boolean {
  for (const t of sim.terrainRects) {
    if (p.x < t.x - pad || p.x > t.x + t.width + pad) continue;
    if (Math.abs(p.y - t.y) > 40) continue;
    if (Math.min(p.x - t.x, t.x + t.width - p.x) <= pad) return true;
  }
  return false;
}

/** Does any live dynamic body sit on this path? The predictor is blind to those by design. */
function pathObstructed(sim: Simulation, points: readonly Vec2[], skipId: number): boolean {
  const bodies = sim.liveEntities.filter(
    (e) => e.id !== skipId && (e.kind === 'unit' || e.kind === 'crate' || e.kind === 'barrel')
  );
  for (const p of points) {
    for (const e of bodies) {
      const b = e.body.bounds;
      if (p.x >= b.min.x - 8 && p.x <= b.max.x + 8 && p.y >= b.min.y - 8 && p.y <= b.max.y + 8) {
        return true;
      }
    }
  }
  return false;
}

// ------------------------------------------------------------------------ measurement

/**
 * Select the pirate at `unitIndex` on the active team, so the sweep covers more than one
 * launch position per arena. Returns false when that pirate cannot legally be selected.
 */
function selectUnit(sim: Simulation, unitIndex: number): boolean {
  const mine = sim.units(sim.turn.team);
  const unit = mine[unitIndex];
  if (!unit) return false;
  try {
    sim.turn.selectUnit(unit.id);
    return sim.activeUnit?.id === unit.id;
  } catch {
    return false;
  }
}

/**
 * One MOVE sample: sling the pirate, then watch him all the way to a stop.
 *
 * Two readings, and the gap between them is DF-22. `touchdown` is the first frame his
 * downward travel reverses — the predictor's contract. `delivered` is where he is when the
 * simulation says the world has settled — the player's contract.
 */
function measureMove(
  arenaId: string,
  team: number,
  unitIndex: number,
  side: 1 | -1,
  power: PowerId,
  angle: AngleId,
  dragPx: number,
  elevationDeg: number
): Sample | null {
  const sim = makeSim(arenaId, team);
  settle(sim);
  if (!selectUnit(sim, unitIndex)) return null;
  const unit = sim.activeUnit;
  if (!unit) return null;

  const drag = dragFor(side, elevationDeg, dragPx);
  const preview = sim.previewSling('move', drag);
  if (!preview || preview.solution.inDeadZone) return null;
  const traj = preview.trajectory;
  const start = { x: unit.body.position.x, y: unit.body.position.y };

  let rise = 0;
  for (const p of traj.points) rise = Math.max(rise, start.y - p.y);

  const predicted = traj.impact ?? traj.points[traj.points.length - 1]!;
  const obstructed = pathObstructed(sim, traj.points, unit.id);
  const edgeSensitive = nearSlabEdge(sim, start) || nearSlabEdge(sim, predicted);

  sim.performMove(drag);

  // First touchdown: the frame his descent reverses. Same discriminator the existing
  // parity test uses, so the two instruments cannot disagree about what "landing" means.
  let touchdown: Vec2 | null = null;
  let prevY = unit.body.position.y;
  let falling = false;
  let drowned = false;
  for (let i = 0; i < 900; i++) {
    sim.step();
    if (unit.dead) {
      drowned = true;
      break;
    }
    const y = unit.body.position.y;
    if (touchdown === null) {
      if (y > prevY + 0.5) falling = true;
      else if (falling && y <= prevY + 0.05) touchdown = { x: unit.body.position.x, y };
    }
    prevY = y;
    if (touchdown !== null && sim.isWorldSettled()) break;
  }

  const delivered = drowned ? null : { x: unit.body.position.x, y: unit.body.position.y };

  return {
    arena: arenaId,
    mode: 'move',
    weapon: null,
    power,
    angle,
    side,
    unitIndex,
    dragPx,
    elevationDeg,
    predicted,
    touchdown,
    delivered,
    touchdownErrPx: touchdown ? dist(touchdown, predicted) : null,
    deliveredErrPx: delivered ? dist(delivered, predicted) : null,
    predictedTravelPx: dist(start, predicted),
    deliveredTravelPx: delivered ? dist(start, delivered) : null,
    predictedRisePx: rise,
    edgeSensitive,
    obstructed,
    impactKind: traj.impactKind,
    note: drowned ? 'drowned' : traj.impactKind,
  };
}

/**
 * One THROW sample. For an impact weapon the delivered point is the detonation; for a
 * rest weapon (dynamite) it is also the detonation, which is exactly the drift ADR 0007
 * already measures — so both are read off the same `explosion` event and the weapon is
 * reported alongside, rather than being averaged together.
 */
function measureThrow(
  arenaId: string,
  team: number,
  unitIndex: number,
  side: 1 | -1,
  power: PowerId,
  angle: AngleId,
  dragPx: number,
  elevationDeg: number,
  weapon: WeaponId
): Sample | null {
  const sim = makeSim(arenaId, team);
  settle(sim);
  if (!selectUnit(sim, unitIndex)) return null;
  const unit = sim.activeUnit;
  if (!unit) return null;
  if (!sim.canUseWeapon(weapon)) return null;

  const drag = dragFor(side, elevationDeg, dragPx);
  const preview = sim.previewSling('throw', drag, weapon);
  // A blocked drag is one `performThrow` REFUSES. Measuring it would be measuring a shot
  // that cannot be taken.
  if (!preview || preview.blocked || preview.solution.inDeadZone) return null;
  const traj = preview.trajectory;
  const start = preview.origin;

  let rise = 0;
  for (const p of traj.points) rise = Math.max(rise, start.y - p.y);

  const predicted = traj.impact ?? traj.points[traj.points.length - 1]!;
  const obstructed = pathObstructed(sim, traj.points, unit.id);
  const edgeSensitive = nearSlabEdge(sim, predicted);

  sim.performThrow(drag, weapon);
  let boom: Vec2 | null = null;
  let firstContact: Vec2 | null = null;
  const projectile = sim.liveEntities.find((e) => e.kind === 'projectile');
  let prevY = projectile?.body.position.y ?? 0;
  let falling = false;
  for (let i = 0; i < 900 && boom === null; i++) {
    sim.step();
    if (projectile && !projectile.dead && firstContact === null) {
      const y = projectile.body.position.y;
      if (y > prevY + 0.5) falling = true;
      else if (falling && y <= prevY + 0.05) {
        firstContact = { x: projectile.body.position.x, y };
      }
      prevY = y;
    }
    for (const ev of sim.drainEvents()) {
      if (ev.type === 'explosion' && ev.source === weapon) boom = { x: ev.x, y: ev.y };
      if (ev.type === 'settle' && ev.weapon === weapon && boom === null) {
        boom = { x: ev.x, y: ev.y };
      }
    }
  }

  return {
    arena: arenaId,
    mode: 'throw',
    weapon,
    power,
    angle,
    side,
    unitIndex,
    dragPx,
    elevationDeg,
    predicted,
    touchdown: firstContact,
    delivered: boom,
    touchdownErrPx: firstContact ? dist(firstContact, predicted) : null,
    deliveredErrPx: boom ? dist(boom, predicted) : null,
    predictedTravelPx: dist(start, predicted),
    deliveredTravelPx: boom ? dist(start, boom) : null,
    predictedRisePx: rise,
    edgeSensitive,
    obstructed,
    impactKind: traj.impactKind,
    note: boom === null ? 'never resolved' : traj.impactKind,
  };
}

// ------------------------------------------------------------------------- the sweep

export function sweep(arenaIds: readonly string[] = ARENA_IDS): Sample[] {
  const out: Sample[] = [];
  for (const arenaId of arenaIds) {
    for (const team of [0, 1]) {
      for (const unitIndex of [0, 1]) {
        for (const side of [1, -1] as const) {
          for (const p of POWER_BANDS) {
            for (const a of ANGLE_BANDS) {
              // Three samples per cell — the ends of each band and its middle — so a band
              // is never represented by one lucky drag.
              for (const f of [0, 0.5, 1]) {
                const dragPx = p.minPx + (p.maxPx - p.minPx) * f;
                const elevationDeg = a.minDeg + (a.maxDeg - a.minDeg) * f;
                const move = measureMove(
                  arenaId,
                  team,
                  unitIndex,
                  side,
                  p.id,
                  a.id,
                  dragPx,
                  elevationDeg
                );
                if (move) out.push(move);
                for (const weapon of ['cherryBomb', 'dynamite'] as const) {
                  const shot = measureThrow(
                    arenaId,
                    team,
                    unitIndex,
                    side,
                    p.id,
                    a.id,
                    dragPx,
                    elevationDeg,
                    weapon
                  );
                  if (shot) out.push(shot);
                }
              }
            }
          }
        }
      }
    }
  }
  return out;
}

/**
 * The DF-22 band, swept densely.
 *
 * The finding is specific — *"a 13.3px drag from x=317.9 predicted an impact at x=270.4 and
 * delivered 2.6px"* — and a three-sample band cannot tell a real cliff from a rounding
 * artefact. This walks every drag length the AI's own move grid can produce inside the weak
 * band, at every elevation the search samples, from every legal launch position.
 */
export function sweepWeakFlat(arenaIds: readonly string[] = ARENA_IDS): Sample[] {
  const out: Sample[] = [];
  for (const arenaId of arenaIds) {
    for (const team of [0, 1]) {
      for (const unitIndex of [0, 1]) {
        for (const side of [1, -1] as const) {
          for (let dragPx = 13; dragPx <= 34; dragPx += 3) {
            for (let deg = 2; deg <= 20; deg += 3) {
              const s = measureMove(arenaId, team, unitIndex, side, 'weak', 'flat', dragPx, deg);
              if (s) out.push(s);
            }
          }
        }
      }
    }
  }
  return out;
}

// -------------------------------------------------------------------------- reporting

function stats(values: number[]): { n: number; p50: number; p90: number; max: number; mean: number } {
  if (values.length === 0) return { n: 0, p50: NaN, p90: NaN, max: NaN, mean: NaN };
  const s = [...values].sort((x, y) => x - y);
  const at = (q: number): number => s[Math.min(s.length - 1, Math.floor(q * s.length))]!;
  return {
    n: s.length,
    p50: at(0.5),
    p90: at(0.9),
    max: s[s.length - 1]!,
    mean: s.reduce((acc, v) => acc + v, 0) / s.length,
  };
}

const pad = (v: string | number, n: number): string => String(v).padEnd(n);
const num = (v: number): string => (Number.isFinite(v) ? v.toFixed(2) : '  n/a');

function table(
  title: string,
  rows: { label: string; samples: Sample[] }[],
  pick: (s: Sample) => number | null
): void {
  console.log(`\n${title}`);
  console.log(`  ${pad('class', 30)}${pad('n', 6)}${pad('p50', 10)}${pad('p90', 10)}${pad('max', 10)}mean`);
  console.log(`  ${'-'.repeat(76)}`);
  for (const row of rows) {
    const values = row.samples.map(pick).filter((v): v is number => v !== null);
    const st = stats(values);
    console.log(
      `  ${pad(row.label, 30)}${pad(st.n, 6)}${pad(num(st.p50), 10)}` +
        `${pad(num(st.p90), 10)}${pad(num(st.max), 10)}${num(st.mean)}`
    );
  }
}

export function run(args = process.argv.slice(2)): void {
  const json = args.includes('--json');
  const worstArg = args.find((a) => a.startsWith('--worst='));
  const worstN = worstArg ? Number(worstArg.slice('--worst='.length)) : 0;

  const all = sweep();
  const dense = sweepWeakFlat();
  if (json) {
    console.log(JSON.stringify({ matrix: all, weakFlat: dense }, null, 2));
    return;
  }

  console.log(
    `\nPREDICTOR vs DELIVERY — ${all.length} matrix samples + ${dense.length} dense ` +
      `weak-flat move samples, across ${ARENA_IDS.length} arenas`
  );
  console.log(
    '\n  touchdown = predicted impact vs FIRST contact   (the predictor\'s own contract)' +
      '\n  delivered = predicted impact vs where it ENDED  (the contract the player reads)'
  );

  /**
   * THE SEPARATION THAT MAKES THIS INSTRUMENT MEAN ANYTHING.
   *
   * The predictor is documented as blind to dynamic bodies (ADR 0007, `src/core/ballistics.ts`
   * header): predicting bounces off pirates and barrels would mean stepping the real world.
   * The AI closes that gap itself with `firstBodyHit`. So a sample whose flight path runs
   * through a barrel is measuring a *designed* limitation, not drift — and it dominates the
   * tail, which is exactly how a session could "discover" a 811px predictor error that is
   * really a cherry bomb going off against the pirate standing next to the thrower.
   *
   * Reported separately, never mixed.
   */
  const clean = all.filter((s) => !s.obstructed);
  const blind = all.filter((s) => s.obstructed);

  const moves = clean.filter((s) => s.mode === 'move');
  const throws = clean.filter((s) => s.mode === 'throw');

  const byArena = (list: Sample[]): { label: string; samples: Sample[] }[] =>
    ARENA_IDS.map((id) => ({ label: id, samples: list.filter((s) => s.arena === id) }));
  const byClass = (list: Sample[]): { label: string; samples: Sample[] }[] => {
    const rows: { label: string; samples: Sample[] }[] = [];
    for (const p of POWER_BANDS) {
      for (const a of ANGLE_BANDS) {
        rows.push({
          label: `${p.id} / ${a.id}`,
          samples: list.filter((s) => s.power === p.id && s.angle === a.id),
        });
      }
    }
    return rows;
  };

  console.log(
    `\n  matrix split: ${clean.length} clean, ${blind.length} with a dynamic body on the path ` +
      '(a documented blind spot, reported at the end)'
  );

  table('MOVE (clean) — touchdown error px, by arena', byArena(moves), (s) => s.touchdownErrPx);
  table('MOVE (clean) — delivered error px, by arena', byArena(moves), (s) => s.deliveredErrPx);
  table('MOVE (clean) — delivered error px, by class', byClass(moves), (s) => s.deliveredErrPx);
  table(
    'THROW cherry bomb (clean) — delivered error px, by class',
    byClass(throws.filter((s) => s.weapon === 'cherryBomb')),
    (s) => s.deliveredErrPx
  );
  table(
    'THROW dynamite (clean) — detonation drift px, by class',
    byClass(throws.filter((s) => s.weapon === 'dynamite')),
    (s) => s.deliveredErrPx
  );

  // -------------------------------------------------------------- the DF-22 headline
  //
  // Stated the way the finding stated it: PREDICTED TRAVEL against DELIVERED TRAVEL for a
  // weak flat move sling. A ratio, because "47px predicted, 2.6px delivered" is the shape
  // of the defect and an absolute error hides it inside the arena's scale.
  const denseClean = dense.filter((s) => !s.obstructed && s.deliveredTravelPx !== null);
  const overreads = (s: Sample): boolean =>
    s.predictedTravelPx > 20 && (s.deliveredTravelPx ?? 0) < s.predictedTravelPx * 0.25;
  const over = denseClean.filter(overreads);
  const predTravel = stats(denseClean.map((s) => s.predictedTravelPx));
  const realTravel = stats(denseClean.map((s) => s.deliveredTravelPx!));

  console.log('\nDF-22 — WEAK FLAT MOVE SLINGS (the class the finding names)');
  console.log(
    `  n=${denseClean.length} clean of ${dense.length} swept` +
      `\n  predicted travel  p50 ${num(predTravel.p50)}  p90 ${num(predTravel.p90)}  max ${num(predTravel.max)}` +
      `\n  delivered travel  p50 ${num(realTravel.p50)}  p90 ${num(realTravel.p90)}  max ${num(realTravel.max)}`
  );
  console.log(
    `  slings over-read by 4x or more: ${over.length} / ${denseClean.length}` +
      ` (${((over.length / Math.max(1, denseClean.length)) * 100).toFixed(1)}%)`
  );
  const ratios = denseClean
    .filter((s) => s.predictedTravelPx > 20)
    .map((s) => s.deliveredTravelPx! / s.predictedTravelPx);
  const rst = stats(ratios);
  console.log(
    `  delivered/predicted travel ratio over ${rst.n} slings longer than 20px predicted: ` +
      `p50 ${num(rst.p50)}  worst ${num(ratios.length ? Math.min(...ratios) : NaN)}`
  );
  // Air time is the discriminator `AiBrain` already gates the treasure term on. If it does
  // NOT separate the over-reads from the rest, that gate is luck rather than a model.
  const overRise = stats(over.map((s) => s.predictedRisePx));
  const rest = denseClean.filter((s) => !overreads(s));
  const restRise = stats(rest.map((s) => s.predictedRisePx));
  console.log(
    `  predicted rise: over-reads p50 ${num(overRise.p50)} max ${num(overRise.max)}   ` +
      `others p50 ${num(restRise.p50)} min ${num(rest.length ? Math.min(...rest.map((s) => s.predictedRisePx)) : NaN)}`
  );
  if (over.length > 0) {
    console.log('  the over-reads:');
    for (const s of over.slice(0, 12)) {
      console.log(
        `    ${pad(s.arena, 13)}team-slot ${s.unitIndex}  drag ${s.dragPx.toFixed(0)}px @ ` +
          `${s.elevationDeg.toFixed(0)}deg side ${s.side > 0 ? '+' : '-'}  ` +
          `predicted ${s.predictedTravelPx.toFixed(1)}px  delivered ${s.deliveredTravelPx!.toFixed(1)}px  ` +
          `rise ${s.predictedRisePx.toFixed(1)}px  (${s.impactKind})`
      );
    }
  }

  console.log('\nSUB-POPULATIONS (delivered error px)');
  for (const [label, list] of [
    ['clean', clean],
    ['edge-sensitive (clean)', clean.filter((s) => s.edgeSensitive)],
    ['predicted into water', clean.filter((s) => s.impactKind === 'water')],
    ['dynamic body on path', blind],
  ] as const) {
    const st = stats(list.map((s) => s.deliveredErrPx).filter((v): v is number => v !== null));
    console.log(
      `  ${pad(label, 24)}n=${pad(st.n, 6)}p50 ${num(st.p50)}  p90 ${num(st.p90)}  max ${num(st.max)}`
    );
  }

  if (worstN > 0) {
    console.log(`\nWORST ${worstN} DELIVERED ERRORS (clean only)`);
    const worst = [...clean]
      .filter((s) => s.deliveredErrPx !== null)
      .sort((a, b) => b.deliveredErrPx! - a.deliveredErrPx!)
      .slice(0, worstN);
    for (const s of worst) {
      console.log(
        `  ${pad(s.arena, 13)}${pad(s.mode + (s.weapon ? `/${s.weapon}` : ''), 20)}` +
          `${pad(`${s.power}/${s.angle}`, 18)}drag ${s.dragPx.toFixed(0)}px @ ${s.elevationDeg.toFixed(0)}deg ` +
          `side ${s.side > 0 ? '+' : '-'}  touchdown ${num(s.touchdownErrPx ?? NaN)}  ` +
          `delivered ${num(s.deliveredErrPx!)}  (${s.note})`
      );
    }
  }
  console.log(
    `\nWEAPON RADII for scale — cherry bomb blast ${WEAPONS.cherryBomb.blast?.radius ?? 0}px, ` +
      `dynamite blast ${WEAPONS.dynamite.blast?.radius ?? 0}px\n`
  );
}

if (!process.env.VITEST) {
  try {
    run();
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
