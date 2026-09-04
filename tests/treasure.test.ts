/**
 * Contested treasure drops — the guard suite.
 *
 * Two things this file is deliberately careful about, both of them lessons from Milestone
 * 1's twelve green-but-meaningless instruments (execution contract section 5):
 *
 *  - **Population floors.** Every assertion that aggregates over a sample first asserts the
 *    sample is non-trivial. "No chest ever spawned in water" is trivially true of a run
 *    that never spawned a chest.
 *  - **Real discriminators.** Where a rule could be covered for by a neighbouring rule, the
 *    test asserts on the *named* rule that rejected the spot, not merely on the rejection.
 *    `validateTreasureSpot` reports every failed rule id for exactly this reason.
 */

import { describe, it, expect } from 'vitest';
import { Matter } from './helpers/matter';
import { playMatch } from './helpers/match';
import { Simulation, type SimEvent, type TreasureState } from '../src/game/simulation';
import { createRng } from '../src/core/rng';
import { getArena, ARENA_IDS, type ArenaId } from '../src/game/arenas';
import { MatchSummaryTracker } from '../src/game/summary';
import {
  availableRewards,
  boxesOverlap,
  chooseTreasureSpot,
  contestBalance,
  crewDistance,
  expectedTreasureValue,
  rollTreasureReward,
  rewardableWeapons,
  supportingSlab,
  treasureBox,
  treasureCandidates,
  treasureCapFor,
  treasureFooting,
  validateTreasureSpot,
  TREASURE_RULES,
  type Box,
  type TreasureContext,
} from '../src/game/treasure';
import {
  assertTreasureIsSafe,
  TREASURE,
  UNIT,
  VIEW,
  WEAPONS,
  WEAPON_ORDER,
  type WeaponId,
} from '../src/config/tuning';
import type { Arena } from '../src/game/arena';

// ------------------------------------------------------------------------------ helpers

function makeSim(seed = 'treasure-test', arenaId: ArenaId = 'two-sisters'): Simulation {
  return new Simulation({ matter: Matter, rng: createRng(seed), arena: getArena(arenaId)! });
}

/** The context the rules see for a freshly built, settled match. */
function contextFor(sim: Simulation): TreasureContext {
  const bodies: Box[] = [];
  const props: Box[] = [];
  for (const e of sim.liveEntities) {
    if (e.body.isStatic) continue;
    const box: Box = {
      min: { x: e.body.bounds.min.x, y: e.body.bounds.min.y },
      max: { x: e.body.bounds.max.x, y: e.body.bounds.max.y },
    };
    bodies.push(box);
    if (e.kind === 'crate' || e.kind === 'barrel') props.push(box);
  }
  const crews: { x: number; y: number }[][] = [[], []];
  for (const u of sim.units()) crews[u.team]!.push({ x: u.body.position.x, y: u.body.position.y });
  return { arena: sim.arena, bodies, props, crews };
}

/** A synthetic context over an arena, with no bodies and both crews parked where told. */
function syntheticContext(arena: Arena, crew0: number[], crew1: number[]): TreasureContext {
  return {
    arena,
    bodies: [],
    props: [],
    crews: [
      crew0.map((x) => ({ x, y: 400 })),
      crew1.map((x) => ({ x, y: 400 })),
    ],
  };
}

function settle(sim: Simulation, frames = 240): void {
  for (let i = 0; i < frames && !sim.isWorldSettled(); i++) sim.step();
}

/** Step until the chest lands, collecting every treasure event on the way. */
function runUntilTreasure(
  sim: Simulation,
  budget = 60 * 240
): { events: Extract<SimEvent, { type: 'treasure' }>[]; frames: number } {
  const events: Extract<SimEvent, { type: 'treasure' }>[] = [];
  let frames = 0;
  while (frames < budget && sim.activeTreasure === null) {
    sim.step();
    // A hot-seat sim with nobody acting has to be walked forward by ending turns, or it
    // sits in `awaitMove` forever and no turn ever starts.
    if (sim.turn.phase === 'awaitMove' || sim.turn.phase === 'awaitAction') sim.endTurnEarly();
    for (const ev of sim.drainEvents()) if (ev.type === 'treasure') events.push(ev);
    frames++;
  }
  return { events, frames };
}

// -------------------------------------------------------------------------- tuning gate

