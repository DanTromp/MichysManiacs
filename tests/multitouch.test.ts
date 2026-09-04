/**
 * MULTI-TOUCH REJECTION AND POINTER OWNERSHIP — DF-05.
 *
 * The rule: the first pointer to start a gesture owns it until it lets go, and a second
 * finger is ignored — it cannot start a competing gesture, cannot drag the aim line, and
 * cannot release the owner's drag.
 *
 * WHY IGNORED AND NOT CANCELLED. A thumb resting on the screen is the commonest thing a
 * hand does while holding a phone in landscape. Cancelling on a second touch would throw
 * away the shot the player is aiming every time they adjust their grip, which is a worse
 * bug than the one being fixed.
 *
 * WHAT THIS PROVES AND WHAT IT DOES NOT. These are headless: no Phaser, no canvas, no
 * touch event. They prove the rule is implemented in `PlayerIntents` and that each of the
 * ways it could leak is closed. They do NOT prove a second finger is delivered by a real
 * browser, or that Phaser routes it to a distinct pointer — that requires two simultaneous
 * CDP touch points and lives in `tools/verify-touch.mjs`. Before this session Phaser's
 * default of one touch pointer meant the second finger never arrived at all, so the
 * behaviour was a library default that no instrument could exercise.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { Matter } from './helpers/matter';
import { Simulation } from '../src/game/simulation';
import { PlayerIntents, type IntentHost, type PointerAt } from '../src/input/intents';
import { PointerGate } from '../src/input/pointerGate';
import { createRng } from '../src/core/rng';

function makeHost(): IntentHost & { locked: boolean; blocked: boolean } {
  return {
    locked: false,
    blocked: false,
    isLocked() {
      return this.locked;
    },
    isBlocked() {
      return this.blocked;
    },
    sound() {},
    pause() {},
  };
}

function settle(sim: Simulation, frames = 240): void {
  for (let i = 0; i < frames && !sim.isWorldSettled(); i++) sim.step();
}

/** A pointer at a world position, belonging to a named finger. */
const at = (x: number, y: number, pointerId?: number): PointerAt => ({
  world: { x, y },
  screen: { x, y },
  ...(pointerId === undefined ? {} : { pointerId }),
});

const FIRST = 1;
const SECOND = 2;

