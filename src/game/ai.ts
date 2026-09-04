/**
 * THE COMPUTER OPPONENT.
 *
 * Pure logic. No Phaser, no DOM — the scene drives it, and everything here runs headlessly
 * under vitest, which is the only way an AI can be tested at all.
 *
 * THE ONE RULE: this plays the game through exactly the public API a human drives —
 * `previewSling` / `performMove` / `performThrow` / `placeCrate` / `performTidalWave` /
 * `endTurnEarly`. It has no privileged access, no extra actions, and no way around the
 * turn machine. If it can find nothing legal to do, it forfeits.
 *
 * THE WORLD MODEL is `Simulation.previewSling()`, and nothing else. There is no second
 * predictor here, and the Matter world is never stepped to look ahead: stepping the real
 * world has side effects and snapshot/restore is painful. That has three consequences the
 * rest of this file is built around:
 *
 *  1. `blocked` is authoritative. A blocked drag is one `performThrow` will REFUSE, so a
 *     blocked candidate is never scored, never refined and never fired.
 *  2. The predictor knows only STATIC terrain. Dynamic bodies — pirates, crates, barrels —
 *     are invisible to it. But this is a turn-based game and the world is at rest while
 *     the AI thinks, so their positions are known exactly; `firstBodyHit` below walks the
 *     trajectory the predictor returned and finds the first body it passes through. That
 *     is post-processing a real trajectory, not a second integrator.
 *  3. It cannot see past the first impact. For the cherry bomb that is the whole story.
 *     For dynamite (detonates at REST) and the boulder (rolls) it is not, and those two
 *     weapons are handled by measured, gated models — see docs/decisions/0007-ai-shot-model.md.
 *
 * SCORING is by outcome, never by distance alone:
 *
 *     net = foeDamage*1.0 - selfDamage*2.4 - aimDistance*0.14  (+ kills, + graze credit)
 *
 * The heavy self-damage weight is what stops it killing its own crew, which — with blast
 * radii of 108-168px on a map this size and friendly fire fully on — it otherwise does
 * constantly.
 *
 * DETERMINISM: every random choice goes through the injected `Rng`. Given a seed and a
 * board, the chosen action is reproducible, and `tests/ai.test.ts` depends on it.
 */

import {
  AI,
  AIM,
  assertAiIsSane,
  MATERIALS,
  SLING,
  TREASURE,
  UNIT,
  WEAPONS,
  weaponOf,
  type Difficulty,
  type DifficultyTuning,
  type ThrownWeapon,
  type WeaponId,
} from '../config/tuning';
import type { Vec2 } from '../core/matter';
import type { Rect, Trajectory } from '../core/ballistics';
import {
  firstBlockingBox,
  predictTrajectory,
  segmentBlocked,
  solveSling,
  surfaceBelow,
} from '../core/ballistics';
import type { Rng } from '../core/rng';
import { blastDamage, blastDamagePoint, shoveDamage, type BlastSpec } from './combat';
import { expectedTreasureValue, treasureCapFor, treasureWouldCollect } from './treasure';
import type { Entity, Simulation, TreasureState } from './simulation';

// ------------------------------------------------------------------------------- types

export type AiActionKind = 'move' | 'throw' | 'place' | 'wave' | 'endTurn';

export interface AiAction {
  kind: AiActionKind;
  /** `move` and `throw`: the drag vector to hand to the simulation. */
  drag?: Vec2;
  /** `throw` only. */
  weapon?: WeaponId;
  /** `place` only. */
  at?: Vec2;
  /**
   * `move` only: where the AI believes the pirate will come to rest.
   *
   * This is the DF-22-corrected landing, not `trajectory.impact` — the two differ whenever
   * a crate, barrel or pirate stands on the flight path. Exposed because it is the
   * position every movement guard should be asserting against: a test that reads the raw
   * predicted impact is asserting about a place the AI did not choose.
   */
  landing?: Vec2;
  score: number;
  /**
   * One line with the numbers in it, for the match log, the bench and the tests.
   *
   * NOT for the HUD. It reads `repositioning (-12.8 -> 28.0)` and
   * `Cherry Bomb: 11.2 to them, 0.0 to us` — those are the scorer's own internals, and
   * putting them on screen tells the player what the computer PREDICTS rather than what it
   * is trying to do. See `intent`.
   */
  reason: string;
  /**
   * The same decision as a short phrase a person would use, with no numbers in it.
   *
   * This is what the HUD shows. The requirement is a *telegraph* — enough for the player to
   * read the computer's plan and form an opinion about whether it is a good one — without
   * handing over the search's arithmetic, and without adding a pause to the turn: it is a
   * caption on a decision that has already been made.
   */
  intent: string;
}

/** What a candidate shot is predicted to do. Exported so tests can inspect the reasoning. */
export interface ShotOutcome {
  /** Where the AI believes it goes off (or comes to rest). */
  at: Vec2;
  foeDamage: number;
  selfDamage: number;
  foeKills: number;
  selfKills: number;
  /** Distance from `at` to the nearest living enemy. */
  aimDistance: number;
  /** Closest approach of the flight path to an enemy, in px. */
  closestApproach: number;
  score: number;
  /** True when the shot achieves nothing at all — into the sea, or off the map. */
  wasted: boolean;
}

/**
 * Everything the computer is allowed to know about the board this turn.
 *
 * Exported because it is already the effective public surface — `scoreLanding` takes one
 * and `makeBoard` returns one — and because `tests/ai.test.ts` needs to construct
 * variations of a board to isolate a single scoring factor at a time.
 */
export interface Board {
  self: Entity;
  team: number;
  /** Living units on the AI's own team, including the one taking the turn. */
  allies: Entity[];
  foes: Entity[];
  /** Living crates and barrels. */
  props: Entity[];
  terrain: readonly Rect[];
  waterLine: number;
  width: number;
  /** The enemy the AI is trying to reach this turn. */
  target: Entity | null;
  /**
   * The chest, if one is on the board AND collectible.
   *
   * Null during the announcement, deliberately: the marker is on screen for 66 frames
   * before the chest can be taken, and letting the computer plan against a chest the human
   * has only just been shown would be exactly the privileged information the AI is not
   * allowed to have.
   */
  treasure: TreasureState | null;
  /**
   * What an unopened chest is worth to this crew, in [0, 1]. Computed from the public
   * reward table and the crew's OWN inventory — both of which the HUD shows the player —
   * so it is an expectation, not a peek at a pre-rolled prize. There is nothing to peek
   * at: the reward is not rolled until the moment of collection.
   */
  treasureValue: number;
}

interface Candidate {
  side: 1 | -1;
  elevationDeg: number;
  dragPx: number;
  drag: Vec2;
  outcome: ShotOutcome;
}

/** Extra facts about a candidate landing that only the move search can know. */
export interface LandingOptions {
  /**
   * False when the sling that produces this landing is a surface skim the predictor
   * over-reads. See `AiBrain.treasureBonus`. Omitted means "trivially reachable", which is
   * the right default for the stay-put baseline in `moveAction`.
   */
  reachable?: boolean;
}

/**
 * Does this trajectory actually leave the ground?
 *
 * The ballistic predictor integrates a free body and models no sliding friction, so a weak,
 * nearly horizontal launch is predicted to skim a long way along a deck while the real body
 * stops almost at once. Air time is the cheap, honest discriminator: a real sling rises
 * tens of pixels, a skim rises none.
 */
function trajectoryLeavesGround(traj: Trajectory, minRisePx: number): boolean {
  const pts = traj.points;
  const start = pts[0];
  if (!start) return false;
  let rise = 0;
  for (const p of pts) rise = Math.max(rise, start.y - p.y);
  return rise >= minRisePx;
}

/** The AABB of an entity, as the predictor's geometry helpers want it. */
function entityRect(e: Entity): Rect {
  const b = e.body.bounds;
  return { x: b.min.x, y: b.min.y, width: b.max.x - b.min.x, height: b.max.y - b.min.y };
}

/**
 * WHERE A SLUNG PIRATE ACTUALLY ENDS UP — the AI half of the DF-22 correction.
 *
 * `previewSling('move', ...)` returns the landing of a body that meets nothing but static
 * terrain. `AiBrain.evaluateThrow` has always post-processed that for SHOTS, walking the
 * returned trajectory for the first pirate, crate or barrel on it (`firstBodyHit`). The
 * move search never did, so the computer routinely planned a landing on the far side of a
 * barrel and delivered itself to the near side of it — a move spent, no ground gained, and
 * the same decision available again next turn.
 *
 * Measured on Powder Run (`tools/predictor-matrix.ts`): a 13.3px drag from x=300 predicts
 * x=344.4 and delivers x=315.5, stopped by the barrel at x=330. The same drag from x=500,
 * where the deck is clear, predicts 544.4 and delivers 547.5.
 *
 * The model for "and then what" is the cheapest one that matches the measurement: he does
 * not hang in the air against the crate, he drops to the deck beside it. So the landing is
 * the block point projected down onto the first slab beneath it. Where there is no slab
 * beneath it — he was flung into a barrel over open water — there is no landing at all, and
 * the caller must treat that as the drowning it is.
 */
function deliveredMoveLanding(
  traj: Trajectory,
  self: Entity,
  solids: readonly Entity[],
  terrain: readonly Rect[]
): { at: Vec2; blocked: boolean } | null {
  const boxes = solids.filter((e) => e.id !== self.id).map(entityRect);
  const block = firstBlockingBox(traj, boxes, { x: UNIT.width / 2, y: UNIT.height / 2 });
  if (!block) {
    return traj.impact ? { at: traj.impact, blocked: false } : null;
  }
  // If the predictor's own terrain contact happens FIRST, terrain wins: he lands before he
  // ever reaches the body.
  if (traj.impactFrame >= 0 && traj.impactFrame < block.frame && traj.impact) {
    return { at: traj.impact, blocked: false };
  }
  // Where does he settle? On top of whatever is beneath the contact point — and the crates
  // and barrels are part of "beneath". Measured over 12 planned moves on the three real
  // arenas: dropping only to TERRAIN put the predicted landing 33.8px from where the pirate
  // really stopped, against 22.3px for the uncorrected line, because a pirate slung onto a
  // crate stack ends up standing on it and this model had him on the sand beside it.
  // Including the boxes takes it to well inside a pirate's own width.
  const surface = surfaceBelow([...terrain, ...boxes], block.at.x, block.at.y, UNIT.width / 2);
  if (surface === null) return null;
  return { at: { x: block.at.x, y: surface - UNIT.height / 2 }, blocked: true };
}

// --------------------------------------------------------------------------- geometry

function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * The drag vector for a (side, elevation, length) sample.
 *
 * The launch comes out opposite the drag (`SLING.invertDrag` is false), so a drag pointing
 * down-and-left throws up-and-right. This is deliberately the same parameterisation the
 * player's hand moves through rather than a launch angle, because the sling's upward bias
 * and angle clamp mean drag -> launch is not invertible in closed form; searching in drag
 * space means the AI never has to guess what the sling will do with its request.
 */
function dragFor(side: 1 | -1, elevationDeg: number, lengthPx: number): Vec2 {
  const rad = (elevationDeg * Math.PI) / 180;
  return { x: side * Math.cos(rad) * lengthPx, y: Math.sin(rad) * lengthPx };
}

