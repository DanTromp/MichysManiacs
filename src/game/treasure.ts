/**
 * Contested treasure — where a chest may land, and what it pays out.
 *
 * This file is deliberately free of Matter, Phaser and the DOM, like `turn.ts`. It is pure
 * arithmetic over arena data, a snapshot of the live world, and one seeded stream, so every
 * rule below can be exercised head-on by a test instead of inferred from a match.
 *
 * The placement rules are a TABLE, not a chain of `if`s in the simulation. That is the
 * whole design: `TREASURE_RULES` is a list of named, independently-testable predicates,
 * `validateTreasureSpot` reports *which* rules a spot failed rather than a bare boolean,
 * and a guard can therefore assert that a specific rule rejected a specific spot for a
 * specific reason. A chain of `if`s would let two rules silently cover for each other, and
 * a rule that never has to fire on its own is a rule nobody would notice deleting.
 *
 * NOTE ON "outside camera bounds" (Session 5 acceptance criterion). `ArenaScene.create()`
 * calls `setBounds(0, 0, width, height)` with the arena's own size, so the camera can reach
 * every point of the arena and "inside the arena" and "inside camera bounds" are the same
 * constraint in this engine. `insideArena` is therefore the rule that carries both, and
 * `tests/treasure.test.ts` asserts the equivalence numerically for every catalogue arena
 * rather than shipping a second rule with nothing to reject.
 */

import { AIM, SLING, TREASURE, UNIT, WEAPONS, WEAPON_ORDER, type WeaponId } from '../config/tuning';
import type { Vec2 } from '../core/matter';
import { predictTrajectory, solveSling, type Rect } from '../core/ballistics';
import type { Rng } from '../core/rng';
import type { Arena } from './arena';

/** An axis-aligned box, in the same shape Matter reports `body.bounds`. */
export interface Box {
  min: Vec2;
  max: Vec2;
}

export type TreasureRuleId =
  | 'insideArena'
  | 'aboveWater'
  | 'clearOfTerrain'
  | 'restsOnTerrain'
  | 'supportedFooting'
  | 'clearOfSpawns'
  | 'clearOfBodies'
  | 'noPropBeneath'
  | 'reachableByBothCrews';

/**
 * Everything a rule is allowed to look at.
 *
 * Split into authored data (`arena`) and a live snapshot (`bodies`, `crews`, `props`) on
 * purpose: the first four rules are decidable at authoring time and are what
 * `tests/arena.test.ts`-style structural assertions can use, while `clearOfBodies`,
 * `noPropBeneath` and `reachableByBothCrews` can only be answered against a running match.
 */
export interface TreasureContext {
  arena: Arena;
  /** AABBs of every live, non-static body — units, props and ordnance alike. */
  bodies: readonly Box[];
  /** AABBs of live props only. A chest must not be perched over one. */
  props: readonly Box[];
  /** Positions of the living units of each crew, indexed by team. */
  crews: readonly (readonly Vec2[])[];
}

export interface TreasureRule {
  id: TreasureRuleId;
  /** One line, used verbatim in failure messages so a rejection explains itself. */
  why: string;
  test(at: Vec2, ctx: TreasureContext): boolean;
}

export interface TreasureSpotCheck {
  ok: boolean;
  /** Every rule the spot failed, in table order. Empty when `ok`. */
  failed: TreasureRuleId[];
}

/** The chest's own box, centred on `at`, optionally grown by `pad`. */
export function treasureBox(at: Vec2, pad = 0): Box {
  return {
    min: { x: at.x - TREASURE.halfWidthPx - pad, y: at.y - TREASURE.halfHeightPx - pad },
    max: { x: at.x + TREASURE.halfWidthPx + pad, y: at.y + TREASURE.halfHeightPx + pad },
  };
}

/** The box a chest is collected within — its own extents, grown by the touch padding. */
export function treasureCollectBox(chest: { x: number; y: number }): Box {
  return treasureBox(chest, TREASURE.collectPaddingPx);
}

/** A pirate's box, from his centre. Units have locked rotation, so this is exact. */
export function unitBoxAt(centre: Vec2): Box {
  return {
    min: { x: centre.x - UNIT.width / 2, y: centre.y - UNIT.height / 2 },
    max: { x: centre.x + UNIT.width / 2, y: centre.y + UNIT.height / 2 },
  };
}

