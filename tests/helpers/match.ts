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
import { Simulation, type SimEvent } from '../../src/game/simulation';
import { AiBrain, AiDriver } from '../../src/game/ai';
import { createRng } from '../../src/core/rng';
import {
  FIXED_DT_MS,
  WEAPONS,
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
  blunders: BlunderMetrics;
}

/**
 * The decision-quality counters, per team.
 *
 * Session 6 needs to answer "what does the computer do that a person finds stupid", and a
 * win rate cannot answer it. Every counter here is derived from the driver's own log line
 * or from simulation events — nothing inspects AI internals — so the bench measures the
 * same sentences a player is shown, and cannot drift away from the game it is measuring.
 *
 * None of these is a defect on its own. A dead turn is sometimes correct; a short move is
 * sometimes the only legal one. They are RATES, compared between difficulties and between
 * builds, and that is the only way they are read.
 */
export interface BlunderMetrics {
  /** Turns whose weapon action was the "for want of anything better" fallback. */
  deadTurns: [number, number];
  /** Turns that opened with a repositioning move. */
  moves: [number, number];
  /**
   * Moves that delivered the pirate less than `WASTED_MOVE_PX` from where he started.
   *
   * A move is the whole first half of a turn. One that moves a pirate 12px has spent it
   * for nothing, and it is the most visible form of "the computer is being stupid" —
   * DF-22's 36-turn loop was exactly this.
   */
  wastedMoves: [number, number];
  /** Total distance actually travelled by repositioning moves, per team. */
  moveDistancePx: [number, number];
  /** Own pirates lost to the water. */
  drownings: [number, number];
  /**
   * Turns that began with a living enemy already inside one cherry bomb of death, and
   * ended with him still alive.
   *
   * Not always a blunder — he may be unreachable — but a difficulty that leaves finishable
   * pirates alive far more often than another is measurably worse at closing, and that is
   * precisely the complaint "it is super easy to beat" describes from the other side.
   */
  finishableSurvived: [number, number];
  /** Turns where a finishable enemy was present at all, so the rate has a denominator. */
  finishableChances: [number, number];
  /**
   * Turns and finite-weapon throws, bucketed by how many finite rounds the acting crew
   * held at the START of that turn.
   *
   * DF-24's own metric — throws per turn before and after a crew's own collection — turns
   * out to be badly confounded: measured over 1080 matches a crew gets only 2.7 turns after
   * collecting before the match ends, and those turns are the endgame, where crews are
   * wounded and a large share of turns have no shot worth taking at all. The rate fell 60%
   * after collection while the pricing was demonstrably working.
   *
   * This is the unconfounded version of the same question: holding stock constant is the
   * whole point, so bucket by stock. If a round is cheaper when the locker is full, a crew
   * holding six should throw more finite weapons per turn than one holding one — whenever
   * in the match that happens to be.
   */
  finiteThrowsByStock: Record<number, { turns: number; throws: number }>;
}

/** Below this, a repositioning move did not reposition anything. */
export const WASTED_MOVE_PX = 40;

export interface MatchOptions {
  maxTurns?: number;
  arena?: Arena;
  startingTeam?: number;
  /**
   * Called for every simulation event, in order, with the turn it happened on.
   *
   * Exists so an instrument can attribute an outcome to a cause without re-implementing
   * the turn loop. `tools/dynamite-report.ts` needs the `actionId` on explosions, damage
   * and deaths to separate "the stick killed him" from "the barrel it set off killed him",
   * and a second match runner is exactly what this project has repeatedly refused to have.
   */
  onEvent?: (event: SimEvent, turnNumber: number, actingTeam: number) => void;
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

  const blunders: BlunderMetrics = {
    deadTurns: [0, 0],
    moves: [0, 0],
    wastedMoves: [0, 0],
    moveDistancePx: [0, 0],
    drownings: [0, 0],
    finishableSurvived: [0, 0],
    finishableChances: [0, 0],
    finiteThrowsByStock: {},
  };
  /** The acting crew's finite stock at the start of the current turn, per team. */
  const stockThisTurn: [number, number] = [0, 0];
  const finiteStock = (team: number): number =>
    WEAPON_ORDER.filter((id) => weaponOf(id).kind === 'thrown' && weaponOf(id).ammo !== Infinity)
      .reduce((sum, id) => sum + sim.ammoFor(team, id), 0);
  /** A repositioning move in flight: who, from where, and on whose turn. */
  let pendingMove: { team: number; unitId: number; from: { x: number; y: number } } | null = null;
  /** Enemies that were already finishable when the acting team's turn began. */
  let finishableAtTurnStart: { team: number; ids: number[]; turn: number } | null = null;
  const oneBomb = WEAPONS.cherryBomb.kind === 'thrown' ? (WEAPONS.cherryBomb.blast?.maxDamage ?? 0) : 0;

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

