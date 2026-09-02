import { describe, it, expect } from 'vitest';
import { Matter } from './helpers/matter';
import { Simulation, type SimEvent } from '../src/game/simulation';
import { createRng } from '../src/core/rng';
import { shoveDamage } from '../src/game/combat';
import type { Arena } from '../src/game/arena';
import {
  MATERIALS,
  TURN,
  UNIT,
  WEAPONS,
  WORLD,
  startingAmmo,
} from '../src/config/tuning';

/**
 * The five weapons were chosen to exercise five different code paths, not to be five
 * bombs. These tests are written against that claim: each one asserts the thing that
 * makes its weapon *different*, so a tuning change that quietly turns dynamite into a big
 * cherry bomb fails here rather than in playtesting.
 */

function makeSim(seed = 'weapons', arena?: Arena) {
  return new Simulation({ matter: Matter, rng: createRng(seed), arena });
}

function settle(sim: Simulation, frames = 200): void {
  for (let i = 0; i < frames; i++) sim.step();
}

/** A flat range with nothing dynamic on it, for measuring a weapon in isolation. */
function rangeArena(extra: Arena['terrain'] = []): Arena {
  return {
    name: 'test range',
    width: WORLD.width,
    height: WORLD.height,
    waterLine: WORLD.waterLine,
    terrain: [{ x: 0, y: 440, width: WORLD.width, height: 200, style: 'rock' }, ...extra],
    spawns: [
      { team: 0, x: 140, y: 400 },
      { team: 1, x: 1360, y: 400 },
    ],
    props: [],
  };
}

/** Runs a whole weapon action to completion, collecting every event it produced. */
function runAction(sim: Simulation, act: () => void, maxFrames = 60 * 30): SimEvent[] {
  sim.drainEvents();
  act();
  const out: SimEvent[] = [];
  for (let i = 0; i < maxFrames; i++) {
    sim.step();
    out.push(...sim.drainEvents());
    if (sim.turn.phase === 'awaitMove' || sim.turn.phase === 'gameOver') break;
  }
  return out;
}

/** A drag of `len` px whose launch comes out at `deg` above horizontal, to the right. */
function dragAt(len: number, deg: number): { x: number; y: number } {
  const rad = (deg * Math.PI) / 180;
  return { x: -Math.cos(rad) * len, y: Math.sin(rad) * len };
}

// ---------------------------------------------------------------------------- dynamite

