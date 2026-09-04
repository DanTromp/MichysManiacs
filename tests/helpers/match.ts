/**
 * Headless match runner, shared by `tools/ai-bench.ts` and `tests/ai.test.ts`.
 *
 * It drives the REAL `AiDriver` — the same state machine `ArenaScene` drives — with large
 * time deltas so the think and telegraph pauses expire immediately. Every decision, every
 * action and every rule check is the shipping code path; only the wall clock is skipped.
 *
 * This lives in one place on purpose. Two match runners would eventually diverge, and then
 * the bench and the tests would each be measuring a game that nobody plays.
 */
import { Simulation } from '../../src/game/simulation';
import { AiBrain, AiDriver } from '../../src/game/ai';
import { createRng } from '../../src/core/rng';
import {
  FIXED_DT_MS,
  weaponOf,
  WEAPON_ORDER,
  type Difficulty,
  type WeaponId,
} from '../../src/config/tuning';
import type { Arena } from '../../src/game/arena';
import { Matter } from './matter';

/**
 * What treasure did in one match.
 *
 * These exist so the AI bench can answer the four questions Session 5 owes it: does the
 * computer try for chests, does it succeed, does trying get its pirates killed, and does
 * having the ammunition change what it spends. Every counter is derived from simulation
 * events or from the driver's own log line — nothing here inspects AI internals, so the
 * bench cannot drift away from the game it is measuring.
 */
export interface TreasureMetrics {
  /** Chests that landed. */
  dropped: number;
  /** Chests taken, per team. */
  collected: [number, number];
  /** Rounds of ammunition handed over, per team, after caps. */
  awarded: [number, number];
  /**
   * Moves the AI took *for* a chest, per team — counted off `AiAction.reason`, which is the
   * same string the player sees in the log.
   */
  seekAttempts: [number, number];
  /** Own pirates lost during a turn that opened with a treasure-seeking move. */
  seekDeaths: [number, number];
  /**
   * Finite-weapon throws and the turns they had to happen in, per team, split around the
   * moment that team collected.
   *
   * Both halves carry their turn count because the raw throw totals are not comparable: a
   * crew has many turns before it collects and only a few after, so "418 before, 3 after"
   * says nothing at all. The bench divides these to report a per-turn rate, which is the
   * form in which "did collection materially change ammo use" can actually be answered.
   */
  finiteShotsBefore: [number, number];
  finiteShotsAfter: [number, number];
  turnsBefore: [number, number];
  turnsAfter: [number, number];
}

export interface MatchResult {
  winner: number | null;
  draw: boolean;
  turns: number;
  frames: number;
  /** Damage each team dealt to ITSELF, and how many of its own it killed. */
  selfDamage: [number, number];
  selfKills: [number, number];
  forfeits: [number, number];
  /** Actions the simulation refused. Should always be empty. */
  refusals: string[];
  /** Every log line the drivers emitted, in order. */
  log: string[];
  /** True if the match hit the turn cap instead of finishing. */
  stalled: boolean;
  /** Worst single decision, in milliseconds of wall clock. */
  worstDecisionMs: number;
  startHp: [number, number];
  finalHp: [number, number];
  /** Each team's inventory when the match ended, so cap violations are visible. */
  finalAmmo: [Record<WeaponId, number>, Record<WeaponId, number>];
  treasure: TreasureMetrics;
}

export interface MatchOptions {
  maxTurns?: number;
  arena?: Arena;
  startingTeam?: number;
}

