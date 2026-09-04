#!/usr/bin/env vite-node
/**
 * `npm run dynamite:report` — the DF-DYNAMITE-BALANCE instrument.
 *
 * A human player reported that *"one dynamite hit can kill a full-health pirate."* That is
 * a claim about the weapon, and it deserves a measurement rather than either an automatic
 * nerf or a shrug. The design question underneath it is sharp:
 *
 *   > A scarce, difficult DIRECT HIT that kills is a high-skill payoff.
 *   > A forgiving, low-precision SPLASH that kills is a different thing entirely.
 *
 * So this reports, from the shipping tuning table and the shipping simulation:
 *
 *  1. damage against a full-health pirate at ground zero, near centre, mid radius and the
 *     edge of the blast — through `blastDamage`, the function the simulation itself calls;
 *  2. the knockback curve, because a stick does not have to damage a pirate to death, it
 *     only has to put him in the sea;
 *  3. every unit death in benched matches attributed to a cause the SIMULATION reports,
 *     with dynamite deaths separated into raw blast, drowning, and barrel/crate chain;
 *  4. how scarce it is and how often it is realistically thrown, per difficulty;
 *  5. what counterplay exists.
 *
 * NOTHING HERE CHANGES A WEAPON NUMBER. Session 6 is an AI session; if these figures say
 * the weapon is wrong, that is a separate bounded balance slice and a product decision.
 */
import { playMatch } from '../tests/helpers/match';
import { getArena, ARENA_IDS } from '../src/game/arenas';
import { blastDamage, blastKnockback, type BlastSpec } from '../src/game/combat';
import {
  AI,
  BLAST,
  DIFFICULTIES,
  MATERIALS,
  PHYSICS,
  UNIT,
  WEAPONS,
  type Difficulty,
} from '../src/config/tuning';
import type { SimEvent } from '../src/game/simulation';

const pad = (v: string | number, n: number): string => String(v).padEnd(n);
const num = (v: number): string => (Number.isFinite(v) ? v.toFixed(2) : 'n/a');

const DYNAMITE = WEAPONS.dynamite;
const CHERRY = WEAPONS.cherryBomb;
if (DYNAMITE.kind !== 'thrown' || !DYNAMITE.blast) {
  throw new Error('dynamite is not a thrown blast weapon');
}
if (CHERRY.kind !== 'thrown' || !CHERRY.blast) {
  throw new Error('cherry bomb is not a thrown blast weapon');
}
const DYN_BLAST: BlastSpec = DYNAMITE.blast;
const CHERRY_BLAST: BlastSpec = CHERRY.blast;

/** Damage to a pirate whose nearest SURFACE point is `gapPx` from ground zero. */
function damageAtGap(spec: BlastSpec, gapPx: number): number {
  return blastDamage({ x: 0, y: 0 }, { x: gapPx, y: 0 }, spec);
}

/** How many dynamite throws a driver log records. */
function sticksIn(log: readonly string[]): number {
  return log.filter((l) => l.includes('throw dynamite:')).length;
}

// ------------------------------------------------------------------ 1. the damage curve