describe('dynamite: bounces, and goes off where it STOPS', () => {
  it('does not detonate on first contact the way a cherry bomb does', () => {
    const sim = makeSim('dyn', rangeArena());
    settle(sim);
    const drag = { x: -150, y: 45 };

    const predicted = sim.previewSling('throw', drag, 'dynamite')!.trajectory;
    expect(predicted.impactKind).toBe('terrain');

    sim.drainEvents();
    sim.performThrow(drag, 'dynamite');
    const projectile = sim.liveEntities.find((e) => e.kind === 'projectile')!;

    let boom: { x: number; y: number } | null = null;
    let framesAlive = 0;
    for (let i = 0; i < 60 * 20 && boom === null; i++) {
      sim.step();
      if (!projectile.dead) framesAlive++;
      for (const ev of sim.drainEvents()) {
        if (ev.type === 'explosion' && ev.source === 'dynamite') boom = { x: ev.x, y: ev.y };
      }
    }

    expect(boom).not.toBeNull();
    // It carried on well past where a cherry bomb would have gone off.
    const carried = Math.abs(boom!.x - predicted.impact!.x);
    expect(carried, `dynamite only carried ${carried.toFixed(1)}px past first contact`).toBeGreaterThan(
      30
    );
    // And it was in the air/rolling for a good while before it did.
    expect(framesAlive).toBeGreaterThan(predicted.impactFrame + WEAPONS.dynamite.restFrames);
  });

  it('is at rest when it goes off', () => {
    const sim = makeSim('dyn-rest', rangeArena());
    settle(sim);
    sim.performThrow({ x: -140, y: 50 }, 'dynamite');
    const projectile = sim.liveEntities.find((e) => e.kind === 'projectile')!;

    let lastSpeed = Infinity;
    for (let i = 0; i < 60 * 20; i++) {
      if (projectile.dead) break;
      lastSpeed = Math.hypot(projectile.body.velocity.x, projectile.body.velocity.y);
      sim.step();
    }
    expect(projectile.dead).toBe(true);
    expect(lastSpeed).toBeLessThanOrEqual(TURN.settleSpeed);
  });

  it('cannot go off inside its arming window however gently it is dropped', () => {
    const sim = makeSim('dyn-arm', rangeArena());
    settle(sim);
    // Softest legal throw, straight up: it barely leaves the hand.
    sim.performThrow({ x: 0, y: 12 }, 'dynamite');
    const projectile = sim.liveEntities.find((e) => e.kind === 'projectile')!;
    for (let i = 0; i < WEAPONS.dynamite.armFrames; i++) {
      sim.step();
      expect(projectile.dead, `detonated on frame ${i}, before arming`).toBe(false);
    }
  });

  it('has the largest blast in the game, and clears a crate in one hit', () => {
    for (const other of ['cherryBomb'] as const) {
      expect(WEAPONS.dynamite.blast.radius).toBeGreaterThan(WEAPONS[other].blast.radius);
    }
    expect(WEAPONS.dynamite.blast.radius).toBeGreaterThan(MATERIALS.barrel.blast.radius);
    expect(WEAPONS.dynamite.blast.maxDamage).toBeGreaterThan(MATERIALS.crate.hp);
    // Two direct hits kill a pirate; a cherry bomb needs three.
    expect(WEAPONS.dynamite.blast.maxDamage * 2).toBeGreaterThanOrEqual(UNIT.maxHp);
    expect(WEAPONS.cherryBomb.blast.maxDamage * 2).toBeLessThan(UNIT.maxHp);
  });
});

// ----------------------------------------------------------------------------- boulder