      // Was anybody already one cherry bomb from death when this turn began? Recorded
      // BEFORE the turn is played, so "he was finishable and is still standing" is a
      // statement about the turn rather than about its aftermath.
      if (finishableAtTurnStart && finishableAtTurnStart.turn !== sim.turn.turnNumber) {
        const survivors = finishableAtTurnStart.ids.filter((id) => {
          const e = sim.entity(id);
          return e !== undefined && !e.dead;
        });
        if (finishableAtTurnStart.ids.length > 0) {
          blunders.finishableChances[finishableAtTurnStart.team]!++;
          if (survivors.length === finishableAtTurnStart.ids.length) {
            blunders.finishableSurvived[finishableAtTurnStart.team]!++;
          }
        }
        finishableAtTurnStart = null;
      }
      const foes = sim.units().filter((u) => u.team !== actingTeam && u.hp <= oneBomb);
      finishableAtTurnStart = {
        team: actingTeam,
        ids: foes.map((u) => u.id),
        turn: sim.turn.turnNumber,
      };

      // The DF-24 bucket: what the acting crew is holding as the turn opens.
      stockThisTurn[actingTeam] = finiteStock(actingTeam);
      const bucket = (blunders.finiteThrowsByStock[stockThisTurn[actingTeam]!] ??= {
        turns: 0,
        throws: 0,
      });
      bucket.turns++;
    }

    // A repositioning move that has come to rest: how far did it actually take him?
    if (pendingMove && sim.isWorldSettled()) {
      const unit = sim.entity(pendingMove.unitId);
      const travelled = unit
        ? Math.hypot(
            unit.body.position.x - pendingMove.from.x,
            unit.body.position.y - pendingMove.from.y
          )
        : 0;
      blunders.moveDistancePx[pendingMove.team]! += travelled;
      if (travelled < WASTED_MOVE_PX) blunders.wastedMoves[pendingMove.team]!++;
      pendingMove = null;
    }
    const started = performance.now();
    const activeBefore = sim.activeUnit
      ? {
          id: sim.activeUnit.id,
          from: { x: sim.activeUnit.body.position.x, y: sim.activeUnit.body.position.y },
        }
      : null;
    const line = driver.tick(10_000);
    const spent = performance.now() - started;
    if (spent > worstDecisionMs) worstDecisionMs = spent;

    if (line) {
      log.push(`t${sim.turn.turnNumber} p${actingTeam + 1}: ${line}`);
      if (line.startsWith('forfeit')) forfeits[actingTeam]!++;
      if (line.startsWith('REFUSED')) refusals.push(line);
      if (line.startsWith('move:') && activeBefore) {
        blunders.moves[actingTeam]!++;
        pendingMove = { team: actingTeam, unitId: activeBefore.id, from: activeBefore.from };
      }
      if (line.includes('for want of anything better')) blunders.deadTurns[actingTeam]!++;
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
        const bucket = (blunders.finiteThrowsByStock[stockThisTurn[actingTeam]!] ??= {
          turns: 0,
          throws: 0,
        });
        bucket.throws++;
      }
    }

    for (const ev of sim.drainEvents()) {
      opts.onEvent?.(ev, sim.turn.turnNumber, actingTeam);
      if (ev.type === 'damage' && ev.team === actingTeam) selfDamage[actingTeam]! += ev.amount;
      if (ev.type === 'death' && ev.kind === 'unit' && ev.team === actingTeam) {
        selfKills[actingTeam]!++;
      }
      if (ev.type === 'death' && ev.kind === 'unit' && (ev.team === 0 || ev.team === 1)) {
        // A pirate lost on the same turn his crew slung itself at a chest. This is the
        // number that would expose a treasure term talking the AI into suicide.
        if (seekingOnTurn[ev.team] === sim.turn.turnNumber) treasure.seekDeaths[ev.team]!++;
      }
      if (ev.type === 'death' && ev.kind === 'unit' && ev.cause === 'water') {
        if (ev.team === 0 || ev.team === 1) blunders.drownings[ev.team]!++;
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
    blunders,
  };
}
