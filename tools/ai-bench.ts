#!/usr/bin/env vite-node
/**
 * `npm run ai:bench [runs]` — the AI measurement bench.
 *
 * Plays whole matches headlessly at the game's fixed 1/60 timestep and reports what
 * actually happens: who wins, how long it takes, how often the AI blows up its own crew,
 * how often it forfeits, and how long its worst single decision takes.
 *
 * It drives the REAL `AiDriver` through `tests/helpers/match.ts`, which is the same runner
 * `tests/ai.test.ts` uses and the same state machine `ArenaScene` drives. A bench with its
 * own private turn loop would be measuring a game that does not ship.
 *
 * The headline question this exists to answer: does Easy actually lose, and does Hard
 * actually win?
 */
import { playMatch } from '../tests/helpers/match';
import { DIFFICULTIES, type Difficulty } from '../src/config/tuning';

const runs = Number(process.argv[process.argv.length - 1]) || 12;
const pad = (v: string | number, n: number): string => String(v).padStart(n);

// `npm run ai:bench log hard normal` prints one match, turn by turn, instead of a table.
const logIndex = process.argv.indexOf('log');
if (logIndex >= 0) {
  const a = (process.argv[logIndex + 1] ?? 'hard') as Difficulty;
  const b = (process.argv[logIndex + 2] ?? 'hard') as Difficulty;
  const seed = process.argv[logIndex + 3] ?? 'log-1';
  const r = playMatch(a, b, seed);
  console.log(`\n${a} (P1) vs ${b} (P2)   seed "${seed}"\n`);
  for (const line of r.log) console.log(`  ${line}`);
  console.log(
    `\n  winner ${r.winner}  draw ${r.draw}  turns ${r.turns}  ` +
      `hp ${r.startHp.join('/')} -> ${r.finalHp.join('/')}  ` +
      `self-kills ${r.selfKills.join('/')}  forfeits ${r.forfeits.join('/')}\n`
  );
  process.exit(0);
}

console.log(`\nAI BENCH — ${runs} matches per pairing\n`);
console.log(
  'team0 vs team1        t0 wins  t1 wins  draws  stalls  avg turns  self-kills  forfeits' +
    '  dmg/turn t0  t1  worst ms'
);
console.log('-'.repeat(120));

const pairings: [Difficulty, Difficulty][] = [];
for (const a of DIFFICULTIES) for (const b of DIFFICULTIES) pairings.push([a, b]);

const allRefusals: string[] = [];

for (const [a, b] of pairings) {
  let w0 = 0;
  let w1 = 0;
  let draws = 0;
  let stalls = 0;
  let turns = 0;
  let sk0 = 0;
  let sk1 = 0;
  let ff = 0;
  let worst = 0;
  let dealt0 = 0;
  let dealt1 = 0;

  for (let i = 0; i < runs; i++) {
    const seed = `bench-${a}-${b}-${i}`;
    const r = playMatch(a, b, seed);
    if (r.draw) draws++;
    else if (r.winner === 0) w0++;
    else if (r.winner === 1) w1++;
    if (r.stalled) stalls++;
    turns += r.turns;
    sk0 += r.selfKills[0];
    sk1 += r.selfKills[1];
    ff += r.forfeits[0] + r.forfeits[1];
    worst = Math.max(worst, r.worstDecisionMs);
    // Damage each side inflicted on the other, per turn it got.
    dealt0 += (r.startHp[1] - r.finalHp[1]) / Math.max(1, r.turns / 2);
    dealt1 += (r.startHp[0] - r.finalHp[0]) / Math.max(1, r.turns / 2);
    allRefusals.push(...r.refusals.map((x) => `[${seed}] ${x}`));
  }

  console.log(
    `${`${a} vs ${b}`.padEnd(22)}${pad(w0, 7)}${pad(w1, 9)}${pad(draws, 7)}${pad(stalls, 8)}` +
      `${pad((turns / runs).toFixed(1), 11)}${pad(`${sk0}/${sk1}`, 12)}${pad(ff, 10)}` +
      `${pad((dealt0 / runs).toFixed(1), 13)}${pad((dealt1 / runs).toFixed(1), 4)}` +
      `${pad(worst.toFixed(0), 10)}`
  );
}

console.log('');
if (allRefusals.length > 0) {
  console.log(`${allRefusals.length} REFUSED action(s) — the AI asked for something illegal:`);
  for (const r of [...new Set(allRefusals)].slice(0, 5)) console.log(`  ${r}`);
  console.log('');
}
