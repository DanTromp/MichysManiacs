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
import { validateArena, type Arena } from '../src/game/arena';
import { ARENA_IDS, getArena } from '../src/game/arenas';

const pad = (v: string | number, n: number): string => String(v).padStart(n);

interface BenchArena {
  id: string;
  arena: Arena;
}

export function resolveBenchArenas(value?: string, strict = false): BenchArena[] {
  const requested = value?.split(',').map((id) => id.trim()).filter(Boolean);
  const ids = requested?.length ? requested : ['two-sisters'];
  if (ids.includes('all') && ids.length > 1) {
    throw new Error('Arena ID "all" cannot be combined with explicit arena IDs');
  }
  const expanded = ids.includes('all') ? [...ARENA_IDS] : ids;
  const unknown = expanded.filter((id) => getArena(id) === null);
  if (unknown.length > 0) {
    throw new Error(
      `Unknown arena ID: ${unknown.join(', ')}. Available arenas: ${ARENA_IDS.join(', ')}`
    );
  }

  const arenas: BenchArena[] = [];
  for (const id of expanded) {
    const arena = getArena(id)!;
    try {
      validateArena(arena);
      arenas.push({ id, arena });
    } catch (error) {
      // A silent skip is how a "9 pairings, 0 stalls" line can be reported for an arena
      // that was never actually benched. Under --strict that is a failure, not a warning.
      if (strict || !ids.includes('all')) throw error;
      console.warn(`Skipping invalid arena "${id}": ${(error as Error).message}`);
    }
  }
  return arenas;
}

function arenaArg(args: string[]): string | undefined {
  const inline = args.find((arg) => arg.startsWith('--arenas='));
  if (inline) return inline.slice('--arenas='.length);
  const index = args.indexOf('--arenas');
  return index >= 0 ? args[index + 1] : undefined;
}

