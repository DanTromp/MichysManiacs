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
    forceSettleCalls: 0,
  };
  const host: TurnHost = {
    livingUnits: (team) => state.units.get(team) ?? [],
    isWorldSettled: () => state.settled,
    forceSettle: () => {
      state.forceSettleCalls++;
      state.settled = true;
    },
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

  it('forces the world to rest before deciding anything on the timeout path', () => {
    const { host, state } = makeHost();
    state.settled = false;
    const tc = new TurnController(host, cfg);
    tc.beginAction();
    for (let i = 0; i <= TURN.maxResolveFrames + 2; i++) tc.tick(1000 / 60);
    expect(state.forceSettleCalls).toBeGreaterThan(0);
  });

  it('does not call forceSettle when the world settles normally', () => {
    const { host, state } = makeHost();
    state.settled = false;
    const tc = new TurnController(host, cfg);
    tc.beginAction();
    tc.tick(1000 / 60);
    state.settled = true;
    tickUntilPhaseChanges(tc);
    expect(state.forceSettleCalls).toBe(0);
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

  it('does not crown a winner while a body is still in the air', () => {
    // The timeout path used to check for a winner with bodies still falling: if A's last
    // pirate is dead and B's last pirate is mid-fall into the water, B was declared the
    // winner before drowning — the exact case the draw rule exists to handle.
    const { host, state } = makeHost();
    const tc = new TurnController(host, cfg);

    // Team 0 is wiped; team 1's last unit is still airborne (world not settled), and
    // forceSettle drowns it.
    state.units.set(0, []);
    state.units.set(1, [3]);
    state.settled = false;
    const settleDrownsLastUnit = () => {
      state.forceSettleCalls++;
      state.units.set(1, []);
      state.settled = true;
    };
    const tc2 = new TurnController(
      { ...host, forceSettle: settleDrownsLastUnit },
      cfg
    );
    tc2.beginAction();
    for (let i = 0; i <= TURN.maxResolveFrames + 2; i++) tc2.tick(1000 / 60);

    expect(tc2.phase).toBe('gameOver');
    expect(tc2.isDraw).toBe(true);
    expect(tc2.winner).toBe(null);
    void tc;
  });

  it('does not decide a winner mid-flight while waiting for input either', () => {
    const { host, state } = makeHost();
    state.units.set(0, []);
    state.units.set(1, [3, 4]);
    state.settled = false; // something still moving
    const tc = new TurnController(host, cfg);

    // Team 0 is wiped and the active unit is gone, so this routes into handover — but no
    // winner may be declared until the world is at rest.
    for (let i = 0; i < 120; i++) tc.tick(1000 / 60);
    expect(tc.phase).not.toBe('gameOver');

    state.settled = true;
    tickUntilPhaseChanges(tc);
    expect(tc.phase).toBe('gameOver');
    expect(tc.winner).toBe(1);
  });

  it('still ends the match if the world never settles at handover', () => {
    const { host, state } = makeHost();
    state.units.set(0, []);
    state.settled = false;
    const tc = new TurnController(host, cfg);
    for (let i = 0; i < TURN.maxResolveFrames + 200; i++) tc.tick(1000 / 60);
    expect(state.forceSettleCalls).toBeGreaterThan(0);
    expect(tc.phase).toBe('gameOver');
  });
});
