import { describe, it, expect } from 'vitest';
import { createRng, hashSeed } from '../src/core/rng';

describe('seeded rng', () => {
  it('produces the same sequence for the same seed', () => {
    const a = createRng('michy');
    const b = createRng('michy');
    const seqA = Array.from({ length: 50 }, () => a.next());
    const seqB = Array.from({ length: 50 }, () => b.next());
    expect(seqA).toEqual(seqB);
  });

  it('produces different sequences for different seeds', () => {
    const a = Array.from({ length: 20 }, createRng('one').next);
    const b = Array.from({ length: 20 }, createRng('two').next);
    expect(a).not.toEqual(b);
  });

  it('stays in [0,1)', () => {
    const r = createRng(12345);
    for (let i = 0; i < 5000; i++) {
      const v = r.next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('int() is inclusive at both ends and never escapes the range', () => {
    const r = createRng('ints');
    const seen = new Set<number>();
    for (let i = 0; i < 3000; i++) {
      const v = r.int(3, 7);
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(3);
      expect(v).toBeLessThanOrEqual(7);
      seen.add(v);
    }
    expect([...seen].sort()).toEqual([3, 4, 5, 6, 7]);
  });

  it('shuffle is a permutation and does not mutate the input', () => {
    const src = [1, 2, 3, 4, 5, 6, 7, 8];
    const r = createRng('shuffle');
    const out = r.shuffle(src);
    expect(src).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(out.slice().sort((x, y) => x - y)).toEqual(src);
  });

  it('forks give independent but reproducible streams', () => {
    const parentA = createRng('seed');
    const parentB = createRng('seed');
    const a = parentA.fork('ai').next();
    const b = parentB.fork('ai').next();
    const c = parentB.fork('vfx').next();
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it('hashSeed passes numbers through and hashes strings stably', () => {
    expect(hashSeed(42)).toBe(42);
    expect(hashSeed('abc')).toBe(hashSeed('abc'));
    expect(hashSeed('abc')).not.toBe(hashSeed('abd'));
  });
});