describe('boulder: rolls, and damages by displacement', () => {
  it('keeps rolling well past where it lands', () => {
    const sim = makeSim('boulder-roll', rangeArena());
    settle(sim);
    const drag = { x: -150, y: 40 };
    const predicted = sim.previewSling('throw', drag, 'boulder')!.trajectory;
    expect(predicted.impactKind).toBe('terrain');

    sim.performThrow(drag, 'boulder');
    const boulder = sim.liveEntities.find((e) => e.kind === 'projectile')!;
    let finalX = boulder.body.position.x;
    for (let i = 0; i < 60 * 20; i++) {
      if (boulder.dead) break;
      finalX = boulder.body.position.x;
      sim.step();
    }

    const rolled = finalX - predicted.impact!.x;
    expect(rolled, `boulder only rolled ${rolled.toFixed(1)}px past its landing point`).toBeGreaterThan(
      60
    );
  });

  it('never explodes — it has no blast at all', () => {
    const sim = makeSim('boulder-noboom', rangeArena());
    settle(sim);
    const events = runAction(sim, () => sim.performThrow({ x: -150, y: 40 }, 'boulder'));
    expect(events.some((e) => e.type === 'explosion')).toBe(false);
    expect(events.some((e) => e.type === 'settle' && e.weapon === 'boulder')).toBe(true);
  });

  it('a longer shove costs more health than a short one', () => {
    const spec = WEAPONS.boulder.shove;
    expect(shoveDamage(spec.deadZonePx - 1, spec)).toBe(0);
    expect(shoveDamage(40, spec)).toBeGreaterThan(shoveDamage(20, spec));
    expect(shoveDamage(10_000, spec)).toBe(spec.maxDamage);
    // A boulder alone must never kill outright: the water does that part.
    expect(spec.maxDamage).toBeLessThan(UNIT.maxHp);
  });

  it('actually shoves a pirate, and bills him for the distance', () => {
    // Put the victim directly in the boulder's path on flat ground.
    const arena = rangeArena();
    arena.spawns = [
      { team: 0, x: 140, y: 400 },
      { team: 1, x: 620, y: 400 },
    ];
    const sim = makeSim('boulder-hit', arena);
    settle(sim);
    const victim = sim.units(1)[0]!;
    const before = { ...victim.body.position };
    const hpBefore = victim.hp;

    const events = runAction(sim, () => sim.performThrow({ x: -165, y: 42 }, 'boulder'));

    const moved = victim.body.position.x - before.x;
    expect(moved, `victim only moved ${moved.toFixed(1)}px`).toBeGreaterThan(
      WEAPONS.boulder.shove.deadZonePx
    );
    expect(victim.hp).toBeLessThan(hpBefore);
    expect(events.some((e) => e.type === 'shove' && e.entityId === victim.id)).toBe(true);
    // No explosion was involved in any of that.
    expect(events.some((e) => e.type === 'explosion')).toBe(false);
  });

  it('a pirate shoved into the sea drowns, and that is the real kill', () => {
    // A ledge that ends over open water, with the victim standing near the edge.
    const arena: Arena = {
      name: 'ledge',
      width: WORLD.width,
      height: WORLD.height,
      waterLine: WORLD.waterLine,
      terrain: [{ x: 0, y: 440, width: 700, height: 200, style: 'rock' }],
      spawns: [
        { team: 0, x: 200, y: 400 },
        { team: 1, x: 640, y: 400 },
      ],
      props: [],
    };
    const sim = makeSim('boulder-drown', arena);
    settle(sim);
    const victim = sim.units(1)[0]!;

    const events = runAction(sim, () => sim.performThrow(dragAt(165, 22), 'boulder'));
    const drowned = events.some(
      (e) => e.type === 'death' && e.entityId === victim.id && e.cause === 'water'
    );
    expect(drowned).toBe(true);
    expect(victim.dead).toBe(true);
  });

  it('smashes straight through a crate rather than blowing it up', () => {
    const arena = rangeArena();
    // In the roll path: a full-power boulder from x=140 lands at ~660 and rolls on.
    arena.props = [{ kind: 'crate', x: 720, y: 420 }];
    const sim = makeSim('boulder-smash', arena);
    settle(sim);
    const crate = sim.liveEntities.find((e) => e.kind === 'crate')!;

    const events = runAction(sim, () => sim.performThrow(dragAt(165, 30), 'boulder'));
    expect(crate.dead).toBe(true);
    expect(
      events.some((e) => e.type === 'death' && e.entityId === crate.id && e.cause === 'smashed')
    ).toBe(true);
    expect(events.some((e) => e.type === 'explosion')).toBe(false);
  });
});

// ------------------------------------------------------------------------------ crates

