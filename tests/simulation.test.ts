import { describe, it, expect } from 'vitest';
import { Matter } from './helpers/matter';
import { Simulation } from '../src/game/simulation';
import { createRng } from '../src/core/rng';
import { createArena, validateArena, type Arena } from '../src/game/arena';
import { predictTrajectory } from '../src/core/ballistics';
import { UNIT, WEAPONS, PHYSICS, TURN } from '../src/config/tuning';

function makeSim(seed = 'test') {
  return new Simulation({ matter: Matter, rng: createRng(seed) });
}

/** Step until the turn controller reaches one of the given phases, or the budget runs out. */
function runUntil(sim: Simulation, phases: string[], budget = 60 * 30): number {
  let n = 0;
  while (!phases.includes(sim.turn.phase) && n < budget) {
    sim.step();
    n++;
  }
  return n;
}

describe('arena', () => {
  it('is valid', () => {
    expect(() => validateArena(createArena())).not.toThrow();
  });

  it('rejects terrain thinner than the tunnelling minimum', () => {
    const arena: Arena = createArena();
    arena.terrain.push({ x: 500, y: 200, width: 200, height: 6, style: 'wood' });
    expect(() => validateArena(arena)).toThrow(/thick/i);
  });

  it('rejects unequal team sizes', () => {
    const arena: Arena = createArena();
    arena.spawns.push({ team: 0, x: 200, y: 300 });
    expect(() => validateArena(arena)).toThrow(/equal unit counts/i);
  });

  it('rejects arenas that do not define teams 0 and 1', () => {
    const arena: Arena = createArena();
    arena.spawns = arena.spawns.map((spawn) => ({ ...spawn, team: spawn.team + 2 }));
    expect(() => validateArena(arena)).toThrow(/teams 0 and 1/i);
  });
});

describe('simulation setup', () => {
  it('spawns two units per team at full health', () => {
    const sim = makeSim();
    expect(sim.units(0)).toHaveLength(2);
    expect(sim.units(1)).toHaveLength(2);
    for (const u of sim.units()) expect(u.hp).toBe(UNIT.maxHp);
    expect(sim.teamHp(0)).toEqual({ current: UNIT.maxHp * 2, max: UNIT.maxHp * 2 });
  });

  it('keeps team max HP based on the original roster after a unit dies', () => {
    const sim = makeSim();
    for (let i = 0; i < 120; i++) sim.step();
    const victim = sim.units(0)[0]!;
    for (let i = 0; i < 3; i++) {
      if (victim.dead) break;
      sim.explode(
        { x: victim.body.position.x - (UNIT.width / 2 + WEAPONS.cherryBomb.radius), y: victim.body.position.y },
        WEAPONS.cherryBomb.blast,
        'cherryBomb',
        WEAPONS.cherryBomb.radius
      );
    }
    expect(sim.teamHp(0)).toEqual({ current: UNIT.maxHp, max: UNIT.maxHp * 2 });
  });

  it('settles the whole arena, crate stack included, within a few seconds', () => {
    const sim = makeSim();
    let frames = 0;
    while (!sim.isWorldSettled() && frames < 60 * 8) {
      sim.step();
      frames++;
    }
    expect(sim.isWorldSettled()).toBe(true);
    expect(frames).toBeLessThan(60 * 8);
  });

  it('keeps units above water once settled', () => {
    const sim = makeSim();
    for (let i = 0; i < 60 * 5; i++) sim.step();
    expect(sim.units()).toHaveLength(4);
  });

  it('is deterministic for a given seed', () => {
    const positions = (seed: string) => {
      const sim = new Simulation({ matter: Matter, rng: createRng(seed) });
      for (let i = 0; i < 200; i++) sim.step();
      const unit = sim.activeUnit!;
      sim.performMove({ x: 120, y: 40 });
      for (let i = 0; i < 240; i++) sim.step();
      return { x: unit.body.position.x, y: unit.body.position.y, phase: sim.turn.phase };
    };
    expect(positions('same')).toEqual(positions('same'));
  });
});