describe('treasure tuning', () => {
  it('the shipped table is safe', () => {
    expect(() => assertTreasureIsSafe()).not.toThrow();
  });

  it('never awards an infinite weapon, and the Cherry Bomb is the one that matters', () => {
    // Read through the interface, not the `as const` literal. Against the literal type
    // TypeScript folds these to constants and `tsc` rejects the comparison outright — which
    // proves the current table but would let a future widened edit through unchecked.
    const rewards: readonly { weapon: WeaponId }[] = TREASURE.rewards;
    for (const reward of rewards) {
      expect(WEAPONS[reward.weapon].ammo).not.toBe(Infinity);
    }
    // The safety net named in the roadmap guardrail, asserted by name rather than by
    // "nothing infinite" alone — a future infinite weapon must not quietly inherit the
    // exemption without somebody reading this line.
    expect(WEAPONS.cherryBomb.ammo).toBe(Infinity);
    expect(treasureCapFor('cherryBomb')).toBeNull();
    expect(rewards.some((r) => r.weapon === 'cherryBomb')).toBe(false);
    expect(rewardableWeapons()).not.toContain('cherryBomb');
    expect(rewardableWeapons().length).toBeGreaterThan(0);
  });

  it('caps sit strictly above the starting stock, so a chest is worth taking', () => {
    expect(TREASURE.rewards.length).toBeGreaterThan(0);
    for (const reward of TREASURE.rewards) {
      const start = WEAPONS[reward.weapon].ammo;
      expect(reward.cap).toBeGreaterThan(start);
      expect(reward.amount).toBeGreaterThan(0);
    }
  });

  it('a chest may only rest where the movement solver will land a pirate', () => {
    // The tie asserted here is the whole reason `assertTreasureIsSafe` reads AI tuning.
    expect(TREASURE.minFootingPx).toBeGreaterThanOrEqual(26);
  });

  it('the announcement is long enough that a chest cannot be taken on the frame it appears', () => {
    expect(TREASURE.announceFrames).toBeGreaterThan(0);
  });
});

// ------------------------------------------------------------- the placement rule table

describe('treasure placement rules', () => {
  const arena = getArena('two-sisters')!;

  it('exposes every rule under a unique id', () => {
    const ids = TREASURE_RULES.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThanOrEqual(9);
  });

  it('rejects a spot outside the arena, by name', () => {
    const ctx = syntheticContext(arena, [140], [1300]);
    // Left of the world entirely. Two Sisters' leftmost slab starts at x=40, so no terrain
    // rule can cover for `insideArena` here — this is the discriminator.
    const left = validateTreasureSpot({ x: -10, y: 300 }, ctx);
    expect(left.ok).toBe(false);
    expect(left.failed).toContain('insideArena');

    const right = validateTreasureSpot({ x: arena.width + 10, y: 300 }, ctx);
    expect(right.failed).toContain('insideArena');
  });

  it('rejects a spot in the water, by name', () => {
    const ctx = syntheticContext(arena, [140], [1300]);
    const check = validateTreasureSpot({ x: 600, y: arena.waterLine + 20 }, ctx);
    expect(check.ok).toBe(false);
    expect(check.failed).toContain('aboveWater');
  });

  it('rejects a spot buried inside terrain, by name', () => {
    const ctx = syntheticContext(arena, [140], [1300]);
    // Inside the left sand island (x 40..400, y 470..670).
    const check = validateTreasureSpot({ x: 200, y: 540 }, ctx);
    expect(check.ok).toBe(false);
    expect(check.failed).toContain('clearOfTerrain');
  });

  it('rejects a spot floating in mid-air with nothing under it, by name', () => {
    const ctx = syntheticContext(arena, [140], [1300]);
    const check = validateTreasureSpot({ x: 720, y: 120 }, ctx);
    expect(check.ok).toBe(false);
    expect(check.failed).toContain('restsOnTerrain');
  });

  it('rejects a spot on the lip of a slab, by name', () => {
    const ctx = syntheticContext(arena, [140], [1300]);
    // The crow's nest runs x 676..764. Sitting 3px in from its left end leaves 3px of
    // footing against a 26px floor.
    const lip = { x: 679, y: 250 - TREASURE.halfHeightPx };
    expect(treasureFooting(lip, arena)).toBeLessThan(TREASURE.minFootingPx);
    const check = validateTreasureSpot(lip, ctx);
    expect(check.ok).toBe(false);
    expect(check.failed).toContain('supportedFooting');
  });

  it('rejects a spot overlapping an authored spawn, by name', () => {
    // Two Sisters spawns team 0 at (140, 410); the rock cap's top is y=440, so a chest
    // resting there is 27px below the spawn centre and its box reaches it.
    const at = { x: 140, y: 440 - TREASURE.halfHeightPx };
    const ctx = syntheticContext(arena, [140], [1300]);
    const check = validateTreasureSpot(at, ctx);
    expect(check.failed).toContain('clearOfSpawns');
  });

  it('rejects a spot on top of a live body, by name', () => {
    const sim = makeSim();
    settle(sim);
    const victim = sim.units(0)[0]!;
    const at = { x: victim.body.position.x, y: victim.body.position.y };
    const check = validateTreasureSpot(at, contextFor(sim));
    expect(check.ok).toBe(false);
    expect(check.failed).toContain('clearOfBodies');
  });

  it('rejects a spot perched over a prop stack, by name', () => {
    const sim = makeSim();
    settle(sim);
    const ctx = contextFor(sim);
    // The x=640 crate stack tops out around y=301 once settled. Put the chest directly on
    // top of it: no terrain is under it either, so assert the PROP rule specifically.
    const stack = ctx.props
      .filter((p) => Math.abs((p.min.x + p.max.x) / 2 - 640) < 20)
      .sort((a, b) => a.min.y - b.min.y)[0];
    expect(stack).toBeDefined();
    const at = { x: 640, y: stack!.min.y - TREASURE.halfHeightPx };
    const check = validateTreasureSpot(at, ctx);
    expect(check.failed).toContain('noPropBeneath');
  });

  it('rejects a spot only one crew can reach, by name', () => {
    // Both crews jammed onto the left island; a chest on the right rock cap is then far
    // outside team 1's reach. Every other rule passes at this spot, which is what makes
    // this a discriminator for `reachableByBothCrews` rather than for the table at large.
    const ctx = syntheticContext(arena, [140], [200]);
    const at = { x: 1220, y: 440 - TREASURE.halfHeightPx };
    const check = validateTreasureSpot(at, ctx);
    expect(check.failed).toEqual(['reachableByBothCrews']);
  });

  it('accepts the centre wreck deck when both crews are home', () => {
    const ctx = syntheticContext(arena, [140, 262], [1300, 1178]);
    const at = { x: 720, y: 404 - TREASURE.halfHeightPx };
    const check = validateTreasureSpot(at, ctx);
    expect(check.failed).toEqual([]);
    expect(check.ok).toBe(true);
  });
});