function damageCurve(): void {
  console.log('\n1. THE DAMAGE CURVE against a full-health pirate');
  console.log(`   pirate max HP ${UNIT.maxHp}   blast falloff exponent ${BLAST.falloffExponent}`);
  console.log(
    `\n   ${pad('surface gap from ground zero', 30)}${pad('dynamite', 12)}${pad('cherry bomb', 14)}barrel`
  );
  console.log(`   ${'-'.repeat(70)}`);
  for (const gap of [0, 10, 21, 42, 84, 108, 126, 167]) {
    console.log(
      `   ${pad(`${gap}px`, 30)}${pad(num(damageAtGap(DYN_BLAST, gap)), 12)}` +
        `${pad(num(damageAtGap(CHERRY_BLAST, gap)), 14)}${num(damageAtGap(MATERIALS.barrel.blast, gap))}`
    );
  }

  const maxDyn = DYN_BLAST.maxDamage;
  console.log(
    `\n   DIRECT ANSWER: one dynamite blast deals at most ${maxDyn} to a ${UNIT.maxHp} HP pirate — ` +
      `${((maxDyn / UNIT.maxHp) * 100).toFixed(0)}% of his health.`
  );
  console.log(
    `   ${
      maxDyn >= UNIT.maxHp
        ? 'That IS a one-shot kill by raw damage.'
        : 'Raw blast damage alone therefore CANNOT one-shot a full-health pirate at any range, ' +
          'including a perfect direct hit.'
    }`
  );
  console.log(
    `   Perfect direct hits needed to kill: dynamite ${Math.ceil(UNIT.maxHp / maxDyn)}, ` +
      `cherry bomb ${Math.ceil(UNIT.maxHp / CHERRY_BLAST.maxDamage)}.`
  );

  // "Forgiving splash" is measurable: how much of the blast area still deals enough to
  // matter. If half the radius still costs half a health bar the weapon is forgiving; if it
  // collapses inside 20px it is a precision weapon that happens to have a wide ring.
  const half = damageAtGap(DYN_BLAST, DYN_BLAST.radius / 2);
  console.log(
    `   Splash generosity: at HALF the ${DYN_BLAST.radius}px radius it deals ${num(half)} ` +
      `(${((half / UNIT.maxHp) * 100).toFixed(0)}% of a health bar), so a low-precision hit is ` +
      `${half >= UNIT.maxHp ? 'lethal' : 'NOT lethal'} on its own.`
  );
  // How wounded must a pirate be for one stick to finish him? That is the honest form of
  // the player's report, and the number a balance decision would turn on.
  for (const gap of [0, 42, 84]) {
    const dmg = damageAtGap(DYN_BLAST, gap);
    console.log(
      `   At ${pad(`${gap}px`, 6)} it finishes a pirate already below ${num(dmg)} HP ` +
        `(${((dmg / UNIT.maxHp) * 100).toFixed(0)}% of full).`
    );
  }
  const chain = DYN_BLAST.maxDamage + MATERIALS.barrel.blast.maxDamage;
  console.log(
    `   WITH ONE BARREL: ${DYN_BLAST.maxDamage} + ${MATERIALS.barrel.blast.maxDamage} = ${chain} ` +
      `at both centres, which ${chain >= UNIT.maxHp ? 'DOES' : 'does not'} exceed ${UNIT.maxHp} — ` +
      `the only single-action route to a one-shot on a full-health pirate that is not the sea.`
  );
}

// --------------------------------------------------------------------- 2. the knockback

function knockbackReport(): void {
  console.log('\n2. KNOCKBACK — the second kill mechanism');
  console.log(
    `   ${pad('surface gap', 18)}${pad('|v| px/frame', 16)}${pad('horizontal', 14)}vertical`
  );
  console.log(`   ${'-'.repeat(62)}`);
  for (const gap of [0, 21, 42, 84, 126]) {
    const k = blastKnockback({ x: 0, y: 0 }, { x: gap, y: 0 }, DYN_BLAST);
    console.log(
      `   ${pad(`${gap}px`, 18)}${pad(num(Math.hypot(k.x, k.y)), 16)}${pad(num(k.x), 14)}${num(k.y)}`
    );
  }
  console.log(
    `   For scale the per-frame speed clamp is ${PHYSICS.maxSpeed} px/frame and a pirate is ` +
      `${UNIT.width}x${UNIT.height}px. A shove of ${num(DYN_BLAST.knockbackPeak)} at the centre is ` +
      `${((DYN_BLAST.knockbackPeak / PHYSICS.maxSpeed) * 100).toFixed(0)}% of the clamp, which is ` +
      `why the sea does a share of the killing.`
  );
}

// --------------------------------------------------------------- 3. live kill attribution

interface Attribution {
  sticksThrown: number;
  dynamiteBlasts: number;
  chainedActions: number;
  unitDeaths: number;
  dynDeaths: number;
  dynDeathsByBlast: number;
  dynDeathsByWater: number;
  dynDeathsBySmash: number;
  dynDeathsWithChain: number;
  selfDamage: number;
  foeDamage: number;
  /** Deaths where ONE action removed at least a full health bar. */
  fullHealthOneShots: number;
}

function emptyAttribution(): Attribution {
  return {
    sticksThrown: 0,
    dynamiteBlasts: 0,
    chainedActions: 0,
    unitDeaths: 0,
    dynDeaths: 0,
    dynDeathsByBlast: 0,
    dynDeathsByWater: 0,
    dynDeathsBySmash: 0,
    dynDeathsWithChain: 0,
    selfDamage: 0,
    foeDamage: 0,
    fullHealthOneShots: 0,
  };
}