describe('slingshot movement', () => {
  it('actually moves the unit a meaningful distance', () => {
    const sim = makeSim();
    for (let i = 0; i < 120; i++) sim.step();
    const unit = sim.activeUnit!;
    const before = { ...unit.body.position };

    // Drag right+down -> fly up and to the left... but this unit is on the left island,
    // so pull left to fly right, towards the middle.
    sim.performMove({ x: -150, y: 60 });
    runUntil(sim, ['awaitAction', 'handover', 'gameOver']);

    const travelled = Math.hypot(unit.body.position.x - before.x, unit.body.position.y - before.y);
    expect(travelled).toBeGreaterThan(60);
    expect(unit.body.position.x).toBeGreaterThan(before.x);
  });

  it('keeps the flung unit upright (rotation is locked)', () => {
    const sim = makeSim();
    for (let i = 0; i < 120; i++) sim.step();
    const unit = sim.activeUnit!;
    sim.performMove({ x: -160, y: 50 });
    runUntil(sim, ['awaitAction', 'handover', 'gameOver']);
    expect(Math.abs(unit.body.angle)).toBeLessThan(1e-6);
  });

  it('stops the move preview at the shipped unit height on flat terrain', () => {
    const terrainTop = 500;
    const arena: Arena = {
      name: 'Flat test',
      width: 1000,
      height: 800,
      waterLine: 760,
      terrain: [{ x: 0, y: terrainTop, width: 1000, height: 80, style: 'sand' }],
      spawns: [
        { team: 0, x: 100, y: 180 },
        { team: 1, x: 900, y: 180 },
      ],
      props: [],
    };
    const sim = new Simulation({ matter: Matter, rng: createRng('flat-preview'), arena });
    const preview = sim.previewSling('move', { x: -120, y: 70 })!;
    expect(preview.trajectory.impactKind).toBe('terrain');
    expect(preview.trajectory.impact).not.toBeNull();
    expect(preview.trajectory.impact!.y).toBeCloseTo(terrainTop - UNIT.height / 2, 1);
  });

  it('lands close to where the aim line predicted', () => {
    const sim = makeSim();
    for (let i = 0; i < 180; i++) sim.step();
    // An unobstructed arc onto open ground. (Shots that clip a platform on the way are a
    // different case: the marker is then correct about *first contact*, which is not where
    // the body comes to rest.)
    const drag = { x: -110, y: 44 };
    const preview = sim.previewSling('move', drag)!;
    expect(preview.trajectory.impactKind).toBe('terrain');

    const unit = sim.activeUnit!;
    sim.performMove(drag);
    runUntil(sim, ['awaitAction', 'handover', 'gameOver']);

    const dx = Math.abs(unit.body.position.x - preview.trajectory.impact!.x);
    const dy = Math.abs(unit.body.position.y - preview.trajectory.impact!.y);
    expect(dx).toBeLessThan(20);
    expect(dy).toBeLessThan(20);
  });

  it('the impact marker sits ON the surface, not buried inside it', () => {
    // Regression for the aim line using min(width,height)/2 = 10 as a uniform radius when
    // the body is 20x30: the landing marker — the thing the player actually looks at —
    // was drawn 5px inside the ground.
    const slab = { x: 0, y: 400, width: 1400, height: 60 };
    const t = predictTrajectory({ x: 200, y: 100 }, { x: 0, y: 6 }, {
      frictionAir: UNIT.frictionAir,
      frames: 600,
      halfExtents: { x: UNIT.width / 2, y: UNIT.height / 2 },
      terrain: [slab],
    });
    expect(t.impactKind).toBe('terrain');
    // The unit's centre comes to rest exactly half its height above the surface.
    expect(t.impact!.y).toBeCloseTo(slab.y - UNIT.height / 2, 6);
  });

  it('pads terrain per axis, so a wall is met at half-width not half-height', () => {
    const wall = { x: 400, y: 0, width: 60, height: 600 };
    const t = predictTrajectory({ x: 200, y: 300 }, { x: 6, y: 0 }, {
      frictionAir: 0,
      frames: 300,
      halfExtents: { x: UNIT.width / 2, y: UNIT.height / 2 },
      terrain: [wall],
      gravity: 0,
    });
    expect(t.impactKind).toBe('terrain');
    // Horizontal contact uses half-WIDTH (10), not half-height (15). The slab-method
    // intersection is exact, so this is not an approximation.
    expect(t.impact!.x).toBeCloseTo(wall.x - UNIT.width / 2, 6);
  });

  it('reports the NEAREST slab when one frame of motion crosses several', () => {
    const near = { x: 300, y: 0, width: 40, height: 600 };
    const far = { x: 600, y: 0, width: 40, height: 600 };
    const t = predictTrajectory({ x: 100, y: 300 }, { x: 17, y: 0 }, {
      frictionAir: 0,
      frames: 300,
      halfExtents: { x: 5, y: 5 },
      // Deliberately listed far-first, so array order cannot be what makes this pass.
      terrain: [far, near],
      gravity: 0,
    });
    expect(t.impactKind).toBe('terrain');
    expect(t.impact!.x).toBeCloseTo(near.x - 5, 6);
  });

  it('ignores a drag inside the dead zone without consuming the move', () => {
    const sim = makeSim();
    for (let i = 0; i < 60; i++) sim.step();
    sim.performMove({ x: 2, y: 1 });
    expect(sim.turn.phase).toBe('awaitMove');
    expect(sim.turn.canMove()).toBe(true);
  });

  it('never launches a unit above the physics speed clamp', () => {
    const sim = makeSim();
    for (let i = 0; i < 60; i++) sim.step();
    const unit = sim.activeUnit!;
    sim.performMove({ x: -400, y: 400 });
    sim.step();
    expect(Math.hypot(unit.body.velocity.x, unit.body.velocity.y)).toBeLessThanOrEqual(
      PHYSICS.maxSpeed + 1e-6
    );
  });
});