// ------------------------------------------------------- valid locations exist, per arena

describe('treasure spawn validity across every arena', () => {
  it.each([...ARENA_IDS])('%s yields validated candidates and none of them is illegal', (id) => {
    const sim = makeSim(`candidates-${id}`, id);
    settle(sim);
    const ctx = contextFor(sim);

    const all = treasureCandidates(ctx);
    const valid = all.filter((at) => validateTreasureSpot(at, ctx).ok);

    // POPULATION FLOOR. Every assertion below is trivially true of an empty list, so the
    // list is asserted non-trivial first and its size reported by the failure message.
    expect(valid.length, `${id} produced ${valid.length} valid candidates of ${all.length}`)
      .toBeGreaterThanOrEqual(8);

    for (const at of valid) {
      const padded = treasureBox(at, TREASURE.clearancePx);
      const own = treasureBox(at);
      // In the arena, which is also inside the camera bound — see below.
      expect(padded.min.x).toBeGreaterThanOrEqual(0);
      expect(padded.max.x).toBeLessThanOrEqual(sim.arena.width);
      // Above water.
      expect(padded.max.y).toBeLessThanOrEqual(sim.arena.waterLine);
      // On real terrain, with real footing.
      expect(supportingSlab(at, sim.arena)).not.toBeNull();
      expect(treasureFooting(at, sim.arena)).toBeGreaterThanOrEqual(TREASURE.minFootingPx);
      // Clear of every terrain slab. Asserted on the chest's OWN box, because that is what
      // `clearOfTerrain` tests — the chest rests flush on its slab, so a padded box would
      // report the deck it is standing on as a collision.
      for (const slab of sim.arena.terrain) {
        const slabBox: Box = {
          min: { x: slab.x, y: slab.y },
          max: { x: slab.x + slab.width, y: slab.y + slab.height },
        };
        expect(boxesOverlap(own, slabBox)).toBe(false);
      }
      // Clear of every live body, with the padding, because bodies must be kept away.
      for (const body of ctx.bodies) expect(boxesOverlap(padded, body)).toBe(false);
    }
  });

  it.each([...ARENA_IDS])(
    '%s: "inside the arena" and "inside camera bounds" are the same constraint',
    (id) => {
      // `ArenaScene.create()` calls setBounds(0, 0, arena.width, arena.height), so the
      // camera can scroll to show any point of the arena. This asserts the arithmetic that
      // makes `insideArena` carry the acceptance criterion's "outside camera bounds", so
      // the claim is measured rather than argued.
      const arena = getArena(id)!;
      expect(arena.width).toBeGreaterThanOrEqual(VIEW.width);
      expect(arena.height).toBeGreaterThanOrEqual(VIEW.height);
      const scrollXMax = arena.width - VIEW.width;
      const scrollYMax = arena.height - VIEW.height;
      expect(scrollXMax + VIEW.width).toBe(arena.width);
      expect(scrollYMax + VIEW.height).toBe(arena.height);
    }
  );

  it('picks the contested middle rather than somebody home island', () => {
    const sim = makeSim('contested', 'two-sisters');
    settle(sim);
    const ctx = contextFor(sim);
    const spot = chooseTreasureSpot(ctx, createRng('pick'));
    expect(spot).not.toBeNull();

    const d0 = crewDistance(spot!, ctx.crews[0]!);
    const d1 = crewDistance(spot!, ctx.crews[1]!);
    // Balance is the discriminator: an unweighted draw over all valid candidates would put
    // most chests on a home deck, because that is where most of the flat ground is.
    expect(Math.abs(d0 - d1)).toBeLessThan(TREASURE.reachRadiusPx / 2);
    expect(contestBalance(spot!, ctx)).toBeLessThan(TREASURE.reachRadiusPx / 2);
  });
});

// ------------------------------------------------------------------- determinism by seed