/** Distance from a point to a segment. Used for closest-approach ("graze") credit. */
function pointSegmentDistance(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return dist(p, a);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

/** Does the segment a->b touch this body's AABB, inflated by `pad`? Returns the entry point. */
function segmentHitsBody(a: Vec2, b: Vec2, e: Entity, pad: number): Vec2 | null {
  const minX = e.body.bounds.min.x - pad;
  const maxX = e.body.bounds.max.x + pad;
  const minY = e.body.bounds.min.y - pad;
  const maxY = e.body.bounds.max.y + pad;

  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let tMin = 0;
  let tMax = 1;
  for (const [start, delta, lo, hi] of [
    [a.x, dx, minX, maxX],
    [a.y, dy, minY, maxY],
  ] as const) {
    if (delta === 0) {
      if (start < lo || start > hi) return null;
      continue;
    }
    const inv = 1 / delta;
    let t0 = (lo - start) * inv;
    let t1 = (hi - start) * inv;
    if (t0 > t1) [t0, t1] = [t1, t0];
    tMin = Math.max(tMin, t0);
    tMax = Math.min(tMax, t1);
    if (tMin > tMax) return null;
  }
  return { x: a.x + dx * tMin, y: a.y + dy * tMin };
}

/** The first solid body a flight path passes through, and the frame it happens on. */
interface BodyHit {
  at: Vec2;
  entity: Entity;
  /** Index into `Trajectory.points`. The velocity there is not the velocity at the end. */
  frame: number;
}

/**
 * The first solid body the flight path passes through, if any, and the frame it happens on.
 *
 * The predictor is blind to dynamic bodies. In a turn-based game with the world at rest
 * that is a gap the AI can close exactly, without stepping anything: it already has the
 * trajectory, and it already knows where every pirate, crate and barrel is standing.
 * Without this, a cherry bomb thrown straight at an enemy scores as "flew past him and
 * landed on the sand 90px further on", which is the difference between an AI that shoots
 * at people and one that shoots at scenery.
 */
function firstBodyHit(
  traj: Trajectory,
  bodies: Entity[],
  pad: number,
  owner: Entity,
  ownerGraceFrames: number
): BodyHit | null {
  const pts = traj.points;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    let best: { at: Vec2; entity: Entity; d: number } | null = null;
    for (const e of bodies) {
      // Ordnance does not go off in its own thrower's hands as it leaves the muzzle.
      if (e.id === owner.id && i <= ownerGraceFrames) continue;
      const at = segmentHitsBody(a, b, e, pad);
      if (!at) continue;
      const d = dist(a, at);
      if (!best || d < best.d) best = { at, entity: e, d };
    }
    if (best) return { at: best.at, entity: best.entity, frame: i };
  }
  return null;
}

/**
 * Is this impact on the TOP face of a slab, and how much clear run is there ahead of it?
 *
 * Both dynamite and the boulder need this: what happens *after* first contact depends
 * almost entirely on whether the thing landed on a floor or hit a wall. Returns null when
 * the impact is not a top-face landing.
 */
function topFaceLanding(
  impact: Vec2,
  terrain: readonly Rect[],
  radius: number,
  tolerancePx: number,
  travelX: number
): { edgeAheadPx: number; edgeBehindPx: number; surfaceY: number; slab: Rect } | null {
  for (const t of terrain) {
    if (impact.x < t.x - radius || impact.x > t.x + t.width + radius) continue;
    if (Math.abs(impact.y - (t.y - radius)) > tolerancePx) continue;
    const ahead = travelX >= 0 ? t.x + t.width - impact.x : impact.x - t.x;
    const behind = travelX >= 0 ? impact.x - t.x : t.x + t.width - impact.x;
    return { edgeAheadPx: ahead, edgeBehindPx: behind, surfaceY: t.y, slab: t };
  }
  return null;
}

/** Free-flight velocity at the end of a trajectory, in px/frame. */
function impactVelocity(traj: Trajectory): Vec2 {
  const pts = traj.points;
  // The final segment ends on the clamped contact point, so it understates the real
  // speed. The one before it is still free flight.
  if (pts.length >= 3) {
    const a = pts[pts.length - 3]!;
    const b = pts[pts.length - 2]!;
    return { x: b.x - a.x, y: b.y - a.y };
  }
  if (pts.length === 2) return { x: pts[1]!.x - pts[0]!.x, y: pts[1]!.y - pts[0]!.y };
  return { x: 0, y: 0 };
}

/**
 * Free-flight velocity at a given frame of a trajectory.
 *
 * Needed because the trajectory's *end* is the terrain impact, which is not where a
 * mid-air body hit happened. Using the end velocity for a body hit picks the wrong roll
 * direction and tests the wrong speed against `minRollSpeed` — the stone can be
 * travelling one way when it clips a pirate and quite another by the time it reaches the
 * ground.
 */
function velocityAtFrame(traj: Trajectory, frame: number): Vec2 {
  const pts = traj.points;
  const i = Math.max(1, Math.min(frame, pts.length - 1));
  return { x: pts[i]!.x - pts[i - 1]!.x, y: pts[i]!.y - pts[i - 1]!.y };
}

/** Is there terrain directly under this point, within `reach` px? */
function groundBelow(x: number, y: number, terrain: readonly Rect[], reach: number): boolean {
  for (const t of terrain) {
    if (x < t.x || x > t.x + t.width) continue;
    if (t.y >= y - 2 && t.y <= y + reach) return true;
  }
  return false;
}

/**
 * How much slab there is under a landing spot, to the nearer of its two ends.
 *
 * This is what separates "he lands on the wreck deck" from "he lands on the last ten
 * pixels of a stepping stone and slides into the sea on the next frame".
 */
function footing(board: { terrain: readonly Rect[] }, at: Vec2): number {
  let best = 0;
  for (const t of board.terrain) {
    if (at.x < t.x || at.x > t.x + t.width) continue;
    if (Math.abs(at.y - (t.y - UNIT.height / 2)) > 26) continue;
    best = Math.max(best, Math.min(at.x - t.x, t.x + t.width - at.x));
  }
  return best;
}

/**
 * COULD A SHOT LAUNCHED FROM HERE REACH ANY OF THEM?
 *
 * The one question the movement solver could never ask. `Simulation.previewSling` is
 * anchored to the acting pirate's body, so the AI cannot use it to evaluate a position it
 * is not standing in — which is why the move score falls back on distance, and why on
 * broken terrain it picks the wrong spot (see `AI.move.deadlockProbe`).
 *
 * But `previewSling` is the anchored thing, not the predictor. `predictTrajectory` is a
 * pure function of a start point, a velocity and static terrain, and Session 5's
 * `reachableInOneSling` already sweeps it from arbitrary origins to decide where a chest
 * may legally be placed. This is the same technique aimed at a different question.
 *
 * It is a PROBE, not a promise. It launches from the landing point rather than from a
 * clamped muzzle, and it asks only whether a trajectory passes close enough to a foe to do
 * real damage — it does not check self-damage, blocked muzzles or ammunition. The real shot
 * search runs next turn from the pirate's actual body and decides all of that properly. The
 * probe's job is only to tell "somewhere I can fight from" apart from "somewhere I cannot".
 */
function canAttackFrom(
  from: Vec2,
  foes: readonly Entity[],
  terrain: readonly Rect[],
  weapons: readonly WeaponId[]
): boolean {
  const cfg = AI.move.deadlockProbe;
  const s = AI.search;

  for (const weaponId of weapons) {
    const weapon = weaponOf(weaponId);
    if (weapon.kind !== 'thrown' || !weapon.blast) continue;
    const reachPx = weapon.blast.radius * cfg.hitShare;

    for (const side of [1, -1] as const) {
      for (let deg = s.minElevationDeg; deg <= s.maxElevationDeg; deg += cfg.elevationStepDeg) {
        for (let i = 0; i < cfg.dragSteps; i++) {
          const len =
            s.minDragPx + ((s.maxDragPx - s.minDragPx) * i) / Math.max(1, cfg.dragSteps - 1);
          const rad = (deg * Math.PI) / 180;
          const drag = { x: side * Math.cos(rad) * len, y: Math.sin(rad) * len };
          const solved = solveSling(drag, SLING.throw, {
            deadZonePx: SLING.deadZonePx,
            maxDragPx: SLING.maxDragPx,
            powerCurve: SLING.powerCurve,
            invertDrag: SLING.invertDrag,
          });
          if (solved.inDeadZone) continue;
          const scale = weapon.throwSpeedScale;
          const traj = predictTrajectory(
            from,
            { x: solved.velocity.x * scale, y: solved.velocity.y * scale },
            {
              frictionAir: weapon.frictionAir,
              frames: AIM.previewFrames,
              halfExtents: { x: weapon.radius, y: weapon.radius },
              shape: 'circle',
              contactTolerance: SLING.muzzleOverlapAllowancePx,
              terrain,
              waterLine: undefined,
            }
          );
          for (const p of traj.points) {
            for (const f of foes) {
              if (dist(p, f.body.position) <= reachPx) return true;
            }
          }
        }
      }
    }
  }
  return false;
}

// --------------------------------------------------------------------------- the brain

export class AiBrain {
  /**
   * Chests this crew has committed a move for and not reached, keyed by the chest.
   *
   * The AI's only piece of cross-turn memory, and it exists for one reason: a chest is a
   * static attractor, so a move the computer believes in but cannot deliver is an
   * identical decision every turn forever. See `TREASURE.ai.maxAttempts`.
   */
  private treasureAttempts = new Map<string, number>();

  /**
   * Consecutive turns this crew has taken with nothing worth shooting at.
   *
   * The AI's second and last piece of cross-turn memory, and the same shape as the first:
   * a small bounded counter that exists to stop it repeating a decision that is not
   * working. It is not privileged information — it is the crew's own recent history, which
   * is exactly what a human remembers when he notices he has missed four turns running.
   *
   * Read by `scoreLanding` through `impatient`, and reset the moment a real shot appears.
   */
  private staleTurns = 0;

  constructor(
    readonly difficulty: Difficulty,
    private readonly rng: Rng
  ) {
    // Fail at construction rather than three turns into a match. The AI table is the sort
    // of thing that is easy to retune into a state where "Hard" aims worse than "Normal",
    // and nothing else in the project would notice.
    assertAiIsSane();
  }

  get cfg(): DifficultyTuning {
    return AI.levels[this.difficulty];
  }

  /** How long to sit and "think" before acting. */
  thinkDelayMs(): number {
    return this.rng.range(AI.pace.thinkMinMs, AI.pace.thinkMaxMs);
  }

  // ------------------------------------------------------------------ unit selection

  /**
   * Which of its pirates should take the turn.
   *
   * Uses only `TurnController.selectUnit`, which is the same thing [tab] does for the
   * player and is legal only before moving or firing. Cheap, because it scores each
   * candidate by position rather than by running the shot search from each: the search is
   * what happens *after* the choice, and doing it twice would double the cost of every
   * turn for a decision that is usually obvious.
   */
  chooseUnit(sim: Simulation): number | null {
    if (!this.cfg.choosesUnit) return null;
    const team = sim.turn.team;
    const mine = sim.units(team);
    const foes = sim.units().filter((u) => u.team !== team);
    if (mine.length < 2 || foes.length === 0) return null;

    let best: { id: number; score: number } | null = null;
    for (const u of mine) {
      const nearest = Math.min(...foes.map((f) => dist(u.body.position, f.body.position)));
      // Prefer the healthy pirate who is already in range, and keep the wounded one back.
      const score =
        -Math.abs(nearest - AI.move.idealRangePx) * AI.move.rangeMiss +
        (u.hp / UNIT.maxHp) * 20 +
        (sim.waveCrestY - u.body.position.y) * AI.move.highGround;
      if (!best || score > best.score) best = { id: u.id, score };
    }
    return best?.id ?? null;
  }

  // -------------------------------------------------------------------------- board

  /** Stable identity for one chest, so a new drop starts with a clean slate. */
  private static treasureKey(chest: TreasureState): string {
    return `${chest.spawnedOnTurn}:${chest.x}:${chest.y}`;
  }

  /** Record that this crew has committed a move for the chest. Called by the driver. */
  noteTreasureAttempt(chest: TreasureState): void {
    const key = AiBrain.treasureKey(chest);
    this.treasureAttempts.set(key, (this.treasureAttempts.get(key) ?? 0) + 1);
  }

  /** How many times this crew has already gone for this chest without getting it. */
  attemptsAt(chest: TreasureState): number {
    return this.treasureAttempts.get(AiBrain.treasureKey(chest)) ?? 0;
  }

  /**
   * Record how this turn went. Called once per turn by the driver.
   *
   * `worthwhile` is simply whether the search found a shot above `AI.score.worthTakingShot`
   * — the same test `weaponAction` uses to decide between "Cherry Bomb: 12.4 to them" and
   * "Cherry Bomb, for want of anything better".
   */
  noteTurnQuality(worthwhile: boolean): void {
    this.staleTurns = worthwhile ? 0 : this.staleTurns + 1;
  }

  /** True once this crew has spent `AI.move.patienceTurns` turns achieving nothing. */
  get impatient(): boolean {
    return this.staleTurns >= AI.move.patienceTurns;
  }

  /**
   * True once the crew has been getting nowhere long enough that repeating the turn is
   * worse than taking a slightly poorer position. See `AI.move.deadlockTurns`.
   */
  get deadlocked(): boolean {
    return this.staleTurns >= AI.move.deadlockTurns;
  }

  /** Consecutive dead turns. Exposed so the tests can pin the counter, not just its effect. */
  get deadTurns(): number {
    return this.staleTurns;
  }

