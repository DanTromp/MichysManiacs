import { describe, it, expect } from 'vitest';
import { TurnController, type TurnHost } from '../src/game/turn';
import { TURN } from '../src/config/tuning';

/** A host we can drive by hand, so turn rules are tested with no physics involved. */
function makeHost(overrides: Partial<TurnHost> = {}) {
  const state = {
    units: new Map<number, number[]>([
      [0, [1, 2]],
      [1, [3, 4]],
    ]),
    settled: true,
  };
  const host: TurnHost = {
    livingUnits: (team) => state.units.get(team) ?? [],
    isWorldSettled: () => state.settled,
    teamsAlive: () => [...state.units.entries()].filter(([, u]) => u.length > 0).map(([t]) => t),
    ...overrides,
  };
  return { host, state };
}

const cfg = {
  minResolveFrames: TURN.minResolveFrames,
  maxResolveFrames: TURN.maxResolveFrames,
  handoverDelayMs: TURN.handoverDelayMs,
};

/** Run the machine until it leaves the given phase, or the budget runs out. */
function tickUntilPhaseChanges(tc: TurnController, budget = 2000): number {
  const start = tc.phase;
  let n = 0;
  while (tc.phase === start && n < budget) {
    tc.tick(1000 / 60);
    n++;
  }
  return n;
}

describe('turn structure: move -> act -> end', () => {
  it('starts on team 0 with a unit selected, allowed to move or fire', () => {
    const { host } = makeHost();
    const tc = new TurnController(host, cfg);
    expect(tc.phase).toBe('awaitMove');
    expect(tc.team).toBe(0);
    expect(tc.activeUnitId).toBe(1);
    expect(tc.canMove()).toBe(true);
    expect(tc.canFire()).toBe(true);
  });

  it('forbids a second move in the same turn', () => {
    const { host, state } = makeHost();
    state.settled = false;
    const tc = new TurnController(host, cfg);
    tc.beginMove();
    expect(tc.canMove()).toBe(false);
    expect(() => tc.beginMove()).toThrow(/one throw/i);
  });

  it('allows firing after moving, and forbids moving after firing', () => {
    const { host, state } = makeHost();
    state.settled = false;
    const tc = new TurnController(host, cfg);

    tc.beginMove();
    state.settled = true;
    tickUntilPhaseChanges(tc);
    expect(tc.phase).toBe('awaitAction');

    expect(tc.canMove()).toBe(false);
    expect(tc.canFire()).toBe(true);

    tc.beginAction();
    expect(tc.canMove()).toBe(false);
    expect(tc.canFire()).toBe(false);
  });

  it('THE rule: moving after firing is impossible in every reachable order', () => {
    // Fire first, without moving at all.
    const { host, state } = makeHost();
    state.settled = false;
    const tc = new TurnController(host, cfg);

    expect(tc.canMove()).toBe(true);
    tc.beginAction();
    expect(tc.canMove()).toBe(false);
    expect(() => tc.beginMove()).toThrow(/never move after firing|one throw/i);

    // ...and it stays impossible while the shot resolves.
    for (let i = 0; i < 30; i++) {
      tc.tick(1000 / 60);
      expect(tc.canMove()).toBe(false);
    }
  });

  it('forbids a second weapon action', () => {
    const { host, state } = makeHost();
    state.settled = false;
    const tc = new TurnController(host, cfg);
    tc.beginAction();
    expect(() => tc.beginAction()).toThrow(/one weapon action/i);
  });

  it('ends the turn after firing, not after moving', () => {
    const { host, state } = makeHost();
    state.settled = false;
    const tc = new TurnController(host, cfg);

    tc.beginMove();
    state.settled = true;
    tickUntilPhaseChanges(tc);
    expect(tc.phase).toBe('awaitAction');
    expect(tc.team).toBe(0);

    state.settled = false;
    tc.beginAction();
    state.settled = true;
    tickUntilPhaseChanges(tc); // resolvingAction -> handover
    expect(tc.phase).toBe('handover');
    tickUntilPhaseChanges(tc); // handover -> awaitMove, other team
    expect(tc.phase).toBe('awaitMove');
    expect(tc.team).toBe(1);
    expect(tc.canMove()).toBe(true);
    expect(tc.canFire()).toBe(true);
  });

  it('lets a player forfeit the turn without acting', () => {
    const { host } = makeHost();
    const tc = new TurnController(host, cfg);
    tc.endTurnEarly();
    expect(tc.phase).toBe('handover');
    tickUntilPhaseChanges(tc);
    expect(tc.team).toBe(1);
  });

  it('waits for the world to settle before handing over', () => {
    const { host, state } = makeHost();
    state.settled = false;
    const tc = new TurnController(host, cfg);
    tc.beginAction();
    for (let i = 0; i < 300; i++) tc.tick(1000 / 60);
    expect(tc.phase).toBe('resolvingAction');
    state.settled = true;
    tickUntilPhaseChanges(tc);
    expect(tc.phase).toBe('handover');
  });

  it('breaks out of a never-settling world (the anchor bug guard)', () => {
    const { host, state } = makeHost();
    state.settled = false;
    const tc = new TurnController(host, cfg);
    tc.beginAction();
    for (let i = 0; i <= TURN.maxResolveFrames + 2; i++) tc.tick(1000 / 60);
    expect(tc.phase).not.toBe('resolvingAction');
  });

  it('rotates through each unit on a team before repeating', () => {
    const { host, state } = makeHost();
    const tc = new TurnController(host, cfg);
    const seen: number[] = [];
    for (let turn = 0; turn < 4; turn++) {
      seen.push(tc.activeUnitId!);
      state.settled = false;
      tc.beginAction();
      state.settled = true;
      tickUntilPhaseChanges(tc);
      tickUntilPhaseChanges(tc);
    }
    // team0 unit1, team1 unit3, team0 unit2, team1 unit4
    expect(seen).toEqual([1, 3, 2, 4]);
  });

  it('lets the player switch unit before acting, but not after', () => {
    const { host, state } = makeHost();
    const tc = new TurnController(host, cfg);
    expect(tc.selectUnit(2)).toBe(true);
    expect(tc.activeUnitId).toBe(2);
    expect(tc.selectUnit(3)).toBe(false); // wrong team

    state.settled = false;
    tc.beginMove();
    expect(tc.selectUnit(1)).toBe(false);
  });
});

describe('win conditions', () => {
  it('declares the surviving team the winner', () => {
    const { host, state } = makeHost();
    const tc = new TurnController(host, cfg);
    state.settled = false;
    tc.beginAction();
    state.units.set(1, []);
    state.settled = true;
    tickUntilPhaseChanges(tc);
    expect(tc.phase).toBe('gameOver');
    expect(tc.winner).toBe(0);
    expect(tc.isDraw).toBe(false);
  });

  it('calls mutual destruction a draw, not a loss (fixes the original bug)', () => {
    const { host, state } = makeHost();
    const tc = new TurnController(host, cfg);
    state.settled = false;
    tc.beginAction();
    state.units.set(0, []);
    state.units.set(1, []);
    state.settled = true;
    tickUntilPhaseChanges(tc);
    expect(tc.phase).toBe('gameOver');
    expect(tc.isDraw).toBe(true);
    expect(tc.winner).toBe(null);
  });

  it('hands over if the active unit drowns while waiting', () => {
    const { host, state } = makeHost();
    const tc = new TurnController(host, cfg);
    expect(tc.activeUnitId).toBe(1);
    state.units.set(0, [2]);
    tc.tick(1000 / 60);
    expect(tc.phase).toBe('handover');
  });
});