describe('turn rules under the real simulation', () => {
  it('cannot move after firing', () => {
    const sim = makeSim();
    for (let i = 0; i < 120; i++) sim.step();
    sim.performThrow({ x: -120, y: 40 });
    expect(() => sim.performMove({ x: -120, y: 40 })).toThrow();
  });

  it('cannot fire twice', () => {
    const sim = makeSim();
    for (let i = 0; i < 120; i++) sim.step();
    sim.performThrow({ x: -120, y: 40 });
    expect(() => sim.performThrow({ x: -120, y: 40 })).toThrow();
  });

  it('completes a full move -> fire -> handover cycle and swaps teams', () => {
    const sim = makeSim();
    for (let i = 0; i < 120; i++) sim.step();
    expect(sim.turn.team).toBe(0);

    sim.performMove({ x: -120, y: 50 });
    runUntil(sim, ['awaitAction', 'gameOver']);
    expect(sim.turn.phase).toBe('awaitAction');

    sim.performThrow({ x: -130, y: 45 });
    runUntil(sim, ['awaitMove', 'gameOver']);
    expect(sim.turn.team).toBe(1);
    expect(sim.turn.canMove()).toBe(true);
  });

  it('hands over even if the shot flies out over the water forever', () => {
    const sim = makeSim();
    for (let i = 0; i < 120; i++) sim.step();
    sim.performThrow({ x: 20, y: 150 }); // lob nearly straight up
    const frames = runUntil(sim, ['awaitMove', 'gameOver'], TURN.maxResolveFrames + 600);
    expect(sim.turn.phase === 'awaitMove' || sim.turn.phase === 'gameOver').toBe(true);
    expect(frames).toBeLessThan(TURN.maxResolveFrames + 600);
  });
});