  private board(sim: Simulation): Board | null {
    const self = sim.activeUnit;
    if (!self) return null;
    const team = self.team;
    const units = sim.units();
    const foes = units.filter((u) => u.team !== team);
    const allies = units.filter((u) => u.team === team);
    const props = sim.liveEntities.filter((e) => e.kind === 'crate' || e.kind === 'barrel');

    // A chest this crew has already thrown itself at `maxAttempts` times is taken off the
    // board as far as this crew is concerned. The other crew's brain keeps its own count.
    const chest = sim.treasureIsCollectible ? sim.activeTreasure : null;
    const worthChasing = chest !== null && this.attemptsAt(chest) < TREASURE.ai.maxAttempts;

    // Pick a target: the enemy nearest to being finished, discounted by how far away he
    // is. This drives the movement solver; the shot scorer damages everyone it can reach
    // regardless, so a bad choice here costs reach, not accuracy.
    let target: Entity | null = null;
    let bestValue = -Infinity;
    for (const f of foes) {
      const value =
        (UNIT.maxHp - f.hp) * 0.8 - dist(self.body.position, f.body.position) * 0.02;
      if (value > bestValue) {
        bestValue = value;
        target = f;
      }
    }

    return {
      self,
      team,
      allies,
      foes,
      props,
      terrain: sim.terrainRects,
      waterLine: sim.arena.waterLine,
      width: sim.arena.width,
      target,
      treasure: worthChasing ? chest : null,
      treasureValue: expectedTreasureValue(sim.inventory(team)),
    };
  }

  // ------------------------------------------------------------------------ scoring

  /**
   * Damage a blast at `origin` does to everything, split by side, plus one level of
   * barrel chaining.
   *
   * Uses `blastDamage` and `blastDamagePoint` — the simulation's own functions, not a
   * restatement of them — and mirrors the two rules around them that live in
   * `Simulation.explode` rather than in those functions:
   *
   *  1. THE CENTRE GATE. The simulation skips any entity whose *centre* is further than
   *     `blast.radius` from ground zero, and only then measures to its surface. Going
   *     straight to the surface, as this did, credits a ring of damage the real shot never
   *     applies — a 20x30 pirate whose centre is 115px from a 108px cherry bomb is skipped
   *     by the game and was being scored here.
   *  2. ONE HEALTH BAR PER PIRATE. Damage is accumulated per entity across the initial
   *     blast and every chained barrel, and the kill decided from the total. Capping each
   *     blast independently let a 28 HP pirate be credited 28 from the bomb and 28 more
   *     from a barrel, and — far worse — a chain that finished an ALLY never incremented
   *     `selfKills`, so the 120-point self-kill penalty was bypassed entirely and the AI
   *     could pick a shot whose own chain reaction killed its own crew.
   */
  private blastOutcome(
    board: Board,
    origin: Vec2,
    spec: BlastSpec,
    originRadius: number,
    opts: { foeShiftPx?: number; selfShiftPx?: number } = {}
  ): { foe: number; self: number; foeKills: number; selfKills: number; props: number } {
    const foeShift = opts.foeShiftPx ?? 0;
    const selfShift = opts.selfShiftPx ?? 0;
    const units = [...board.foes, ...board.allies];

    /** Cumulative damage per entity id, across the initial blast and any chained barrels. */
    const dealt = new Map<number, number>();
    let props = 0;

    const damageFrom = (
      from: Vec2,
      e: Entity,
      blast: BlastSpec,
      blastRadius: number,
      shiftPx: number
    ): number => {
      // Rule 1: the simulation's centre gate, before anything else is computed.
      if (dist(from, e.body.position) > blast.radius) return 0;

      const point = blastDamagePoint(from, e.body, blastRadius);
      const d = dist(from, point);
      // A shift models a detonation point the AI cannot pin down exactly: positive pushes
      // the victim further away (pessimistic), negative pulls it closer (also pessimistic,
      // when the victim is one of ours).
      const shifted = Math.max(0, d + shiftPx);
      const along =
        d === 0
          ? { x: from.x + shifted, y: from.y }
          : {
              x: from.x + ((point.x - from.x) / d) * shifted,
              y: from.y + ((point.y - from.y) / d) * shifted,
            };
      return blastDamage(from, along, blast);
    };

    const record = (
      e: Entity,
      from: Vec2,
      blast: BlastSpec,
      blastRadius: number,
      shiftPx: number
    ): void => {
      const dmg = damageFrom(from, e, blast, blastRadius, shiftPx);
      if (dmg <= 0) return;
      dealt.set(e.id, (dealt.get(e.id) ?? 0) + dmg);
    };

    const shiftFor = (e: Entity): number => (e.team === board.team ? selfShift : foeShift);

    for (const e of units) record(e, origin, spec, originRadius, shiftFor(e));

    // Barrels chain. One level only: it is bounded, and the second level is rarely the
    // reason a shot is good. The chain uses the BARREL's blast, not the weapon's — a
    // barrel is gunpowder with its own radius and damage, and reusing the incoming spec
    // here would have made a cherry bomb's chain as big as a dynamite's.
    //
    // No drift shift on the chain: a barrel's position is known exactly, so the only
    // uncertainty a drifting stick introduces is whether the barrel goes off at all, which
    // the destruction test below decides at the nominal detonation point.
    for (const p of board.props) {
      if (damageFrom(origin, p, spec, originRadius, 0) < p.hp) continue;
      props++;
      if (p.kind !== 'barrel') continue;
      const at = { x: p.body.position.x, y: p.body.position.y };
      for (const e of units) record(e, at, MATERIALS.barrel.blast, MATERIALS.barrel.radius, 0);
    }

    // Rule 2: one health bar per pirate. Cap and decide the kill from the TOTAL.
    let foe = 0;
    let self = 0;
    let foeKills = 0;
    let selfKills = 0;
    for (const e of units) {
      const total = dealt.get(e.id) ?? 0;
      if (total <= 0) continue;
      const capped = Math.min(total, e.hp);
      const killed = total >= e.hp;
      if (e.team === board.team) {
        self += capped;
        if (killed) selfKills++;
      } else {
        foe += capped;
        if (killed) foeKills++;
      }
    }

    return { foe, self, foeKills, selfKills, props };
  }

  /** Turn a predicted outcome into one number. This is the whole personality of the AI. */
  private tally(
    board: Board,
    at: Vec2,
    parts: { foe: number; self: number; foeKills: number; selfKills: number; props: number },
    traj: Trajectory | null,
    wasted: boolean
  ): ShotOutcome {
    const s = AI.score;

    const aimDistance =
      board.foes.length === 0
        ? 0
        : Math.min(...board.foes.map((f) => dist(at, f.body.position)));

    let closestApproach = Infinity;
    if (traj) {
      const pts = traj.points;
      for (const f of board.foes) {
        for (let i = 1; i < pts.length; i++) {
          const d = pointSegmentDistance(f.body.position, pts[i - 1]!, pts[i]!);
          if (d < closestApproach) closestApproach = d;
        }
      }
    }
    const graze =
      closestApproach === Infinity
        ? 0
        : s.graze * Math.max(0, 1 - closestApproach / s.grazeRadiusPx);

    const score =
      parts.foe * s.foeDamage -
      parts.self * s.selfDamage +
      parts.foeKills * s.foeKill -
      parts.selfKills * s.selfKill -
      aimDistance * s.aimDistance +
      parts.props * s.propKill +
      graze +
      (wasted ? s.wasted : 0);

    return {
      at,
      foeDamage: parts.foe,
      selfDamage: parts.self,
      foeKills: parts.foeKills,
      selfKills: parts.selfKills,
      aimDistance,
      closestApproach,
      score,
      wasted,
    };
  }

  // ------------------------------------------------------------------ shot evaluation

  /**
   * Score one candidate throw. Returns null when the shot is not takeable at all — which
   * includes anything the preview reports as `blocked`, because `performThrow` refuses
   * those and an AI that scores them would be scoring shots it cannot fire.
   */
  evaluateThrow(sim: Simulation, board: Board, weaponId: WeaponId, drag: Vec2): ShotOutcome | null {
    const weapon = weaponOf(weaponId);
    if (weapon.kind !== 'thrown') return null;

    const preview = sim.previewSling('throw', drag, weaponId);
    if (!preview) return null;
    if (preview.blocked) return null;
    if (preview.solution.inDeadZone) return null;

    const traj = preview.trajectory;

    // Anything solid on the flight path, which the predictor cannot see for itself. The
    // thrower is in this list too — a shot he cannot clear is a shot that goes off in his
    // own hands — and `firstBodyHit` applies the weapon's own owner-grace window to him.
    const solids = [...board.foes, ...board.allies, ...board.props];
    const bodyHit = firstBodyHit(traj, solids, weapon.radius, board.self, weapon.ownerGraceFrames);

    switch (weapon.detonate) {
      case 'impact':
        return this.scoreImpactWeapon(board, weapon, traj, bodyHit);
      case 'rest':
        return this.scoreRestWeapon(board, weapon, traj, bodyHit);
      case 'never':
        return this.scoreShoveWeapon(board, weapon, traj, bodyHit);
    }
  }

  /** Cherry bomb: it goes off exactly where it first touches something. */
  private scoreImpactWeapon(
    board: Board,
    weapon: ThrownWeapon,
    traj: Trajectory,
    bodyHit: BodyHit | null
  ): ShotOutcome {
    const blast = weapon.blast;
    // A body on the path is hit before the terrain behind it.
    const at = bodyHit?.at ?? traj.impact;
    const intoTheSea = !bodyHit && traj.impactKind === 'water';

    if (!at || !blast || intoTheSea) {
      const point = at ?? traj.points[traj.points.length - 1]!;
      return this.tally(
        board,
        point,
        { foe: 0, self: 0, foeKills: 0, selfKills: 0, props: 0 },
        traj,
        true
      );
    }

    const parts = this.blastOutcome(board, at, blast, weapon.radius);
    return this.tally(board, at, parts, traj, false);
  }

  /**
   * DYNAMITE. It does not go off where it lands; it goes off where it STOPS, and the
   * predictor stops at the first contact.
   *
   * Rather than pretend otherwise, this gates the weapon to the shots whose drift was
   * MEASURED to be small — a top-face landing with clear slab ahead of it — and then
   * prices the residual drift asymmetrically: enemies are credited as if the stick drifted
   * `expectedDriftPx` further away, its own crew is charged as if it drifted
   * `safetyDriftPx` closer. Under-crediting an enemy wastes a turn; over-crediting an ally
   * kills a pirate, so the two errors do not deserve the same treatment.
   *
   * A body on the flight path is a different matter: the stick bounces OFF a pirate rather
   * than resting on him, so a direct hit is not a detonation and gets no special credit.
   */
  private scoreRestWeapon(
    board: Board,
    weapon: ThrownWeapon,
    traj: Trajectory,
    bodyHit: BodyHit | null
  ): ShotOutcome {
    const blast = weapon.blast;
    const impact = traj.impact;
    const wastedOutcome = (): ShotOutcome =>
      this.tally(
        board,
        impact ?? traj.points[traj.points.length - 1]!,
        { foe: 0, self: 0, foeKills: 0, selfKills: 0, props: 0 },
        traj,
        true
      );

    if (!impact || !blast || traj.impactKind !== 'terrain') return wastedOutcome();
    // It bounced off somebody before it ever reached the ground: unknowable, so refuse it.
    if (bodyHit) return wastedOutcome();

    const v = impactVelocity(traj);
    const landing = topFaceLanding(
      impact,
      board.terrain,
      weapon.radius,
      AI.dynamite.topFaceTolerancePx,
      v.x
    );
    if (!landing) return wastedOutcome();
    if (landing.edgeAheadPx < AI.dynamite.minEdgeClearancePx) return wastedOutcome();
    if (landing.edgeBehindPx < AI.dynamite.minEdgeBehindPx) return wastedOutcome();
    if (Math.hypot(v.x, v.y) > AI.dynamite.maxImpactSpeed) return wastedOutcome();

    const parts = this.blastOutcome(board, impact, blast, weapon.radius, {
      foeShiftPx: AI.dynamite.expectedDriftPx,
      selfShiftPx: -AI.dynamite.safetyDriftPx,
    });
    return this.tally(board, impact, parts, traj, false);
  }