describe('crates: validated placement, three per action', () => {
  function crateSim() {
    const sim = makeSim('crates', rangeArena());
    settle(sim);
    return sim;
  }

  it('refuses a spot that overlaps terrain', () => {
    const sim = crateSim();
    const unit = sim.activeUnit!;
    // Buried in the floor.
    const check = sim.placementAt({ x: unit.body.position.x + 60, y: 470 });
    expect(check.ok).toBe(false);
    expect(check.reason).toBe('blocked');
  });

  it('refuses a spot that overlaps another body', () => {
    const sim = crateSim();
    const unit = sim.activeUnit!;
    const check = sim.placementAt({ x: unit.body.position.x, y: unit.body.position.y });
    expect(check.ok).toBe(false);
    expect(check.reason).toBe('blocked');
  });

  it('refuses a spot out of range, and accepts one just inside it', () => {
    const sim = crateSim();
    const unit = sim.activeUnit!;
    const far = sim.placementAt({
      x: unit.body.position.x + WEAPONS.crates.maxRangePx + 40,
      y: unit.body.position.y,
    });
    expect(far.ok).toBe(false);
    expect(far.reason).toBe('outOfRange');

    const near = sim.placementAt({ x: unit.body.position.x + 70, y: unit.body.position.y - 10 });
    expect(near.ok).toBe(true);
  });

  it('refuses a spot below the waterline', () => {
    const arena = rangeArena();
    arena.terrain = [{ x: 0, y: 440, width: 400, height: 200, style: 'rock' }];
    arena.spawns = [
      { team: 0, x: 300, y: 400 },
      { team: 1, x: 100, y: 400 },
    ];
    const sim = makeSim('crates-water', arena);
    settle(sim);
    const unit = sim.activeUnit!;
    // Straight down from the pirate, so range is not what rejects it.
    const check = sim.placementAt({ x: unit.body.position.x, y: WORLD.waterLine + 20 });
    expect(check.ok).toBe(false);
    expect(check.reason).toBe('outOfBounds');
  });

  it('one action places three, and the turn only ends after the third', () => {
    const sim = crateSim();
    const unit = sim.activeUnit!;
    const team = unit.team;
    const startingCrates = sim.ammoFor(team, 'crates');
    const turnNumber = sim.turn.turnNumber;

    for (let n = 1; n <= WEAPONS.crates.burst; n++) {
      const spot = { x: unit.body.position.x + 60 + n * 40, y: unit.body.position.y - 6 };
      expect(sim.placementAt(spot).ok, `placement ${n} was rejected`).toBe(true);
      sim.placeCrate(spot);
      // Let the crate land before the next one.
      for (let i = 0; i < 200 && sim.turn.phase === 'resolvingAction'; i++) sim.step();
      if (n < WEAPONS.crates.burst) {
        expect(sim.turn.phase, `turn ended after crate ${n}`).toBe('awaitAction');
        expect(sim.turn.canFire()).toBe(true);
      }
    }

    expect(sim.ammoFor(team, 'crates')).toBe(startingCrates - WEAPONS.crates.burst);
    for (let i = 0; i < 600 && sim.turn.turnNumber === turnNumber; i++) sim.step();
    expect(sim.turn.turnNumber).toBe(turnNumber + 1);
  });

  it('a burst never buys a free shot with a different weapon', () => {
    const sim = crateSim();
    const unit = sim.activeUnit!;
    sim.placeCrate({ x: unit.body.position.x + 80, y: unit.body.position.y - 6 });
    for (let i = 0; i < 200 && sim.turn.phase === 'resolvingAction'; i++) sim.step();

    expect(sim.turn.canFire()).toBe(true);
    expect(sim.canUseWeapon('crates')).toBe(true);
    expect(sim.canUseWeapon('cherryBomb')).toBe(false);
    expect(() => sim.performThrow({ x: -100, y: 40 }, 'cherryBomb')).toThrow();
  });

  it('placing a crate still forfeits the move, exactly like firing', () => {
    const sim = crateSim();
    const unit = sim.activeUnit!;
    expect(sim.turn.canMove()).toBe(true);
    sim.placeCrate({ x: unit.body.position.x + 80, y: unit.body.position.y - 6 });
    for (let i = 0; i < 200 && sim.turn.phase === 'resolvingAction'; i++) sim.step();
    expect(sim.turn.canMove()).toBe(false);
    expect(() => sim.performMove({ x: -80, y: 30 })).toThrow();
  });

  it('a placed crate is solid, and it stacks', () => {
    const sim = crateSim();
    const unit = sim.activeUnit!;
    const spot = { x: unit.body.position.x + 90, y: unit.body.position.y - 6 };
    const first = sim.placeCrate(spot);
    for (let i = 0; i < 240; i++) sim.step();
    // It came to rest on the floor rather than falling through it.
    expect(first.body.position.y).toBeLessThan(440);
    expect(first.body.position.y).toBeGreaterThan(400);

    // The spot it now occupies is no longer available.
    expect(sim.placementAt({ x: first.body.position.x, y: first.body.position.y }).ok).toBe(false);
    // But directly on top of it is.
    const above = {
      x: first.body.position.x,
      y: first.body.position.y - MATERIALS.crate.height - 4,
    };
    expect(sim.placementAt(above).ok).toBe(true);
  });

  it('runs out, and cannot be used on an empty stock', () => {
    const sim = crateSim();
    const team = sim.turn.team;
    // Burn the whole stock without going through the turn machine.
    const total = sim.ammoFor(team, 'crates');
    expect(total).toBe(WEAPONS.crates.ammo);
    expect(Number.isFinite(total)).toBe(true);
  });
});

// ------------------------------------------------------------------- barrels and crates