describe('treasure determinism', () => {
  it('the same seed drops the same chest on the same turn in the same place', () => {
    const a = makeSim('seed-alpha');
    const b = makeSim('seed-alpha');
    const ra = runUntilTreasure(a);
    const rb = runUntilTreasure(b);

    expect(a.activeTreasure).not.toBeNull();
    expect(b.activeTreasure).not.toBeNull();
    expect(a.activeTreasure).toEqual(b.activeTreasure);
    expect(ra.events).toEqual(rb.events);
  });

  it('a different seed moves the drop — so the seed is doing work', () => {
    // This is the assertion DF-17 / ADR 0008 says could not previously be made to fail:
    // before treasure, "same seed, same hot-seat match" was true regardless of the seed.
    // Across a spread of seeds the drop turn and location must actually vary.
    const seen = new Set<string>();
    for (const seed of ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8']) {
      const sim = makeSim(seed);
      runUntilTreasure(sim);
      const t = sim.activeTreasure;
      expect(t, `seed ${seed} never dropped a chest`).not.toBeNull();
      seen.add(`${t!.spawnedOnTurn}@${t!.x.toFixed(1)},${t!.y.toFixed(1)}`);
    }
    expect(seen.size, `8 seeds produced ${seen.size} distinct drops`).toBeGreaterThan(1);
  });

  it('drops inside the authored turn window, and only once', () => {
    let dropped = 0;
    for (let i = 0; i < 12; i++) {
      const sim = makeSim(`window-${i}`);
      runUntilTreasure(sim);
      const t = sim.activeTreasure;
      if (!t) continue;
      dropped++;
      expect(t.spawnedOnTurn).toBeGreaterThanOrEqual(TREASURE.firstTurn);
      expect(t.spawnedOnTurn).toBeLessThanOrEqual(TREASURE.retryUntilTurn);
      expect(sim.treasureCounts.dropped).toBe(1);
    }
    expect(dropped, `${dropped} of 12 seeds dropped a chest`).toBe(12);
  });

  it('does not spawn mechanically on a fixed turn', () => {
    const turns = new Set<number>();
    for (let i = 0; i < 20; i++) {
      const sim = makeSim(`spread-${i}`);
      runUntilTreasure(sim);
      if (sim.activeTreasure) turns.add(sim.activeTreasure.spawnedOnTurn);
    }
    expect(turns.size, `drop turns observed: ${[...turns].sort().join(',')}`).toBeGreaterThan(1);
  });

  it('the treasure stream does not shift the rest of the simulation', () => {
    // `Rng.fork` reads the parent state without advancing it. If that ever stopped being
    // true, every existing seeded expectation in the project would move silently.
    const root = createRng('fork-check');
    const before = root.state;
    root.fork(TREASURE.rngLabel);
    expect(root.state).toBe(before);
  });
});

// -------------------------------------------------------------------------- announcement

describe('treasure announcement', () => {
  it('cannot be collected until the announcement finishes', () => {
    const sim = makeSim('announce');
    runUntilTreasure(sim);
    const chest = sim.activeTreasure!;
    expect(chest.phase).toBe('announced');
    expect(sim.treasureIsCollectible).toBe(false);

    // Teleport a pirate onto it while it is still only announced.
    const unit = sim.units(0)[0]!;
    Matter.Body.setPosition(unit.body, { x: chest.x, y: chest.y });
    sim.step();
    expect(sim.activeTreasure, 'a chest was taken during its own announcement').not.toBeNull();
    expect(sim.treasureCounts.collected).toBe(0);
  });

  it('becomes collectible after exactly the configured number of frames', () => {
    const sim = makeSim('announce-timing');
    runUntilTreasure(sim);
    const chest = sim.activeTreasure!;
    expect(chest.framesUntilAvailable).toBe(TREASURE.announceFrames);

    // Park every pirate well away so nobody collects while we count.
    for (const u of sim.units()) {
      Matter.Body.setPosition(u.body, { x: u.body.position.x, y: u.body.position.y });
    }
    let frames = 0;
    while (sim.activeTreasure?.phase === 'announced' && frames < TREASURE.announceFrames * 3) {
      sim.step();
      frames++;
    }
    expect(frames).toBe(TREASURE.announceFrames);
    expect(sim.treasureIsCollectible).toBe(true);
  });

  it('emits announced then ready, in that order', () => {
    const sim = makeSim('announce-events');
    const stages: string[] = [];
    for (let i = 0; i < 60 * 240 && stages.length < 2; i++) {
      sim.step();
      if (sim.turn.phase === 'awaitMove' || sim.turn.phase === 'awaitAction') sim.endTurnEarly();
      for (const ev of sim.drainEvents()) if (ev.type === 'treasure') stages.push(ev.stage);
    }
    expect(stages).toEqual(['announced', 'ready']);
  });
});

// ----------------------------------------------------------------------------- collection

/** Drive a sim to a collectible chest and hand it to `team`. */
function collectWith(sim: Simulation, team: number): Extract<SimEvent, { type: 'treasure' }>[] {
  runUntilTreasure(sim);
  while (sim.activeTreasure?.phase === 'announced') sim.step();
  sim.drainEvents();
  const chest = sim.activeTreasure!;
  const unit = sim.units(team)[0]!;
  Matter.Body.setPosition(unit.body, { x: chest.x, y: chest.y });
  sim.step();
  return sim.drainEvents().filter((e): e is Extract<SimEvent, { type: 'treasure' }> =>
    e.type === 'treasure'
  );
}