/**
 * Would a pirate standing here have the chest?
 *
 * THE single collection predicate. `Simulation.stepTreasure` decides real collections with
 * it and `AiBrain.treasureBonus` decides what a landing is worth with it, so the computer
 * cannot believe in a pickup the rules will not grant.
 *
 * That is not a tidiness point. The first version of this feature gave the AI its own
 * `pickupRadiusPx` of 46, while the rules required a box overlap that tops out at 31px
 * horizontally — so a landing 40px away scored as a collection and delivered nothing. The
 * computer chased the same chest for 36 consecutive turns and stalled the match. A second
 * model of a rule is how that happens.
 */
export function treasureWouldCollect(unitCentre: Vec2, chest: { x: number; y: number }): boolean {
  return boxesOverlap(treasureCollectBox(chest), unitBoxAt(unitCentre));
}

export function boxesOverlap(a: Box, b: Box): boolean {
  return a.max.x > b.min.x && a.min.x < b.max.x && a.max.y > b.min.y && a.min.y < b.max.y;
}

/**
 * The slab a chest centred at `at` is resting on, or null.
 *
 * "Resting" means the chest's underside is within `restGapPx` of the slab's top face and
 * horizontally inside it. Deliberately strict: a chest floating 40px above a deck is not
 * supported by it, however much it looks like it from a distance.
 */
export function supportingSlab(at: Vec2, arena: Arena): Arena['terrain'][number] | null {
  const bottom = at.y + TREASURE.halfHeightPx;
  for (const slab of arena.terrain) {
    if (at.x < slab.x || at.x > slab.x + slab.width) continue;
    // Positive gap = the chest is sitting above the slab's top face.
    const gap = slab.y - bottom;
    if (gap < -0.5 || gap > TREASURE.restGapPx + 0.5) continue;
    return slab;
  }
  return null;
}

/**
 * How much slab there is under the chest, to the nearer of the supporting slab's two ends.
 *
 * The same measurement `footing()` in `ai.ts` makes for a landing pirate, which is the
 * point — `assertTreasureIsSafe` ties `TREASURE.minFootingPx` to `AI.move.minFootingPx`, so
 * a chest can only sit where the movement solver is willing to put a crew.
 */
export function treasureFooting(at: Vec2, arena: Arena): number {
  const slab = supportingSlab(at, arena);
  if (!slab) return 0;
  return Math.min(at.x - slab.x, slab.x + slab.width - at.x);
}

/** Straight-line distance from the nearest living member of `team` to `at`. */
export function crewDistance(at: Vec2, crew: readonly Vec2[]): number {
  let best = Infinity;
  for (const p of crew) best = Math.min(best, Math.hypot(p.x - at.x, p.y - at.y));
  return best;
}

/**
 * THE RULE TABLE.
 *
 * Order is the order failures are reported in, and it runs cheapest-first so a candidate
 * sweep spends its time on the rules that reject most.
 */
export const TREASURE_RULES: readonly TreasureRule[] = [
  {
    id: 'insideArena',
    why: 'the whole chest must be inside the arena, which is also the camera bound',
    test: (at, { arena }) => {
      const box = treasureBox(at, TREASURE.clearancePx);
      return box.min.x >= 0 && box.max.x <= arena.width && box.min.y >= 0 && box.max.y <= arena.height;
    },
  },
  {
    id: 'aboveWater',
    why: 'a chest in the sea is a chest nobody can collect',
    test: (at, { arena }) =>
      at.y + TREASURE.halfHeightPx + TREASURE.clearancePx <= arena.waterLine,
  },
  {
    id: 'clearOfTerrain',
    why: 'a chest buried in rock cannot be seen, reached or touched',
    // Tested against the chest's OWN box, not the padded one. The padding exists to keep a
    // chest off other bodies; the deck it is standing on is not something to be kept away
    // from, and padding downwards rejected every candidate in the catalogue — the chest
    // rests flush on the slab, so its underside and the slab's top face are the same line.
    // `boxesOverlap` is strict (`>`), so touching is not overlapping, which is exactly the
    // convention `Simulation.placementAt` already uses for crates.
    test: (at, { arena }) => {
      const box = treasureBox(at);
      for (const slab of arena.terrain) {
        const slabBox: Box = {
          min: { x: slab.x, y: slab.y },
          max: { x: slab.x + slab.width, y: slab.y + slab.height },
        };
        if (boxesOverlap(box, slabBox)) return false;
      }
      return true;
    },
  },
  {
    id: 'restsOnTerrain',
    why: 'the chest must sit on a terrain slab, not float and not perch on a prop',
    test: (at, { arena }) => supportingSlab(at, arena) !== null,
  },
  {
    id: 'supportedFooting',
    why: 'a chest on the lip of a slab is one explosion away from the sea',
    test: (at, { arena }) => treasureFooting(at, arena) >= TREASURE.minFootingPx,
  },
  {
    id: 'clearOfSpawns',
    why: 'a chest overlapping an authored spawn would fight a pirate for the same pixels',
    test: (at, { arena }) => {
      const box = treasureBox(at, TREASURE.clearancePx);
      for (const spawn of arena.spawns) {
        const spawnBox: Box = {
          min: { x: spawn.x - UNIT.width / 2, y: spawn.y - UNIT.height / 2 },
          max: { x: spawn.x + UNIT.width / 2, y: spawn.y + UNIT.height / 2 },
        };
        if (boxesOverlap(box, spawnBox)) return false;
      }
      return true;
    },
  },
  {
    id: 'clearOfBodies',
    why: 'a chest may not land on top of a pirate, a prop or live ordnance',
    test: (at, { bodies }) => {
      const box = treasureBox(at, TREASURE.clearancePx);
      for (const body of bodies) if (boxesOverlap(box, body)) return false;
      return true;
    },
  },
  {
    id: 'noPropBeneath',
    why: 'a chest standing over a crate stack falls into the sea when the stack is blown up',
    test: (at, { props }) => {
      const bottom = at.y + TREASURE.halfHeightPx;
      const left = at.x - TREASURE.halfWidthPx;
      const right = at.x + TREASURE.halfWidthPx;
      for (const prop of props) {
        if (prop.max.x <= left || prop.min.x >= right) continue;
        if (prop.min.y >= bottom && prop.min.y <= bottom + TREASURE.propClearanceBelowPx) {
          return false;
        }
      }
      return true;
    },
  },
  {
    id: 'reachableByBothCrews',
    why: 'a chest only one crew can reach is a gift, not a contest',
    test: (at, { crews }) => {
      let alive = 0;
      for (const crew of crews) {
        if (crew.length === 0) continue;
        alive++;
        if (crewDistance(at, crew) > TREASURE.reachRadiusPx) return false;
      }
      // With one crew wiped out the match is already over; do not reject on their behalf.
      return alive > 0;
    },
  },
];