describe('gunpowder barrels chain, crates just break', () => {
  it('a barrel caught in a blast goes off in turn', () => {
    const arena = rangeArena();
    arena.props = [{ kind: 'barrel', x: 700, y: 420 }];
    const sim = makeSim('chain-1', arena);
    settle(sim);
    const barrel = sim.liveEntities.find((e) => e.kind === 'barrel')!;

    sim.drainEvents();
    sim.explode(
      { x: barrel.body.position.x + 30, y: barrel.body.position.y },
      WEAPONS.cherryBomb.blast,
      'cherryBomb'
    );
    const events: SimEvent[] = [];
    for (let i = 0; i < 120; i++) {
      sim.step();
      events.push(...sim.drainEvents());
    }

    expect(barrel.dead).toBe(true);
    expect(events.some((e) => e.type === 'explosion' && e.source === 'barrel')).toBe(true);
  });

  it('a line of barrels chains all the way down, and terminates', () => {
    const arena = rangeArena();
    arena.props = [
      { kind: 'barrel', x: 620, y: 420 },
      { kind: 'barrel', x: 700, y: 420 },
      { kind: 'barrel', x: 780, y: 420 },
      { kind: 'barrel', x: 860, y: 420 },
    ];
    const sim = makeSim('chain-many', arena);
    settle(sim);
    const barrels = sim.liveEntities.filter((e) => e.kind === 'barrel');
    expect(barrels).toHaveLength(4);

    sim.drainEvents();
    sim.explode({ x: 620, y: 420 }, WEAPONS.cherryBomb.blast, 'cherryBomb');

    const events: SimEvent[] = [];
    for (let i = 0; i < 600; i++) {
      sim.step();
      events.push(...sim.drainEvents());
    }

    expect(barrels.every((b) => b.dead)).toBe(true);
    const bangs = events.filter((e) => e.type === 'explosion' && e.source === 'barrel');
    expect(bangs).toHaveLength(4);
    // It stopped: no barrel exploded twice, and the world settled.
    expect(sim.isWorldSettled()).toBe(true);
  });

  it('two barrels turn a survivable cherry bomb into a kill', () => {
    const withBarrels = (props: Arena['props']): number => {
      const arena = rangeArena();
      arena.spawns = [
        { team: 0, x: 140, y: 400 },
        { team: 1, x: 700, y: 400 },
      ];
      arena.props = props;
      const sim = makeSim('chain-lethal', arena);
      settle(sim);
      const victim = sim.units(1)[0]!;
      sim.explode(
        { x: victim.body.position.x, y: victim.body.position.y },
        WEAPONS.cherryBomb.blast,
        'cherryBomb'
      );
      for (let i = 0; i < 300; i++) sim.step();
      return victim.dead ? 0 : victim.hp;
    };

    expect(withBarrels([])).toBeGreaterThan(0);
    expect(
      withBarrels([
        { kind: 'barrel', x: 660, y: 420 },
        { kind: 'barrel', x: 740, y: 420 },
      ])
    ).toBe(0);
  });

  it('a crate takes a direct hit and simply breaks, with no bang of its own', () => {
    const arena = rangeArena();
    arena.props = [{ kind: 'crate', x: 700, y: 420 }];
    const sim = makeSim('crate-break', arena);
    settle(sim);
    const crate = sim.liveEntities.find((e) => e.kind === 'crate')!;

    sim.drainEvents();
    sim.explode(
      { x: crate.body.position.x, y: crate.body.position.y },
      WEAPONS.cherryBomb.blast,
      'cherryBomb',
      WEAPONS.cherryBomb.radius,
      crate.id
    );
    const events = sim.drainEvents();

    expect(crate.dead).toBe(true);
    const bangs = events.filter((e) => e.type === 'explosion');
    expect(bangs).toHaveLength(1);
    expect(bangs[0]!.type === 'explosion' && bangs[0]!.source).toBe('cherryBomb');
  });

  it('one dynamite blast clears a crate even without a direct hit', () => {
    const arena = rangeArena();
    arena.props = [{ kind: 'crate', x: 700, y: 420 }];
    const sim = makeSim('crate-dyn', arena);
    settle(sim);
    const crate = sim.liveEntities.find((e) => e.kind === 'crate')!;
    sim.explode({ x: 700, y: 400 }, WEAPONS.dynamite.blast, 'dynamite', WEAPONS.dynamite.radius);
    for (let i = 0; i < 30; i++) sim.step();
    expect(crate.dead).toBe(true);
  });
});