  /**
   * BOULDER. No blast at all: it rolls, and it damages by displacement. The kill is
   * usually the water.
   *
   * Two ways it hurts somebody, and both are modelled here:
   *  - it runs into them in flight, which the flight path shows exactly;
   *  - it lands and rolls into them, which is a corridor along the surface it landed on.
   *
   * Credit inside the corridor decays to zero across the measured p90 roll, and anyone the
   * corridor pushes off the end of the terrain is treated as dead — that is the weapon.
   */
  private scoreShoveWeapon(
    board: Board,
    weapon: ThrownWeapon,
    traj: Trajectory,
    bodyHit: BodyHit | null
  ): ShotOutcome {
    const shove = weapon.shove;
    const impact = traj.impact;
    if (!shove) {
      return this.tally(
        board,
        impact ?? traj.points[0]!,
        { foe: 0, self: 0, foeKills: 0, selfKills: 0, props: 0 },
        traj,
        true
      );
    }

    let foe = 0;
    let self = 0;
    let foeKills = 0;
    let selfKills = 0;
    let props = 0;

    const credit = (e: Entity, damage: number, kill: boolean): void => {
      const capped = Math.min(damage, e.hp);
      if (e.team === board.team) {
        self += capped;
        if (kill || capped >= e.hp) selfKills++;
      } else {
        foe += capped;
        if (kill || capped >= e.hp) foeKills++;
      }
    };

    // A midair hit shoves whatever it meets. Treated conservatively: the typical shove is
    // enough to matter but the boulder is still travelling, so no drop credit here.
    if (bodyHit && bodyHit.entity.kind === 'unit') {
      credit(bodyHit.entity, shoveDamage(AI.boulder.rollReachPx / 2, shove), false);
    }

    const at = bodyHit?.at ?? impact;
    if (!at || (!bodyHit && traj.impactKind !== 'terrain')) {
      return this.tally(
        board,
        at ?? traj.points[traj.points.length - 1]!,
        { foe, self, foeKills, selfKills, props },
        traj,
        foe === 0 && self === 0
      );
    }

    // The velocity that matters is the one at the point the roll starts from, which is the
    // BODY HIT when there is one — not the end of the trajectory, which is the terrain
    // impact somewhere past it. The stone can be travelling one way when it clips a pirate
    // and quite another by the time it reaches the ground, and both the roll direction and
    // the `minRollSpeed` gate depend on getting this right.
    const v = bodyHit ? velocityAtFrame(traj, bodyHit.frame) : impactVelocity(traj);
    const landing = topFaceLanding(
      at,
      board.terrain,
      weapon.radius,
      AI.boulder.topFaceTolerancePx,
      v.x
    );

    if (landing && Math.abs(v.x) >= AI.boulder.minRollSpeed) {
      const dir = v.x >= 0 ? 1 : -1;
      const surfaceY = landing.surfaceY;
      // Walk the corridor forwards until the ground runs out or the reach does.
      let travelled = 0;
      let ranOff = false;
      /**
       * Everyone the corridor has accounted for, seeded with the mid-air victim.
       *
       * He has ALREADY been credited above, and his centre sits ~22px beyond the entry
       * point on his own inflated AABB — inside `probeStepPx` and well inside the
       * corridor's height — so without this seed he is caught again and credited a second
       * time. `credit()` increments `foeKills` per call, so one pirate scored as TWO kills
       * (+68) plus ~29 damage against a 28 HP unit, which outbids a genuinely better
       * cherry bomb.
       *
       * Kept separate from `toCredit` because this list is the exclusion set: the seeded
       * victim must be excluded from the walk AND from the payout below.
       */
      const seen: Entity[] = bodyHit?.entity ? [bodyHit.entity] : [];
      const toCredit: Entity[] = [];
      while (travelled < AI.boulder.rollReachPx) {
        travelled += AI.boulder.probeStepPx;
        const x = at.x + dir * travelled;
        if (x < 0 || x > board.width) {
          ranOff = true;
          break;
        }
        if (!groundBelow(x, surfaceY, board.terrain, AI.boulder.corridorHalfHeightPx)) {
          ranOff = true;
          break;
        }
        for (const e of [...board.foes, ...board.allies, ...board.props]) {
          if (seen.includes(e)) continue;
          const p = e.body.position;
          if (Math.sign(p.x - at.x) !== dir) continue;
          if (Math.abs(p.x - x) > AI.boulder.probeStepPx) continue;
          if (Math.abs(p.y - surfaceY) > AI.boulder.corridorHalfHeightPx * 2) continue;
          seen.push(e);
          toCredit.push(e);
        }
      }

      for (const e of toCredit) {
        if (e.kind !== 'unit') {
          props++;
          continue;
        }
        const along = Math.abs(e.body.position.x - at.x);
        const confidence = Math.max(0, 1 - along / AI.boulder.rollReachPx);
        // How much ground is left between him and the drop the corridor found.
        const room = Math.max(0, (ranOff ? travelled : AI.boulder.rollReachPx) - along);
        // He goes into the sea when the ground runs out close behind him and the stone
        // still has the legs to reach him. That is the whole weapon, and it is why the
        // boulder is worth throwing at somebody standing on a stepping stone.
        const drowns = ranOff && room <= AI.boulder.dropMarginPx && confidence > 0.35;
        credit(e, drowns ? e.hp : shoveDamage(room, shove) * confidence, drowns);
      }
    }

    const parts = { foe, self, foeKills, selfKills, props };
    const outcome = this.tally(board, at, parts, traj, foe === 0 && self === 0);
    // The drop is the weapon's whole identity, so it is worth a nudge above the raw
    // arithmetic — otherwise a cherry bomb's certain chip damage always outbids it.
    if (foeKills > 0 && selfKills === 0) outcome.score += AI.boulder.dropKillBonus;
    return outcome;
  }

  // --------------------------------------------------------------------- the search

  /**
   * The coarse grid, as a flat work list. Materialised up front so the search can be
   * suspended and resumed between frames without keeping loop state.
   */
  coarseGrid(): { side: 1 | -1; elevationDeg: number; dragPx: number }[] {
    const cfg = this.cfg;
    const s = AI.search;
    const out: { side: 1 | -1; elevationDeg: number; dragPx: number }[] = [];
    const lengthStep = (s.maxDragPx - s.minDragPx) / Math.max(1, cfg.dragSteps - 1);
    for (const side of [1, -1] as const) {
      for (let deg = s.minElevationDeg; deg <= s.maxElevationDeg; deg += cfg.elevationStepDeg) {
        for (let i = 0; i < cfg.dragSteps; i++) {
          out.push({ side, elevationDeg: deg, dragPx: s.minDragPx + i * lengthStep });
        }
      }
    }
    return out;
  }

  /** Coarse grid step sizes, which are also the starting window for the hill climb. */
  coarseStep(): { deg: number; len: number } {
    const s = AI.search;
    return {
      deg: this.cfg.elevationStepDeg,
      len: (s.maxDragPx - s.minDragPx) / Math.max(1, this.cfg.dragSteps - 1),
    };
  }

  /**
   * The move grid: the same space, deliberately sampled more coarsely.
   *
   * A landing spot is a much blunter thing than a shot — the score is a smooth function of
   * where he ends up, with no sharp optimum to find — so spending the same number of
   * previews on it as on aiming buys nothing but frame time.
   */
  moveGrid(): { side: 1 | -1; elevationDeg: number; dragPx: number }[] {
    const cfg = this.cfg;
    const s = AI.search;
    const out: { side: 1 | -1; elevationDeg: number; dragPx: number }[] = [];
    const steps = Math.max(2, Math.round(cfg.dragSteps / AI.move.searchCoarseness));
    const degStep = cfg.elevationStepDeg * AI.move.searchCoarseness;
    const lengthStep = (s.maxDragPx - s.minDragPx) / Math.max(1, steps - 1);
    for (const side of [1, -1] as const) {
      for (let deg = s.minElevationDeg; deg <= s.maxElevationDeg; deg += degStep) {
        for (let i = 0; i < steps; i++) {
          out.push({ side, elevationDeg: deg, dragPx: s.minDragPx + i * lengthStep });
        }
      }
    }
    return out;
  }

  // ------------------------------------------------------------------ noise / fluff

  /**
   * Difficulty layer 1: the hand shakes. Applied to the DRAG, which is where a human's
   * error lives too — the angle of the pull and how far it went.
   *
   * Two things the shake is not allowed to do, both checked against the real preview:
   *
   *  - fire a BLOCKED direction. `performThrow` refuses those, so a perturbation that
   *    lands in one is discarded rather than attempted;
   *  - kill one of its own pirates. Easy is supposed to fluff shots — the original's AI
   *    "tosses a cherry bomb right into the ocean" — but a 0.455 rad fluff that drops the
   *    bomb on its own crew is not charm, it is the AI conceding the match, and it was
   *    measured doing exactly that in three of four benched games.
   *
   * Either way it falls back to the clean drag, which is always legal because the search
   * only ever shortlists legal drags.
   */
  private addNoise(sim: Simulation, board: Board, weaponId: WeaponId, drag: Vec2): Vec2 {
    const cfg = this.cfg;
    const fluffed = cfg.fluffChance > 0 && this.rng.chance(cfg.fluffChance);
    const angErr = cfg.angleErrorRad * (fluffed ? cfg.fluffMultiplier : 1);
    const pwErr = cfg.powerError * (fluffed ? cfg.fluffMultiplier : 1);
    if (angErr === 0 && pwErr === 0) return drag;

    const theta = this.rng.range(-angErr, angErr);
    const scale = 1 + this.rng.range(-pwErr, pwErr);
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    const noisy = {
      x: (drag.x * cos - drag.y * sin) * scale,
      y: (drag.x * sin + drag.y * cos) * scale,
    };
    // Keep it inside the legal drag range, so noise never lands in the dead zone (which
    // would cancel the throw and silently cost the AI its turn).
    const len = Math.hypot(noisy.x, noisy.y);
    const clamped = Math.min(Math.max(len, AI.search.minDragPx), SLING.maxDragPx);
    const fixed =
      len === 0 ? drag : { x: (noisy.x / len) * clamped, y: (noisy.y / len) * clamped };

    const check = sim.previewSling('throw', fixed, weaponId);
    if (!check || check.blocked || check.solution.inDeadZone) return drag;

    const outcome = this.evaluateThrow(sim, board, weaponId, fixed);
    if (!outcome || outcome.selfKills > 0) return drag;
    return fixed;
  }

  // ----------------------------------------------------------------- weapon choices

  /** Available and permitted at this difficulty. */
  private usableWeapons(sim: Simulation): WeaponId[] {
    return this.cfg.weapons.filter((w) => sim.canUseWeapon(w));
  }

  /**
   * Is this weapon in this difficulty's arsenal, AND available in the game right now?
   *
   * Both halves are required and they answer different questions. `sim.canUseWeapon` is
   * the SIMULATION's answer — turn rules, burst lock, ammunition — and every team starts
   * with a tidal wave and six crates, so it says yes to both on turn one at every
   * difficulty. `cfg.weapons` is the DIFFICULTY's answer, and it is the only thing that
   * makes "Easy: cherry bomb only" true.
   *
   * Missing the second half is not a small thing for the wave in particular: it is not
   * aimed, so no amount of hand tremor degrades it, and `AI.wave.minEnemyDeaths` means it
   * only ever fires as an outright multi-kill. Easy was casting it at exactly Hard's
   * strength — measured on the `wave-yes` board, all three difficulties drowned two
   * pirates with it.
   */
  private mayUse(sim: Simulation, weapon: WeaponId): boolean {
    return this.cfg.weapons.includes(weapon) && sim.canUseWeapon(weapon);
  }

  /**
   * TIDAL WAVE. It hits EVERYONE below a fixed crest, its own crew included, and there is
   * exactly one of them. A naive AI fires it on turn one and kills its own pirate.
   */
  private evaluateWave(sim: Simulation, board: Board): AiAction | null {
    if (!this.mayUse(sim, 'tidalWave')) return null;
    const crest = sim.waveCrestY;
    const w = WEAPONS.tidalWave;

    let enemyHit = 0;
    let enemyDeaths = 0;
    let ownHit = 0;
    let ownDeaths = 0;
    for (const f of board.foes) {
      if (f.body.position.y < crest) continue;
      enemyHit += Math.min(w.damage, f.hp);
      if (w.damage >= f.hp) enemyDeaths++;
    }
    for (const a of board.allies) {
      if (a.body.position.y < crest) continue;
      ownHit += Math.min(w.ownDamage, a.hp);
      if (w.ownDamage >= a.hp) ownDeaths++;
    }

    if (ownDeaths > AI.wave.maxOwnDeaths) return null;
    // And not merely "no ally dies outright". A caught full-health pirate survives on 5 HP
    // (28 - 23) — but the wave also SHOVES what it catches, and the AI cannot predict where
    // that shove ends up; ADR 0004 records the shove pushing a caster's own pirate off the
    // map. There is exactly one charge, so the honest rule is the one the documentation
    // already claimed: cast it only when its own crew is above the crest entirely.
    if (ownHit > AI.wave.maxOwnDamage) return null;
    if (enemyDeaths < AI.wave.minEnemyDeaths) return null;

    const score =
      enemyHit * AI.wave.enemyWeight -
      ownHit * AI.wave.ownWeight +
      enemyDeaths * AI.score.foeKill;
    if (score <= 0) return null;

    return {
      kind: 'wave',
      score,
      reason: `tidal wave: ${enemyDeaths} enemy drowned on the low ground, ${ownDeaths} of ours`,
      intent: 'calling up the tide',
    };
  }

