import { describe, it, expect } from 'vitest';
// @ts-expect-error - the Stage 0 harness is deliberately plain JS (it loads Phaser's
// vendored CommonJS Matter by filesystem path, which TS module resolution cannot model).
import { runAll } from '../tools/stage0/harness.mjs';

/**
 * The Stage 0 gate, kept live as a regression test. If a Phaser upgrade changes the
 * vendored Matter solver in a way that breaks stacking, sleeping, determinism or the
 * tunnelling margins, this fails immediately rather than at play-test time.
 *
 * See docs/decisions/0001-physics-engine.md for the recorded numbers and reasoning.
 */
describe('Stage 0 physics gate (Phaser 4 vendored Matter)', () => {
  const r = runAll();

  it('rests without drifting (shipping config)', () => {
    expect(r.restingDrift.driftPx).toBeLessThan(1);
    expect(r.restingDrift.allAsleep).toBe(true);
  });

  it('rests without drifting even with sleeping disabled', () => {
    expect(r.restingDriftAwake.driftPx).toBeLessThan(1);
    expect(r.restingDriftAwake.allAsleep).toBe(false);
  });

  it('does not jitter at rest', () => {
    expect(r.restingDriftAwake.worstFrameDeltaPx).toBeLessThan(0.05);
  });

  it('reports isSleeping reliably enough to drive turn handover', () => {
    expect(r.sleepHandover.sleptBeforePoke).toBe(true);
    expect(r.sleepHandover.reported).toBe(true);
  });

  it('responds to an explosion impulse and re-settles within 3s', () => {
    expect(r.explosion.anyMoved).toBe(true);
    expect(r.explosion.stillOnGround).toBe(true);
    expect(r.explosion.resettleSeconds).toBeLessThanOrEqual(3);
  });

  it('does not tunnel a rotation-locked body through a thin platform at max launch speed', () => {
    expect(r.tunnelling.tunnels).toBe(0);
  });

  it('keeps tunnelling headroom above the shipping speed clamp', () => {
    const at24 = r.tunnelThreshold.results.filter((x: { thickness: number }) => x.thickness === 24);
    expect(at24.length).toBeGreaterThan(0);
    for (const row of at24) expect(row.safeImpactSpeed).toBeGreaterThanOrEqual(18);
  });

  it('never tunnels once the shipping mitigations are applied', () => {
    expect(r.mitigatedTunnelling.tunnels).toBe(0);
  });

  it('lands where the ballistic predictor says it will', () => {
    expect(r.landing.worstErrorPx).toBeLessThan(8);
  });

  it('is bit-for-bit deterministic across runs', () => {
    expect(r.determinism.identical).toBe(true);
  });
});
