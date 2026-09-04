/**
 * THE DECISION SCENARIOS.
 *
 * `tests/ai.test.ts` owns the AI's arithmetic — does its damage model match the
 * simulation's, does it stay inside its search budget, does it refuse illegal actions.
 * This file owns something different and, for Session 6, more important: given a board a
 * person would look at and immediately know the right move, does the computer find it?
 *
 * Every board here is HANDCRAFTED and deterministic. No seeded match, no aggregate, no win
 * rate. A win rate cannot tell you why the computer looked stupid; a board with one
 * obviously correct answer can.
 *
 * Each test names the failure it exists to catch, and each was run against a broken build
 * and watched to fail before it was allowed to pass. Where the broken state was a real
 * defect found in Session 6, the measurement is recorded in the comment.
 */
import { describe, it, expect } from 'vitest';
import { Matter } from './helpers/matter';
import { playMatch } from './helpers/match';
import { Simulation } from '../src/game/simulation';
import { AiBrain, type Board } from '../src/game/ai';
import { createRng } from '../src/core/rng';
import { getArena } from '../src/game/arenas';
import type { Arena } from '../src/game/arena';
import { firstBlockingBox, segmentBlocked, surfaceBelow } from '../src/core/ballistics';
import {
  AI,
  DIFFICULTIES,
  TREASURE,
  UNIT,
  WEAPONS,
  WORLD,
  type Difficulty,
  type WeaponId,
} from '../src/config/tuning';

function sim(arena: Arena, seed = 'scenario', settleFrames = 240): Simulation {
  const s = new Simulation({ matter: Matter, rng: createRng(seed), arena });
  for (let i = 0; i < settleFrames; i++) s.step();
  return s;
}

function brain(difficulty: Difficulty = 'hard', seed = 'scenario-brain'): AiBrain {
  return new AiBrain(difficulty, createRng(seed));
}

