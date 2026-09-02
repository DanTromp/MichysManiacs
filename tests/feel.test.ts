import { describe, it, expect } from 'vitest';
import { Matter } from './helpers/matter';
import { Simulation } from '../src/game/simulation';
import { createRng } from '../src/core/rng';
import { predictTrajectory, solveSling } from '../src/core/ballistics';
import { SLING, UNIT, TURN } from '../src/config/tuning';

/**
 * "Feel" is the top priority for this project, so it is pinned down with numbers rather
 * than left to memory. These tests describe what the slingshot should do; if a tuning
 * change makes movement mushy, unresponsive or uncontrollable, one of them fails.
 *
 * The reference numbers come from tools/feel.mjs (`npm run feel`).
 */

const slingOpts = {
  deadZonePx: SLING.deadZonePx,
  maxDragPx: SLING.maxDragPx,
  powerCurve: SLING.powerCurve,
  invertDrag: SLING.invertDrag,
};

/** Predicted flat-ground range for a drag of the given length at 45 degrees. */
function rangeFor(dragLen: number): { range: number; hangFrames: number } {
  // Drag down-left so the launch is up-right at 45 degrees.
  const drag = { x: -dragLen * Math.SQRT1_2, y: dragLen * Math.SQRT1_2 };
  const s = solveSling(drag, SLING.move, slingOpts);
  const groundTop = 500;
  const t = predictTrajectory({ x: 100, y: groundTop - UNIT.height / 2 }, s.velocity, {
    frictionAir: UNIT.frictionAir,
    frames: 60 * 12,
    halfExtents: { x: UNIT.width / 2, y: UNIT.height / 2 },
    terrain: [{ x: 0, y: groundTop, width: 6000, height: 80 }],
  });
  return { range: (t.impact?.x ?? 100) - 100, hangFrames: t.impactFrame };
}

describe('slingshot feel', () => {
  it('a flick moves you a short, precise distance', () => {
    const { range } = rangeFor(30);
    expect(range).toBeGreaterThan(25);
    expect(range).toBeLessThan(110);
  });

  it('a full pull is a committing leap, not a teleport', () => {
    const { range } = rangeFor(SLING.maxDragPx);
    expect(range).toBeGreaterThan(400);
    expect(range).toBeLessThan(700);
  });

  it('range grows smoothly and monotonically with drag length', () => {
    let prev = -1;
    for (let d = SLING.deadZonePx + 2; d <= SLING.maxDragPx; d += 8) {
      const { range } = rangeFor(d);
      expect(range).toBeGreaterThanOrEqual(prev - 0.5);
      prev = range;
    }
  });

  it('gives roughly half the range for half the drag — no dead middle, no cliff', () => {
    const full = rangeFor(SLING.maxDragPx).range;
    const half = rangeFor(SLING.deadZonePx + (SLING.maxDragPx - SLING.deadZonePx) / 2).range;
    const ratio = half / full;
    expect(ratio).toBeGreaterThan(0.25);
    expect(ratio).toBeLessThan(0.55);
  });

  it('never hangs in the air long enough to feel sluggish', () => {
    for (const d of [30, 80, 130, SLING.maxDragPx]) {
      const { hangFrames } = rangeFor(d);
      expect(hangFrames / 60).toBeLessThan(1.6);
    }
    // ...but the biggest throw must still have a readable arc.
    expect(rangeFor(SLING.maxDragPx).hangFrames / 60).toBeGreaterThan(0.6);
  });

  it('reaching the middle of the map takes a real commitment', () => {
    const sim = new Simulation({ matter: Matter, rng: createRng('reach') });
    for (let i = 0; i < 120; i++) sim.step();
    const unit = sim.activeUnit!;
    const wreckLeftEdge = 600;
    const gap = wreckLeftEdge - unit.body.position.x;
    const full = rangeFor(SLING.maxDragPx).range;
    // A full-power leap should just about get you there — not trivially, not never.
    expect(full).toBeGreaterThan(gap * 0.9);
    expect(full).toBeLessThan(gap * 1.6);
  });
});

describe('turn responsiveness', () => {
  /** Frames between committing an action and getting control back. */
  function framesToControl(action: (s: Simulation) => void, target: string[]): number {
    const sim = new Simulation({ matter: Matter, rng: createRng('pace') });
    for (let i = 0; i < 180; i++) sim.step();
    action(sim);
    let n = 0;
    while (!target.includes(sim.turn.phase) && n < 60 * 20) {
      sim.step();
      n++;
    }
    return n;
  }

  it('hands control back quickly after a short hop', () => {
    const frames = framesToControl((s) => s.performMove({ x: -40, y: 16 }), ['awaitAction']);
    expect(frames / 60).toBeLessThan(2.5);
  });

  it('hands control back within a couple of seconds after a full-power leap', () => {
    const frames = framesToControl((s) => s.performMove({ x: -160, y: 60 }), ['awaitAction']);
    expect(frames / 60).toBeLessThan(4);
  });

  it('completes a whole turn in a reasonable time', () => {
    const sim = new Simulation({ matter: Matter, rng: createRng('cycle') });
    for (let i = 0; i < 180; i++) sim.step();
    sim.performMove({ x: -90, y: 35 });
    let n = 0;
    while (sim.turn.phase !== 'awaitAction' && n < 60 * 20) {
      sim.step();
      n++;
    }
    sim.performThrow({ x: -120, y: 40 });
    while (sim.turn.turnNumber === 1 && n < 60 * 30) {
      sim.step();
      n++;
    }
    expect(sim.turn.turnNumber).toBe(2);
    expect(n / 60).toBeLessThan(10);
  });

  it('the settle rule is faster than waiting for Matter to fall asleep', () => {
    // Matter needs sleepThreshold (60) still frames; our backstop needs settleFrames.
    expect(TURN.settleFrames).toBeLessThan(60);
  });
});