/** Run the whole table. Reports every failure, not just the first. */
export function validateTreasureSpot(at: Vec2, ctx: TreasureContext): TreasureSpotCheck {
  const failed: TreasureRuleId[] = [];
  for (const rule of TREASURE_RULES) {
    if (!rule.test(at, ctx)) failed.push(rule.id);
  }
  return { ok: failed.length === 0, failed };
}

/**
 * Every spot worth considering: the chest sat on each terrain slab's top face, sampled at
 * `TREASURE.candidateStepPx`.
 *
 * The sweep starts and ends `minFootingPx` in from each slab end, so the footing rule is
 * satisfied by construction rather than by rejection — that keeps the candidate list small
 * on the wide sand decks without weakening the rule, which still runs in the table.
 */
export function treasureCandidates(ctx: TreasureContext): Vec2[] {
  const out: Vec2[] = [];
  const { arena } = ctx;
  for (const slab of arena.terrain) {
    const from = slab.x + TREASURE.minFootingPx;
    const to = slab.x + slab.width - TREASURE.minFootingPx;
    if (to < from) continue;
    for (let x = from; x <= to + 1e-9; x += TREASURE.candidateStepPx) {
      out.push({ x, y: slab.y - TREASURE.halfHeightPx - TREASURE.restGapPx });
    }
  }
  return out;
}

/**
 * Could a pirate standing at `from` sling himself onto this chest in one go?
 *
 * Straight-line distance is not reachability, and the difference is not academic: on
 * Crow's Perch the most evenly-placed ground is the summit, which DF-20 measured as **not
 * reachable in one sling from either spawn** (105px short at best). A chest dropped there
 * satisfies every distance rule and is collected by nobody — measured at 0 collections in
 * 8 matches before this rule existed.
 *
 * So this asks the actual question, through the actual predictor, over a coarse sweep of
 * the drags a player could make. It tests every point of the flight rather than only the
 * landing, because a chest is collected by touching it — including mid-sling.
 *
 * Cost is paid once per match, on the shortlist only, not per candidate.
 */