export function playMatch(
  a: Difficulty,
  b: Difficulty,
  seed: string,
  opts: MatchOptions = {}
): MatchResult {
  const maxTurns = opts.maxTurns ?? 80;
  const rng = createRng(seed);
  const sim = new Simulation({
    matter: Matter,
    rng: rng.fork('sim'),
    arena: opts.arena,
    startingTeam: opts.startingTeam,
  });
  const drivers = [
    new AiDriver(new AiBrain(a, rng.fork('ai0')), sim, 0),
    new AiDriver(new AiBrain(b, rng.fork('ai1')), sim, 1),
  ];

  const selfDamage: [number, number] = [0, 0];
  const selfKills: [number, number] = [0, 0];
  const forfeits: [number, number] = [0, 0];
  const refusals: string[] = [];
  const log: string[] = [];
  let worstDecisionMs = 0;
  let frames = 0;

  const treasure: TreasureMetrics = {
    dropped: 0,
    collected: [0, 0],
    awarded: [0, 0],
    seekAttempts: [0, 0],
    seekDeaths: [0, 0],
    finiteShotsBefore: [0, 0],
    finiteShotsAfter: [0, 0],
    turnsBefore: [0, 0],
    turnsAfter: [0, 0],
  };
  /** The turn on which each team last committed a treasure-seeking move. */
  const seekingOnTurn: [number, number] = [-1, -1];
  const hasCollected: [boolean, boolean] = [false, false];
  /** The last turn number counted for each team, so a turn is counted once. */
  const countedTurn: [number, number] = [-1, -1];

  while (!sim.isWorldSettled() && frames < 60 * 8) {
    sim.step();
    frames++;
  }
  const startHp: [number, number] = [sim.teamHp(0).current, sim.teamHp(1).current];

  const cap = 60 * 60 * 12;
  while (sim.turn.phase !== 'gameOver' && sim.turn.turnNumber <= maxTurns && frames < cap) {
    sim.step();
    sim.turn.tick(FIXED_DT_MS);
    frames++;

    const actingTeam = sim.turn.team;
    const driver = drivers[actingTeam]!;
    // Count each team's turns once, on the side of its own collection they fall.
    if (countedTurn[actingTeam] !== sim.turn.turnNumber) {
      countedTurn[actingTeam] = sim.turn.turnNumber;
      if (hasCollected[actingTeam]) treasure.turnsAfter[actingTeam]++;
      else treasure.turnsBefore[actingTeam]++;
    }
    const started = performance.now();
    const line = driver.tick(10_000);
    const spent = performance.now() - started;
    if (spent > worstDecisionMs) worstDecisionMs = spent;

    if (line) {
      log.push(`t${sim.turn.turnNumber} p${actingTeam + 1}: ${line}`);
      if (line.startsWith('forfeit')) forfeits[actingTeam]!++;
      if (line.startsWith('REFUSED')) refusals.push(line);
      // Counted off the driver's own log line rather than off AI internals, so the bench
      // measures the same sentence the player is shown. The driver's throw line reads
      // `throw <weaponId>: <Weapon Name>: ...` (see `AiDriver.execute`).
      if (line.includes('for treasure')) {
        treasure.seekAttempts[actingTeam]!++;
        seekingOnTurn[actingTeam] = sim.turn.turnNumber;
      }
      const thrown = WEAPON_ORDER.find(
        (id) => weaponOf(id).ammo !== Infinity && line.startsWith(`throw ${id}:`)
      );
      if (thrown) {
        if (hasCollected[actingTeam]) treasure.finiteShotsAfter[actingTeam]!++;
        else treasure.finiteShotsBefore[actingTeam]!++;
      }
    }

    for (const ev of sim.drainEvents()) {
      if (ev.type === 'damage' && ev.team === actingTeam) selfDamage[actingTeam]! += ev.amount;
      if (ev.type === 'death' && ev.kind === 'unit' && ev.team === actingTeam) {
        selfKills[actingTeam]!++;
      }
      if (ev.type === 'death' && ev.kind === 'unit' && (ev.team === 0 || ev.team === 1)) {
        // A pirate lost on the same turn his crew slung itself at a chest. This is the
        // number that would expose a treasure term talking the AI into suicide.
        if (seekingOnTurn[ev.team] === sim.turn.turnNumber) treasure.seekDeaths[ev.team]!++;
      }
      if (ev.type === 'treasure') {
        if (ev.stage === 'announced') treasure.dropped++;
        if (ev.stage === 'collected' && (ev.team === 0 || ev.team === 1)) {
          treasure.collected[ev.team]++;
          hasCollected[ev.team] = true;
          for (const award of ev.awards) treasure.awarded[ev.team] += award.amount;
        }
      }
    }
  }

  return {
    winner: sim.turn.winner,
    draw: sim.turn.isDraw,
    turns: sim.turn.turnNumber,
    frames,
    selfDamage,
    selfKills,
    forfeits,
    refusals,
    log,
    stalled: sim.turn.phase !== 'gameOver',
    worstDecisionMs,
    startHp,
    finalHp: [sim.teamHp(0).current, sim.teamHp(1).current],
    finalAmmo: [sim.inventory(0), sim.inventory(1)],
    treasure,
  };
}