describe('cherry bomb', () => {
  it('explodes on impact and emits an explosion event', () => {
    const sim = makeSim();
    for (let i = 0; i < 120; i++) sim.step();
    sim.drainEvents();
    sim.performThrow({ x: -60, y: 30 });
    runUntil(sim, ['awaitMove', 'gameOver']);
    const events = sim.drainEvents();
    expect(events.some((e) => e.type === 'explosion')).toBe(true);
  });

  it('damages a unit hit directly by a cherry bomb for the documented direct-hit value', () => {
    const sim = makeSim();
    for (let i = 0; i < 120; i++) sim.step();
    const attacker = sim.activeUnit!;
    const victim = sim.units(1)[0]!;
    const before = victim.hp;
    Matter.Body.setPosition(attacker.body, { x: 200, y: 150 });
    Matter.Body.setVelocity(attacker.body, { x: 0, y: 0 });
    Matter.Body.setPosition(victim.body, { x: 250, y: 150 });
    Matter.Body.setVelocity(victim.body, { x: 0, y: 0 });
    sim.performThrow({ x: -80, y: 0 });
    runUntil(sim, ['awaitMove', 'gameOver']);
    expect(before - victim.hp).toBeCloseTo(WEAPONS.cherryBomb.blast.maxDamage, 1);
  });

  it('kills a unit in three direct hits, as in the original', () => {
    const sim = makeSim();
    for (let i = 0; i < 120; i++) sim.step();
    const victim = sim.units(1)[0]!;
    for (let i = 0; i < 3; i++) {
      if (victim.dead) break;
      sim.explode({ ...victim.body.position }, WEAPONS.cherryBomb.blast, 'cherryBomb');
    }
    expect(victim.dead).toBe(true);
  });

  it('has friendly fire fully on', () => {
    const sim = makeSim();
    for (let i = 0; i < 120; i++) sim.step();
    const friend = sim.units(0)[1]!;
    const before = friend.hp;
    sim.explode({ ...friend.body.position }, WEAPONS.cherryBomb.blast, 'cherryBomb');
    expect(friend.hp).toBeLessThan(before);
  });

  it('knocks props around', () => {
    const sim = makeSim();
    for (let i = 0; i < 200; i++) sim.step();
    const crate = sim.allEntities.find((e) => e.kind === 'crate')!;
    const before = { ...crate.body.position };
    sim.explode(
      { x: crate.body.position.x, y: crate.body.position.y + 20 },
      WEAPONS.cherryBomb.blast,
      'cherryBomb'
    );
    for (let i = 0; i < 30; i++) sim.step();
    const moved = Math.hypot(
      crate.body.position.x - before.x,
      crate.body.position.y - before.y
    );
    expect(moved).toBeGreaterThan(2);
  });
});

describe('water', () => {
  it('kills instantly on contact and reports the cause', () => {
    const sim = makeSim();
    for (let i = 0; i < 120; i++) sim.step();
    const victim = sim.units(1)[0]!;
    sim.drainEvents();
    Matter.Body.setPosition(victim.body, { x: 700, y: sim.arena.waterLine + 5 });
    sim.step();
    const events = sim.drainEvents();
    const death = events.find((e) => e.type === 'death');
    expect(death).toBeDefined();
    expect(death && death.type === 'death' && death.cause).toBe('water');
    expect(victim.dead).toBe(true);
  });

  it('ends the game when a whole team drowns', () => {
    const sim = makeSim();
    for (let i = 0; i < 120; i++) sim.step();
    for (const u of sim.units(1)) {
      Matter.Body.setPosition(u.body, { x: 700, y: sim.arena.waterLine + 5 });
      sim.step();
    }
    runUntil(sim, ['gameOver']);
    expect(sim.turn.phase).toBe('gameOver');
    expect(sim.turn.winner).toBe(0);
  });
});