export function reachableInOneSling(
  from: Vec2,
  chest: { x: number; y: number },
  terrain: readonly Rect[]
): boolean {
  const box = treasureCollectBox(chest);
  const half = { x: UNIT.width / 2, y: UNIT.height / 2 };

  for (const side of [1, -1] as const) {
    const cfg: { minElevationDeg: number; maxElevationDeg: number; elevationStepDeg: number; dragSteps: number } =
      TREASURE.reach;
    for (let deg = cfg.minElevationDeg; deg <= cfg.maxElevationDeg; deg += cfg.elevationStepDeg) {
      for (let step = 0; step < cfg.dragSteps; step++) {
        const t = cfg.dragSteps === 1 ? 1 : step / (cfg.dragSteps - 1);
        const len = SLING.deadZonePx + 4 + t * (SLING.maxDragPx - SLING.deadZonePx - 4);
        const rad = (deg * Math.PI) / 180;
        const drag = { x: -Math.cos(rad) * len * side, y: Math.sin(rad) * len };
        const solution = solveSling(drag, SLING.move, {
          deadZonePx: SLING.deadZonePx,
          maxDragPx: SLING.maxDragPx,
          powerCurve: SLING.powerCurve,
          invertDrag: SLING.invertDrag,
        });
        if (solution.inDeadZone) continue;
        const traj = predictTrajectory(from, solution.velocity, {
          frictionAir: UNIT.frictionAir,
          frames: AIM.previewFrames,
          halfExtents: half,
          shape: 'box',
          terrain,
          waterLine: TREASURE.reach.waterLine,
        });
        for (const p of traj.points) {
          if (boxesOverlap(box, unitBoxAt(p))) return true;
        }
      }
    }
  }
  return false;
}

/**
 * How lopsided a spot is: 0 is exactly between the crews.
 *
 * Measured against each team's AUTHORED SPAWN centroid, not against where its pirates
 * happen to be standing. Live positions look more responsive and are worse: by the time
 * the chest drops the crews have moved, so a crew that pushed forward drags the "fair"
 * point back into its own half, and the drop lands in somebody's back garden. Measured on
 * Powder Run, that put a chest at x=250 — 120px from team 0's spawn on a 1200px map — and
 * the match that followed deadlocked at the turn cap.
 *
 * The authored spawns are mirror-symmetric on every arena in the catalogue (asserted in
 * `tests/arena.test.ts`), so this puts chests where both crews have to travel for them.
 * Reachability still uses live positions — see `reachableByBothCrews` — so a chest is never
 * dropped somewhere a surviving crew genuinely cannot get to.
 */
export function contestBalance(at: Vec2, ctx: TreasureContext): number {
  const home = spawnCentroids(ctx.arena);
  if (home.length < 2) return 0;
  const d = home.map((p) => Math.hypot(p.x - at.x, p.y - at.y));
  return Math.max(...d) - Math.min(...d);
}

/** Mean authored spawn position per team, in team order. */
export function spawnCentroids(arena: Arena): Vec2[] {
  const sums = new Map<number, { x: number; y: number; n: number }>();
  for (const spawn of arena.spawns) {
    const acc = sums.get(spawn.team) ?? { x: 0, y: 0, n: 0 };
    acc.x += spawn.x;
    acc.y += spawn.y;
    acc.n++;
    sums.set(spawn.team, acc);
  }
  return [...sums.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, acc]) => ({ x: acc.x / acc.n, y: acc.y / acc.n }));
}

/**
 * Pick where the chest lands, or null when no spot on this board passes the table.
 *
 * The draw is two-stage and both stages matter. First every candidate is validated, which
 * is what makes the placement *safe*. Then the survivors are sorted by how evenly they sit
 * between the crews and the drop is taken from the most balanced `balanceShortlist` of
 * them, which is what makes it *contested* — a uniform draw over all valid spots would put
 * most chests on somebody's home island, because that is where most of the flat ground is.
 *
 * The sort is stabilised on x so the result cannot depend on candidate enumeration order.
 */
export function chooseTreasureSpot(ctx: TreasureContext, rng: Rng): Vec2 | null {
  const valid = treasureCandidates(ctx).filter((at) => validateTreasureSpot(at, ctx).ok);
  if (valid.length === 0) return null;

  const ranked = valid
    .map((at) => ({ at, balance: contestBalance(at, ctx) }))
    .sort((a, b) => a.balance - b.balance || a.at.x - b.at.x || a.at.y - b.at.y);

  // Walk down the ranking taking the most balanced spots that BOTH crews can actually
  // sling onto, until the shortlist is full. This is the expensive rule, so it runs here —
  // once per drop, on ranked candidates — rather than inside the per-candidate table.
  const shortlist: Vec2[] = [];
  const live = ctx.crews.filter((c) => c.length > 0);
  for (const { at } of ranked) {
    if (shortlist.length >= TREASURE.balanceShortlist) break;
    const everyCrewCanGetThere = live.every((crew) =>
      crew.some((p) => reachableInOneSling(p, at, ctx.arena.terrain))
    );
    if (everyCrewCanGetThere) shortlist.push(at);
  }

  // Nothing is slingable — an unusual board, but a real one. Fall back to the most balanced
  // valid spots rather than dropping no chest at all: a chest that takes two turns to walk
  // to is still a contested objective, and refusing to drop one is strictly worse.
  const pool = shortlist.length > 0
    ? shortlist
    : ranked.slice(0, Math.min(TREASURE.balanceShortlist, ranked.length)).map((r) => r.at);

  return pool[rng.int(0, pool.length - 1)]!;
}