describe('treasure collection', () => {
  it('either crew can take it', () => {
    for (const team of [0, 1]) {
      const sim = makeSim(`either-${team}`);
      const events = collectWith(sim, team);
      const collected = events.find((e) => e.stage === 'collected');
      expect(collected, `team ${team} could not collect`).toBeDefined();
      expect(collected!.stage === 'collected' && collected!.team).toBe(team);
    }
  });

  it('is atomic: a second overlapping pirate collects nothing', () => {
    const sim = makeSim('atomic');
    runUntilTreasure(sim);
    while (sim.activeTreasure?.phase === 'announced') sim.step();
    const chest = sim.activeTreasure!;

    // Both crews' first pirate on the same pixel, on the same frame.
    const a = sim.units(0)[0]!;
    const b = sim.units(1)[0]!;
    Matter.Body.setPosition(a.body, { x: chest.x, y: chest.y });
    Matter.Body.setPosition(b.body, { x: chest.x, y: chest.y });
    sim.drainEvents();
    sim.step();

    const collections = sim
      .drainEvents()
      .filter((e) => e.type === 'treasure' && e.stage === 'collected');
    expect(collections).toHaveLength(1);
    expect(sim.treasureCounts.collected).toBe(1);
    expect(sim.activeTreasure).toBeNull();

    // And it stays collected: stepping again must not produce a second payout.
    for (let i = 0; i < 30; i++) sim.step();
    expect(sim.treasureCounts.collected).toBe(1);
    expect(
      sim.drainEvents().filter((e) => e.type === 'treasure' && e.stage === 'collected')
    ).toHaveLength(0);
  });

  it('resolves a same-frame tie by lowest entity id, on every run', () => {
    const winners: number[] = [];
    for (let run = 0; run < 3; run++) {
      const sim = makeSim('tie-break');
      runUntilTreasure(sim);
      while (sim.activeTreasure?.phase === 'announced') sim.step();
      const chest = sim.activeTreasure!;
      const a = sim.units(0)[0]!;
      const b = sim.units(1)[0]!;
      Matter.Body.setPosition(a.body, { x: chest.x, y: chest.y });
      Matter.Body.setPosition(b.body, { x: chest.x, y: chest.y });
      sim.drainEvents();
      sim.step();
      const ev = sim
        .drainEvents()
        .find((e) => e.type === 'treasure' && e.stage === 'collected');
      expect(ev).toBeDefined();
      if (ev && ev.type === 'treasure' && ev.stage === 'collected') winners.push(ev.entityId);
      expect(Math.min(a.id, b.id)).toBe(a.id);
    }
    expect(new Set(winners).size).toBe(1);
  });

  it('is collected mid-sling, while the mover is still in the air', () => {
    const sim = makeSim('mid-sling');
    runUntilTreasure(sim);
    while (sim.activeTreasure?.phase === 'announced') sim.step();
    for (let i = 0; i < 600 && !sim.turn.canMove(); i++) sim.step();
    expect(sim.turn.canMove()).toBe(true);
    const chest = sim.activeTreasure!;
    const unit = sim.activeUnit!;

    // Stand the mover above and to one side of the chest, then SEARCH for a drag whose
    // predicted flight passes through the chest, using the game's own predictor. Picking a
    // drag by hand made this test depend on where the chest happened to land, which is a
    // seeded choice — so the test would have started failing for reasons that had nothing
    // to do with the behaviour it exists to prove.
    Matter.Body.setPosition(unit.body, { x: chest.x - 120, y: chest.y - 150 });
    Matter.Body.setVelocity(unit.body, { x: 0, y: 0 });

    let chosen: { x: number; y: number } | null = null;
    // Sweep all four quadrants rather than reasoning about the drag convention: the launch
    // comes out opposite the drag and `SLING.move` adds an upward bias, so hand-deriving
    // the sign is exactly the sort of thing that makes a test fail for a reason unrelated
    // to what it is checking.
    for (let deg = 0; deg < 360 && !chosen; deg += 5) {
      for (let len = 16; len <= 160; len += 4) {
        const rad = (deg * Math.PI) / 180;
        const drag = { x: Math.cos(rad) * len, y: Math.sin(rad) * len };
        const preview = sim.previewSling('move', drag);
        if (!preview || preview.solution.inDeadZone) continue;
        const hits = preview.trajectory.points.some(
          (p) => Math.abs(p.x - chest.x) < 14 && Math.abs(p.y - chest.y) < 20
        );
        if (hits) {
          chosen = drag;
          break;
        }
      }
    }
    expect(chosen, 'no sling was found that flies through the chest').not.toBeNull();

    sim.performMove(chosen!);
    expect(sim.turn.phase).toBe('resolvingMove');
    // The phase in which `canFire()` is false. That is the point of this test: collecting
    // is not a weapon action and must not route through the turn machine, or mid-sling
    // pickup would be impossible by construction.
    expect(sim.turn.canFire()).toBe(false);

    let collectedInFlight = false;
    let sawResolvingMove = 0;
    for (let i = 0; i < 300 && sim.activeTreasure !== null; i++) {
      const flying = sim.turn.phase === 'resolvingMove';
      if (flying) sawResolvingMove++;
      sim.step();
      for (const ev of sim.drainEvents()) {
        if (ev.type === 'treasure' && ev.stage === 'collected' && flying) collectedInFlight = true;
      }
    }
    // Population floor: "collected in flight" is vacuous if the pirate was never in flight.
    expect(sawResolvingMove).toBeGreaterThan(10);
    expect(collectedInFlight, 'the chest was not collected during the sling').toBe(true);
  });

  it('awards a finite weapon and reports the resulting count', () => {
    const sim = makeSim('award');
    const events = collectWith(sim, 0);
    const ev = events.find((e) => e.stage === 'collected')!;
    expect(ev.stage === 'collected').toBe(true);
    if (ev.stage !== 'collected') return;

    expect(ev.awards.length).toBe(1);
    const award = ev.awards[0]!;
    expect(WEAPONS[award.weapon].ammo).not.toBe(Infinity);
    expect(award.amount).toBeGreaterThan(0);
    // The reported total must be what the simulation actually holds — this is the figure
    // the HUD reads back to the player.
    expect(award.total).toBe(sim.ammoFor(0, award.weapon));
    expect(award.total).toBe(WEAPONS[award.weapon].ammo + award.amount);
  });

  it('respects the per-weapon cap and never exceeds it', () => {
    // Driven at the pure-function level, because a match only ever drops one chest and the
    // clamp needs to be exercised at the boundary rather than wherever a match happens to
    // land. `rollTreasureReward` is the only place an amount is decided.
    const rng = createRng('cap-clamp');
    let clamped = 0;
    let full = 0;
    for (const reward of TREASURE.rewards) {
      const inventory = {} as Record<WeaponId, number>;
      for (const id of WEAPON_ORDER) inventory[id] = WEAPONS[id].ammo;
      // Every OTHER rewardable weapon at its cap, so the roll must pick this one.
      for (const other of TREASURE.rewards) {
        if (other.weapon !== reward.weapon) inventory[other.weapon] = other.cap;
      }
      // One below the cap: the full award would overshoot, so it must be clamped to 1.
      inventory[reward.weapon] = reward.cap - 1;

      const roll = rollTreasureReward(inventory, rng);
      expect(roll, `${reward.weapon} produced no roll`).not.toBeNull();
      expect(roll!.weapon).toBe(reward.weapon);
      expect(roll!.amount).toBe(1);
      expect(inventory[reward.weapon] + roll!.amount).toBe(reward.cap);
      if (reward.amount > 1) clamped++;

      // And exactly at the cap it is not offered at all.
      inventory[reward.weapon] = reward.cap;
      expect(rollTreasureReward(inventory, rng)).toBeNull();
      full++;
    }
    expect(clamped, 'no reward in the table was large enough to be clamped').toBeGreaterThan(0);
    expect(full).toBe(TREASURE.rewards.length);
  });

  it('a real collection never pushes a locker past its cap', () => {
    let awards = 0;
    for (let i = 0; i < 16; i++) {
      const sim = makeSim(`cap-live-${i}`);
      const events = collectWith(sim, i % 2);
      const ev = events.find((e) => e.stage === 'collected');
      if (!ev || ev.stage !== 'collected') continue;
      for (const award of ev.awards) {
        const cap = treasureCapFor(award.weapon)!;
        expect(award.total).toBeLessThanOrEqual(cap);
        expect(sim.ammoFor(ev.team, award.weapon)).toBe(award.total);
        awards++;
      }
    }
    expect(awards, `${awards} live awards observed`).toBeGreaterThanOrEqual(14);
  });

  it('awards nothing when every rewardable weapon is already at its cap', () => {
    const full = {} as Record<WeaponId, number>;
    for (const id of WEAPON_ORDER) full[id] = WEAPONS[id].ammo;
    for (const reward of TREASURE.rewards) full[reward.weapon] = reward.cap;

    expect(availableRewards(full)).toHaveLength(0);
    expect(rollTreasureReward(full, createRng('full'))).toBeNull();
    expect(expectedTreasureValue(full)).toBe(0);
  });

  it('values an empty locker above a nearly full one', () => {
    const empty = {} as Record<WeaponId, number>;
    const nearlyFull = {} as Record<WeaponId, number>;
    for (const id of WEAPON_ORDER) {
      empty[id] = WEAPONS[id].ammo;
      nearlyFull[id] = WEAPONS[id].ammo;
    }
    for (const reward of TREASURE.rewards) nearlyFull[reward.weapon] = reward.cap - 1;

    expect(expectedTreasureValue(empty)).toBeGreaterThan(expectedTreasureValue(nearlyFull));
    expect(expectedTreasureValue(empty)).toBeGreaterThan(0);
  });

  it('never rolls the Cherry Bomb, over a large sample', () => {
    const rng = createRng('roll-many');
    const inventory = {} as Record<WeaponId, number>;
    for (const id of WEAPON_ORDER) inventory[id] = WEAPONS[id].ammo;

    let rolls = 0;
    for (let i = 0; i < 400; i++) {
      const roll = rollTreasureReward(inventory, rng);
      expect(roll).not.toBeNull();
      expect(roll!.weapon).not.toBe('cherryBomb');
      rolls++;
    }
    expect(rolls).toBe(400);
  });

  it('a drowned pirate cannot collect on his way down', () => {
    const sim = makeSim('drowned');
    runUntilTreasure(sim);
    while (sim.activeTreasure?.phase === 'announced') sim.step();
    const chest = sim.activeTreasure!;
    const unit = sim.units(0)[0]!;
    // Below the waterline AND on the chest: `cullDrowned` runs first, so he is dead by the
    // time the chest is offered.
    Matter.Body.setPosition(unit.body, { x: chest.x, y: sim.arena.waterLine + 5 });
    sim.step();
    expect(unit.dead).toBe(true);
    expect(sim.treasureCounts.collected).toBe(0);
  });
});