export function run(args = process.argv.slice(2)): void {
  const requestedArenas = arenaArg(args);
  const strict = args.includes('--strict');
  if (!requestedArenas) {
    console.log(
      'Arena not specified; using Two Sisters (run with --arenas=... for cross-arena)'
    );
  }
  const arenas = resolveBenchArenas(requestedArenas, strict);
  const positional = args.filter(
    (arg, index) =>
      arg !== '--arenas' &&
      !arg.startsWith('--arenas=') &&
      (index === 0 || args[index - 1] !== '--arenas')
  );
  const runs = Number(positional[positional.length - 1]) || 12;

  // `npm run ai:bench log hard normal` prints one match, turn by turn, instead of a table.
  const logIndex = positional.indexOf('log');
  if (logIndex >= 0) {
    const a = (positional[logIndex + 1] ?? 'hard') as Difficulty;
    const b = (positional[logIndex + 2] ?? 'hard') as Difficulty;
    const seed = positional[logIndex + 3] ?? 'log-1';
    const selected = arenas[0]!;
    const r = playMatch(a, b, seed, { arena: selected.arena });
    console.log(`\n${a} (P1) vs ${b} (P2)   arena "${selected.id}"   seed "${seed}"\n`);
    for (const line of r.log) console.log(`  ${line}`);
    console.log(
      `\n  winner ${r.winner}  draw ${r.draw}  turns ${r.turns}  ` +
        `hp ${r.startHp.join('/')} -> ${r.finalHp.join('/')}  ` +
        `self-kills ${r.selfKills.join('/')}  forfeits ${r.forfeits.join('/')}\n`
    );
    return;
  }

  console.log(`\nAI BENCH — ${runs} matches per pairing\n`);
  console.log(
    'arena         team0 vs team1        t0 wins  t1 wins  draws  stalls  avg turns  ' +
      'self-kills  forfeits  dmg/turn t0  t1  worst ms'
  );
  console.log('-'.repeat(134));

  const pairings: [Difficulty, Difficulty][] = [];
  for (const a of DIFFICULTIES) for (const b of DIFFICULTIES) pairings.push([a, b]);
  const allRefusals: string[] = [];
  let totalStalls = 0;

  /**
   * Treasure, aggregated across the whole run.
   *
   * Four questions, which are the four Session 5 owes this bench: does the computer try for
   * chests, does it succeed, does trying get its pirates killed, and does having the
   * ammunition change what it spends. The last one is answered by comparing finite-weapon
   * throws per turn in matches where a crew collected against matches where nobody did —
   * a within-bench control, because "it used 3.1 sticks of dynamite" means nothing without
   * something to compare it to.
   */
  const treasure = {
    dropped: 0,
    collected: 0,
    awarded: 0,
    attempts: 0,
    deaths: 0,
    /** Finite-weapon throws and turns, split by whether that crew had collected yet. */
    shotsBefore: 0,
    shotsAfter: 0,
    turnsBefore: 0,
    turnsAfter: 0,
    turnsWithChest: 0,
    turnsWithoutChest: 0,
    matchesWithChest: 0,
    matchesWithoutChest: 0,
    /** Of the matches where exactly one crew collected, how often that crew won / lost / drew. */
    collectorWon: 0,
    collectorLost: 0,
    collectorDrew: 0,
  };

  for (const { id, arena } of arenas) {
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
        const r = playMatch(a, b, seed, { arena });
        if (r.draw) draws++;
        else if (r.winner === 0) w0++;
        else if (r.winner === 1) w1++;
        if (r.stalled) stalls++;
        turns += r.turns;
        sk0 += r.selfKills[0];
        sk1 += r.selfKills[1];
        ff += r.forfeits[0] + r.forfeits[1];
        worst = Math.max(worst, r.worstDecisionMs);
        dealt0 += (r.startHp[1] - r.finalHp[1]) / Math.max(1, r.turns / 2);
        dealt1 += (r.startHp[0] - r.finalHp[0]) / Math.max(1, r.turns / 2);
        allRefusals.push(...r.refusals.map((x) => `[${id}/${seed}] ${x}`));

        const t = r.treasure;
        treasure.dropped += t.dropped;
        treasure.collected += t.collected[0] + t.collected[1];
        treasure.awarded += t.awarded[0] + t.awarded[1];
        treasure.attempts += t.seekAttempts[0] + t.seekAttempts[1];
        treasure.deaths += t.seekDeaths[0] + t.seekDeaths[1];
        treasure.shotsBefore += t.finiteShotsBefore[0] + t.finiteShotsBefore[1];
        treasure.shotsAfter += t.finiteShotsAfter[0] + t.finiteShotsAfter[1];
        treasure.turnsBefore += t.turnsBefore[0] + t.turnsBefore[1];
        treasure.turnsAfter += t.turnsAfter[0] + t.turnsAfter[1];
        if (t.collected[0] + t.collected[1] > 0) {
          treasure.matchesWithChest++;
          treasure.turnsWithChest += r.turns;
          // Only matches where exactly ONE crew collected can answer "does taking the chest
          // win the match" — if both took one, there is nothing to compare.
          const soleCollector =
            t.collected[0] > 0 && t.collected[1] === 0
              ? 0
              : t.collected[1] > 0 && t.collected[0] === 0
                ? 1
                : null;
          if (soleCollector !== null) {
            if (r.draw) treasure.collectorDrew++;
            else if (r.winner === soleCollector) treasure.collectorWon++;
            else treasure.collectorLost++;
          }
        } else {
          treasure.matchesWithoutChest++;
          treasure.turnsWithoutChest += r.turns;
        }
      }
      totalStalls += stalls;

      console.log(
        `${id.padEnd(14)}${`${a} vs ${b}`.padEnd(22)}${pad(w0, 7)}${pad(w1, 9)}` +
          `${pad(draws, 7)}${pad(stalls, 8)}${pad((turns / runs).toFixed(1), 11)}` +
          `${pad(`${sk0}/${sk1}`, 12)}${pad(ff, 10)}${pad((dealt0 / runs).toFixed(1), 13)}` +
          `${pad((dealt1 / runs).toFixed(1), 4)}${pad(worst.toFixed(0), 10)}`
      );
    }
  }

  const totalGames = runs * pairings.length * arenas.length;
  console.log(
    `\nTotal: ${totalGames} games across ${arenas.length} ` +
      `${arenas.length === 1 ? 'arena' : 'arenas'} × ${DIFFICULTIES.length} difficulties`
  );

  // ------------------------------------------------------------------------- treasure
  const pct = (n: number, d: number): string => (d === 0 ? 'n/a' : `${((n / d) * 100).toFixed(1)}%`);
  const per = (n: number, d: number): string => (d === 0 ? 'n/a' : (n / d).toFixed(3));
  console.log('\nTREASURE');
  console.log(
    `  chests dropped        ${pad(treasure.dropped, 6)}  (${pct(treasure.dropped, totalGames)} of matches)`
  );
  console.log(
    `  chests collected      ${pad(treasure.collected, 6)}  (${pct(treasure.collected, treasure.dropped)} of drops)`
  );
  console.log(`  rounds awarded        ${pad(treasure.awarded, 6)}`);
  console.log(
    `  treasure-seeking moves${pad(treasure.attempts, 6)}  (${per(treasure.attempts, totalGames)} per match)`
  );
  console.log(
    `  self-deaths on those turns${pad(treasure.deaths, 2)}  (${pct(treasure.deaths, treasure.attempts)} of attempts)`
  );
  // Did collecting materially change ammo use? Finite-weapon throws PER TURN, by a crew
  // that had already collected versus one that had not. The rate, not the raw total: a
  // crew has many turns before it collects and few after, so comparing the totals would
  // say nothing. Both figures come off the same matches, so arena and difficulty are
  // controlled for, and the turn counts are printed so a thin sample is visible.
  console.log(
    `  finite-weapon throws  before ${per(treasure.shotsBefore, treasure.turnsBefore)}/turn ` +
      `(${treasure.shotsBefore} in ${treasure.turnsBefore})  ` +
      `after ${per(treasure.shotsAfter, treasure.turnsAfter)}/turn ` +
      `(${treasure.shotsAfter} in ${treasure.turnsAfter})`
  );
  console.log(
    `  avg turns             with a collected chest ${per(treasure.turnsWithChest, treasure.matchesWithChest)}  ` +
      `without ${per(treasure.turnsWithoutChest, treasure.matchesWithoutChest)}  ` +
      `(n=${treasure.matchesWithChest}/${treasure.matchesWithoutChest})`
  );
  // Is a chest a comeback button? Restricted to matches where exactly one crew took one,
  // because a match where both collected has nothing to compare. A win rate near 50% means
  // the chest moved the match without deciding it, which is the whole design intent.
  const decided = treasure.collectorWon + treasure.collectorLost;
  console.log(
    `  the crew that took it won ${treasure.collectorWon} / lost ${treasure.collectorLost} ` +
      `/ drew ${treasure.collectorDrew}  ` +
      `(${pct(treasure.collectorWon, decided)} of decided, n=${decided})`
  );

  if (allRefusals.length > 0) {
    console.log(`\n${allRefusals.length} REFUSED action(s) — the AI asked for something illegal:`);
    for (const refusal of [...new Set(allRefusals)].slice(0, 5)) console.log(`  ${refusal}`);
  }

  // Fail closed. This used to PRINT stalls and refusals and then exit 0, so a run with a
  // stalled match reported "exit 0" and was quoted as evidence that the AI completes
  // matches. A stall is an AI that cannot finish a turn; a refusal is an AI asking for an
  // illegal action. Neither is ever acceptable, on any arena.
  const failures: string[] = [];
  if (totalStalls > 0) {
    failures.push(`${totalStalls} stalled match(es) — the AI failed to complete a turn`);
  }
  if (allRefusals.length > 0) {
    failures.push(`${allRefusals.length} refused action(s) — the AI asked for something illegal`);
  }
  if (strict) {
    // Population floor, and proof that every arena in the catalogue was actually benched
    // rather than skipped. Without this, an arena that failed `validateArena()` could
    // vanish from the run and the summary line would still read as a clean sweep.
    //
    // A review raised the `0 < 0` case — an empty catalogue would make both the game count
    // and the expectation zero, and the floor would not fire. It is not reachable:
    // `ARENA_IDS` is a `const` tuple, so its length is known at compile time and
    // `ARENA_IDS.length === 0` is a type error rather than a runtime possibility. The
    // runtime-reachable version of that worry is an empty `arenas`, which is checked.
    if (arenas.length === 0) {
      failures.push('--strict: no arenas were benched, so this run proved nothing');
    }
    const benched = arenas.map((a) => a.id);
    const missing = ARENA_IDS.filter((id) => !benched.includes(id));
    if (missing.length > 0) {
      failures.push(`--strict: these arenas were not benched: ${missing.join(', ')}`);
    }
    if (totalGames < ARENA_IDS.length * pairings.length) {
      failures.push(
        `--strict: only ${totalGames} games played, expected at least ` +
          `${ARENA_IDS.length * pairings.length} (every arena × every pairing)`
      );
    }
    // A treasure section that reports 0/0/0 is an instrument measuring nothing, and it
    // would read as a clean sweep. If not one chest landed across the whole matrix, either
    // the drop window no longer overlaps real match lengths or the feature is broken —
    // either way this run proves nothing about treasure and must not pass as if it did.
    if (treasure.dropped === 0) {
      failures.push(
        '--strict: not one chest dropped across the whole matrix, so every treasure figure ' +
          'above is vacuous (check TREASURE.firstTurn/lastTurn against the avg turns column)'
      );
    }
    if (treasure.collected === 0) {
      failures.push(
        `--strict: ${treasure.dropped} chest(s) dropped and none was ever collected, so the ` +
          'contested-objective claim is unevidenced'
      );
    }
  }
  if (failures.length > 0) {
    console.error(`\nAI BENCH FAILED:`);
    for (const failure of failures) console.error(`  - ${failure}`);
    console.error('');
    process.exitCode = 1;
    return;
  }
  console.log(
    strict
      ? `\nAI BENCH: PASS — ${arenas.length} arena(s), ${totalGames} games, 0 stalls, 0 refusals\n`
      : ''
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