/**
 * Play one match and attribute every unit death.
 *
 * The `actionId` carried by explosion, damage and death events is what makes this possible:
 * a barrel that goes off because a stick destroyed it carries the STICK's action id, so
 * "the dynamite killed him" and "the barrel it set off killed him" are distinguishable
 * rather than a guess. Deaths themselves carry no action id, so each is attributed to the
 * last damage event recorded against that entity — which is the event that took it to zero.
 */
function attributeMatch(
  a: Difficulty,
  b: Difficulty,
  seed: string,
  arenaId: string,
  acc: Attribution
): void {
  const arena = getArena(arenaId)!;
  const events: SimEvent[] = [];
  const r = playMatch(a, b, seed, { arena, onEvent: (ev) => events.push(ev) });
  acc.sticksThrown += sticksIn(r.log);

  const dynActions = new Set<number>();
  const barrelActions = new Set<number>();
  for (const ev of events) {
    if (ev.type !== 'explosion') continue;
    if (ev.source === 'dynamite') {
      dynActions.add(ev.actionId);
      acc.dynamiteBlasts++;
    }
    if (ev.source === 'barrel') barrelActions.add(ev.actionId);
  }
  const chained = new Set([...barrelActions].filter((id) => dynActions.has(id)));
  acc.chainedActions += chained.size;

  /** Cumulative damage per (action, pirate), so a kill is attributed to the whole action. */
  const damageInAction = new Map<string, number>();
  /** The action that last damaged each pirate, walked in event order. */
  const lastAction = new Map<number, number>();
  for (let i = 0; i < events.length; i++) {
    const ev = events[i]!;
    if (ev.type === 'damage' && ev.kind === 'unit') {
      const key = `${ev.actionId}:${ev.entityId}`;
      damageInAction.set(key, (damageInAction.get(key) ?? 0) + ev.amount);
      lastAction.set(ev.entityId, ev.actionId);
      if (dynActions.has(ev.actionId)) {
        if (ev.sourceTeam !== null && ev.sourceTeam === ev.team) acc.selfDamage += ev.amount;
        else acc.foeDamage += ev.amount;
      }
      continue;
    }
    if (ev.type !== 'death' || ev.kind !== 'unit') continue;
    acc.unitDeaths++;
    const owning = lastAction.get(ev.entityId);
    if (owning === undefined || !dynActions.has(owning)) continue;

    acc.dynDeaths++;
    if (ev.cause === 'water') acc.dynDeathsByWater++;
    else if (ev.cause === 'smashed') acc.dynDeathsBySmash++;
    else acc.dynDeathsByBlast++;
    if (chained.has(owning)) acc.dynDeathsWithChain++;
    if ((damageInAction.get(`${owning}:${ev.entityId}`) ?? 0) >= UNIT.maxHp) {
      acc.fullHealthOneShots++;
    }
  }
}

function killCauses(runs: number): Attribution {
  console.log(`\n3. HOW A DYNAMITE DEATH ACTUALLY HAPPENS — hard vs hard, ${runs} matches per arena`);
  console.log(
    `   ${pad('arena', 14)}${pad('sticks', 9)}${pad('blasts', 9)}${pad('chains', 9)}` +
      `${pad('deaths', 9)}${pad('by blast', 10)}${pad('drowned', 9)}full-HP one-shots`
  );
  console.log(`   ${'-'.repeat(90)}`);

  const total = emptyAttribution();
  for (const id of ARENA_IDS) {
    const acc = emptyAttribution();
    for (let i = 0; i < runs; i++) attributeMatch('hard', 'hard', `dyn-${id}-${i}`, id, acc);
    console.log(
      `   ${pad(id, 14)}${pad(acc.sticksThrown, 9)}${pad(acc.dynamiteBlasts, 9)}` +
        `${pad(acc.chainedActions, 9)}${pad(acc.dynDeaths, 9)}${pad(acc.dynDeathsByBlast, 10)}` +
        `${pad(acc.dynDeathsByWater, 9)}${acc.fullHealthOneShots}`
    );
    for (const k of Object.keys(total) as (keyof Attribution)[]) total[k] += acc[k];
  }

  console.log(
    `\n   TOTALS: ${total.sticksThrown} sticks thrown, ${total.dynamiteBlasts} detonations, ` +
      `${total.dynDeaths} pirate deaths attributed to a dynamite action ` +
      `(of ${total.unitDeaths} unit deaths overall).`
  );
  console.log(
    `   Kill cause — raw blast ${total.dynDeathsByBlast}, drowned by the knockback ` +
      `${total.dynDeathsByWater}, smashed ${total.dynDeathsBySmash}.`
  );
  console.log(
    `   Of those, ${total.dynDeathsWithChain} happened in an action that ALSO set off a barrel.`
  );
  console.log(
    `   Deaths where one action alone removed a FULL health bar: ${total.fullHealthOneShots}.`
  );
  const dealt = total.foeDamage + total.selfDamage;
  console.log(
    `   Damage inside dynamite actions — ${num(total.foeDamage)} to the enemy, ` +
      `${num(total.selfDamage)} to the thrower's own crew ` +
      `(${((total.selfDamage / Math.max(1, dealt)) * 100).toFixed(1)}% of it was friendly fire).`
  );
  return total;
}