describe('a second finger cannot take the gesture', () => {
  let sim: Simulation;
  let host: ReturnType<typeof makeHost>;
  let intents: PlayerIntents;

  beforeEach(() => {
    sim = new Simulation({ matter: Matter, rng: createRng('multitouch').fork('sim') });
    settle(sim);
    host = makeHost();
    intents = new PlayerIntents(sim, host);
  });

  const anchor = (): { x: number; y: number } => {
    const u = sim.activeUnit!;
    return { x: u.body.position.x, y: u.body.position.y };
  };

  it('the gesture records the finger that started it', () => {
    const a = anchor();
    expect(intents.beginAim(at(a.x, a.y, FIRST))).toBe('aimStarted');
    expect(intents.aim?.pointerId).toBe(FIRST);
  });

  it('a second finger pressing does not start a competing gesture', () => {
    const a = anchor();
    intents.beginAim(at(a.x, a.y, FIRST));
    const held = { ...intents.aim! };
    expect(intents.beginAim(at(a.x + 200, a.y, SECOND))).toBe('ignored');
    // The original gesture is untouched — same owner, same origin, still live.
    expect(intents.aim?.pointerId).toBe(FIRST);
    expect(intents.aim?.fromScreen).toEqual(held.fromScreen);
  });

  it('a second finger moving does not drag the aim line', () => {
    const a = anchor();
    intents.beginAim(at(a.x, a.y, FIRST));
    intents.updateAim(at(a.x - 60, a.y - 20, FIRST));
    const aimed = { ...intents.aim!.pointer };

    expect(intents.updateAim(at(a.x + 300, a.y + 300, SECOND))).toBe('ignored');
    expect(intents.aim!.pointer).toEqual(aimed);
  });

  it('a second finger LIFTING does not fire the first finger\u2019s shot', () => {
    // The dangerous one. `releaseAim` used to null the aim before doing anything else, so
    // a stray finger coming off the glass would have committed — or cancelled — a drag it
    // never owned.
    const a = anchor();
    intents.beginAim(at(a.x, a.y, FIRST));
    intents.updateAim(at(a.x - 80, a.y - 30, FIRST));

    const before = sim.turn.snapshot();
    expect(intents.releaseAim(at(a.x + 200, a.y, SECOND), true)).toBe('ignored');
    expect(intents.aim).not.toBeNull();
    expect(sim.turn.snapshot().hasMoved).toBe(before.hasMoved);
    expect(sim.turn.snapshot().hasFired).toBe(before.hasFired);
  });

  it('a second finger lifting cannot CANCEL the first finger\u2019s drag either', () => {
    const a = anchor();
    intents.beginAim(at(a.x, a.y, FIRST));
    intents.updateAim(at(a.x - 80, a.y - 30, FIRST));
    expect(intents.releaseAim(at(a.x, a.y, SECOND), false, 'pointerCancel')).toBe('ignored');
    expect(intents.aim).not.toBeNull();
  });

  it('the owning finger still completes its drag normally', () => {
    // The rejection must not have cost the real gesture anything. Without this, a guard
    // that refused EVERY release would pass every test above.
    const a = anchor();
    intents.beginAim(at(a.x, a.y, FIRST));
    intents.updateAim(at(a.x - 120, a.y + 40, FIRST));
    intents.releaseAim(at(a.x + 300, a.y, SECOND), true);
    expect(intents.releaseAim(at(a.x - 120, a.y + 40, FIRST), true)).toBe('moved');
    expect(sim.turn.snapshot().hasMoved).toBe(true);
  });

  it('once the owner releases, the next finger is free to act', () => {
    const a = anchor();
    intents.beginAim(at(a.x, a.y, FIRST));
    intents.releaseAim(at(a.x, a.y, FIRST), false, 'player');
    expect(intents.aim).toBeNull();
    expect(intents.beginAim(at(a.x, a.y, SECOND))).toBe('aimStarted');
    expect(intents.aim?.pointerId).toBe(SECOND);
  });

  it('an interruption with no pointer still ends the gesture', () => {
    // Focus loss, tab hide and `gameout` do not come from a finger. If ownership were
    // enforced on identity alone, those would be refused and the drag would strand — the
    // exact failure DF-02 was raised for.
    const a = anchor();
    intents.beginAim(at(a.x, a.y, FIRST));
    expect(intents.releaseAim(at(a.x, a.y), false, 'focusLost')).toBe('cancelled');
    expect(intents.aim).toBeNull();
  });

  it('cancel() is not pointer-scoped', () => {
    const a = anchor();
    intents.beginAim(at(a.x, a.y, FIRST));
    expect(intents.cancel('hidden')).toBe('cancelled');
    expect(intents.aim).toBeNull();
  });

  it('an unowned gesture accepts anybody, so hotkeys and headless callers still work', () => {
    const a = anchor();
    // No pointerId at all: this is what a keyboard-driven or test-driven gesture looks like.
    expect(intents.beginAim(at(a.x, a.y))).toBe('aimStarted');
    expect(intents.aim?.pointerId).toBeNull();
    expect(intents.updateAim(at(a.x - 60, a.y, SECOND))).toBe('aimUpdated');
  });

  it('rapid re-touch by the same finger works', () => {
    // A double-tap is one finger twice, not two fingers. Ownership must not survive the
    // first release, or the second tap would be refused.
    const a = anchor();
    for (let i = 0; i < 3; i++) {
      expect(intents.beginAim(at(a.x, a.y, FIRST)), `press ${i}`).toBe('aimStarted');
      expect(intents.releaseAim(at(a.x, a.y, FIRST), false, 'player'), `release ${i}`).toBe(
        'cancelled'
      );
    }
    expect(sim.turn.snapshot().hasMoved).toBe(false);
    expect(sim.turn.turnNumber).toBe(1);
  });
});

describe('the pointer gate', () => {
  let gate: PointerGate;
  beforeEach(() => {
    gate = new PointerGate();
  });

  it('is free until something claims it', () => {
    expect(gate.owner).toBeNull();
    expect(gate.isForeign(FIRST)).toBe(false);
    expect(gate.isForeign(SECOND)).toBe(false);
  });

  it('grants the first claimant and refuses the second', () => {
    expect(gate.claim(FIRST)).toBe(true);
    expect(gate.claim(SECOND)).toBe(false);
    expect(gate.isForeign(SECOND)).toBe(true);
    expect(gate.isForeign(FIRST)).toBe(false);
  });

  it('re-claiming by the owner is idempotent', () => {
    gate.claim(FIRST);
    expect(gate.claim(FIRST)).toBe(true);
    expect(gate.owner).toBe(FIRST);
  });

  it('a non-owner cannot release it', () => {
    gate.claim(FIRST);
    gate.release(SECOND);
    expect(gate.owner).toBe(FIRST);
    gate.release(FIRST);
    expect(gate.owner).toBeNull();
  });

  it('reset frees a gate whose release never arrived', () => {
    // The app going to the background eats the `pointerup`. A gate left held would refuse
    // every subsequent touch, and the game would look frozen while running perfectly —
    // which is why the escape hatch exists rather than trusting a release to arrive.
    gate.claim(FIRST);
    gate.reset();
    expect(gate.owner).toBeNull();
    expect(gate.claim(SECOND)).toBe(true);
  });
});
