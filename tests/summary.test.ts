import { describe, expect, it } from 'vitest';
import { MatchSummaryTracker } from '../src/game/summary';
import type { SimEvent } from '../src/game/simulation';
import { Simulation } from '../src/game/simulation';
import { createRng } from '../src/core/rng';
import { Matter } from './helpers/matter';

const damage = (
  amount: number,
  team: number,
  sourceTeam: number | null,
  cause: 'blast' | 'wave' | 'smashed' = 'blast',
  actionId = 1
): SimEvent => ({
  type: 'damage',
  entityId: 10 + team,
  kind: 'unit',
  amount,
  x: 0,
  y: 0,
  team,
  sourceTeam,
  actionId,
  cause,
});

const death = (team: number, cause: 'blast' | 'water' | 'smashed' | 'wave'): SimEvent => ({
  type: 'death',
  entityId: 20 + team,
  kind: 'unit',
  team,
  x: 0,
  y: 0,
  cause,
});

const gameOver = (winner: number | null, draw: boolean, turnNumber: number): SimEvent => ({
  type: 'gameOver',
  winner,
  draw,
  turnNumber,
});

function track(...events: SimEvent[]) {
  const tracker = new MatchSummaryTracker();
  tracker.consume(events);
  return tracker.snapshot();
}

describe('authoritative match summary', () => {
  it('summarises a standard win', () => {
    const summary = track(damage(28, 1, 0), death(1, 'blast'), gameOver(0, false, 7));
    expect(summary).toMatchObject({
      turnsPlayed: 7,
      winner: 0,
      draw: false,
      piratesDrowned: 0,
      biggestHit: { amount: 28, targetTeam: 1, sourceTeam: 0 },
    });
  });

  it('summarises a tidal-wave wipe and friendly fire', () => {
    const summary = track(
      damage(23, 1, 0, 'wave'),
      damage(22, 0, 0, 'wave'),
      death(1, 'wave'),
      gameOver(0, false, 4)
    );
    expect(summary.friendlyFireIncidents).toBe(1);
    expect(summary.biggestHit?.cause).toBe('wave');
    expect(summary.moment.kind).toBe('friendlyFire');
  });

  it('counts all delayed barrels belonging to one action as a chain', () => {
    const barrel = (actionId: number): SimEvent => ({
      type: 'explosion',
      x: 0,
      y: 0,
      radius: 80,
      source: 'barrel',
      sourceTeam: 0,
      actionId,
    });
    const summary = track(barrel(3), barrel(3), barrel(4), barrel(3), gameOver(0, false, 2));
    expect(summary.longestBarrelChain).toBe(3);
    expect(summary.moment.kind).toBe('barrelChain');
  });

  it('handles a self-forfeit with no fabricated damage', () => {
    const summary = track(gameOver(1, false, 1));
    expect(summary.biggestHit).toBeNull();
    expect(summary.friendlyFireIncidents).toBe(0);
  });

  it('includes arena identity in the match summary', () => {
    const tracker = new MatchSummaryTracker('crows-perch', "Crow's Perch");
    tracker.consume([gameOver(0, false, 4)]);

    expect(tracker.snapshot()).toMatchObject({
      arenaId: 'crows-perch',
      arenaName: "Crow's Perch",
    });
  });

  it('recognises mutual destruction', () => {
    const summary = track(death(0, 'blast'), death(1, 'blast'), gameOver(null, true, 6));
    expect(summary).toMatchObject({ draw: true, mutualDestruction: true, winner: null });
  });

  it('handles a zero-damage draw deterministically', () => {
    const summary = track(gameOver(null, true, 9));
    expect(summary.biggestHit).toBeNull();
    expect(summary.moment).toEqual({ kind: 'draw', label: 'Not a scratch landed' });
  });

  it('attributes a boulder shove win', () => {
    const summary = track(damage(17, 1, 0, 'smashed'), death(1, 'smashed'), gameOver(0, false, 5));
    expect(summary.biggestHit).toMatchObject({ amount: 17, cause: 'smashed', sourceTeam: 0 });
  });

  it('combines a chain reaction with drownings without losing team context', () => {
    const barrel: SimEvent = {
      type: 'explosion',
      x: 0,
      y: 0,
      radius: 80,
      source: 'barrel',
      sourceTeam: 1,
      actionId: 8,
    };
    const summary = track(barrel, death(0, 'water'), death(1, 'water'), gameOver(null, true, 8));
    expect(summary.drownedByTeam).toEqual([1, 1]);
    expect(summary.piratesDrowned).toBe(2);
    expect(summary.mutualDestruction).toBe(true);
    expect(summary.moment.kind).toBe('barrelChain');
  });

  it('keeps the first equal biggest hit as the deterministic tie-break', () => {
    const summary = track(damage(20, 1, 0, 'blast'), damage(20, 0, 1, 'wave'), gameOver(0, false, 3));
    expect(summary.biggestHit).toMatchObject({ cause: 'blast', targetTeam: 1 });
  });

  it('receives source-team and action attribution from the real wave producer', () => {
    const sim = new Simulation({ matter: Matter, rng: createRng('summary-producer') });
    for (let i = 0; i < 240 && !sim.isWorldSettled(); i++) sim.step();
    sim.drainEvents();
    sim.performTidalWave();
    for (let i = 0; i < 240 && sim.activeWave; i++) sim.step();
    const waveDamage = sim
      .drainEvents()
      .filter(
        (event): event is Extract<SimEvent, { type: 'damage' }> =>
          event.type === 'damage' && event.cause === 'wave'
      );

    expect(waveDamage.length).toBeGreaterThanOrEqual(2);
    expect(waveDamage.every((event) => event.sourceTeam === 0)).toBe(true);
    expect(waveDamage.every((event) => event.actionId > 0)).toBe(true);
  });
});