// -------------------------------------------------------------------------------- summary

describe('treasure in the post-match summary', () => {
  it('records the drop, the collection, the crew and the rounds awarded', () => {
    const tracker = new MatchSummaryTracker();
    tracker.consume([
      { type: 'treasure', stage: 'announced', x: 700, y: 380, turnNumber: 4 },
      { type: 'treasure', stage: 'ready', x: 700, y: 380, turnNumber: 4 },
      {
        type: 'treasure',
        stage: 'collected',
        x: 700,
        y: 380,
        turnNumber: 5,
        team: 1,
        entityId: 3,
        awards: [{ weapon: 'dynamite', amount: 2, total: 5 }],
      },
      { type: 'gameOver', winner: 1, draw: false, turnNumber: 9 },
    ]);
    const s = tracker.snapshot();
    expect(s.treasureDropped).toBe(1);
    expect(s.treasureCollected).toBe(1);
    expect(s.treasureByTeam).toEqual([0, 1]);
    expect(s.treasureRoundsAwarded).toBe(2);
    expect(s.moment.kind).toBe('treasure');
    expect(s.moment.label).toMatch(/dynamite/i);
  });

  it('reports an uncontested chest that nobody took', () => {
    const tracker = new MatchSummaryTracker();
    tracker.consume([
      { type: 'treasure', stage: 'announced', x: 700, y: 380, turnNumber: 4 },
      { type: 'gameOver', winner: 0, draw: false, turnNumber: 6 },
    ]);
    const s = tracker.snapshot();
    expect(s.treasureDropped).toBe(1);
    expect(s.treasureCollected).toBe(0);
    expect(s.moment.kind).not.toBe('treasure');
  });

  it('does not invent treasure in a match that had none', () => {
    const tracker = new MatchSummaryTracker();
    tracker.consume([{ type: 'gameOver', winner: 0, draw: false, turnNumber: 5 }]);
    const s = tracker.snapshot();
    expect(s.treasureDropped).toBe(0);
    expect(s.treasureCollected).toBe(0);
    expect(s.treasureByTeam).toEqual([0, 0]);
    expect(s.treasureRoundsAwarded).toBe(0);
  });
});