function dist(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Hurt a unit down to `hp` without going through the blast path. */
function setHp(s: Simulation, predicate: (u: ReturnType<Simulation['units']>[number]) => boolean, hp: number): void {
  for (const u of s.units()) {
    if (predicate(u)) u.hp = hp;
  }
}

// ------------------------------------------------------------------------ the boards

/** One long flat deck. Nothing to hide behind, nothing to fall off. */
function deck(opts: {
  name: string;
  spawns: { team: number; x: number; y: number }[];
  props?: { kind: 'crate' | 'barrel'; x: number; y: number }[];
  extraTerrain?: { x: number; y: number; width: number; height: number; style: 'rock' | 'wood' | 'sand' }[];
}): Arena {
  return {
    name: opts.name,
    width: WORLD.width,
    height: WORLD.height,
    waterLine: WORLD.waterLine,
    terrain: [
      { x: 0, y: 460, width: WORLD.width, height: 200, style: 'rock' },
      ...(opts.extraTerrain ?? []),
    ],
    spawns: opts.spawns,
    props: opts.props ?? [],
  };
}

/**
 * A small island with open water on both sides — the boulder's home board.
 *
 * The enemy stands on the island. A stone landed beside him rolls him off the end and into
 * the sea; a cherry bomb at the same range takes 11.2 off a 28 HP pirate. Measured on this
 * board: the best boulder candidate scores **92.1** against the best cherry bomb's **12.5**,
 * and the boulder's advantage is entirely the drop.
 */
function islandArena(): Arena {
  return {
    name: 'island',
    width: WORLD.width,
    height: WORLD.height,
    waterLine: WORLD.waterLine,
    terrain: [
      { x: 0, y: 460, width: 420, height: 200, style: 'rock' },
      { x: 520, y: 460, width: 100, height: 200, style: 'rock' },
      { x: 900, y: 460, width: 540, height: 200, style: 'rock' },
    ],
    spawns: [
      { team: 0, x: 300, y: 420 },
      { team: 0, x: 150, y: 420 },
      { team: 1, x: 600, y: 420 },
      { team: 1, x: 1300, y: 420 },
    ],
    props: [],
  };
}

// ============================================================ 1. the immediate lethal
describe('an enemy inside one blast of death', () => {
  /**
   * PROVEN TO FAIL: setting `AI.score.foeKill` to 0 in `src/config/tuning.ts` makes the
   * computer value the 3 HP pirate's last 3 points exactly as it values 3 points off a
   * healthy one, and the assertion below drops from `foeKills 1` to `foeKills 0` — it
   * picks a shot at the full-health pirate instead. Restored, it kills.
   */
  it('takes the shot that finishes him rather than chipping his healthy mate', () => {
    // The wounded pirate is FURTHER AWAY than the healthy one, on purpose. With both at the
    // same range the choice is over-determined — the nearest-enemy `aimDistance` term picks
    // the wounded one anyway and the kill bonus is never tested. Here the kill has to pay
    // for the extra distance, which is exactly what `AI.score.foeKill` is for.
    const arena = deck({
      name: 'lethal',
      spawns: [
        { team: 0, x: 300, y: 420 },
        { team: 0, x: 200, y: 420 },
        { team: 1, x: 560, y: 420 },
        { team: 1, x: 760, y: 420 },
      ],
    });
    const s = sim(arena, 'lethal');
    setHp(s, (u) => u.team === 1 && u.body.position.x > 700, 3);

    const b = brain('hard', 'lethal');
    const board = b.makeBoard(s)!;
    const wounded = board.foes.find((f) => f.hp <= 3)!;
    const healthy = board.foes.find((f) => f.hp > 3)!;
    expect(
      dist(board.self.body.position, wounded.body.position),
      'the wounded pirate must be the FURTHER one, or this proves nothing'
    ).toBeGreaterThan(dist(board.self.body.position, healthy.body.position));

    const planner = b.beginTurn(s);
    while (!planner.step(Infinity));
    const action = planner.weaponAction;
    expect(action.kind).toBe('throw');
    expect(action.reason, action.reason).toContain('kill');
    // And it is the WOUNDED one that dies: the outcome, not just the word.
    const outcome = b.evaluateThrow(s, board, action.weapon!, action.drag!)!;
    expect(outcome.foeKills).toBeGreaterThan(0);
    expect(
      dist(outcome.at, wounded.body.position),
      `aimed at (${outcome.at.x.toFixed(0)}, ${outcome.at.y.toFixed(0)})`
    ).toBeLessThan(dist(outcome.at, healthy.body.position));
  });

  /**
   * The same board, from every difficulty. Easy is allowed to be worse at *executing* the
   * shot — that is what its hand tremor is for — but it must still SEE it. A difficulty
   * that cannot even identify a lethal is not "easy", it is broken.
   */
  it.each([...DIFFICULTIES])('%s sees the lethal, whether or not it lands it', (difficulty) => {
    const arena = deck({
      name: 'lethal',
      spawns: [
        { team: 0, x: 300, y: 420 },
        { team: 0, x: 200, y: 420 },
        { team: 1, x: 620, y: 420 },
        { team: 1, x: 780, y: 420 },
      ],
    });
    const s = sim(arena, 'lethal');
    setHp(s, (u) => u.team === 1 && u.body.position.x < 700, 3);
    const action = brain(difficulty, `lethal-${difficulty}`).planAction(s);
    expect(action.kind, `${difficulty} did not even throw`).toBe('throw');
    expect(action.reason, `${difficulty}: ${action.reason}`).toContain('kill');
  });
});

// ================================================== 2. drowning beats chip damage

describe('a pirate standing on an island', () => {
  /**
   * The boulder's whole identity: damage scales with displacement, and the real kill is the
   * water. A cherry bomb at the same range takes 11.2 off a 28 HP pirate.
   *
   * Measured on this board: best boulder candidate **92.1**, best cherry bomb **12.5**, and
   * the gap is entirely the drop — 28 damage capped at his health, plus `AI.score.foeKill`
   * (34) and `AI.boulder.dropKillBonus` (30).
   *
   * PROVEN TO FAIL: setting `AI.boulder.dropKillBonus` to 0 and `AI.boulder.rollReachPx` to
   * 1 (so the corridor walk finds nobody) drops the best boulder candidate to 13.4 and the
   * computer picks the cherry bomb, which is what this test then reports.
   */
  it('prefers the shot that puts him in the sea over the one that scratches him', () => {
    const s = sim(islandArena(), 'island');
    const b = brain('hard', 'island');
    const board = b.makeBoard(s)!;

    // A population floor first, and the margin as a number: sweep both weapons directly so
    // the comparison below is between two measured maxima, not between a choice and a hope.
    let bestBoulder = -Infinity;
    let bestCherry = -Infinity;
    let drownings = 0;
    for (let deg = 2; deg <= 88; deg += 2) {
      for (let len = 20; len <= 165; len += 5) {
        const rad = (deg * Math.PI) / 180;
        const drag = { x: -Math.cos(rad) * len, y: Math.sin(rad) * len };
        const bo = b.evaluateThrow(s, board, 'boulder', drag);
        const cb = b.evaluateThrow(s, board, 'cherryBomb', drag);
        if (bo) {
          bestBoulder = Math.max(bestBoulder, bo.score);
          if (bo.foeKills > 0 && bo.selfKills === 0) drownings++;
        }
        if (cb) bestCherry = Math.max(bestCherry, cb.score);
      }
    }
    expect(drownings, 'no boulder candidate was ever scored as a drowning').toBeGreaterThan(0);
    expect(
      bestBoulder - bestCherry,
      `boulder ${bestBoulder.toFixed(1)} vs cherry bomb ${bestCherry.toFixed(1)}`
    ).toBeGreaterThan(20);

    const planner = b.beginTurn(s);
    while (!planner.step(Infinity));
    const action = planner.weaponAction;
    expect(action.kind).toBe('throw');
    expect(action.weapon, `chose ${action.weapon} — ${action.reason}`).toBe('boulder');
    expect(action.reason).toContain('kill');
  });
});

// ================================================ 3. never at the cost of its own crew

describe('an enemy standing right beside one of ours', () => {
  /**
   * The friendly-fire principle, stated as a board rather than as a weight.
   *
   * PROVEN TO FAIL: `AI.score.selfKill = 0` makes the computer take the shot that kills
   * both, and this test reports `selfKills 1`.
   */
  it('will not buy a kill with one of its own pirates', () => {
    const arena = deck({
      name: 'entangled',
      spawns: [
        { team: 0, x: 300, y: 420 },
        // Our second pirate is shoulder to shoulder with the enemy, far from the thrower.
        { team: 0, x: 760, y: 420 },
        { team: 1, x: 800, y: 420 },
        { team: 1, x: 1300, y: 420 },
      ],
    });
    const s = sim(arena, 'entangled');
    setHp(s, (u) => u.team === 0 && u.body.position.x > 700, 4);
    setHp(s, (u) => u.team === 1 && u.body.position.x < 900, 4);

    const b = brain('hard', 'entangled');
    const board = b.makeBoard(s)!;
    const planner = b.beginTurn(s);
    while (!planner.step(Infinity));
    const action = planner.weaponAction;

    if (action.kind === 'throw' && action.drag && action.weapon) {
      const outcome = b.evaluateThrow(s, board, action.weapon, action.drag);
      expect(outcome?.selfKills ?? 0, `chose ${action.reason}`).toBe(0);
    }
  });
});

// ====================================================== 4. footing, and not the lip

describe('where it chooses to stand', () => {
  /**
   * PROVEN TO FAIL: deleting the `footing(...) < AI.move.minFootingPx` line from
   * `AiTurnPlanner.stepMove` lets the search pick a landing on the last few pixels of the
   * left slab, and this reports a footing of ~2px against the 26px floor.
   */
  it('never plans a landing on the lip of a slab', () => {
    let planned = 0;
    for (const arenaId of ['two-sisters', 'powder-run', 'crows-perch'] as const) {
      const arena = getArena(arenaId)!;
      for (const difficulty of DIFFICULTIES) {
        for (const seed of ['footing-1', 'footing-2', 'footing-3']) {
          const s = sim(arena, seed);
          const action = brain(difficulty, `${difficulty}-${seed}-${arenaId}`).planMove(s);
          if (!action?.landing) continue;
          planned++;
          let margin = 0;
          for (const t of arena.terrain) {
            if (action.landing.x < t.x || action.landing.x > t.x + t.width) continue;
            if (Math.abs(action.landing.y - (t.y - UNIT.height / 2)) > 26) continue;
            margin = Math.max(
              margin,
              Math.min(action.landing.x - t.x, t.x + t.width - action.landing.x)
            );
          }
          expect(
            margin,
            `${arenaId}/${difficulty}/${seed} landed ${margin.toFixed(1)}px from the edge`
          ).toBeGreaterThanOrEqual(AI.move.minFootingPx - 1);
        }
      }
    }
    // Not vacuous: a population floor, after the same filter the assertion uses.
    expect(planned, 'no difficulty planned a single move on any arena').toBeGreaterThan(5);
  }, 90_000);

  /**
   * DF-23, second half. Two pirates 31px apart on a mast: neither could fire, because a
   * cherry bomb's 108px blast at that range kills the thrower too and `selfKill` is -120,
   * and neither could retreat, because the movement score paid only for *closing* distance.
   *
   * Measured on `two-sisters` / `bench-easy-easy-4`, turn 40: backing off to the wreck deck
   * 156px away scored **-14.04** on the approach term alone against a `rangeMiss` gain of
   * +4.1, so the best move was to stay. The match ran to the 80-turn cap.
   *
   * Run at EASY on purpose. Easy carries the cherry bomb alone, which isolates the movement
   * decision: at 40px Normal and Hard reach for the boulder — a weapon with no blast, so no
   * self-damage — and holding position with a 12.5-damage shot is the right answer for them.
   * The behaviour under test is what a crew does when every weapon it has would catch it in
   * its own blast.
   *
   * PROVEN TO FAIL: restoring `score += (d0 - d) * m.approach` in `AiBrain.scoreLanding`
   * makes every landing nearer the enemy out-score every landing away from him, `planMove`
   * returns a landing 12px closer, and this reports "moved from 40px to 28px".
   */
  it('backs away from an enemy too close to throw a cherry bomb at', () => {
    const arena = deck({
      name: 'too-close',
      spawns: [
        { team: 0, x: 700, y: 420 },
        { team: 0, x: 120, y: 420 },
        { team: 1, x: 740, y: 420 },
        { team: 1, x: 1300, y: 420 },
      ],
    });
    const s = sim(arena, 'too-close');
    const b = brain('easy', 'too-close');
    const board = b.makeBoard(s)!;
    const target = board.target!;
    const before = dist(board.self.body.position, target.body.position);
    const cherry = WEAPONS.cherryBomb;
    expect(cherry.kind).toBe('thrown');
    expect(before, 'the board must start them inside a cherry bomb of each other').toBeLessThan(
      cherry.kind === 'thrown' ? cherry.blast!.radius : 0
    );

    const action = b.planMove(s);
    expect(action?.landing, 'it did not plan to move at all').toBeDefined();
    const after = dist(action!.landing!, target.body.position);
    expect(after, `moved from ${before.toFixed(0)}px to ${after.toFixed(0)}px`).toBeGreaterThan(
      before
    );
  });
});

// ============================================== 5. line of fire, and the roof overhead

describe('standing where it can actually shoot', () => {
  /**
   * DF-23, first half, as a board.
   *
   * Reproduced on `powder-run` / `bench-easy-easy-0`: team 1's last pirate stood on the
   * wood platform at (989, 345) with team 0's at (824, 485) — 217px away and directly
   * UNDERNEATH him. Every shot he could find hit his own deck, his best candidate scored
   * **-17.61**, and he threw it anyway for 69 consecutive turns because his positional
   * score of 0.89 was a local maximum.
   *
   * PROVEN TO FAIL: setting `AI.move.blockedLinePenalty` to 0 makes the platform landing
   * score higher than the open ground beside it (the `highGround` credit is worth +3.05
   * there), and this test reports a chosen landing still without a line of fire.
   *
   * Run at EASY for the same reason as the retreat scenario above: Normal and Hard find an
   * 11.2-damage cherry bomb that lobs over the platform edge and correctly hold position,
   * which is the right answer and a different question. The blocked-line term is a
   * PENALTY, not a filter, and this is what it is for — deciding where to stand when there
   * is nothing worth standing still for.
   */
  it('prefers open ground to a platform the enemy is sheltering under', () => {
    const platform = { x: 800, y: 360, width: 300, height: 30, style: 'wood' as const };
    const arena = deck({
      name: 'roof',
      extraTerrain: [platform],
      spawns: [
        { team: 0, x: 989, y: 330 },
        { team: 0, x: 120, y: 420 },
        { team: 1, x: 824, y: 420 },
        { team: 1, x: 1380, y: 420 },
      ],
    });
    const s = sim(arena, 'roof');
    const b = brain('easy', 'roof');
    const board = b.makeBoard(s)!;
    const target = board.target!;

    const onPlatform = (p: { x: number; y: number }): boolean =>
      p.x >= platform.x && p.x <= platform.x + platform.width && p.y < platform.y + 20;

    expect(onPlatform(board.self.body.position), 'the board must start him on the platform').toBe(
      true
    );
    expect(
      segmentBlocked(board.self.body.position, target.body.position, board.terrain),
      'the board must start him with no line of fire'
    ).toBe(true);

    const action = b.planMove(s);
    expect(action?.landing, 'he stayed on the roof').toBeDefined();
    expect(
      segmentBlocked(action!.landing!, target.body.position, board.terrain),
      `moved to (${action!.landing!.x.toFixed(0)}, ${action!.landing!.y.toFixed(0)}), still blocked`
    ).toBe(false);
  });

  /** The penalty is a penalty, not a filter: a blocked line must still be scoreable. */
  it('still allows a blocked line to be chosen when everything else is worse', () => {
    const s = sim(getArena('two-sisters')!, 'blocked-line');
    const b = brain('hard', 'blocked-line');
    const board = b.makeBoard(s)!;
    const behindTerrain = { x: board.self.body.position.x, y: board.self.body.position.y };
    // Scoring a blocked landing must return a number, not a rejection.
    expect(Number.isFinite(b.scoreLanding(board, behindTerrain))).toBe(true);
  });
});

// ============================================= 6. tidal wave discipline, on a board

describe('the tidal wave', () => {
  /**
   * There is exactly one charge. The AI is given it only on Hard, and only ever fires it as
   * an outright multi-kill with its own crew clear of the crest.
   *
   * PROVEN TO FAIL: setting `AI.wave.minEnemyDeaths` to 0 makes it cast the wave on this
   * board for zero kills, and the assertion below sees `kind: 'wave'`.
   */
  it('is not spent on a board where it kills nobody', () => {
    const arena = deck({
      name: 'wave-no',
      extraTerrain: [{ x: 120, y: 300, width: 240, height: 28, style: 'wood' }],
      spawns: [
        { team: 0, x: 180, y: 260 },
        { team: 0, x: 300, y: 260 },
        // Both enemies are ALSO above the crest, so the wave catches nobody.
        { team: 1, x: 1200, y: 260 },
        { team: 1, x: 1320, y: 260 },
      ],
      // A second platform on the right so the enemies have something to stand on.
    });
    arena.terrain.push({ x: 1120, y: 300, width: 280, height: 28, style: 'wood' });
    const s = sim(arena, 'wave-no');
    const action = brain('hard', 'wave-no').planAction(s);
    expect(action.kind, action.reason).not.toBe('wave');
  });
});

// ================================================ 7. dynamite bounces before it goes off

describe('dynamite reasoning', () => {
  /**
   * It detonates at REST, and the predictor stops at first contact, so the AI only uses it
   * where the drift was MEASURED to be small: a top-face landing with clear run-off both
   * ways and a slow arrival. This board has none of that — the only place a stick can land
   * near the enemy is a narrow ledge with a drop immediately beyond it.
   *
   * PROVEN TO FAIL: removing the `landing.edgeAheadPx < AI.dynamite.minEdgeClearancePx`
   * guard from `AiBrain.scoreRestWeapon` makes the computer credit a stick that will bounce
   * straight off the ledge, and this test sees `weapon: 'dynamite'`.
   */
  it('will not use a stick where there is nowhere for it to come to rest', () => {
    const arena = deck({
      name: 'no-runoff',
      // A 60px perch, far short of `minEdgeClearancePx` (150), standing clear of the
      // enemy so the flight path to it never crosses him — otherwise the bounce-off-a-body
      // rule would refuse these shots for an entirely different reason and this test would
      // be green for the wrong cause. Measured: with the gate in place 0 of 54 perch
      // landings are credited; with all three legs removed, 48 of 54 are.
      extraTerrain: [{ x: 690, y: 400, width: 60, height: 60, style: 'rock' }],
      spawns: [
        { team: 0, x: 300, y: 420 },
        { team: 0, x: 150, y: 420 },
        { team: 1, x: 820, y: 420 },
        { team: 1, x: 1350, y: 420 },
      ],
    });
    const s = sim(arena, 'no-runoff');
    const b = brain('hard', 'no-runoff');
    const board = b.makeBoard(s)!;

    // Swept directly rather than through the planner, so the assertion has a population.
    let onPerch = 0;
    let credited = 0;
    for (let deg = 2; deg <= 88; deg += 2) {
      for (let len = 20; len <= 165; len += 5) {
        const rad = (deg * Math.PI) / 180;
        const outcome = b.evaluateThrow(s, board, 'dynamite', {
          x: -Math.cos(rad) * len,
          y: Math.sin(rad) * len,
        });
        if (!outcome) continue;
        const nearPerch =
          outcome.at.x > 685 && outcome.at.x < 765 && outcome.at.y > 370 && outcome.at.y < 410;
        if (!nearPerch) continue;
        onPerch++;
        if (!outcome.wasted && outcome.foeDamage > 0) credited++;
      }
    }
    // Population floor first, after the same filter the metric uses.
    expect(onPerch, 'no dynamite candidate ever reached the perch').toBeGreaterThan(20);
    expect(credited, `${credited} of ${onPerch} perch landings were credited`).toBe(0);
  });
});

// ================================================== 8. treasure, accepted and refused

describe('treasure decisions on a fixed board', () => {
  function boardWithChest(s: Simulation, at: { x: number; y: number }): Board {
    const base = brain().makeBoard(s)!;
    return {
      ...base,
      treasure: { x: at.x, y: at.y, phase: 'available', framesUntilAvailable: 0, spawnedOnTurn: 1 },
      treasureValue: 1,
    };
  }

  it('is worth more to land on a chest than beside it', () => {
    const s = sim(deck({
      name: 'chest',
      spawns: [
        { team: 0, x: 300, y: 420 },
        { team: 0, x: 200, y: 420 },
        { team: 1, x: 1200, y: 420 },
        { team: 1, x: 1300, y: 420 },
      ],
    }), 'chest');
    const b = brain('hard', 'chest');
    const on = { x: 600, y: 445 };
    const board = boardWithChest(s, on);
    const withChest = b.scoreLanding(board, on, { reachable: true });
    const without = b.scoreLanding({ ...board, treasure: null }, on, { reachable: true });
    expect(withChest).toBeGreaterThan(without);
    expect(withChest - without).toBeLessThanOrEqual(TREASURE.ai.maxBonus + 1e-9);
  });

  it('refuses a chest that sits inside the enemy guns', () => {
    const s = sim(deck({
      name: 'chest-danger',
      spawns: [
        { team: 0, x: 300, y: 420 },
        { team: 0, x: 200, y: 420 },
        { team: 1, x: 640, y: 420 },
        { team: 1, x: 1300, y: 420 },
      ],
    }), 'chest-danger');
    const b = brain('hard', 'chest-danger');
    const at = { x: 620, y: 445 };
    const board = boardWithChest(s, at);
    const withChest = b.scoreLanding(board, at, { reachable: true });
    const without = b.scoreLanding({ ...board, treasure: null }, at, { reachable: true });
    expect(withChest).toBe(without);
  });
});

// ================================================= 9. DF-22, as a falsifiable guard

describe('DF-22 — the aim line stops at what is actually in the way', () => {
  /**
   * The finding as recorded blamed sliding friction: *"it integrates a free body and models
   * no sliding friction, so a launch that never really leaves the deck is predicted to skim
   * a long way"*. Measured over 1182 clean weak flat move slings on all three arenas
   * (`tools/predictor-matrix.ts`), that mechanism does not exist: delivered travel is 1.05x
   * predicted at the median and never falls below 1.01x.
   *
   * The real mechanism is the predictor's documented blindness to dynamic bodies. This test
   * pins BOTH halves, on the exact geometry the finding names.
   */
  const barrelBoard = (spawnX: number): Arena => {
    const base = getArena('powder-run')!;
    return {
      ...base,
      spawns: [
        { team: 0, x: spawnX, y: 460 },
        { team: 0, x: 250, y: 320 },
        { team: 1, x: 1070, y: 460 },
        { team: 1, x: 950, y: 320 },
      ],
    };
  };

  /** A 13.3px drag at 6 degrees — the drag class DF-22 names. */
  const weakFlat = (): { x: number; y: number } => {
    const rad = (6 * Math.PI) / 180;
    return { x: -Math.cos(rad) * 13.3, y: Math.sin(rad) * 13.3 };
  };

  it('on a CLEAR deck the pirate goes at least as far as the aim line says', () => {
    // x=500 on Powder Run: 90px of clear sand before the nearest prop.
    const s = sim(barrelBoard(500), 'df22-clear');
    const unit = s.activeUnit!;
    const start = { x: unit.body.position.x, y: unit.body.position.y };
    const preview = s.previewSling('move', weakFlat())!;
    const predicted = preview.trajectory.impact!;
    s.performMove(weakFlat());
    for (let i = 0; i < 600; i++) {
      s.step();
      if (i > 30 && s.isWorldSettled()) break;
    }
    const delivered = { x: unit.body.position.x, y: unit.body.position.y };
    const predictedTravel = dist(start, predicted);
    const deliveredTravel = dist(start, delivered);
    expect(predictedTravel, 'the sling must actually predict some travel').toBeGreaterThan(20);
    // The recorded claim was 47px predicted against 2.6px delivered — a ratio of 0.055.
    expect(
      deliveredTravel / predictedTravel,
      `predicted ${predictedTravel.toFixed(1)}px, delivered ${deliveredTravel.toFixed(1)}px`
    ).toBeGreaterThan(0.9);
  });

  /**
   * PROVEN TO FAIL: deleting the `deliveredMoveLanding` call from `AiTurnPlanner.stepMove`
   * and scoring `traj.impact` again puts this back to the raw prediction, and the
   * assertion reports the corrected landing 28.9px from where the pirate really stopped.
   */
  it('behind a barrel the CORRECTED landing is where he really stops, not where the raw line ends', () => {
    const s = sim(barrelBoard(300), 'df22-blocked');
    const unit = s.activeUnit!;
    const preview = s.previewSling('move', weakFlat())!;
    const rawPredicted = preview.trajectory.impact!;

    // The shared correction, exactly as `ai.ts` and `ArenaScene` call it.
    const solids = s.liveEntities
      .filter((e) => e.id !== unit.id && (e.kind === 'unit' || e.kind === 'crate' || e.kind === 'barrel'))
      .map((e) => ({
        x: e.body.bounds.min.x,
        y: e.body.bounds.min.y,
        width: e.body.bounds.max.x - e.body.bounds.min.x,
        height: e.body.bounds.max.y - e.body.bounds.min.y,
      }));
    const block = firstBlockingBox(preview.trajectory, solids, {
      x: UNIT.width / 2,
      y: UNIT.height / 2,
    });
    expect(block, 'this board must put a barrel on the path').not.toBeNull();
    const surface = surfaceBelow(s.terrainRects, block!.at.x, block!.at.y, UNIT.width / 2)!;
    const corrected = { x: block!.at.x, y: surface - UNIT.height / 2 };

    s.performMove(weakFlat());
    for (let i = 0; i < 600; i++) {
      s.step();
      if (i > 30 && s.isWorldSettled()) break;
    }
    const delivered = { x: unit.body.position.x, y: unit.body.position.y };

    const rawError = Math.abs(rawPredicted.x - delivered.x);
    const correctedError = Math.abs(corrected.x - delivered.x);
    // The margin, as a number: the raw line is wrong by most of a pirate's width and a
    // half, the corrected one by a fraction of it.
    expect(rawError, `raw line was ${rawError.toFixed(1)}px out`).toBeGreaterThan(20);
    expect(
      correctedError,
      `corrected ${corrected.x.toFixed(1)} vs delivered ${delivered.x.toFixed(1)}`
    ).toBeLessThan(UNIT.width);
    expect(correctedError).toBeLessThan(rawError / 2);
  });

  /**
   * ...and the AI's OWN planning, not just the shared helper it calls.
   *
   * The test above pins `firstBlockingBox` + `surfaceBelow`. That is the arithmetic, and a
   * guard that stops there would stay green while `AiTurnPlanner.stepMove` quietly went back
   * to scoring `traj.impact` — which is precisely the regression this session fixed. So this
   * one asks the only question that matters to a player: **does the pirate end up where the
   * computer said he would?**
   *
   * Run on Hard, whose hand tremor is 0.011 rad, so the residual is the model rather than
   * the shake. Reported as a mean over a population, with the raw prediction measured
   * alongside as the control.
   *
   * PROVEN TO FAIL: replacing the `deliveredMoveLanding` call in `AiTurnPlanner.stepMove`
   * with `traj.impact` makes the planned landing the raw one, and the two error columns
   * become identical — the assertion that the corrected model is better than the raw one
   * then compares a number with itself.
   */
  it('the landing the AI plans is where the pirate actually ends up', () => {
    /**
     * Swept over the AI's OWN move grid rather than over the move it chose.
     *
     * The chosen move is the wrong population for this measurement: the correction's whole
     * purpose is to make the computer stop choosing blocked landings, so by the time it has
     * chosen, almost every sample is one where corrected and raw agree exactly. Measured
     * that way the two columns came out 5.3px and 4.2px — a difference of one pixel, which
     * is a coin toss dressed as a guard. Sweeping the grid and keeping the BLOCKED
     * candidates gives the comparison something to compare.
     */
    let corrected = 0;
    let raw = 0;
    let samples = 0;

    for (const arenaId of ['two-sisters', 'powder-run', 'crows-perch'] as const) {
      const b = brain('hard', `grid-${arenaId}`);
      const probe = sim(getArena(arenaId)!, `grid-${arenaId}`);
      const unit = probe.activeUnit!;
      const blocked: { drag: { x: number; y: number }; rawAt: { x: number; y: number }; correctedAt: { x: number; y: number } }[] = [];

      const solids = probe.liveEntities
        .filter((e) => e.id !== unit.id && (e.kind === 'unit' || e.kind === 'crate' || e.kind === 'barrel'))
        .map((e) => ({
          x: e.body.bounds.min.x,
          y: e.body.bounds.min.y,
          width: e.body.bounds.max.x - e.body.bounds.min.x,
          height: e.body.bounds.max.y - e.body.bounds.min.y,
        }));

      for (const sample of b.moveGrid()) {
        const rad = (sample.elevationDeg * Math.PI) / 180;
        const drag = {
          x: sample.side * Math.cos(rad) * sample.dragPx,
          y: Math.sin(rad) * sample.dragPx,
        };
        const p = probe.previewSling('move', drag);
        if (!p || p.solution.inDeadZone) continue;
        const traj = p.trajectory;
        if (!traj.impact || traj.impactKind !== 'terrain') continue;
        const block = firstBlockingBox(traj, solids, { x: UNIT.width / 2, y: UNIT.height / 2 });
        if (!block) continue;
        if (traj.impactFrame >= 0 && traj.impactFrame < block.frame) continue;
        const surface = surfaceBelow([...probe.terrainRects, ...solids], block.at.x, block.at.y, UNIT.width / 2);
        if (surface === null) continue;
        blocked.push({
          drag,
          rawAt: traj.impact,
          correctedAt: { x: block.at.x, y: surface - UNIT.height / 2 },
        });
        if (blocked.length >= 6) break;
      }

      // Deliver each of them for real, from a fresh world each time.
      for (const candidate of blocked) {
        const s = sim(getArena(arenaId)!, `grid-${arenaId}`);
        const u = s.activeUnit!;
        s.performMove(candidate.drag);
        for (let i = 0; i < 600; i++) {
          s.step();
          if (i > 30 && s.isWorldSettled()) break;
        }
        if (u.dead) continue;
        const delivered = { x: u.body.position.x, y: u.body.position.y };
        corrected += dist(candidate.correctedAt, delivered);
        raw += dist(candidate.rawAt, delivered);
        samples++;
      }
    }

    // Population floor, after the same filter the metric uses.
    expect(samples, 'no arena produced a single blocked candidate to measure').toBeGreaterThanOrEqual(6);
    const meanCorrected = corrected / samples;
    const meanRaw = raw / samples;
    expect(
      meanCorrected,
      `corrected ${meanCorrected.toFixed(1)}px vs raw ${meanRaw.toFixed(1)}px over ${samples} blocked slings`
    ).toBeLessThan(meanRaw);
  }, 90_000);
});

// ================================================ 10. DF-23, as a falsifiable guard

describe('DF-23 — a match that cannot progress is not a match', () => {
  /**
   * The two boards that ran to the 80-turn cap during Session 6, pinned by seed.
   *
   * `powder-run` / `bench-easy-easy-0` ran 81 turns with 69 of them spent throwing cherry
   * bombs "for want of anything better" from a platform the enemy was sheltering under.
   * `two-sisters` / `bench-easy-easy-4` ran 81 turns with two survivors on 6.8 and 1.4 HP
   * stuck 31px apart on the mast.
   *
   * PROVEN TO FAIL: reverting `AI.move.approach` to `(d0 - d) * m.approach` restores the
   * second; setting `AI.move.blockedLinePenalty` to 0 restores the first.
   */
  it.each([
    ['powder-run', 'bench-easy-easy-0', 'easy', 'easy'],
    ['two-sisters', 'bench-easy-easy-4', 'easy', 'easy'],
    ['two-sisters', 'treasure-two-sisters-9', 'normal', 'normal'],
  ] as const)('%s / %s completes instead of running to the cap', (arenaId, seed, a, b) => {
    const arena = getArena(arenaId)!;
    const r = playMatch(a, b, seed, { arena });
    expect(r.stalled, `${r.turns} turns, hp ${r.finalHp.map((h) => h.toFixed(1)).join('/')}`).toBe(
      false
    );
    expect(r.turns, 'finished, but only just inside the cap').toBeLessThan(75);
  }, 60_000);

  /**
   * The deadlock breaker's own counter.
   *
   * `treasure-two-sisters-9` is the board it was written for: two survivors 600px apart
   * with the wreck between them, one walled in behind a 44px pillar. At turn 55 his 96
   * legal landings peaked at **-37.40** against a stay of **-37.77** — a gain of 0.37,
   * under even the relaxed bar — so he stood still for 26 turns.
   */
  it('gives up on improving its position after long enough getting nowhere', () => {
    expect(AI.move.deadlockTurns).toBeGreaterThan(AI.move.patienceTurns);
    expect(AI.move.deadlockTurns).toBeLessThanOrEqual(12);

    const b = brain('normal', 'deadlock');
    for (let i = 0; i < AI.move.deadlockTurns; i++) {
      expect(b.deadlocked, `deadlocked after only ${i} dead turns`).toBe(false);
      b.noteTurnQuality(false);
    }
    expect(b.deadlocked).toBe(true);
    b.noteTurnQuality(true);
    expect(b.deadlocked).toBe(false);
  });
});

// ========================================= 10b. DF-27, the marooned pirate

describe('DF-27 — a pirate who cannot fight from here goes somewhere he can', () => {
  /**
   * The defect the distance-based movement score could never see.
   *
   * Measured on `two-sisters` / `bench-normal-easy-0`, turn 60: a survivor at (935, 525) had
   * a best shot of **-32.55** from where he stood and a best shot of **+39.48** from the
   * platform at (1122, 285) — a landing that was in his move grid the whole time. He ranked
   * it below standing still, because it is 648px from the enemy against his current 415px
   * and `rangeMiss` reads that as worse. Both crews then repeated their turn to the cap.
   *
   * `AI.move.deadlockProbe` is the fix: a deadlocked crew stops inferring from distance and
   * sweeps the SHARED predictor from its shortlisted landings to ask whether a shot is
   * available from them at all.
   *
   * These seeds are the regression. Before the probe they ran to the 80-turn cap; the
   * neutral `matrix-*` seeds are included deliberately, because a fix validated only against
   * the seeds `ai:bench:all` happens to use is a fix fitted to its own gate.
   */
  it.each([
    ['two-sisters', 'bench-normal-easy-0', 'normal', 'easy'],
    ['two-sisters', 'matrix-easy-easy-1', 'easy', 'easy'],
    ['two-sisters', 'matrix-normal-easy-5', 'normal', 'easy'],
  ] as const)('%s / %s finishes instead of repeating itself', (arenaId, seed, a, b) => {
    const r = playMatch(a, b, seed, { arena: getArena(arenaId)! });
    expect(r.stalled, `${r.turns} turns, hp ${r.finalHp.map((h) => h.toFixed(1)).join('/')}`).toBe(
      false
    );
  }, 60_000);

  /**
   * The probe must be able to find a fighting position that the ORDINARY score rejects —
   * otherwise it is decoration bolted onto a solver that was already right.
   *
   * PROVEN TO FAIL: setting `AI.move.attackReachBonus` to 0 leaves the landing scored purely
   * on distance, the platform loses to standing still, and the three seeds above go back to
   * the cap.
   */
  it('is worth enough to overrule the distance terms it exists to overrule', () => {
    // Not a restatement of configuration: this asserts the bonus can actually cross the
    // range penalty measured on the board above (648px vs 415px against a 260px ideal), and
    // that it does not exceed the shot-quality difference it stands for (+39.48 from the
    // platform against -32.55 from the stone). A bonus above that would buy positions the
    // probe cannot justify.
    const rangeSwing = Math.abs(648 - AI.move.idealRangePx) * AI.move.rangeMiss;
    const approachSwing =
      Math.abs(Math.abs(415 - AI.move.idealRangePx) - Math.abs(648 - AI.move.idealRangePx)) *
      AI.move.approach;
    expect(
      AI.move.attackReachBonus,
      `bonus ${AI.move.attackReachBonus} must beat range ${rangeSwing.toFixed(1)} + ` +
        `approach ${approachSwing.toFixed(1)}`
    ).toBeGreaterThan(rangeSwing + approachSwing);
    expect(
      AI.move.attackReachBonus,
      'the bonus must not exceed the shot-quality difference it represents'
    ).toBeLessThanOrEqual(39.48 + 32.55);
  });

  /** And it must stay off in ordinary play, or it is a difficulty change in disguise. */
  it('never runs for a crew that is not deadlocked', () => {
    const b = brain('hard', 'probe-off');
    expect(b.deadlocked).toBe(false);
    const s = sim(getArena('two-sisters')!, 'probe-off');
    const planner = b.beginTurn(s);
    let steps = 0;
    while (!planner.step(1)) steps++;
    // The reach stage is only entered from a deadlocked brain, so a fresh one must finish
    // its search without ever touching it. Bounded by the hard preview ceiling.
    expect(steps).toBeLessThan(AI.search.maxPreviews);
    expect(b.deadlocked).toBe(false);
  }, 30_000);

  /**
   * The patience counter itself, rather than only its effect. It is the AI's second and
   * last piece of cross-turn memory, and a counter that never resets would make every crew
   * permanently impatient, which is a different bug wearing the same green tick.
   */
  it('grows impatient after dead turns and forgets the moment a shot appears', () => {
    // The constant itself, first. An assertion written purely in terms of
    // `AI.move.patienceTurns` is an assertion between two constants — set it to 100000 and
    // the loop below still passes, because the loop counts to whatever the constant says.
    // The range is the discriminator: patience is a handful of turns or it is not patience.
    expect(AI.move.patienceTurns).toBeGreaterThanOrEqual(1);
    expect(AI.move.patienceTurns).toBeLessThanOrEqual(8);

    const b = brain('normal', 'patience');
    expect(b.impatient).toBe(false);
    for (let i = 0; i < AI.move.patienceTurns; i++) {
      expect(b.impatient, `impatient after only ${i} dead turns`).toBe(false);
      b.noteTurnQuality(false);
    }
    expect(b.impatient).toBe(true);
    expect(b.deadTurns).toBe(AI.move.patienceTurns);
    b.noteTurnQuality(true);
    expect(b.impatient).toBe(false);
    expect(b.deadTurns).toBe(0);
  });
});

// ================================================ 11. DF-24, as a falsifiable guard

describe('DF-24 — a round is not always worth the same', () => {
  const outcome = (foeDamage: number, foeKills = 0) => ({
    at: { x: 0, y: 0 },
    foeDamage,
    selfDamage: 0,
    foeKills,
    selfKills: 0,
    aimDistance: 0,
    closestApproach: 0,
    score: 0,
    wasted: false,
  });

  /**
   * PROVEN TO FAIL: replacing the body of `AiBrain.ammoCostFor` with
   * `return AI.score.ammoCost` — the flat cost DF-24 describes — makes every assertion in
   * this block report the identical number on both sides of the comparison.
   */
  it('prices the last stick above the third', () => {
    const b = brain('hard', 'ammo');
    const scarce = b.priceOfRound(0, 'dynamite', 1, outcome(5));
    const stocked = b.priceOfRound(0, 'dynamite', 3, outcome(5));
    expect(scarce, `${scarce.toFixed(2)} vs ${stocked.toFixed(2)}`).toBeGreaterThan(stocked);
  });

  it('prices a round more cheaply once a chest has topped the locker up', () => {
    const b = brain('hard', 'ammo');
    const before = b.priceOfRound(0, 'dynamite', 3, outcome(5));
    const after = b.priceOfRound(0, 'dynamite', 5, outcome(5));
    expect(after, `${after.toFixed(2)} after vs ${before.toFixed(2)} before`).toBeLessThan(before);
  });

  it('barely charges for the round that finishes somebody', () => {
    const b = brain('hard', 'ammo');
    const chip = b.priceOfRound(0, 'dynamite', 3, outcome(4));
    const lethal = b.priceOfRound(0, 'dynamite', 3, outcome(4, 1));
    expect(lethal).toBeLessThan(chip * 0.5);
  });

  it('charges MORE than the base cost for a round spent on chip damage', () => {
    const b = brain('hard', 'ammo');
    const chip = b.priceOfRound(0, 'dynamite', AI.ammo.referenceStock, outcome(0));
    expect(chip).toBeGreaterThan(AI.score.ammoCost);
  });

  it('never charges anything for the infinite weapon', () => {
    const b = brain('hard', 'ammo');
    expect(b.priceOfRound(0, 'cherryBomb', 1, outcome(0))).toBe(0);
  });

  /**
   * THE GATE'S ACTUAL QUESTION: "evidence that the AI can recognise and spend newly
   * acquired finite ammunition when tactically appropriate."
   *
   * The bench cannot answer it cleanly — across 324 matches a crew gets only about 1.5
   * turns after collecting before the match ends, so the post-collection sample is a
   * handful of turns and no aggregate drawn from it means much. A controlled board can:
   * identical geometry, identical enemy, one crew with a nearly empty locker and one with
   * a topped-up one, and the question is simply whether the choice changes.
   *
   * PROVEN TO FAIL: replacing the body of `AiBrain.ammoCostFor` with
   * `return AI.score.ammoCost` makes both crews price the round identically and both pick
   * the same weapon, so `chosen` is the same string on both sides.
   */
  it('spends a topped-up locker on a shot it would hoard when nearly empty', () => {
    const arena = deck({
      name: 'ammo-spend',
      spawns: [
        { team: 0, x: 300, y: 420 },
        { team: 0, x: 180, y: 420 },
        { team: 1, x: 620, y: 420 },
        { team: 1, x: 1300, y: 420 },
      ],
    });
    const s = sim(arena, 'ammo-spend');
    const b = brain('hard', 'ammo-spend');
    const board = b.makeBoard(s)!;

    // The best candidate for each weapon on this board, swept through the real scorer.
    const best = (weapon: WeaponId): { score: number; foeDamage: number; foeKills: number } => {
      let top = { score: -Infinity, foeDamage: 0, foeKills: 0 };
      for (let deg = 2; deg <= 88; deg += 2) {
        for (let len = 20; len <= 165; len += 5) {
          const rad = (deg * Math.PI) / 180;
          const o = b.evaluateThrow(s, board, weapon, {
            x: -Math.cos(rad) * len,
            y: Math.sin(rad) * len,
          });
          if (o && o.score > top.score) {
            top = { score: o.score, foeDamage: o.foeDamage, foeKills: o.foeKills };
          }
        }
      }
      return top;
    };

    const dyn = best('dynamite');
    const cherry = best('cherryBomb');
    expect(dyn.score, 'no dynamite candidate at all on this board').toBeGreaterThan(-Infinity);
    expect(cherry.score, 'no cherry bomb candidate at all').toBeGreaterThan(-Infinity);

    // The tie-break the planner applies, evaluated at two stock levels. Nothing else about
    // the board changes, so any difference in the winner is the price of the round.
    const net = (stock: number): number =>
      dyn.score -
      b.priceOfRound(0, 'dynamite', stock, {
        at: { x: 0, y: 0 },
        foeDamage: dyn.foeDamage,
        selfDamage: 0,
        foeKills: dyn.foeKills,
        selfKills: 0,
        aimDistance: 0,
        closestApproach: 0,
        score: dyn.score,
        wasted: false,
      });

    const scarce = net(1);
    const stocked = net(6);
    expect(
      stocked - scarce,
      `dynamite nets ${stocked.toFixed(2)} with six in the locker and ` +
        `${scarce.toFixed(2)} with one, against a cherry bomb's ${cherry.score.toFixed(2)}`
    ).toBeGreaterThan(0);
    // And the margin has to be big enough to actually change a decision, not merely to be
    // a different number: it must be able to cross a competing weapon's score.
    expect(stocked - scarce).toBeGreaterThan(1);
  });

  it('keeps every price positive, at every stock level a match can reach', () => {
    const b = brain('hard', 'ammo');
    for (const weapon of ['dynamite', 'boulder'] as WeaponId[]) {
      for (let stock = 1; stock <= 12; stock++) {
        for (const o of [outcome(0), outcome(28), outcome(28, 1)]) {
          const price = b.priceOfRound(0, weapon, stock, o);
          expect(price, `${weapon} at stock ${stock}`).toBeGreaterThan(0);
          expect(price).toBeLessThan(AI.score.ammoCost * AI.ammo.maxScarcity * AI.ammo.maxWasteScale + 1e-9);
        }
      }
    }
  });
});

// ============================================== 12. the information boundary, restated

describe('the AI reasons only from what a person can see', () => {
  /**
   * Session 6 added two things that read state: the patience counter and the line-of-fire
   * test. Neither may become a peephole.
   */
  it('reads nothing from the board it is not shown', () => {
    const s = sim(getArena('two-sisters')!, 'privilege');
    const board = brain().makeBoard(s)!;
    // The board is the AI's entire world. Its shape is the boundary, so it is asserted.
    expect(Object.keys(board).sort()).toEqual(
      [
        'allies',
        'foes',
        'props',
        'self',
        'target',
        'team',
        'terrain',
        'treasure',
        'treasureValue',
        'waterLine',
        'width',
      ].sort()
    );
  });

  it('measures line of fire against STATIC terrain only, which the player can see', () => {
    const s = sim(getArena('two-sisters')!, 'los');
    const board = brain().makeBoard(s)!;
    const a = { x: 100, y: 400 };
    const b = { x: 1300, y: 400 };
    // Terrain blocks it; the same call with an empty terrain list does not. If the
    // implementation ever consulted anything else, these two would not differ.
    expect(segmentBlocked(a, b, board.terrain)).toBe(true);
    expect(segmentBlocked(a, b, [])).toBe(false);
  });
});

// ==================================================== 13. the frame budget, restated

describe('the intention cue tells the player what, never how much', () => {
  /**
   * The HUD used to print `AiDriver.reason`, which reads
   * `the computer is repositioning (-12.8 -> 28.0)`. Those are the scorer's own numbers.
   *
   * PROVEN TO FAIL: pointing `ArenaScene`'s caption back at `reason` — or simply setting
   * `intent: this.reason` in `AiTurnPlanner.moveAction` — puts a digit back in the cue and
   * this test reports the offending string.
   */
  it('never puts a score, a coordinate or a damage figure in the cue', () => {
    const seen = new Set<string>();
    for (const arenaId of ['two-sisters', 'powder-run', 'crows-perch'] as const) {
      const arena = getArena(arenaId)!;
      for (const difficulty of DIFFICULTIES) {
        for (const seed of ['cue-1', 'cue-2']) {
          const s = sim(arena, `${seed}-${arenaId}`);
          const b = brain(difficulty, `${difficulty}-${seed}`);
          const planner = b.beginTurn(s);
          while (!planner.step(Infinity));
          const move = planner.moveAction;
          if (move) seen.add(move.intent);
          seen.add(planner.weaponAction.intent);
        }
      }
    }
    expect(seen.size, 'no cue was produced at all').toBeGreaterThan(1);
    for (const cue of seen) {
      expect(cue, `"${cue}" contains a number`).not.toMatch(/\d/);
      expect(cue.length, `"${cue}" is not concise`).toBeLessThan(48);
      expect(cue.trim().length, 'an empty cue reads as a hung turn').toBeGreaterThan(0);
    }
  }, 60_000);

  /** The reason string keeps its numbers, because the bench and the log need them. */
  it('keeps the numbers in the log line, where they belong', () => {
    const s = sim(islandArena(), 'cue-log');
    const b = brain('hard', 'cue-log');
    const planner = b.beginTurn(s);
    while (!planner.step(Infinity));
    const action = planner.weaponAction;
    expect(action.reason, `reason was "${action.reason}"`).toMatch(/\d/);
    expect(action.intent, `intent was "${action.intent}"`).not.toMatch(/\d/);
  });
});

describe('the search still fits in a frame', () => {
  /**
   * Session 6 added a `segmentBlocked` call per candidate landing and a `firstBlockingBox`
   * walk per candidate move. Both are per-sample work inside the move grid, which is
   * exactly the sort of addition that quietly doubles the worst frame.
   */
  it('keeps the worst single decision inside the budget on every arena', () => {
    for (const arenaId of ['two-sisters', 'powder-run', 'crows-perch'] as const) {
      const arena = getArena(arenaId)!;
      const r = playMatch('hard', 'hard', `budget-${arenaId}`, { arena });
      // The published slice is `previewsPerTick` per frame across a 1200ms pause. A whole
      // decision resolved in one call must still be far below the pause it is spread over.
      expect(
        r.worstDecisionMs,
        `${arenaId}: worst decision ${r.worstDecisionMs.toFixed(1)}ms`
      ).toBeLessThan(AI.pace.thinkMinMs);
    }
  }, 60_000);
});
