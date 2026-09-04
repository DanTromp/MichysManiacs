#!/usr/bin/env vite-node
/**
 * `npm run ai:matrix` — the Session 6 difficulty instrument.
 *
 * `npm run ai:bench:all` is a GATE: 12 seeds a pairing, fail-closed on stalls and refusals.
 * It is the right shape for CI and the wrong shape for the question Session 6 has to
 * answer, which is *"are Easy, Normal and Hard actually three different opponents, and is
 * any of them side-biased?"* At n=12 a 7-5 result is noise; Milestone 2's own baseline says
 * so ("Do not rank Normal vs Hard from the current AI bench").
 *
 * So this runs a substantially larger deterministic seed set and reports, with margins as
 * numbers rather than as booleans:
 *
 *  - every difficulty pairing FROM BOTH SIDES, aggregated, with a binomial standard error
 *    so "Hard beat Normal 58-42" can be read against how much of that is chance;
 *  - mirror side bias per arena, which is the only clean read on first-mover advantage;
 *  - the decision-quality counters from `tests/helpers/match.ts`: dead turns, wasted moves,
 *    drownings, self-kills, forfeits, and finishable enemies left standing;
 *  - treasure split into approach, collection and post-collection SPENDING, which is the
 *    DF-24 question and cannot be answered by an aggregate win rate;
 *  - worst single decision in milliseconds, against the frame budget.
 *
 * Usage:
 *   npm run ai:matrix                 # 40 seeds per pairing per arena (1080 matches)
 *   npm run ai:matrix -- --runs=12    # quick pass
 *   npm run ai:matrix -- --arenas=powder-run
 */
import { playMatch, WASTED_MOVE_PX, type MatchResult } from '../tests/helpers/match';
import { ARENA_IDS, getArena } from '../src/game/arenas';
import { AI, DIFFICULTIES, type Difficulty } from '../src/config/tuning';

const pad = (v: string | number, n: number): string => String(v).padEnd(n);
const rpad = (v: string | number, n: number): string => String(v).padStart(n);
const num = (v: number, d = 2): string => (Number.isFinite(v) ? v.toFixed(d) : 'n/a');
const pct = (n: number, d: number): string => (d === 0 ? 'n/a' : `${((n / d) * 100).toFixed(1)}%`);

interface Cell {
  wins: number;
  losses: number;
  draws: number;
  stalls: number;
  games: number;
  turns: number;
  worstMs: number;
}

function emptyCell(): Cell {
  return { wins: 0, losses: 0, draws: 0, stalls: 0, games: 0, turns: 0, worstMs: 0 };
}

interface Behaviour {
  turns: number;
  deadTurns: number;
  moves: number;
  wastedMoves: number;
  moveDistancePx: number;
  drownings: number;
  selfKills: number;
  forfeits: number;
  finishableChances: number;
  finishableSurvived: number;
  damageDealt: number;
}

function emptyBehaviour(): Behaviour {
  return {
    turns: 0,
    deadTurns: 0,
    moves: 0,
    wastedMoves: 0,
    moveDistancePx: 0,
    drownings: 0,
    selfKills: 0,
    forfeits: 0,
    finishableChances: 0,
    finishableSurvived: 0,
    damageDealt: 0,
  };
}

/**
 * Fold one team's half of a match into that difficulty's behaviour profile.
 *
 * Split by DIFFICULTY rather than by team, because "does Hard make fewer wasted moves than
 * Easy" is the question, and a team index answers a different one.
 */
function foldBehaviour(b: Behaviour, r: MatchResult, side: 0 | 1): void {
  const other = side === 0 ? 1 : 0;
  b.turns += Math.ceil(r.turns / 2);
  b.deadTurns += r.blunders.deadTurns[side]!;
  b.moves += r.blunders.moves[side]!;
  b.wastedMoves += r.blunders.wastedMoves[side]!;
  b.moveDistancePx += r.blunders.moveDistancePx[side]!;
  b.drownings += r.blunders.drownings[side]!;
  b.selfKills += r.selfKills[side]!;
  b.forfeits += r.forfeits[side]!;
  b.finishableChances += r.blunders.finishableChances[side]!;
  b.finishableSurvived += r.blunders.finishableSurvived[side]!;
  b.damageDealt += r.startHp[other]! - r.finalHp[other]!;
}