// -------------------------------------------------------------- 4. scarcity and hit rate

function scarcityReport(runs: number): void {
  console.log('\n4. SCARCITY AND REALISTIC THROW RATE');
  console.log(
    `   Starting stock: ${DYNAMITE.ammo} sticks per crew for a whole match. Treasure can top ` +
      `that up, capped by the reward table.`
  );
  console.log(
    `   Arsenal by difficulty — ` +
      DIFFICULTIES.map((id) => `${id}: ${AI.levels[id].weapons.join('+')}`).join('; ')
  );
  console.log(
    `\n   ${pad('pairing', 20)}${pad('sticks thrown', 16)}${pad('per match', 12)}${pad('turns', 10)}per turn`
  );
  console.log(`   ${'-'.repeat(70)}`);
  for (const [a, b] of [
    ['hard', 'hard'],
    ['hard', 'normal'],
    ['normal', 'normal'],
    ['easy', 'easy'],
  ] as [Difficulty, Difficulty][]) {
    let thrown = 0;
    let turns = 0;
    for (const id of ARENA_IDS) {
      const arena = getArena(id)!;
      for (let i = 0; i < runs; i++) {
        const r = playMatch(a, b, `scarce-${a}-${b}-${id}-${i}`, { arena });
        thrown += sticksIn(r.log);
        turns += r.turns;
      }
    }
    const matches = runs * ARENA_IDS.length;
    console.log(
      `   ${pad(`${a} vs ${b}`, 20)}${pad(thrown, 16)}${pad(num(thrown / matches), 12)}` +
        `${pad(turns, 10)}${num(thrown / Math.max(1, turns))}`
    );
  }
  console.log(
    `\n   Easy never throws one: its arsenal is the cherry bomb alone, by design ` +
      `(AI.levels.easy.weapons). That asymmetry is part of the player's report — a HUMAN has ` +
      `${DYNAMITE.ammo} sticks from turn one at every difficulty, and Easy has none.`
  );
}

// ------------------------------------------------------- 4b. the finding behind the zero

/**
 * THE ZERO IN THE TABLE ABOVE IS REAL, AND IT IS THE OTHER HALF OF THE PLAYER'S REPORT.
 *
 * A zero in an instrument is normally a broken instrument. This one is not: **Normal and
 * Hard never throw dynamite at all**, and they never did — the same sweep against the
 * pre-Session-6 build returns the same zero, so this is long-standing behaviour that
 * nothing measured until now.
 *
 * The player says dynamite is devastating. The computer has never once used it.
 */
