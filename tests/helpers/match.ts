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
import { FIXED_DT_MS, type Difficulty } from '../../src/config/tuning';
import { Matter } from './matter';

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
}

export interface MatchOptions {
  maxTurns?: number;
  /** Override team 0's brain, e.g. to play a scripted opponent against the AI. */
  onTurn?(sim: Simulation, team: number): void;
}

export function playMatch(
  a: Difficulty,
  b: Difficulty,
  seed: string,
  opts: MatchOptions = {}
): MatchResult {
  const maxTurns = opts.maxTurns ?? 80;
  const rng = createRng(seed);
  const sim = new Simulation({ matter: Matter, rng: rng.fork('sim') });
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
    const started = performance.now();
    const line = driver.tick(10_000);
    const spent = performance.now() - started;
    if (spent > worstDecisionMs) worstDecisionMs = spent;

    if (line) {
      log.push(`t${sim.turn.turnNumber} p${actingTeam + 1}: ${line}`);
      if (line.startsWith('forfeit')) forfeits[actingTeam]!++;
      if (line.startsWith('REFUSED')) refusals.push(line);
    }

    for (const ev of sim.drainEvents()) {
      if (ev.type === 'damage' && ev.team === actingTeam) selfDamage[actingTeam]! += ev.amount;
      if (ev.type === 'death' && ev.kind === 'unit' && ev.team === actingTeam) {
        selfKills[actingTeam]!++;
      }
    }

    opts.onTurn?.(sim, actingTeam);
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
  };
}