interface TreasurePhases {
  dropped: number;
  approached: number;
  collected: number;
  awarded: number;
  shotsBefore: number;
  shotsAfter: number;
  turnsBefore: number;
  turnsAfter: number;
  seekDeaths: number;
}

export function run(args = process.argv.slice(2)): void {
  const runsArg = args.find((a) => a.startsWith('--runs='));
  const runs = runsArg ? Number(runsArg.slice('--runs='.length)) : 40;
  const arenaArg = args.find((a) => a.startsWith('--arenas='));
  const arenaIds = arenaArg
    ? arenaArg.slice('--arenas='.length).split(',').map((s) => s.trim())
    : [...ARENA_IDS];

  console.log(
    `\nAI MATRIX — ${runs} seeds per pairing per arena, ` +
      `${runs * DIFFICULTIES.length * DIFFICULTIES.length * arenaIds.length} matches\n`
  );

  /** Head-to-head, keyed `a>b`, aggregated over BOTH orientations and every arena. */
  const head = new Map<string, Cell>();
  /** Mirror results per arena, so first-mover advantage is visible on its own. */
  const mirror = new Map<string, Cell>();
  const behaviour = new Map<Difficulty, Behaviour>(
    DIFFICULTIES.map((d) => [d, emptyBehaviour()] as const)
  );
  const treasure: TreasurePhases = {
    dropped: 0,
    approached: 0,
    collected: 0,
    awarded: 0,
    shotsBefore: 0,
    shotsAfter: 0,
    turnsBefore: 0,
    turnsAfter: 0,
    seekDeaths: 0,
  };
  let totalStalls = 0;
  const stalledSeeds: string[] = [];
  /** Turns and finite throws bucketed by the acting crew's stock — the DF-24 instrument. */
  const stockBuckets: Record<number, { turns: number; throws: number }> = {};
  let totalRefusals = 0;
  let worstMs = 0;
  let games = 0;
  /** First two driver lines per team, so a repeated opening is visible as a count. */
  const openings = new Map<Difficulty, Map<string, number>>(
    DIFFICULTIES.map((d) => [d, new Map<string, number>()] as const)
  );

  for (const id of arenaIds) {
    const arena = getArena(id);
    if (!arena) throw new Error(`unknown arena "${id}"`);
    for (const a of DIFFICULTIES) {
      for (const b of DIFFICULTIES) {
        for (let i = 0; i < runs; i++) {
          const r = playMatch(a, b, `matrix-${a}-${b}-${i}`, { arena });
          games++;
          if (r.stalled) {
            totalStalls++;
            stalledSeeds.push(`${id} ${a} vs ${b} seed ${i} (hp ${r.finalHp.map((h) => h.toFixed(1)).join('/')})`);
          }
          totalRefusals += r.refusals.length;
          worstMs = Math.max(worstMs, r.worstDecisionMs);

          for (const [stock, cell] of Object.entries(r.blunders.finiteThrowsByStock)) {
            const bucket = (stockBuckets[Number(stock)] ??= { turns: 0, throws: 0 });
            bucket.turns += cell.turns;
            bucket.throws += cell.throws;
          }

          // Head to head, always recorded from `a`'s point of view; the reversed pairing
          // supplies the other orientation, so the aggregate is side-free by construction.
          const key = `${a}>${b}`;
          const cell = head.get(key) ?? emptyCell();
          cell.games++;
          cell.turns += r.turns;
          cell.worstMs = Math.max(cell.worstMs, r.worstDecisionMs);
          if (r.stalled) cell.stalls++;
          if (r.draw) cell.draws++;
          else if (r.winner === 0) cell.wins++;
          else if (r.winner === 1) cell.losses++;
          head.set(key, cell);

          if (a === b) {
            const mkey = `${id}/${a}`;
            const m = mirror.get(mkey) ?? emptyCell();
            m.games++;
            if (r.draw) m.draws++;
            else if (r.winner === 0) m.wins++;
            else m.losses++;
            mirror.set(mkey, m);
          }

          foldBehaviour(behaviour.get(a)!, r, 0);
          foldBehaviour(behaviour.get(b)!, r, 1);

          treasure.dropped += r.treasure.dropped;
          treasure.approached += r.treasure.seekAttempts[0] + r.treasure.seekAttempts[1];
          treasure.collected += r.treasure.collected[0] + r.treasure.collected[1];
          treasure.awarded += r.treasure.awarded[0] + r.treasure.awarded[1];
          treasure.shotsBefore += r.treasure.finiteShotsBefore[0] + r.treasure.finiteShotsBefore[1];
          treasure.shotsAfter += r.treasure.finiteShotsAfter[0] + r.treasure.finiteShotsAfter[1];
          treasure.turnsBefore += r.treasure.turnsBefore[0] + r.treasure.turnsBefore[1];
          treasure.turnsAfter += r.treasure.turnsAfter[0] + r.treasure.turnsAfter[1];
          treasure.seekDeaths += r.treasure.seekDeaths[0] + r.treasure.seekDeaths[1];

          for (const [side, diff] of [
            [0, a],
            [1, b],
          ] as [number, Difficulty][]) {
            const mine = r.log.filter((l) => l.includes(`p${side + 1}:`)).slice(0, 2);
            const sig = mine.map((l) => l.replace(/\(-?[\d.]+ -> -?[\d.]+\)/, '').replace(/[\d.]+ to (them|us)/g, '')).join(' | ');
            const map = openings.get(diff)!;
            map.set(sig, (map.get(sig) ?? 0) + 1);
          }
        }
      }
    }
  }

  // ------------------------------------------------------------------ head to head
  console.log('HEAD TO HEAD — aggregated over both orientations and every arena');
  console.log(
    `  ${pad('pairing', 22)}${rpad('games', 7)}${rpad('A wins', 9)}${rpad('B wins', 9)}` +
      `${rpad('draws', 7)}${rpad('A win%', 9)}${rpad('+/- 1se', 9)}${rpad('avg turns', 11)}`
  );
  console.log(`  ${'-'.repeat(83)}`);
  for (let i = 0; i < DIFFICULTIES.length; i++) {
    for (let j = 0; j < DIFFICULTIES.length; j++) {
      if (i >= j) continue;
      const a = DIFFICULTIES[i]!;
      const b = DIFFICULTIES[j]!;
      // `a` as team 0 plus `a` as team 1 (which is the reversed cell's losses).
      const fwd = head.get(`${a}>${b}`) ?? emptyCell();
      const rev = head.get(`${b}>${a}`) ?? emptyCell();
      const aWins = fwd.wins + rev.losses;
      const bWins = fwd.losses + rev.wins;
      const draws = fwd.draws + rev.draws;
      const n = fwd.games + rev.games;
      const decided = aWins + bWins;
      const p = decided === 0 ? NaN : aWins / decided;
      const se = decided === 0 ? NaN : Math.sqrt((p * (1 - p)) / decided);
      console.log(
        `  ${pad(`${a} vs ${b}`, 22)}${rpad(n, 7)}${rpad(aWins, 9)}${rpad(bWins, 9)}` +
          `${rpad(draws, 7)}${rpad(pct(aWins, decided), 9)}${rpad(num(se * 100, 1) + '%', 9)}` +
          `${rpad(num((fwd.turns + rev.turns) / Math.max(1, n), 1), 11)}`
      );
    }
  }
  console.log(
    '\n  Read the margin, not the winner: a 1se band of ~1.5% means a 10-point gap is real ' +
      'and a 3-point gap is not.'
  );

  // ------------------------------------------------------------------- mirror bias
  console.log('\nMIRROR SIDE BIAS — identical difficulties, so any gap is who moves first');
  console.log(
    `  ${pad('arena / difficulty', 30)}${rpad('games', 7)}${rpad('t0', 6)}${rpad('t1', 6)}` +
      `${rpad('draws', 7)}${rpad('t0 win%', 10)}${rpad('+/- 1se', 9)}`
  );
  console.log(`  ${'-'.repeat(75)}`);
  let worstBias = 0;
  for (const [key, m] of [...mirror.entries()].sort()) {
    const decided = m.wins + m.losses;
    const p = decided === 0 ? NaN : m.wins / decided;
    const se = decided === 0 ? NaN : Math.sqrt((p * (1 - p)) / decided);
    if (Number.isFinite(p)) worstBias = Math.max(worstBias, Math.abs(p - 0.5));
    console.log(
      `  ${pad(key, 30)}${rpad(m.games, 7)}${rpad(m.wins, 6)}${rpad(m.losses, 6)}` +
        `${rpad(m.draws, 7)}${rpad(pct(m.wins, decided), 10)}${rpad(num(se * 100, 1) + '%', 9)}`
    );
  }
  console.log(`\n  Worst deviation from an even split: ${num(worstBias * 100, 1)} points.`);

  // -------------------------------------------------------------------- behaviour
  console.log('\nDECISION QUALITY — per difficulty, over every match it played, either side');
  console.log(
    `  ${pad('difficulty', 12)}${rpad('turns', 8)}${rpad('dead%', 8)}${rpad('moves', 8)}` +
      `${rpad('wasted%', 9)}${rpad('avg move px', 13)}${rpad('drowned', 9)}${rpad('self-kills', 12)}` +
      `${rpad('forfeits', 10)}${rpad('left finishable', 17)}${rpad('dmg/turn', 10)}`
  );
  console.log(`  ${'-'.repeat(116)}`);
  for (const d of DIFFICULTIES) {
    const b = behaviour.get(d)!;
    console.log(
      `  ${pad(d, 12)}${rpad(b.turns, 8)}${rpad(pct(b.deadTurns, b.turns), 8)}` +
        `${rpad(b.moves, 8)}${rpad(pct(b.wastedMoves, b.moves), 9)}` +
        `${rpad(num(b.moveDistancePx / Math.max(1, b.moves), 1), 13)}${rpad(b.drownings, 9)}` +
        `${rpad(b.selfKills, 12)}${rpad(b.forfeits, 10)}` +
        `${rpad(`${pct(b.finishableSurvived, b.finishableChances)} of ${b.finishableChances}`, 17)}` +
        `${rpad(num(b.damageDealt / Math.max(1, b.turns), 1), 10)}`
    );
  }
  console.log(
    `\n  "wasted" is a repositioning move that delivered the pirate less than ${WASTED_MOVE_PX}px ` +
      `from where he started.\n  "left finishable" is turns that began with an enemy already ` +
      `inside one cherry bomb of death and ended with him alive.`
  );

  // -------------------------------------------------------------- opening variety
  console.log('\nOPENING VARIETY — how often the same first two actions recur');
  for (const d of DIFFICULTIES) {
    const map = openings.get(d)!;
    const total = [...map.values()].reduce((a, b) => a + b, 0);
    const top = [...map.entries()].sort((a, b) => b[1] - a[1])[0];
    console.log(
      `  ${pad(d, 10)}${rpad(map.size, 5)} distinct openings over ${total} sides; ` +
        `most common ${pct(top?.[1] ?? 0, total)}`
    );
  }

  // -------------------------------------------------------------------- treasure
  console.log('\nTREASURE — approach, collection and SPENDING measured separately (DF-24)');
  console.log(`  chests dropped                 ${treasure.dropped}  (${pct(treasure.dropped, games)} of matches)`);
  console.log(
    `  approach: moves taken for one  ${treasure.approached}  ` +
      `(${num(treasure.approached / Math.max(1, games), 3)} per match, ` +
      `${treasure.seekDeaths} cost a pirate)`
  );
  console.log(
    `  collection: chests taken       ${treasure.collected}  (${pct(treasure.collected, treasure.dropped)} of drops), ` +
      `${treasure.awarded} rounds awarded`
  );
  const before = treasure.shotsBefore / Math.max(1, treasure.turnsBefore);
  const after = treasure.shotsAfter / Math.max(1, treasure.turnsAfter);
  console.log(
    `  spending: finite throws/turn   before ${num(before, 3)} (${treasure.shotsBefore} in ${treasure.turnsBefore})  ` +
      `after ${num(after, 3)} (${treasure.shotsAfter} in ${treasure.turnsAfter})`
  );
  console.log(
    `  spending change after collecting: ${after >= before ? '+' : ''}${num(((after - before) / Math.max(1e-9, before)) * 100, 1)}%` +
      '  — CONFOUNDED, see the stock table below: a crew gets only a couple of turns after ' +
      'collecting and they are endgame turns.'
  );

  // The unconfounded-by-collection form of the same question... except it is confounded a
  // different way, and saying so is the point. Stock correlates with MATCH PHASE: every
  // crew starts at 6 finite rounds, so the 6-bucket is full of opening turns where the
  // enemy is 1000px away and no shot is worth taking, while the 4-bucket is mid-match by
  // construction. This table is therefore DESCRIPTIVE, not evidence.
  console.log('\n  finite-weapon throws per turn, BY THE STOCK THE CREW WAS HOLDING');
  console.log(`    ${pad('rounds held', 14)}${rpad('turns', 9)}${rpad('throws', 9)}${rpad('per turn', 11)}`);
  console.log(`    ${'-'.repeat(43)}`);
  const stocks = Object.keys(stockBuckets)
    .map(Number)
    .sort((a, b) => a - b);
  let reported = 0;
  for (const stock of stocks) {
    const b = stockBuckets[stock]!;
    if (b.turns < 50) continue;
    reported++;
    console.log(
      `    ${pad(stock, 14)}${rpad(b.turns, 9)}${rpad(b.throws, 9)}${rpad(num(b.throws / b.turns, 3), 11)}`
    );
  }
  console.log(
    `\n    ${reported} buckets had a large enough population to print (floor 50 turns).`
  );
  console.log(
    '    READ THIS AS DESCRIPTIVE ONLY. Every crew starts on 6 finite rounds, so the stock a\n' +
      '    crew holds is a proxy for how far into the match it is: the 6-bucket is full of\n' +
      '    opening turns with the enemy 1000px away, and a crew only reaches the 4-bucket by\n' +
      '    having already spent two rounds in a fight. Neither this table nor the\n' +
      '    before/after split above can separate the price of a round from the phase of the\n' +
      '    match, because in a real match those two move together.\n' +
      '\n' +
      '    The CONTROLLED evidence for DF-24 is `tests/ai-scenarios.test.ts` — one board, one\n' +
      '    enemy, one predicted outcome, and only the stock varied. That is the only form in\n' +
      '    which the question has a clean answer, and all six of its assertions fail against a\n' +
      '    restored flat cost.'
  );

  // ---------------------------------------------------------------------- totals
  console.log('\nTOTALS');
  console.log(`  matches ${games}   stalls ${totalStalls}   refused actions ${totalRefusals}`);
  if (stalledSeeds.length > 0) {
    console.log('  undecided at the turn cap:');
    for (const s of stalledSeeds) console.log(`    ${s}`);
  }
  console.log(
    `  worst single decision ${num(worstMs, 1)}ms   frame-slice budget ` +
      `${AI.search.previewsPerTick} previews/tick, hard ceiling ${AI.search.maxPreviews}`
  );
  // FAILS CLOSED, exactly like `ai:bench:all`. A stall is a match the AI could not finish,
  // and this instrument exists to find the ones a 324-game gate does not reach — softening
  // it the moment it found some would be the twelfth instrument in this project to report
  // success while measuring the wrong thing.
  if (totalStalls > 0 || totalRefusals > 0) {
    console.error(
      `\nAI MATRIX FAILED: ${totalStalls} stall(s) and ${totalRefusals} refused action(s) ` +
        `over ${games} matches (${((totalStalls / games) * 100).toFixed(2)}% stalled).\n`
    );
    process.exitCode = 1;
    return;
  }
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