export interface TreasureAward {
  weapon: WeaponId;
  /** Rounds actually granted, after the cap was applied. */
  amount: number;
  /** The team's stock of that weapon after the award. */
  total: number;
}

/** The configured ceiling for a weapon, or null if treasure never awards it. */
export function treasureCapFor(weapon: WeaponId): number | null {
  for (const reward of TREASURE.rewards) {
    if (reward.weapon === weapon) return reward.cap;
  }
  return null;
}

/**
 * Which rewards this crew could still use. A weapon at its cap is not offered, so a chest
 * never rolls a prize the collector cannot receive.
 *
 * The Cherry Bomb is excluded structurally — it is not in the table, and
 * `assertTreasureIsSafe` refuses to start if anything infinite ever is.
 */
export function availableRewards(
  inventory: Readonly<Record<WeaponId, number>>
): { weapon: WeaponId; amount: number; cap: number; weight: number }[] {
  return TREASURE.rewards.filter((reward) => {
    const held = inventory[reward.weapon] ?? 0;
    return Number.isFinite(held) && held < reward.cap;
  });
}

/**
 * Roll the payout for a crew that has just touched the chest.
 *
 * Rolled at COLLECTION, not at spawn, and that is a fairness decision rather than a
 * convenience: neither the player nor the AI can see the contents of an unopened chest, so
 * neither may act on them. The computer weighs an *expected* value computed from this same
 * public table (see `expectedTreasureValue`), which is exactly the information a human has.
 *
 * Returns null when every awardable weapon is already at its cap. That is a real outcome,
 * not an error: the chest is still collected, and the readout says so.
 */
export function rollTreasureReward(
  inventory: Readonly<Record<WeaponId, number>>,
  rng: Rng
): { weapon: WeaponId; amount: number; cap: number } | null {
  const options = availableRewards(inventory);
  if (options.length === 0) return null;

  const total = options.reduce((sum, o) => sum + o.weight, 0);
  let ticket = rng.range(0, total);
  for (const option of options) {
    ticket -= option.weight;
    if (ticket <= 0) {
      const held = inventory[option.weapon] ?? 0;
      return { weapon: option.weapon, amount: Math.min(option.amount, option.cap - held), cap: option.cap };
    }
  }
  const last = options[options.length - 1]!;
  const held = inventory[last.weapon] ?? 0;
  return { weapon: last.weapon, amount: Math.min(last.amount, last.cap - held), cap: last.cap };
}

/**
 * What an unopened chest is worth to a crew, in [0, 1].
 *
 * The weighted mean of the rounds still receivable, over the most any crew could receive
 * from a full set of empty lockers. Zero when everything is capped, which is how the AI
 * learns that a chest it cannot use is not worth crossing the map for.
 *
 * Uses only the public reward table and the crew's OWN inventory — both of which the HUD
 * shows the human player — so it carries no privileged information.
 */
export function expectedTreasureValue(inventory: Readonly<Record<WeaponId, number>>): number {
  const options = availableRewards(inventory);
  if (options.length === 0) return 0;

  const weight = options.reduce((sum, o) => sum + o.weight, 0);
  const gain = options.reduce((sum, o) => {
    const held = inventory[o.weapon] ?? 0;
    return sum + o.weight * Math.min(o.amount, o.cap - held);
  }, 0);

  const best = TREASURE.rewards.reduce((most, o) => Math.max(most, o.amount), 0);
  if (weight === 0 || best === 0) return 0;
  return Math.min(1, gain / weight / best);
}

/** Starting inventory restricted to what treasure can award. Used by tests and the bench. */
export function rewardableWeapons(): WeaponId[] {
  return WEAPON_ORDER.filter(
    (id) => WEAPONS[id].ammo !== Infinity && treasureCapFor(id) !== null
  );
}

/** The chest's drawn size, kept beside the collision extents so the two cannot drift. */
export const TREASURE_SPRITE = {
  width: TREASURE.halfWidthPx * 2,
  height: TREASURE.halfHeightPx * 2,
  /** The landing marker is drawn a little wider than the chest so it reads as a target. */
  markerRadius: Math.max(TREASURE.halfWidthPx, TREASURE.halfHeightPx) + 14,
} as const;