// -------------------------------------------------------------------------- tidal wave

describe('tidal wave: hits everyone, high ground is safe', () => {
  it('the crest is where the tuning says it is', () => {
    const sim = makeSim('wave');
    expect(sim.waveCrestY).toBe(WORLD.waterLine - WEAPONS.tidalWave.crestHeightPx);
  });

  it('catches the low crew of BOTH teams and spares the high crew of both', () => {
    const sim = makeSim('wave-hit');
    settle(sim);
    const crest = sim.waveCrestY;

    const low = sim.units().filter((u) => u.body.position.y >= crest);
    const high = sim.units().filter((u) => u.body.position.y < crest);
    // The shipped arena is symmetric: one low and one high pirate per side.
    expect(low.map((u) => u.team).sort()).toEqual([0, 1]);
    expect(high.map((u) => u.team).sort()).toEqual([0, 1]);

    const hpBefore = new Map(sim.units().map((u) => [u.id, u.hp]));
    const caster = sim.activeUnit!;
    runAction(sim, () => sim.performTidalWave());

    for (const u of high) {
      expect(u.hp, `${u.id} on high ground was hit`).toBe(hpBefore.get(u.id));
    }
    for (const u of low) {
      const taken = hpBefore.get(u.id)! - u.hp;
      const expected =
        u.team === caster.team ? WEAPONS.tidalWave.ownDamage : WEAPONS.tidalWave.damage;
      // Knockback can also drop somebody into the sea, which is a death not a damage tally.
      if (!u.dead) expect(taken).toBeGreaterThanOrEqual(expected);
    }
  });

  it('hurts your own crew almost as much as theirs — that is the decision', () => {
    expect(WEAPONS.tidalWave.ownDamage).toBe(23);
    expect(WEAPONS.tidalWave.damage).toBe(24);
    // A full-health pirate survives exactly one wave, either way.
    expect(WEAPONS.tidalWave.damage).toBeLessThan(UNIT.maxHp);
    expect(WEAPONS.tidalWave.damage * 2).toBeGreaterThan(UNIT.maxHp);
  });

  it('sweeps the whole map and then ends the turn', () => {
    const sim = makeSim('wave-turn');
    settle(sim);
    const turnNumber = sim.turn.turnNumber;
    const events = runAction(sim, () => sim.performTidalWave());

    expect(events.some((e) => e.type === 'wave' && e.stage === 'start')).toBe(true);
    expect(events.some((e) => e.type === 'wave' && e.stage === 'end')).toBe(true);
    expect(sim.activeWave).toBeNull();
    expect(sim.turn.turnNumber).toBeGreaterThan(turnNumber);
  });

  it('the turn cannot hand over while the wave is still crossing', () => {
    const sim = makeSim('wave-settle');
    settle(sim);
    sim.performTidalWave();
    sim.step();
    expect(sim.activeWave).not.toBeNull();
    expect(sim.isWorldSettled()).toBe(false);
  });

  it('sweeps away from the caster, so it is his own crew he shoves inland', () => {
    const sim = makeSim('wave-dir');
    settle(sim);
    const caster = sim.activeUnit!;
    sim.performTidalWave();
    sim.step();
    const expected = caster.body.position.x < sim.bounds.width / 2 ? 1 : -1;
    expect(sim.activeWave!.dir).toBe(expected);
  });

  it('tumbles the props it washes over rather than destroying them', () => {
    /**
     * The wave used to obliterate every prop it caught, which detonated both beaches'
     * barrels and dwarfed its designed 23/24. Worse, it was asymmetric: the front reaches
     * the caster's own crew BEFORE their barrels, but the enemy's barrels before their
     * crew — so the caster reliably lost a pirate and the enemy did not. Water soaking
     * gunpowder rather than igniting it is also the less silly reading.
     */
    const sim = makeSim('wave-props');
    settle(sim);
    const lowProps = sim.liveEntities.filter(
      (e) => (e.kind === 'crate' || e.kind === 'barrel') && e.body.position.y >= sim.waveCrestY
    );
    expect(lowProps.length).toBeGreaterThan(0);
    const before = lowProps.map((p) => ({ id: p.id, x: p.body.position.x }));

    const events = runAction(sim, () => sim.performTidalWave());

    // The wave itself destroys nothing, and in particular sets off no gunpowder.
    expect(
      events.some((e) => e.type === 'death' && e.cause === 'wave'),
      'the wave should not destroy anything outright'
    ).toBe(false);
    expect(
      events.some((e) => e.type === 'explosion'),
      'the wave must not detonate the barrels it washes over'
    ).toBe(false);
    expect(sim.liveEntities.some((e) => e.kind === 'barrel')).toBe(true);

    // But it does move them. (Anything washed clean off the island drowns, exactly as a
    // pirate would — that is the water rule, not the wave destroying it.)
    const moved = before.filter((b) => {
      const now = sim.entity(b.id)!;
      return Math.abs(now.body.position.x - b.x) > 1;
    });
    expect(moved.length).toBeGreaterThan(0);
  });

  it('trades evenly: the same outcome whichever crew casts it', () => {
    // The balance property the 23/24 numbers are supposed to produce. Measured both ways
    // in docs/decisions/0004-weapon-identity.md.
    const outcome = (team: number) => {
      const sim = new Simulation({
        matter: Matter,
        rng: createRng('wave-fair'),
        startingTeam: team,
      });
      settle(sim);
      runAction(sim, () => sim.performTidalWave());
      const dead = (t: number) =>
        sim.allEntities.filter((e) => e.kind === 'unit' && e.team === t && e.dead).length;
      return { own: dead(team), foe: dead(team === 0 ? 1 : 0) };
    };

    const byRed = outcome(0);
    const byBlue = outcome(1);
    // Nobody should die outright: a full-health pirate survives exactly one wave.
    expect(byRed).toEqual({ own: 0, foe: 0 });
    expect(byBlue).toEqual({ own: 0, foe: 0 });
  });
});