  /**
   * CRATES. Not an attack: a wall, built along the line to the nearest gun. Only worth a
   * turn when there is no shot worth taking and somebody is close enough to be shooting.
   */
  private evaluateCrates(sim: Simulation, board: Board): AiAction | null {
    if (!this.mayUse(sim, 'crates')) return null;
    if (board.foes.length === 0) return null;

    // Cover is for pirates who are being hit. Two healthy AIs with no shot both reach for
    // crates, and the benched result was four turns of them building walls at each other
    // while nothing happened. Being hurt is what makes a wall worth a turn.
    if (board.self.hp > UNIT.maxHp * AI.crates.buildWhenHpBelow && !sim.turn.inBurst) return null;

    const self = board.self.body.position;
    const nearest = board.foes.reduce((a, b) =>
      dist(b.body.position, self) < dist(a.body.position, self) ? b : a
    );
    const gap = dist(nearest.body.position, self);
    if (gap > AI.crates.maxEnemyDistancePx) return null;

    const spot = this.bestCratePlacement(sim, board, nearest);
    if (!spot) return null;
    return {
      kind: 'place',
      at: spot,
      score: AI.score.worthTakingShot,
      reason: 'building cover',
      intent: 'building cover',
    };
  }

  /**
   * The next crate to place, or null. Called once per placement in the burst, so each
   * crate is placed against the world the previous one created — which is what lets the
   * AI stack them.
   */
  private bestCratePlacement(sim: Simulation, board: Board, foe: Entity): Vec2 | null {
    const self = board.self.body.position;
    const to = foe.body.position;
    const c = AI.crates;
    let tried = 0;
    let best: { at: Vec2; score: number } | null = null;

    for (let i = 0; i < c.lineSamples; i++) {
      const t =
        c.minLineFraction +
        ((c.maxLineFraction - c.minLineFraction) * i) / Math.max(1, c.lineSamples - 1);
      const baseX = self.x + (to.x - self.x) * t;
      const baseY = self.y + (to.y - self.y) * t;
      for (const lateral of c.lateralOffsetsPx) {
        for (const dy of c.stackOffsetsPx) {
          if (tried++ > AI.search.maxPlacements) return best?.at ?? null;
          const at = {
            x: baseX + Math.sign(to.x - self.x || 1) * lateral,
            y: baseY + dy,
          };
          if (!sim.placementAt(at).ok) continue;
          // Nearest to the line of fire, and as high as it can be stacked, wins.
          const score = -Math.abs(dy) * 0.1 - dist(at, self) * 0.02;
          if (!best || score > best.score) best = { at, score };
        }
      }
    }
    return best?.at ?? null;
  }

  // ------------------------------------------------------------------- the decisions

  /**
   * How good a place is this to be standing? Away from the water, above the tidal wave,
   * and within throwing range of the target.
   */
  scoreLanding(board: Board, at: Vec2, opts: LandingOptions = {}): number {
    const m = AI.move;
    if (at.y >= board.waterLine) return -m.waterPenalty;

    let score = 0;
    if (board.target) {
      const d = dist(at, board.target.body.position);
      // The preferred stand-off band — unless this crew has spent several turns achieving
      // nothing, in which case it stops respecting the band and comes forward. See
      // `AI.move.patienceTurns`.
      const ideal = this.impatient ? m.impatientRangePx : m.idealRangePx;
      score -= Math.abs(d - ideal) * m.rangeMiss;
      // Progress TOWARDS THE BAND, not towards the enemy. See `AI.move.approach`: crediting
      // raw distance closed made retreating arithmetically impossible, which is how two
      // pirates ended up 31px apart on a mast, unable to fire without killing themselves
      // and unable to walk away.
      const d0 = dist(board.self.body.position, board.target.body.position);
      score += (Math.abs(d0 - ideal) - Math.abs(d - ideal)) * m.approach;
    }

    // High ground is safety: the tidal wave has a fixed crest and everything under it dies.
    const crest = board.waterLine - WEAPONS.tidalWave.crestHeightPx;
    if (at.y < crest) score += (crest - at.y) * m.highGround;

    // ...but not if the high ground is the roof the enemy is sheltering under. DF-23: the
    // computer stood on a platform with the enemy directly beneath it and every shot it
    // could find hit its own deck. A straight line is not a trajectory — a lob over a wall
    // is a real shot — so this is a penalty, not a filter.
    if (board.target && segmentBlocked(at, board.target.body.position, board.terrain)) {
      score -= m.blockedLinePenalty;
    }

    // How close to falling off is he? A landing 10px from the end of a stepping stone is
    // not a position, it is an accident waiting for the next explosion.
    let margin = 0;
    for (const t of board.terrain) {
      if (at.x < t.x - UNIT.width || at.x > t.x + t.width + UNIT.width) continue;
      if (Math.abs(at.y - (t.y - UNIT.height / 2)) > 24) continue;
      margin = Math.max(margin, Math.min(at.x - t.x, t.x + t.width - at.x));
    }
    if (margin < m.edgeMarginPx) score -= m.edgePenalty * (1 - margin / m.edgeMarginPx);

    score += this.treasureBonus(board, at, margin, opts);

    return score;
  }

  /**
   * What a chest is worth from a candidate landing spot — conditionally, and never
   * unconditionally.
   *
   * The requirement is that the computer weigh five things: positional risk, expected ammo
   * value, enemy opportunity, water risk, and available attack quality. Four of them are
   * priced here as multipliers in [0,1] on `TREASURE.ai.maxBonus`; the fifth is not priced
   * here at all, and deliberately so:
   *
   *  - **Available attack quality** is settled one level up and structurally.
   *    `beginMoveStage` does not even *search* for a move when the best shot already scores
   *    `AI.score.holdPosition`, so a shot worth taking cannot be gambled away for a chest
   *    no matter what this function returns. Pricing it again here would double-count it.
   *  - **Positional risk** is the `footing` term. Note it multiplies rather than subtracts:
   *    a chest on a ledge is worth *less*, it does not make the ledge worth more. The hard
   *    `AI.move.minFootingPx` filter in `stepMove` has already run before this is reached,
   *    so the worst landings never get here at all.
   *  - **Water risk** likewise. `scoreLanding` has already short-circuited on
   *    `waterPenalty` above, and this fades the remaining credit out as the spot nears the
   *    sea, so the computer will not creep towards the waterline for a prize.
   *  - **Enemy opportunity** is two separate things and both matter: standing inside the
   *    enemy's blast reach to collect (a hard zero — that is how a pirate dies holding a
   *    chest), and a chest the enemy is simply closer to and will take first (a falloff).
   *  - **Expected ammo value** is zero when every awardable weapon is at its cap, which is
   *    what stops the computer crossing the map for a box it cannot use.
   *
   * Because every factor is a multiplier bounded by 1, the whole term is bounded by
   * `TREASURE.ai.maxBonus`, which `assertTreasureIsSafe` holds far below
   * `AI.move.waterPenalty`. That bound is the mechanical form of "it must not sacrifice a
   * pirate merely because treasure exists".
   */
  private treasureBonus(
    board: Board,
    at: Vec2,
    footingMargin: number,
    opts: LandingOptions
  ): number {
    const chest = board.treasure;
    if (!chest) return 0;

    const cfg = TREASURE.ai;

    // Expected ammo value. Nothing usable in the chest, nothing to weigh.
    const value = board.treasureValue;
    if (value <= 0) return 0;

    // A landing the pirate cannot actually be delivered to is worth nothing.
    //
    // PROVEN TO FAIL: `ai:bench:all` stalled two matches without this. The predictor does
    // not model sliding friction, so a 13px sling along a flat deck predicts a 47px skim
    // that the real body grinds to a halt in about one pixel. With a chest as a fixed
    // attractor that unreachable skim became the unique best move, and the computer
    // replanned it for 36 consecutive turns — the match ran to the 80-turn cap. Only the
    // treasure term is gated on this; ordinary repositioning scores exactly as before.
    if (opts.reachable === false) return 0;

    // How much of the prize this landing actually claims. Full credit only where the
    // SHARED collection predicate says the chest would really be picked up — the same
    // function `Simulation.stepTreasure` decides real collections with.
    const d = dist(at, { x: chest.x, y: chest.y });
    let reach: number;
    if (treasureWouldCollect(at, chest)) {
      reach = 1;
    } else if (d >= cfg.approachRadiusPx) {
      return 0;
    } else {
      // Decaying credit for closing on it, so the move search has a gradient to climb
      // instead of a single invisible pixel to hit. Same purpose as `AI.score.graze`.
      reach = cfg.approachShare * (1 - d / cfg.approachRadiusPx);
    }

    // Enemy opportunity, part one: a HARD zero for standing in the guns. Getting the chest
    // and then being blown off the deck with it is not a good turn.
    for (const foe of board.foes) {
      if (dist(at, foe.body.position) <= cfg.enemyReachPx) return 0;
    }

    // Enemy opportunity, part two: if they are nearer to it than we are, they take it next
    // turn and the trip was wasted.
    const mine = dist(board.self.body.position, { x: chest.x, y: chest.y });
    let theirs = Infinity;
    for (const foe of board.foes) {
      theirs = Math.min(theirs, dist(foe.body.position, { x: chest.x, y: chest.y }));
    }
    let contest = 1;
    if (Number.isFinite(theirs) && theirs < mine) {
      contest = Math.max(0, 1 - (mine - theirs) / cfg.contestFalloffPx);
    }
    if (contest <= 0) return 0;

    // Positional risk: how much slab is under the landing. Uses the margin `scoreLanding`
    // has already measured, so the two cannot disagree.
    const footingFactor = Math.min(1, footingMargin / AI.move.edgeMarginPx);

    // Water risk: fade out as the landing approaches the sea.
    const waterFactor = Math.min(1, Math.max(0, (board.waterLine - at.y) / cfg.waterSafetyPx));

    return cfg.maxBonus * value * reach * contest * footingFactor * waterFactor;
  }

  private addMoveNoise(sim: Simulation, board: Board, drag: Vec2): Vec2 {
    const cfg = this.cfg;
    if (cfg.angleErrorRad === 0) return drag;
    const theta = this.rng.range(-cfg.angleErrorRad, cfg.angleErrorRad);
    const scale = 1 + this.rng.range(-cfg.powerError, cfg.powerError);
    const noisy = {
      x: (drag.x * Math.cos(theta) - drag.y * Math.sin(theta)) * scale,
      y: (drag.x * Math.sin(theta) + drag.y * Math.cos(theta)) * scale,
    };
    const p = sim.previewSling('move', noisy);
    // A noisy move that lands in the sea — or on the lip of a stone, which is the same
    // thing one frame later — is not a charming mistake, it is the AI killing itself for
    // no reason. The search already refuses those landings; the shake must too, or it
    // simply reintroduces them.
    if (!p || p.solution.inDeadZone) return drag;
    if (p.trajectory.impactKind !== 'terrain' || !p.trajectory.impact) return drag;
    // Same DF-22 correction the search applies. Without it the shake can nudge a good
    // landing into one that is really the near face of a barrel.
    const solids = [...board.foes, ...board.allies, ...board.props];
    const landed = deliveredMoveLanding(p.trajectory, board.self, solids, board.terrain);
    if (!landed) return drag;
    if (footing(board, landed.at) < AI.move.minFootingPx) return drag;
    return noisy;
  }

  // ------------------------------------------------------------------- the decisions

  /**
   * Begin planning a turn. Returns a resumable planner — see `AiTurnPlanner`.
   *
   * Everything that decides anything goes through this, including the synchronous
   * convenience wrappers below, so there is exactly one search in the codebase.
   */
  beginTurn(sim: Simulation): AiTurnPlanner {
    return new AiTurnPlanner(this, sim);
  }

  /**
   * Should the pirate move first, and where to? Synchronous; used by the tests. Returns
   * null to stay put.
   */
  planMove(sim: Simulation): AiAction | null {
    const planner = this.beginTurn(sim);
    while (!planner.step(Infinity));
    return planner.moveAction;
  }

  /**
   * The weapon action. Synchronous; used by the tests. Always returns something: if
   * nothing is worth doing it forfeits, rather than stalling the match.
   */
  planAction(sim: Simulation): AiAction {
    const planner = this.beginTurn(sim);
    while (!planner.step(Infinity));
    return planner.weaponAction;
  }

