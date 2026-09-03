import { beforeEach, describe, expect, it } from 'vitest';
import { createRng } from '../src/core/rng';
import { Simulation } from '../src/game/simulation';
import { PlayerIntents, type IntentHost, type PointerAt } from '../src/input/intents';
import { Matter } from './helpers/matter';

const at = (x: number, y: number): PointerAt => ({
  world: { x, y },
  screen: { x, y },
});

describe('pause input safety', () => {
  let sim: Simulation;
  let blocked: boolean;
  let intents: PlayerIntents;

  beforeEach(() => {
    sim = new Simulation({ matter: Matter, rng: createRng('pause') });
    for (let i = 0; i < 240 && !sim.isWorldSettled(); i++) sim.step();
    blocked = false;
    const host: IntentHost = {
      isLocked: () => false,
      isBlocked: () => blocked,
      sound: () => undefined,
      pause: () => {
        blocked = true;
      },
    };
    intents = new PlayerIntents(sim, host);
  });

  it('opening pause safely cancels an active drag', () => {
    const unit = sim.activeUnit!;
    intents.beginAim(at(unit.body.position.x, unit.body.position.y));
    intents.updateAim(at(unit.body.position.x - 100, unit.body.position.y + 20));
    expect(intents.aim).not.toBeNull();

    expect(intents.openPause()).toBe('paused');
    expect(intents.aim).toBeNull();
    expect(sim.turn.snapshot().hasMoved).toBe(false);
  });

  it('blocks every gameplay intent without spending state', () => {
    blocked = true;
    const before = {
      turn: sim.turn.snapshot(),
      ammo: { ...sim.inventory(sim.turn.team) },
    };
    const unit = sim.activeUnit!;
    const point = at(unit.body.position.x, unit.body.position.y);

    expect(intents.selectUnit(unit.id)).toBe('ignored');
    expect(intents.selectWeapon('dynamite')).toBe('ignored');
    expect(intents.beginAim(point)).toBe('ignored');
    expect(intents.updateAim(point)).toBe('ignored');
    expect(intents.releaseAim(point, true)).toBe('ignored');
    expect(intents.endTurn()).toBe('ignored');
    expect(sim.turn.snapshot()).toEqual(before.turn);
    expect(sim.inventory(sim.turn.team)).toEqual(before.ammo);
  });
});