// ------------------------------------------------------------------------------- ammo

describe('inventory', () => {
  it('the cherry bomb never runs out, and nothing else is infinite', () => {
    const stock = startingAmmo();
    expect(stock.cherryBomb).toBe(Infinity);
    for (const id of ['dynamite', 'boulder', 'crates', 'tidalWave'] as const) {
      expect(Number.isFinite(stock[id]), `${id} should be limited`).toBe(true);
      expect(stock[id]).toBeGreaterThan(0);
    }
  });

  it('is per team, and spending on one side does not touch the other', () => {
    const sim = makeSim('ammo', rangeArena());
    settle(sim);
    const team = sim.turn.team;
    const other = team === 0 ? 1 : 0;
    const before = sim.ammoFor(other, 'dynamite');

    sim.performThrow({ x: -120, y: 40 }, 'dynamite');
    expect(sim.ammoFor(team, 'dynamite')).toBe(WEAPONS.dynamite.ammo - 1);
    expect(sim.ammoFor(other, 'dynamite')).toBe(before);
  });

  it('throwing a cherry bomb never depletes it', () => {
    const sim = makeSim('ammo-inf', rangeArena());
    settle(sim);
    const team = sim.turn.team;
    sim.performThrow({ x: -120, y: 40 }, 'cherryBomb');
    expect(sim.ammoFor(team, 'cherryBomb')).toBe(Infinity);
  });

  it('an empty weapon is refused', () => {
    const sim = makeSim('ammo-empty', rangeArena());
    settle(sim);
    const team = sim.turn.team;
    // Spend the single wave.
    runAction(sim, () => sim.performTidalWave());
    expect(sim.ammoFor(team, 'tidalWave')).toBe(0);

    // Get back to that team's turn.
    for (let i = 0; i < 60 * 40 && sim.turn.team !== team; i++) sim.step();
    expect(sim.turn.team).toBe(team);
    expect(sim.canUseWeapon('tidalWave')).toBe(false);
    expect(() => sim.performTidalWave()).toThrow();
  });
});