  // ---- internals the planner uses. Not part of the AI's public surface.

  /** @internal */
  makeBoard(sim: Simulation): Board | null {
    return this.board(sim);
  }

  /** @internal */
  weaponsFor(sim: Simulation): WeaponId[] {
    return this.usableWeapons(sim);
  }

  /** @internal */
  waveAction(sim: Simulation, board: Board): AiAction | null {
    return this.evaluateWave(sim, board);
  }

  /**
   * The blast model, exposed for `tests/ai.test.ts`.
   *
   * @internal — this is how the tests pin the AI's damage arithmetic against what
   * `Simulation.explode` actually applies. It is the one part of the scorer where a quiet
   * divergence changes which shots the AI takes, including the ones that land on its own
   * crew, so it is worth testing directly rather than through a score.
   */
  blastParts(
    board: Board,
    origin: Vec2,
    spec: BlastSpec,
    originRadius: number,
    opts: { foeShiftPx?: number; selfShiftPx?: number } = {}
  ): { foe: number; self: number; foeKills: number; selfKills: number; props: number } {
    return this.blastOutcome(board, origin, spec, originRadius, opts);
  }

  /**
   * WHAT ONE ROUND OF A FINITE WEAPON COSTS, HERE, NOW — DF-24.
   *
   * Exported through `AiBrain.priceOfRound` so `tests/ai.test.ts` can pin each factor in
   * isolation. Everything it reads is public: the crew's own inventory, which the HUD shows
   * the player, the published reward caps, and the outcome the scorer has just predicted.
   *
   * @see AI.ammo for what each factor is for and the measurement that produced it.
   */
  ammoCostFor(team: number, weapon: WeaponId, stock: number, outcome: ShotOutcome): number {
    if (weaponOf(weapon).ammo === Infinity) return 0;
    void team;
    const cfg = AI.ammo;

    // 1. Remaining stock. A crew down to its last round prices it dearly; a topped-up crew
    //    prices it cheaply. Guarded at 1 because a stock of 0 cannot be spent at all — the
    //    simulation refuses the throw long before this is reached.
    let scale = cfg.referenceStock / Math.max(1, stock);
    scale = Math.min(cfg.maxScarcity, Math.max(cfg.minScarcity, scale));

    // 2. Cap headroom. At the cap there is nothing left to save FOR: a chest cannot top
    //    this weapon up any further, so holding the round has stopped buying anything.
    const cap = treasureCapFor(weapon);
    if (cap !== null && stock >= cap) scale *= cfg.atCapScale;

    // 3 & 4 & 5. Tactical opportunity, weapon utility and waste risk, all read off the
    //    outcome the scorer has already predicted rather than from a per-weapon constant.
    if (outcome.foeKills > 0 && outcome.selfKills === 0) {
      scale *= cfg.killScale;
    } else {
      const worth = Math.min(1, Math.max(0, outcome.foeDamage) / cfg.worthwhileDamage);
      scale *= 1 + (1 - worth) * (cfg.maxWasteScale - 1);
    }

    return AI.score.ammoCost * scale;
  }

  /** @internal — the DF-24 pricing, for `tests/ai.test.ts`. */
  priceOfRound(team: number, weapon: WeaponId, stock: number, outcome: ShotOutcome): number {
    return this.ammoCostFor(team, weapon, stock, outcome);
  }

  /** @internal */
  crateAction(sim: Simulation, board: Board): AiAction | null {
    return this.evaluateCrates(sim, board);
  }

  /** @internal */
  shakeThrow(sim: Simulation, board: Board, weapon: WeaponId, drag: Vec2): Vec2 {
    return this.addNoise(sim, board, weapon, drag);
  }

  /** @internal */
  shakeMove(sim: Simulation, board: Board, drag: Vec2): Vec2 {
    return this.addMoveNoise(sim, board, drag);
  }
}

/** Convenience for the scene and the tests. */
export function createAi(difficulty: Difficulty, rng: Rng): AiBrain {
  return new AiBrain(difficulty, rng);
}

// ------------------------------------------------------------------------ the planner

/**
 * One turn's worth of thinking, made resumable.
 *
 * The search is a few thousand `previewSling` evaluations. Run in one go on Hard that is
 * most of a second, and a browser that stops for most of a second reads as a game that has
 * crashed — which is precisely the impression the whole 1.2-1.9s "thinking" pause exists to
 * avoid. So the work is chopped into chunks and spread across the frames of that pause: the
 * AI spends its thinking time actually thinking.
 *
 * `step(budget)` does at most `budget` evaluations and returns true when it is finished.
 * The headless bench and the tests pass `Infinity`, so they run the identical search to
 * completion in one call — same code, same result, no wall clock.
 */
export class AiTurnPlanner {
  private stage: 'shots' | 'refine' | 'robust' | 'moves' | 'reach' | 'done' = 'shots';
  private board: Board | null;
  private weapons: WeaponId[] = [];
  private grid: { side: 1 | -1; elevationDeg: number; dragPx: number }[] = [];
  private cursor = 0;
  private weaponIndex = 0;
  /**
   * The best few candidates per weapon, not just the best one. The runners-up exist so the
   * robustness stage has something to prefer instead — see `stepRobust`.
   */
  private topPerWeapon = new Map<WeaponId, Candidate[]>();
  private robustQueue: { weapon: WeaponId; candidate: Candidate; shake: Vec2 }[] = [];
  private robustTotals = new Map<Candidate, { sum: number; n: number }>();

  private refineQueue: { side: 1 | -1; elevationDeg: number; dragPx: number }[] = [];
  private refinePass = 0;
  private refineWindow = { deg: 0, len: 0 };

  private moveGrid: { side: 1 | -1; elevationDeg: number; dragPx: number }[] = [];
  private moveCursor = 0;
  private bestMove: { drag: Vec2; score: number; landing: Vec2 | null } | null = null;
  /**
   * The best few landings, kept only when the crew is deadlocked.
   *
   * Ordinary play never populates this: it exists so the attack probe has a bounded
   * shortlist to run over instead of the whole move grid. See `AI.move.deadlockProbe`.
   */
  private moveShortlist: { drag: Vec2; score: number; landing: Vec2 }[] = [];

  private evaluated = 0;

  constructor(
    private readonly brain: AiBrain,
    private readonly sim: Simulation
  ) {
    this.board = brain.makeBoard(sim);
    if (!this.board) {
      this.stage = 'done';
      return;
    }
    this.weapons = brain
      .weaponsFor(sim)
      .filter((w) => weaponOf(w).kind === 'thrown');
    this.grid = brain.coarseGrid();
    this.refineWindow = brain.coarseStep();
    if (this.weapons.length === 0) this.beginMoveStage();
  }

  /** True once the search is finished and the actions below are final. */
  get done(): boolean {
    return this.stage === 'done';
  }

  /** How many candidate shots have been evaluated so far. Used by the tests. */
  get evaluatedCount(): number {
    return this.evaluated;
  }

  step(budget: number): boolean {
    let spent = 0;
    while (spent < budget && this.stage !== 'done') {
      // The hard ceiling, independent of the grid. No tuning change can make the AI hang.
      if (this.evaluated >= AI.search.maxPreviews) {
        this.stage = 'done';
        break;
      }
      spent++;
      this.evaluated++;

      switch (this.stage) {
        case 'shots':
          this.stepCoarse();
          break;
        case 'refine':
          this.stepRefine();
          break;
        case 'robust':
          this.stepRobust();
          break;
        case 'moves':
          this.stepMove();
          break;
        case 'reach':
          this.stepReach();
          break;
      }
    }
    return this.stage === 'done';
  }

  /**
   * Record a candidate, keeping the best few rather than only the best.
   *
   * Keeping runners-up is what makes the robustness stage possible, and that stage exists
   * because of a measured pathology: with a knife-edge shot available — 0.1 predicted
   * damage onto a pirate with 0.1 HP left, which scores as a KILL and therefore enormously
   * — Normal picked it four turns running and missed every time, because its own 0.05 rad
   * hand tremor was larger than the margin the shot depended on.
   */
  private consider(
    weapon: WeaponId,
    sample: { side: 1 | -1; elevationDeg: number; dragPx: number }
  ): void {
    const s = AI.search;
    if (sample.elevationDeg < s.minElevationDeg || sample.elevationDeg > s.maxElevationDeg) return;
    if (sample.dragPx < s.minDragPx || sample.dragPx > s.maxDragPx) return;
    const drag = dragFor(sample.side, sample.elevationDeg, sample.dragPx);
    const outcome = this.brain.evaluateThrow(this.sim, this.board!, weapon, drag);
    if (!outcome) return;

    const list = this.topPerWeapon.get(weapon) ?? [];
    list.push({ ...sample, drag, outcome });
    list.sort((a, b) => b.outcome.score - a.outcome.score);
    if (list.length > s.shortlistSize) list.length = s.shortlistSize;
    this.topPerWeapon.set(weapon, list);
  }

  private bestFor(weapon: WeaponId): Candidate | undefined {
    return this.topPerWeapon.get(weapon)?.[0];
  }

  private stepCoarse(): void {
    const weapon = this.weapons[this.weaponIndex];
    if (!weapon) {
      this.beginRefine();
      return;
    }
    const sample = this.grid[this.cursor];
    if (!sample) {
      this.cursor = 0;
      this.weaponIndex++;
      return;
    }
    this.cursor++;
    this.consider(weapon, sample);
  }

  private beginRefine(): void {
    this.weaponIndex = 0;
    this.refinePass = 0;
    this.refineQueue = [];
    this.refineWindow = this.brain.coarseStep();
    if (this.brain.cfg.refinePasses > 0) {
      this.stage = 'refine';
      return;
    }
    this.beginRobust();
  }

  /**
   * The local hill climb. Difficulty layer 3: on Easy this stage never runs at all, so
   * Easy fires whatever the coarse grid happened to land on — a materially different kind
   * of bad from "aims accurately, then shakes".
   */
  private stepRefine(): void {
    const weapon = this.weapons[this.weaponIndex];
    if (!weapon) {
      this.beginRobust();
      return;
    }

    if (this.refineQueue.length === 0) {
      if (this.refinePass >= this.brain.cfg.refinePasses) {
        this.weaponIndex++;
        this.refinePass = 0;
        this.refineWindow = this.brain.coarseStep();
        return;
      }
      const anchor = this.bestFor(weapon);
      if (!anchor) {
        this.weaponIndex++;
        this.refinePass = 0;
        return;
      }
      for (const dDeg of [-1, -0.5, 0.5, 1]) {
        for (const dLen of [-1, -0.5, 0, 0.5, 1]) {
          this.refineQueue.push({
            side: anchor.side,
            elevationDeg: anchor.elevationDeg + dDeg * this.refineWindow.deg,
            dragPx: anchor.dragPx + dLen * this.refineWindow.len,
          });
        }
      }
      for (const dLen of [-1, -0.5, 0.5, 1]) {
        this.refineQueue.push({
          side: anchor.side,
          elevationDeg: anchor.elevationDeg,
          dragPx: anchor.dragPx + dLen * this.refineWindow.len,
        });
      }
      this.refinePass++;
      this.refineWindow = {
        deg: this.refineWindow.deg * AI.search.refineShrink,
        len: this.refineWindow.len * AI.search.refineShrink,
      };
      return;
    }

    this.consider(weapon, this.refineQueue.pop()!);
  }

  /**
   * ROBUSTNESS — "how good is this shot once my hand shakes?"
   *
   * Every shortlisted candidate is re-scored at the four corners of the error box the
   * difficulty is about to add to it, and its score becomes the average across the nominal
   * shot and those four. A shot that only works if released exactly right is therefore
   * beaten by a slightly worse shot that works across the whole spread — which is the
   * difference between an AI that misses a wounded pirate four turns running and one that
   * finishes him.
   *
   * The offsets are FIXED rather than sampled, so this costs no randomness and cannot make
   * two runs of the same seed disagree. It is also cheap: a handful of previews per weapon,
   * against the thousands the coarse grid already spent.
   */
  private beginRobust(): void {
    this.weaponIndex = 0;
    this.robustQueue = [];
    this.robustTotals = new Map();
    const cfg = this.brain.cfg;

    if (cfg.angleErrorRad === 0 && cfg.powerError === 0) {
      // A perfectly steady hand has nothing to be robust against.
      this.beginMoveStage();
      return;
    }

    for (const [weapon, list] of this.topPerWeapon) {
      for (const candidate of list) {
        this.robustTotals.set(candidate, { sum: candidate.outcome.score, n: 1 });
        for (const a of [-1, 1]) {
          for (const p of [-1, 1]) {
            this.robustQueue.push({
              weapon,
              candidate,
              shake: { x: a * cfg.angleErrorRad, y: p * cfg.powerError },
            });
          }
        }
      }
    }
    this.stage = 'robust';
  }