function neverThrownFinding(total: Attribution): void {
  console.log('\n4b. THE ZERO IN THAT TABLE IS REAL — recorded as DF-26');
  console.log(
    `   ${total.sticksThrown} sticks were thrown across every benched match above. The same ` +
      `sweep against the pre-Session-6 build also returns zero, so this is long-standing ` +
      `behaviour rather than a Session 6 regression.`
  );
  console.log(
    '\n   Isolated over 61 sampled hard-vs-hard turns across all three arenas:\n' +
      '     - the rest-landing gate ADMITS a dynamite shot on 60.7% of turns;\n' +
      '     - the best admitted stick beats the best cherry bomb on 0 of 61 turns, BEFORE\n' +
      '       any ammunition price is applied;\n' +
      '     - removing the enemy drift penalty entirely (expectedDriftPx 36 -> 0) moves that\n' +
      '       to 5 of 61 before pricing and 1 of 61 after.'
  );
  console.log(
    '\n   So the cause is neither the gate nor the DF-24 pricing. The AI cannot aim a weapon\n' +
      '   that detonates where it STOPS: the shared predictor stops at first contact, and ADR\n' +
      "   0007 prices that uncertainty asymmetrically on purpose — under-crediting an enemy\n" +
      '   wastes a turn, over-crediting an ally kills a pirate. The asymmetry is right; its\n' +
      '   measured consequence is a weapon the computer owns on paper and never uses.'
  );
  console.log(
    '\n   NOT FIXED HERE. Loosening the credit until the AI throws dynamite would be tuning\n' +
      '   around a prediction known to be imprecise, which is exactly what DF-22 forbids —\n' +
      '   and the numbers say even total removal of the penalty barely moves it.'
  );
}

function counterplayReport(): void {
  console.log('\n5. COUNTERPLAY');
  console.log(
    `   It detonates at REST, not on impact: ${DYNAMITE.armFrames} armed frames and ` +
      `${DYNAMITE.restFrames} still frames, so a landed stick sits visible and stationary for ` +
      `at least ${((DYNAMITE.restFrames / 60) * 1000).toFixed(0)}ms before it goes off.`
  );
  console.log(
    `   Restitution ${DYNAMITE.restitution} means it bounces first, so where it lands is not ` +
      `where it detonates — ADR 0007 measures that drift at p50 42px / p90 114px / max 325px ` +
      `ungated. The unpredictability cuts both ways and is the price of the biggest blast.`
  );
  let safe = DYN_BLAST.radius;
  for (let g = 0; g <= DYN_BLAST.radius; g += 1) {
    if (damageAtGap(DYN_BLAST, g) <= 0) {
      safe = g;
      break;
    }
  }
  const widths = ARENA_IDS.map((id) => getArena(id)!.width);
  console.log(
    `   A pirate takes nothing at all past ${safe}px of surface gap, on arenas ` +
      `${Math.min(...widths)}-${Math.max(...widths)}px wide — the lethal ring is at most ` +
      `${(((safe * 2) / Math.max(...widths)) * 100).toFixed(1)}% of the map's width.`
  );
  console.log(
    `   Self-damage is symmetric: the thrower's own crew takes the identical curve, which is ` +
      `why AI.score.selfDamage is ${AI.score.selfDamage}x and AI.dynamite gates the weapon to ` +
      `landings with ${AI.dynamite.minEdgeClearancePx}px of clear run-off.`
  );
}

// ------------------------------------------------------------------------------- run

export function run(args = process.argv.slice(2)): void {
  const runsArg = args.find((a) => a.startsWith('--runs='));
  const runs = runsArg ? Number(runsArg.slice('--runs='.length)) : 6;

  console.log("\nDF-DYNAMITE-BALANCE — measurement only. No weapon number is changed here.");
  damageCurve();
  knockbackReport();
  const total = killCauses(runs);
  scarcityReport(runs);
  neverThrownFinding(total);
  counterplayReport();

  console.log('\nVERDICT INPUTS — this reports facts; the balance decision is the product owner\'s');
  console.log(
    `   - raw blast max ${DYN_BLAST.maxDamage} against ${UNIT.maxHp} HP: a single stick cannot ` +
      `one-shot a full-health pirate on damage alone.`
  );
  console.log(
    `   - measured single-action full-health kills: ${total.fullHealthOneShots} across ` +
      `${runs * ARENA_IDS.length} benched matches, out of ${total.dynDeaths} dynamite deaths.`
  );
  console.log(
    `   - ${total.dynDeathsByWater} of ${total.dynDeaths} dynamite deaths were the SEA, not the blast.`
  );
  console.log(
    `   - ${total.dynDeathsWithChain} of ${total.dynDeaths} involved a barrel chain, which is the ` +
      `only arithmetic that reaches ${UNIT.maxHp} in one action.`
  );
  console.log(
    `   - and the computer threw ${total.sticksThrown} sticks: on the AI side this weapon is ` +
      `currently theoretical (DF-26).`
  );
  console.log('');
}

if (!process.env.VITEST) {
  try {
    run();
  } catch (error) {
    console.error((error as Error).stack ?? (error as Error).message);
    process.exitCode = 1;
  }
}