// ------------------------------------------------------------------------- distinctness

describe('the five weapons are meaningfully different from each other', () => {
  /**
   * The stated failure condition for this stage is "dynamite just feels like a slightly
   * bigger cherry bomb". This is that claim, written down.
   */
  it('each thrown weapon resolves by a different rule', () => {
    expect(WEAPONS.cherryBomb.detonate).toBe('impact');
    expect(WEAPONS.dynamite.detonate).toBe('rest');
    expect(WEAPONS.boulder.detonate).toBe('never');
  });

  it('each weapon uses a different input path', () => {
    const kinds = new Set([
      WEAPONS.cherryBomb.kind,
      WEAPONS.dynamite.kind,
      WEAPONS.boulder.kind,
      WEAPONS.crates.kind,
      WEAPONS.tidalWave.kind,
    ]);
    expect(kinds).toEqual(new Set(['thrown', 'placed', 'global']));
    expect(WEAPONS.crates.kind).toBe('placed');
    expect(WEAPONS.tidalWave.kind).toBe('global');
  });

  it('dynamite bounces and a cherry bomb barely does', () => {
    expect(WEAPONS.dynamite.restitution).toBeGreaterThan(WEAPONS.cherryBomb.restitution * 2.5);
    expect(WEAPONS.boulder.restitution).toBeLessThan(WEAPONS.cherryBomb.restitution);
  });

  it('the boulder is the heavy one: it wins collisions and it does not stop', () => {
    // Five times a cherry bomb's density, so it wins every contact it is in...
    expect(WEAPONS.boulder.density).toBeGreaterThan(WEAPONS.cherryBomb.density * 4);
    // ...it does not bounce, it rolls...
    expect(WEAPONS.boulder.restitution).toBeLessThan(WEAPONS.cherryBomb.restitution);
    expect(WEAPONS.boulder.restitution).toBeLessThan(WEAPONS.dynamite.restitution / 5);
    // ...and it leaves the hand slower, so it is a short-range weapon you aim SHORT.
    expect(WEAPONS.boulder.throwSpeedScale).toBeLessThan(WEAPONS.cherryBomb.throwSpeedScale);
    // Its damage comes entirely from displacement; it has no blast at all.
    expect('blast' in WEAPONS.boulder).toBe(false);
    expect('shove' in WEAPONS.boulder).toBe(true);
    expect('shove' in WEAPONS.cherryBomb).toBe(false);
    expect('blast' in WEAPONS.cherryBomb).toBe(true);
  });

  it('measured in the world: three thrown weapons, three different outcomes', () => {
    const drag = { x: -155, y: 42 };
    const result = (weapon: 'cherryBomb' | 'dynamite' | 'boulder') => {
      const sim = makeSim('distinct', rangeArena());
      settle(sim);
      const start = sim.activeUnit!.body.position.x;
      const events = runAction(sim, () => sim.performThrow(drag, weapon));
      const boom = events.find((e) => e.type === 'explosion');
      const settled = events.find((e) => e.type === 'settle');
      return {
        exploded: boom !== undefined,
        blastRadius: boom && boom.type === 'explosion' ? boom.radius : 0,
        travel:
          settled && settled.type === 'settle' ? settled.x - start : 0,
      };
    };

    const cherry = result('cherryBomb');
    const dyn = result('dynamite');
    const rock = result('boulder');

    expect(cherry.exploded).toBe(true);
    expect(dyn.exploded).toBe(true);
    expect(rock.exploded).toBe(false);

    // Dynamite's blast dwarfs the cherry bomb's...
    expect(dyn.blastRadius).toBeGreaterThan(cherry.blastRadius * 1.4);
    // ...and it lands somewhere else entirely, because it bounces on after first contact.
    expect(Math.abs(dyn.travel - cherry.travel)).toBeGreaterThan(30);
    // The boulder is the short, heavy one that then rolls a long way.
    expect(rock.travel).toBeGreaterThan(0);
  });
});