  private stepRobust(): void {
    const job = this.robustQueue.pop();
    if (!job) {
      // Fold the averages back into the candidates, then carry on.
      for (const [candidate, acc] of this.robustTotals) {
        candidate.outcome.score = acc.sum / acc.n;
      }
      for (const list of this.topPerWeapon.values()) {
        list.sort((a, b) => b.outcome.score - a.outcome.score);
      }
      this.beginMoveStage();
      return;
    }

    const { candidate, shake } = job;
    const cos = Math.cos(shake.x);
    const sin = Math.sin(shake.x);
    const scale = 1 + shake.y;
    const drag = {
      x: (candidate.drag.x * cos - candidate.drag.y * sin) * scale,
      y: (candidate.drag.x * sin + candidate.drag.y * cos) * scale,
    };
    const outcome = this.brain.evaluateThrow(this.sim, this.board!, job.weapon, drag);
    const acc = this.robustTotals.get(candidate);
    if (!acc) return;
    // A perturbation the game would REFUSE scores as nothing, which is exactly right: it
    // is a shot the AI would have to fall back from.
    acc.sum += outcome?.score ?? AI.score.wasted;
    acc.n++;
  }

  private beginMoveStage(): void {
    const board = this.board;
    const turn = this.sim.turn;
    const wantsMove =
      board !== null &&
      board.target !== null &&
      turn.canMove() &&
      this.brain.cfg.repositions &&
      // A shot already worth taking is not worth gambling the position away for.
      (this.bestThrow()?.score ?? -Infinity) < AI.score.holdPosition;

    if (!wantsMove) {
      this.stage = 'done';
      return;
    }
    /**
     * The move grid is deliberately coarser than the shot grid — a landing spot is a
     * blunter thing than a shot — EXCEPT when the crew has run out of patience.
     *
     * Reproduced on `two-sisters` / `bench-easy-easy-4`: the last two pirates ended up
     * marooned on the two stepping stones, 411px apart with the wreck's pillar between
     * them, and neither could see a way off. Easy's move grid is 5 drag lengths by 6
     * elevations per side — 60 candidates — and on a 84px stone surrounded by open water
     * not one of them landed on anything. Both crews sat there to the 80-turn cap.
     *
     * So after `AI.move.patienceTurns` dead turns the move search borrows the SHOT grid's
     * resolution for one turn. It is the same search over the same space, sampled more
     * finely; it costs previews only in the case that was already going nowhere, and it
     * does not touch the difficulty ladder in ordinary play, because an unstuck crew never
     * reaches it. The hard `AI.search.maxPreviews` ceiling still bounds it.
     */
    this.moveGrid = this.brain.impatient ? this.brain.coarseGrid() : this.brain.moveGrid();
    this.moveCursor = 0;
    this.stage = 'moves';
  }

  private stepMove(): void {
    const sample = this.moveGrid[this.moveCursor];
    if (!sample) {
      // Deadlocked crews get one extra, bounded question asked of their best landings:
      // "could I actually shoot from there?" See `AI.move.deadlockProbe`.
      this.stage = this.brain.deadlocked && this.moveShortlist.length > 0 ? 'reach' : 'done';
      return;
    }
    this.moveCursor++;
    const drag = dragFor(sample.side, sample.elevationDeg, sample.dragPx);
    const p = this.sim.previewSling('move', drag);
    if (!p || p.solution.inDeadZone) return;
    const traj = p.trajectory;
    // No landing at all means he is still airborne when the preview runs out. There is
    // nothing to score, and flinging a pirate blind is how pirates drown.
    if (!traj.impact || traj.impactKind === 'water') return;
    const board = this.board!;
    // DF-22. The predictor sees only static terrain, so a landing on the far side of a
    // barrel reads as reachable. `deliveredMoveLanding` walks the same trajectory for the
    // first solid body on it — the identical post-processing `evaluateThrow` has always
    // applied to shots — and returns where he really ends up. A block over open water
    // returns null and the candidate is dropped.
    const solids = [...board.foes, ...board.allies, ...board.props];
    const landed = deliveredMoveLanding(traj, board.self, solids, board.terrain);
    if (!landed) return;
    // A hard floor on footing, not merely a penalty. The graded edge penalty is worth at
    // most `edgePenalty`, and closing 400px of distance is worth 36 on the approach term
    // alone — so a landing on the very lip of a stepping stone can out-score a safe one
    // and the pirate slides off on the next frame. Benched: the computer drowned its own
    // last pirate mid-reposition, which ended the match.
    //
    // Relaxed only for a crew that has been getting nowhere for `deadlockTurns` — see
    // `AI.move.deadlockFootingPx` for the pirate this marooned on a stepping stone.
    const floor = this.brain.deadlocked ? AI.move.deadlockFootingPx : AI.move.minFootingPx;
    if (footing(board, landed.at) < floor) return;
    // Only the treasure term consults this; ordinary repositioning is scored exactly as
    // before. See `AiBrain.treasureBonus` for the stall it prevents.
    //
    // Note what is NOT gated here. A blocked path is no longer a reason to refuse treasure
    // credit, because the landing above is now the place he really ends up — crediting the
    // chest at a corrected position is honest, and zeroing it as well would price the same
    // correction twice. Measured: gating on `blocked` too took Powder Run from chests
    // collected in 3 of 8 benched matches to 0 of 8.
    const reachable = trajectoryLeavesGround(traj, TREASURE.ai.minAirbornePx);
    const score = this.brain.scoreLanding(board, landed.at, { reachable });
    if (!this.bestMove || score > this.bestMove.score) {
      this.bestMove = { drag, score, landing: landed.at };
    }
    if (this.brain.deadlocked) {
      this.moveShortlist.push({ drag, score, landing: landed.at });
      this.moveShortlist.sort((a, b) => b.score - a.score);
      if (this.moveShortlist.length > AI.move.deadlockProbe.shortlistSize) {
        this.moveShortlist.length = AI.move.deadlockProbe.shortlistSize;
      }
    }
  }

  /**
   * The deadlock probe: ask the shortlisted landings whether a shot is available from them.
   *
   * One landing per call, so this is sliced across frames like every other stage. The
   * bonus is applied to the landing's score rather than replacing it, so footing, water and
   * the edge penalty all still count — this buys a fighting position, not a reckless one.
   */
  private stepReach(): void {
    const candidate = this.moveShortlist.shift();
    if (!candidate) {
      this.stage = 'done';
      return;
    }
    const board = this.board;
    if (!board) {
      this.stage = 'done';
      return;
    }
    if (!canAttackFrom(candidate.landing, board.foes, board.terrain, this.weapons)) return;

    const boosted = candidate.score + AI.move.attackReachBonus;
    if (!this.bestMove || boosted > this.bestMove.score) {
      this.bestMove = { drag: candidate.drag, score: boosted, landing: candidate.landing };
    }
  }

  /** The best throw found, with the finite-ammo tie-break applied. */
  private bestThrow(): { weapon: WeaponId; drag: Vec2; score: number; outcome: ShotOutcome } | null {
    let best: { weapon: WeaponId; drag: Vec2; score: number; outcome: ShotOutcome } | null = null;
    const board = this.board;
    for (const weapon of this.topPerWeapon.keys()) {
      const candidate = this.bestFor(weapon);
      if (!candidate) continue;
      // Spending a finite weapon costs something the cherry bomb does not, so two
      // otherwise-equal shots break in favour of the infinite one. Without this the AI
      // empties its dynamite into chip damage in the opening turns.
      //
      // DF-24: the cost is no longer flat. It responds to how many rounds are left, to
      // whether a chest could top them up, and to what this particular shot achieves — so
      // a crew that has just collected prices its dynamite cheaply, and the round that
      // finishes somebody is priced at a fraction of the round that chips him.
      const stock = board ? this.sim.ammoFor(board.team, weapon) : 0;
      const cost = board
        ? this.brain.priceOfRound(board.team, weapon, stock, candidate.outcome)
        : AI.score.ammoCost;
      const score = candidate.outcome.score - cost;
      if (!best || score > best.score) {
        best = { weapon, drag: candidate.drag, score, outcome: candidate.outcome };
      }
    }
    return best;
  }

  /** The repositioning throw, or null to stay put. Only meaningful once `done`. */
  get moveAction(): AiAction | null {
    const board = this.board;
    if (!board || !this.bestMove) return null;
    const stay = this.brain.scoreLanding(board, board.self.body.position);
    /**
     * How much better a landing has to be before it is worth the risk of moving.
     *
     * Normally `minGain`. But when the search has already established that there is
     * nothing worth shooting at from here — or when the crew has spent several turns
     * achieving nothing — "the risk of moving" is being weighed against a position measured
     * to be worth nothing, and the bar drops. See `AI.move.minGainWhenStuck`.
     */
    const stuck = (this.bestThrow()?.score ?? -Infinity) < AI.score.worthTakingShot;
    // Deadlocked: take the best legal landing whatever it scores. See `AI.move.deadlockTurns`.
    const bar = this.brain.deadlocked
      ? -Infinity
      : stuck || this.brain.impatient
        ? AI.move.minGainWhenStuck
        : AI.move.minGain;
    if (this.bestMove.score < stay + bar) return null;
    // Name the chest when the chosen landing actually claims it. The bench counts treasure
    // attempts off this string, and a player watching the log deserves to know why the
    // computer just crossed the map.
    const seeking =
      board.treasure !== null &&
      this.bestMove.landing !== null &&
      treasureWouldCollect(this.bestMove.landing, board.treasure);
    // The intention cue, with no numbers in it. Four phrases, chosen from what the AI has
    // in fact just decided rather than from a mood: is it going for the chest, is it
    // backing out of a blast it cannot survive, is it coming forward because nothing has
    // worked, or is it simply repositioning?
    const target = board.target;
    const before = target ? dist(board.self.body.position, target.body.position) : 0;
    const after =
      target && this.bestMove.landing ? dist(this.bestMove.landing, target.body.position) : before;
    const intent = seeking
      ? 'going for the treasure'
      : this.brain.impatient && after < before
        ? 'losing patience and closing in'
        : after > before + 20
          ? 'backing out of range'
          : 'looking for a better spot';
    return {
      kind: 'move',
      drag: this.brain.shakeMove(this.sim, board, this.bestMove.drag),
      landing: this.bestMove.landing ?? undefined,
      score: this.bestMove.score,
      reason:
        `repositioning${seeking ? ' for treasure' : ''} ` +
        `(${stay.toFixed(1)} -> ${this.bestMove.score.toFixed(1)})`,
      intent,
    };
  }

  /** The weapon action. Never null: worst case it forfeits. Only meaningful once `done`. */
  get weaponAction(): AiAction {
    const board = this.board;
    if (!board || !this.sim.turn.canFire()) {
      return {
        kind: 'endTurn',
        score: 0,
        reason: 'nothing legal left to do',
        intent: 'out of ideas',
      };
    }

    const wave = this.brain.waveAction(this.sim, board);
    const shot = this.bestThrow();

    if (wave && (!shot || wave.score > shot.score)) return wave;

    const throwAction = (
      pick: { weapon: WeaponId; drag: Vec2; score: number; outcome: ShotOutcome },
      why: string,
      intent: string
    ): AiAction => ({
      kind: 'throw',
      weapon: pick.weapon,
      drag: this.brain.shakeThrow(this.sim, board, pick.weapon, pick.drag),
      score: pick.score,
      reason: why,
      intent,
    });

    if (shot && shot.score >= AI.score.worthTakingShot) {
      const name = WEAPONS[shot.weapon].name;
      return throwAction(
        shot,
        `${name}: ${shot.outcome.foeDamage.toFixed(1)} to them, ` +
          `${shot.outcome.selfDamage.toFixed(1)} to us` +
          (shot.outcome.foeKills > 0 ? `, ${shot.outcome.foeKills} kill(s)` : ''),
        // The cue names the WEAPON and the ambition, never the predicted number. "going for
        // the kill" is the one piece of intent worth showing plainly: it is what makes a
        // player move his wounded pirate, and he can see the health bars himself.
        shot.outcome.foeKills > 0 ? `going for the kill with the ${name}` : `lining up the ${name}`
      );
    }

    // Nothing worth shooting at. Build a wall instead — if it is hurt enough to want one.
    const crates = this.brain.crateAction(this.sim, board);
    if (crates) return crates;

    // Still nothing, so take the least-bad shot. Deliberately the INFINITE weapon where
    // there is one: a shot the AI has already judged worthless is not worth a stick of
    // dynamite, and it was benched throwing exactly that away turn after turn.
    const free = this.freeThrow();
    if (free) {
      return throwAction(
        free,
        `${WEAPONS[free.weapon].name}, for want of anything better`,
        `taking a hopeful ${WEAPONS[free.weapon].name}`
      );
    }
    if (shot) {
      return throwAction(
        shot,
        `${WEAPONS[shot.weapon].name}, for want of anything better`,
        `taking a hopeful ${WEAPONS[shot.weapon].name}`
      );
    }

    return {
      kind: 'endTurn',
      score: 0,
      reason: this.sim.turn.inBurst ? 'nowhere left to put a crate' : 'no shot available',
      intent: this.sim.turn.inBurst ? 'done stacking crates' : 'out of ideas',
    };
  }