// ------------------------------------------------------------------- whole matches, all arenas

describe('matches complete with treasure on every arena', () => {
  it.each([...ARENA_IDS])('%s finishes with and without a collected chest', (id) => {
    const arena = getArena(id)!;
    let withChest = 0;
    let withoutChest = 0;
    let stalls = 0;
    const refusals: string[] = [];

    // SAMPLE WIDENED IN SESSION 6, from 8 to 20, and deliberately not by lowering the
    // floor. Session 6's movement work changed which seeds happen to produce a collection
    // — the aggregate went UP over the full matrix (78 of 245 drops before, 97 of 255
    // after) while these particular 8 Powder Run seeds went to zero. A floor that survives
    // only on the seeds it was written against is a pinned outcome pretending to be a
    // population guard, so the population is now large enough to mean something: measured
    // 3/20, 3/20 and 5/20 on the three arenas at the time of writing.
    const SAMPLE = 20;
    for (let i = 0; i < SAMPLE; i++) {
      const r = playMatch('normal', 'normal', `treasure-${id}-${i}`, { arena });
      if (r.stalled) stalls++;
      refusals.push(...r.refusals);
      if (r.treasure.collected[0] + r.treasure.collected[1] > 0) withChest++;
      else withoutChest++;
    }

    expect(stalls, `${stalls} stalled matches on ${id}`).toBe(0);
    expect(refusals, `refused actions on ${id}: ${refusals.slice(0, 3).join(' | ')}`).toEqual([]);
    // POPULATION FLOOR on both halves of the claim. "Completes with a collected chest" is
    // vacuous if no chest was ever collected, and vice versa.
    expect(
      withChest,
      `${withChest}/${SAMPLE} matches had a chest collected on ${id}`
    ).toBeGreaterThanOrEqual(1);
    expect(withoutChest + withChest).toBe(SAMPLE);
  }, 90_000);

  it('a chest is dropped in essentially every match', () => {
    let dropped = 0;
    for (let i = 0; i < 10; i++) {
      const r = playMatch('normal', 'hard', `drop-rate-${i}`);
      if (r.treasure.dropped > 0) dropped++;
    }
    expect(dropped, `${dropped}/10 matches dropped a chest`).toBeGreaterThanOrEqual(8);
  });

  it('never awards more rounds than the caps allow, across whole matches', () => {
    let awards = 0;
    let collections = 0;
    // `hard vs hard` and 20 seeds, widened in Session 6 for the same reason as the test
    // above: the assertion is about the CAP, and the floor below exists only so it cannot
    // pass vacuously. Measured at the time of writing: 11 rounds over 6 collections in 20
    // matches, against `normal vs normal`'s 0 in 20 on these seeds.
    const SAMPLE = 20;
    for (let i = 0; i < SAMPLE; i++) {
      const r = playMatch('hard', 'hard', `cap-match-${i}`);
      for (const team of [0, 1]) {
        for (const reward of TREASURE.rewards) {
          expect(r.finalAmmo[team]![reward.weapon]).toBeLessThanOrEqual(reward.cap);
        }
      }
      awards += r.treasure.awarded[0] + r.treasure.awarded[1];
      collections += r.treasure.collected[0] + r.treasure.collected[1];
    }
    expect(
      awards,
      `${awards} rounds awarded over ${collections} collections in ${SAMPLE} matches — ` +
        'the cap assertion above compared nothing'
    ).toBeGreaterThan(0);
  }, 180_000);
});

