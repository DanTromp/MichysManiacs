import { describe, it, expect } from 'vitest';
import { blastDamage, blastKnockback, blastT, applyDamage, wavePush } from '../src/game/combat';
import { WEAPONS, UNIT } from '../src/config/tuning';

const spec = WEAPONS.cherryBomb.blast;

describe('blast falloff', () => {
  it('deals full damage at ground zero', () => {
    const d = blastDamage({ x: 100, y: 100 }, { x: 100, y: 100 }, spec);
    expect(d).toBeGreaterThan(spec.maxDamage * 0.98);
    expect(d).toBeLessThanOrEqual(spec.maxDamage);
  });

  it('matches the original: three direct cherry bombs kill a 28 HP unit', () => {
    const direct = blastDamage({ x: 0, y: 0 }, { x: 0, y: 0 }, spec);
    expect(direct * 2).toBeLessThan(UNIT.maxHp);
    expect(direct * 3).toBeGreaterThanOrEqual(UNIT.maxHp);
  });

  it('deals zero damage outside the radius', () => {
    const d = blastDamage({ x: 0, y: 0 }, { x: spec.radius + 1, y: 0 }, spec);
    expect(d).toBe(0);
  });

  it('falls off monotonically with distance', () => {
    let prev = Infinity;
    for (let dist = 0; dist <= spec.radius; dist += 4) {
      const d = blastDamage({ x: 0, y: 0 }, { x: dist, y: 0 }, spec);
      expect(d).toBeLessThanOrEqual(prev + 1e-9);
      prev = d;
    }
  });

  it('rewards direct hits: splash at half radius is well under half damage', () => {
    const half = blastDamage({ x: 0, y: 0 }, { x: spec.radius / 2, y: 0 }, spec);
    expect(half).toBeLessThan(spec.maxDamage * 0.5);
    expect(half).toBeGreaterThan(0);
  });

  it('normalised distance is clamped to 0..1', () => {
    expect(blastT({ x: 0, y: 0 }, { x: 0, y: 0 }, 100)).toBe(0);
    expect(blastT({ x: 0, y: 0 }, { x: 50, y: 0 }, 100)).toBeCloseTo(0.5, 10);
    expect(blastT({ x: 0, y: 0 }, { x: 1000, y: 0 }, 100)).toBe(1);
  });
});

describe('blast knockback', () => {
  it('pushes away from the blast', () => {
    const kb = blastKnockback({ x: 0, y: 0 }, { x: 30, y: 0 }, spec);
    expect(kb.x).toBeGreaterThan(0);
    const left = blastKnockback({ x: 0, y: 0 }, { x: -30, y: 0 }, spec);
    expect(left.x).toBeLessThan(0);
  });

  it('has an upward bias so blasts pop things off the ground', () => {
    const kb = blastKnockback({ x: 0, y: 0 }, { x: 30, y: 0 }, spec);
    expect(kb.y).toBeLessThan(0);
  });

  it('is zero outside the radius', () => {
    const kb = blastKnockback({ x: 0, y: 0 }, { x: spec.radius + 5, y: 0 }, spec);
    expect(kb).toEqual({ x: 0, y: 0 });
  });

  it('never exceeds the physics speed clamp by an absurd margin', () => {
    const kb = blastKnockback({ x: 0, y: 0 }, { x: 0.1, y: 0 }, spec);
    expect(Math.hypot(kb.x, kb.y)).toBeLessThan(spec.knockbackPeak * 1.5);
  });
});

describe('damage application', () => {
  it('never goes below zero', () => {
    expect(applyDamage(5, 100).hp).toBe(0);
  });

  it('reports only the HP actually removed', () => {
    expect(applyDamage(5, 100).applied).toBe(5);
  });

  it('reports death exactly once at the transition', () => {
    expect(applyDamage(5, 5).died).toBe(true);
    expect(applyDamage(0, 5).died).toBe(false);
  });

  it('ignores negative damage', () => {
    expect(applyDamage(10, -5).hp).toBe(10);
  });
});

describe('wave push direction', () => {
  const spec = { pushX: 6.5, pushY: -3.2 };

  it('"sweep" pushes along the front, wherever the victim is standing', () => {
    expect(wavePush(100, 1, 1440, spec, 'sweep').x).toBeGreaterThan(0);
    expect(wavePush(1300, 1, 1440, spec, 'sweep').x).toBeGreaterThan(0);
    expect(wavePush(100, -1, 1440, spec, 'sweep').x).toBeLessThan(0);
    expect(wavePush(1300, -1, 1440, spec, 'sweep').x).toBeLessThan(0);
  });

  it('"outward" pushes away from the middle, whichever way the front is going', () => {
    expect(wavePush(100, 1, 1440, spec, 'outward').x).toBeLessThan(0);
    expect(wavePush(1300, 1, 1440, spec, 'outward').x).toBeGreaterThan(0);
    expect(wavePush(100, -1, 1440, spec, 'outward').x).toBeLessThan(0);
    expect(wavePush(1300, -1, 1440, spec, 'outward').x).toBeGreaterThan(0);
  });

  it('always lifts, never presses down', () => {
    for (const mode of ['sweep', 'outward'] as const) {
      for (const x of [0, 400, 720, 1000, 1440]) {
        expect(wavePush(x, 1, 1440, spec, mode).y).toBeLessThan(0);
      }
    }
  });

  it('the shipped mode is the one that was measured to trade evenly', () => {
    // Changing this without re-running `npm run feel` is how the wave became a
    // self-punishing trap the first time.
    expect(WEAPONS.tidalWave.pushMode).toBe('sweep');
  });
});