  /** True when the search found a shot worth taking on its own terms. Only after `done`. */
  get hasWorthwhileShot(): boolean {
    return (this.bestThrow()?.score ?? -Infinity) >= AI.score.worthTakingShot;
  }

  /** The best candidate among weapons that cost nothing to fire. */
  private freeThrow(): { weapon: WeaponId; drag: Vec2; score: number; outcome: ShotOutcome } | null {
    let best: { weapon: WeaponId; drag: Vec2; score: number; outcome: ShotOutcome } | null = null;
    for (const weapon of this.topPerWeapon.keys()) {
      if (weaponOf(weapon).ammo !== Infinity) continue;
      const candidate = this.bestFor(weapon);
      if (!candidate) continue;
      if (!best || candidate.outcome.score > best.score) {
        best = {
          weapon,
          drag: candidate.drag,
          score: candidate.outcome.score,
          outcome: candidate.outcome,
        };
      }
    }
    return best;
  }
}

// ------------------------------------------------------------------------- the driver

/** What the driver is doing right now, for the HUD and for the logs. */
export type AiDriverState = 'idle' | 'thinking' | 'aiming' | 'watching';

/** The shot the AI is about to take, so the scene can draw its aim line before it fires. */
export interface AiTelegraph {
  mode: 'move' | 'throw';
  drag: Vec2;
  weapon: WeaponId;
}

/**
 * Turns decisions into a paced turn.
 *
 * This is a state machine advanced by `tick(dtMs)`, deliberately shaped like
 * `TurnController` and for the same reason: the scene drives it with real frame deltas so
 * the player watches the AI think and aim, and the headless bench drives it with enormous
 * deltas so a hundred matches run in seconds. **Both run this exact code.** A bench that
 * measured a different driver from the one that ships would be measuring nothing, which is
 * a mistake this project has already made seven times.
 *
 * Every action goes through the public simulation API, and every one is attempted inside a
 * try/catch with a per-turn attempt cap, so a rejected action can never spin the machine.
 */
export class AiDriver {
  private state: AiDriverState = 'idle';
  private timerMs = 0;
  private planner: AiTurnPlanner | null = null;
  private pending: AiAction | null = null;
  private telegraphed: AiTelegraph | null = null;
  private turnSeen = -1;
  private movePlanned = false;
  /** Whether this turn's outcome has been recorded against the brain's patience counter. */
  private qualityNoted = false;
  private attempts = 0;
  private lastReason = '';
  private lastIntent = '';

  /**
   * Hard ceiling on actions attempted in one turn. The turn machine grants one move plus
   * one weapon action plus a burst, so anything past this is the driver failing to make
   * progress and it must forfeit rather than loop.
   */
  private static readonly MAX_ATTEMPTS = 8;

  constructor(
    readonly brain: AiBrain,
    private readonly sim: Simulation,
    readonly team: number
  ) {}

  get phase(): AiDriverState {
    return this.state;
  }

  /** Non-null only while the AI is showing the shot it is about to take. */
  get telegraph(): AiTelegraph | null {
    return this.state === 'aiming' ? this.telegraphed : null;
  }

  /** One line describing the last decision, for the HUD. */
  get reason(): string {
    return this.lastReason;
  }

  /**
   * The last decision as a short phrase, with no numbers in it. THIS is what the HUD shows.
   *
   * `reason` carries the scorer's own figures — `repositioning (-12.8 -> 28.0)` — and those
   * were being printed on screen, which tells the player what the computer *predicts*
   * rather than what it is trying to do, and hands over internal scores for free.
   */
  get intent(): string {
    return this.lastIntent;
  }

  /** True when the computer holds the turn and the human must not be able to interfere. */
  get inControl(): boolean {
    return this.sim.turn.team === this.team && this.sim.turn.phase !== 'gameOver';
  }

  /** Advance the AI by `dtMs` of wall clock. Returns a log line when it acted. */
  tick(dtMs: number): string | null {
    const turn = this.sim.turn;
    if (turn.phase === 'gameOver' || turn.team !== this.team) {
      this.state = 'idle';
      this.pending = null;
      this.planner = null;
      this.telegraphed = null;
      return null;
    }

    if (turn.turnNumber !== this.turnSeen) {
      this.turnSeen = turn.turnNumber;
      this.movePlanned = false;
      this.qualityNoted = false;
      this.attempts = 0;
      this.state = 'idle';
      this.pending = null;
      this.planner = null;
      this.telegraphed = null;
      const unit = this.brain.chooseUnit(this.sim);
      if (unit !== null) turn.selectUnit(unit);
    }

    switch (this.state) {
      case 'idle':
        this.state = 'thinking';
        this.timerMs = this.brain.thinkDelayMs();
        this.planner = this.brain.beginTurn(this.sim);
        return null;

      case 'thinking': {
        this.timerMs -= dtMs;
        // The search runs in slices, spread across the frames of the thinking pause, so a
        // few thousand trajectory evaluations never land inside one frame. The pause is
        // real work, not a sleep.
        const finished = this.planner?.step(AI.search.previewsPerTick) ?? true;
        if (this.timerMs > 0 || !finished) return null;
        return this.decide();
      }

      case 'aiming': {
        this.timerMs -= dtMs;
        if (this.timerMs > 0) return null;
        const action = this.pending;
        this.pending = null;
        this.telegraphed = null;
        this.state = 'watching';
        return action ? this.execute(action) : null;
      }

      case 'watching': {
        // Back in control means the turn is not over: a move has landed, or a burst still
        // owes placements. Either way it needs a fresh plan of the world as it now is.
        if (turn.phase === 'awaitMove' || turn.phase === 'awaitAction') {
          this.state = 'thinking';
          this.timerMs = this.brain.thinkDelayMs() * AI.pace.secondThoughtScale;
          this.planner = this.brain.beginTurn(this.sim);
        }
        return null;
      }
    }
  }

  /** Choose the next thing to do, and either telegraph it or do it. */
  private decide(): string | null {
    const turn = this.sim.turn;
    const planner = this.planner;
    this.planner = null;
    if (this.attempts++ >= AiDriver.MAX_ATTEMPTS) {
      this.lastReason = 'out of patience';
      this.lastIntent = 'out of ideas';
      return this.forfeit();
    }
    if (!planner) return this.forfeit();

    if (turn.canMove() && !this.movePlanned) {
      this.movePlanned = true;
      const move = planner.moveAction;
      if (move?.drag) {
        this.lastReason = move.reason;
        this.lastIntent = move.intent;
        this.pending = move;
        this.telegraphed = { mode: 'move', drag: move.drag, weapon: 'cherryBomb' };
        this.state = 'aiming';
        this.timerMs = AI.pace.telegraphMs;
        return null;
      }
      // Nothing worth moving for. Fall through and decide the weapon action from the same
      // plan rather than sitting there for another second doing visibly nothing.
    }

    if (!turn.canFire()) return this.forfeit();

    // Record how the turn went, once, against the brain's patience counter — see
    // `AiBrain.noteTurnQuality`. This is the plan the turn will actually be judged on: it
    // is read AFTER any move has landed, so a crew that repositioned into a good shot is
    // credited with a live turn rather than a dead one.
    if (!this.qualityNoted) {
      this.qualityNoted = true;
      this.brain.noteTurnQuality(planner.hasWorthwhileShot);
    }

    const action = planner.weaponAction;
    this.lastReason = action.reason;
    this.lastIntent = action.intent;

    switch (action.kind) {
      case 'throw':
        if (!action.drag || !action.weapon) return this.forfeit();
        this.pending = action;
        this.telegraphed = { mode: 'throw', drag: action.drag, weapon: action.weapon };
        this.state = 'aiming';
        this.timerMs = AI.pace.telegraphMs;
        return null;
      case 'place':
        this.pending = action;
        this.state = 'aiming';
        this.timerMs = AI.pace.burstGapMs;
        return null;
      case 'wave':
        this.pending = action;
        this.state = 'aiming';
        this.timerMs = AI.pace.telegraphMs;
        return null;
      case 'endTurn':
        // Pause before forfeiting. A turn that ends the instant it begins, with nothing
        // drawn and nothing thrown, reads as the game having skipped a go.
        this.pending = action;
        this.state = 'aiming';
        this.timerMs = AI.pace.forfeitMs;
        return null;
      default:
        return this.forfeit();
    }
  }

  private forfeit(): string {
    this.state = 'watching';
    this.pending = null;
    this.telegraphed = null;
    // A forfeited turn is a dead turn by definition, and the patience counter must see it
    // — otherwise a crew that can find nothing at all is the one crew that never grows
    // impatient, which is exactly backwards.
    if (!this.qualityNoted) {
      this.qualityNoted = true;
      this.brain.noteTurnQuality(false);
    }
    try {
      this.sim.endTurnEarly();
    } catch {
      /* the turn machine is the authority; a refused forfeit is not ours to fix */
    }
    return `forfeit: ${this.lastReason || 'nothing to do'}`;
  }

  /**
   * Commit an action through the public API. Anything the simulation refuses is treated as
   * a spent attempt, never as a reason to try again forever.
   *
   * THE RE-CHECK IS NOT BELT AND BRACES. A decision is made, then the aim line is shown for
   * `AI.pace.telegraphMs`, and the world keeps stepping the whole time. "Settled" only means
   * every body has been slower than `TURN.settleSpeed` (0.14 px/frame) for 24 frames — so
   * over a 620ms telegraph a pirate who has just landed against a wall can still creep
   * several pixels, and a direction that had clearance when it was chosen can lose it before
   * the shot is released. Measured: `easy vs normal`, seed `bench-easy-normal-2`, turn 18 —
   * the AI moved, aimed, and `performThrow` refused the shot it had just been shown.
   *
   * The rule is that the AI never ATTEMPTS a refused throw, so the check belongs here, at
   * the moment of firing, and the answer is to think again rather than to force it.
   */
  private execute(action: AiAction): string {
    try {
      switch (action.kind) {
        case 'move':
          if (action.drag) {
            // Recorded BEFORE the sling, because what is being counted is the attempt, not
            // the arrival — the whole point is to stop believing in a plan that keeps not
            // working out. A collection clears the chest, so a successful crew simply never
            // sees this counter again.
            const chest = this.sim.activeTreasure;
            if (chest && action.reason.includes('treasure')) {
              this.brain.noteTreasureAttempt(chest);
            }
            this.sim.performMove(action.drag);
          }
          return `move: ${action.reason}`;

        case 'throw': {
          if (!action.drag || !action.weapon) return this.forfeit();
          const check = this.sim.previewSling('throw', action.drag, action.weapon);
          if (!check || check.blocked || check.solution.inDeadZone) return this.rethink();
          this.sim.performThrow(action.drag, action.weapon);
          return `throw ${action.weapon}: ${action.reason}`;
        }

        case 'place':
          if (!action.at || !this.sim.placementAt(action.at).ok) return this.rethink();
          this.sim.placeCrate(action.at);
          return `crate: ${action.reason}`;

        case 'wave':
          this.sim.performTidalWave();
          return `tidal wave: ${action.reason}`;

        case 'endTurn':
          return this.forfeit();
      }
    } catch (err) {
      // The simulation is the authority on legality. A refused action means the AI's world
      // model and the game disagreed, which is worth surfacing but never worth retrying.
      this.state = 'watching';
      return `REFUSED ${action.kind}: ${(err as Error).message}`;
    }
  }

  /** The world moved under the plan. Throw the plan away and make another one. */
  private rethink(): string {
    this.state = 'thinking';
    this.timerMs = 0;
    this.planner = this.brain.beginTurn(this.sim);
    return 'rethinking: the world moved while the shot was being lined up';
  }
}