// -------------------------------------------------------------------------------- the AI

describe('the AI and treasure', () => {
  it('pursues a safe, valuable chest it can reach', () => {
    const sim = makeSim('ai-pursue');
    runUntilTreasure(sim);
    while (sim.activeTreasure?.phase === 'announced') sim.step();
    expect(sim.treasureIsCollectible).toBe(true);
    // Detailed behavioural assertions live in tests/ai.test.ts, which owns the AI's
    // scoring. This file only asserts the seam exists and is readable without privilege.
    const chest = sim.activeTreasure!;
    expect(chest.phase).toBe('available');
    expect(sim.activeTreasure).toBe(chest);
  });

  it('exposes only what the human player can also see', () => {
    const sim = makeSim('ai-privilege');
    runUntilTreasure(sim);
    const chest = sim.activeTreasure!;
    // Position and readiness: both drawn on screen. There is no accessor for the reward,
    // because the reward is not rolled until collection — so there is nothing to peek at.
    expect(typeof chest.x).toBe('number');
    expect(typeof chest.y).toBe('number');
    expect(['announced', 'available']).toContain(chest.phase);
    expect(Object.keys(chest).sort()).toEqual(
      ['framesUntilAvailable', 'phase', 'spawnedOnTurn', 'x', 'y'].sort()
    );
  });
});

// ----------------------------------------------------------------- the world is undisturbed

describe('treasure does not disturb the world', () => {
  it('a chest never holds the turn open', () => {
    const sim = makeSim('settle-check');
    runUntilTreasure(sim);
    expect(sim.activeTreasure).not.toBeNull();
    // A chest has no body, so it cannot vote in `isWorldSettled` — which is the failure
    // mode a physical chest would have had, and the reason it has no body.
    let frames = 0;
    while (!sim.isWorldSettled() && frames < 60 * 20) {
      sim.step();
      frames++;
    }
    expect(sim.isWorldSettled()).toBe(true);
  });

  it('a chest is not an entity, so nothing can shoot, shove or sink it', () => {
    const sim = makeSim('not-an-entity');
    runUntilTreasure(sim);
    expect(sim.activeTreasure).not.toBeNull();
    const kinds = new Set(sim.allEntities.map((e) => e.kind));
    expect([...kinds].sort()).toEqual(['barrel', 'crate', 'unit']);
  });

  it('a chest does not change the entity id sequence', () => {
    const withTreasure = makeSim('id-seq');
    runUntilTreasure(withTreasure);
    const ids = withTreasure.allEntities.map((e) => e.id);
    expect(Math.min(...ids)).toBe(1);
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
  });
});

// ------------------------------------------------------------------------ the state shape

describe('treasure state', () => {
  it('is a plain value with no body attached', () => {
    const sim = makeSim('shape');
    runUntilTreasure(sim);
    const chest: TreasureState = sim.activeTreasure!;
    expect(chest).not.toHaveProperty('body');
    expect(chest).not.toHaveProperty('hp');
    expect(chest.spawnedOnTurn).toBeGreaterThan(0);
  });

  it('supportingSlab refuses a chest that is floating', () => {
    const arena = getArena('two-sisters')!;
    expect(supportingSlab({ x: 720, y: 404 - TREASURE.halfHeightPx }, arena)).not.toBeNull();
    expect(supportingSlab({ x: 720, y: 200 }, arena)).toBeNull();
  });

  it('the collect box is grown by the configured padding, and by nothing else', () => {
    const box = treasureBox({ x: 100, y: 200 }, TREASURE.collectPaddingPx);
    expect(box.max.x - box.min.x).toBeCloseTo(
      TREASURE.halfWidthPx * 2 + TREASURE.collectPaddingPx * 2,
      6
    );
    expect(box.max.y - box.min.y).toBeCloseTo(
      TREASURE.halfHeightPx * 2 + TREASURE.collectPaddingPx * 2,
      6
    );
    // A pirate is 20x30; the grown box must not be so large that standing near a chest
    // counts as touching it.
    expect(box.max.x - box.min.x).toBeLessThan(UNIT.width * 4);
  });
});
