/**
 * The player-intent boundary, against the real simulation.
 *
 * READ THIS BEFORE TRUSTING IT. `npm test` renders nothing and dispatches no input, so
 * nothing here proves a button can be tapped, a drag completes, or a `touchcancel` is
 * even delivered. That evidence is in `tools/verify-touch.mjs`, which drives a real
 * browser at a real `file://` URL with real touch events.
 *
 * What these tests DO cover is the rules half: that no path through the boundary can spend
 * a move, a shot or a piece of ammunition unless the player asked for it, and that the
 * boundary cannot hand out an action `TurnController` forbids. Those are propositions
 * about state, and state is exactly what a headless test can hold to account.
 */
import { describe, expect, it, beforeEach } from 'vitest';
import { Simulation } from '../src/game/simulation';
import { PlayerIntents, type IntentHost, type PointerAt } from '../src/input/intents';
import { createRng } from '../src/core/rng';
import { INPUT, TAP_SELECT_PADDING_PX, UNIT } from '../src/config/tuning';
import { Matter } from './helpers/matter';

/** A host that records rather than acts. `locked` is flipped by the tests that need it. */
function makeHost(): IntentHost & { locked: boolean; blocked: boolean; sounds: string[]; pauses: number } {
  return {
    locked: false,
    blocked: false,
    sounds: [],
    pauses: 0,
    isLocked() {
      return this.locked;
    },
    isBlocked() {
      return this.blocked;
    },
    sound(name) {
      this.sounds.push(name);
    },
    pause() {
      this.pauses++;
    },
  };
}

function settle(sim: Simulation, frames = 240): void {
  for (let i = 0; i < frames && !sim.isWorldSettled(); i++) sim.step();
}

/** A pointer at a world position. Screen space is synthesised 1:1, which is enough here. */
const at = (x: number, y: number): PointerAt => ({
  world: { x, y },
  screen: { x, y },
});

describe('the player-intent boundary', () => {
  let sim: Simulation;
  let host: ReturnType<typeof makeHost>;
  let intents: PlayerIntents;

  beforeEach(() => {
    sim = new Simulation({ matter: Matter, rng: createRng('intents').fork('sim') });
    settle(sim);
    host = makeHost();
    intents = new PlayerIntents(sim, host);
  });

  /** Where the active pirate is, and a point far enough away to be a real drag. */
  const anchor = (): { x: number; y: number } => {
    const u = sim.activeUnit!;
    return { x: u.body.position.x, y: u.body.position.y };
  };

  describe('cancelling spends nothing', () => {
    it('a cancelled drag costs no move, no ammunition and no turn', () => {
      const before = {
        turn: sim.turn.turnNumber,
        canMove: sim.turn.canMove(),
        ammo: { ...sim.inventory(sim.turn.team) },
      };
      const a = anchor();
      intents.beginAim(at(a.x, a.y));
      intents.updateAim(at(a.x - 120, a.y + 40));
      expect(intents.aim).not.toBeNull();

      expect(intents.releaseAim(at(a.x - 120, a.y + 40), false, 'pointerCancel')).toBe('cancelled');

      expect(intents.aim).toBeNull();
      expect(sim.turn.turnNumber).toBe(before.turn);
      expect(sim.turn.canMove()).toBe(before.canMove);
      expect(sim.turn.snapshot().hasMoved).toBe(false);
      expect(sim.inventory(sim.turn.team)).toEqual(before.ammo);
    });

    it('a cancelled ARMED throw costs no ammunition, and leaves the weapon chosen', () => {
      const before = sim.inventory(sim.turn.team).dynamite;
      expect(intents.selectWeapon('dynamite')).toBe('selectedWeapon');
      const a = anchor();
      intents.beginAim(at(a.x, a.y));
      intents.updateAim(at(a.x - 130, a.y + 30));
      intents.releaseAim(at(a.x - 130, a.y + 30), false, 'focusLost');

      expect(sim.inventory(sim.turn.team).dynamite).toBe(before);
      expect(sim.turn.snapshot().hasFired).toBe(false);
      expect(sim.turn.canMove()).toBe(true);
      expect(intents.aim).toBeNull();
      // An INTERRUPTION drops the gesture, not the choice. Losing focus mid-aim should
      // not also put the bomb away — that is what the explicit `cancel` intent is for,
      // and it is the difference between "the browser took my drag" and "I changed my
      // mind".
      expect(intents.armed).toBe(true);
    });

    it('cancel() puts the weapon away without touching the turn', () => {
      intents.selectWeapon('boulder');
      expect(intents.armed).toBe(true);
      expect(intents.cancel('player')).toBe('cancelled');
      expect(intents.armed).toBe(false);
      expect(sim.turn.canMove()).toBe(true);
      expect(sim.turn.canFire()).toBe(true);
      expect(sim.turn.turnNumber).toBe(1);
    });

    it('cancel() with nothing to cancel is a no-op, so Escape can fall through to pause', () => {
      expect(intents.cancel('player')).toBe('ignored');
      expect(intents.openPause()).toBe('paused');
      expect(host.pauses).toBe(1);
    });
  });

  describe('tapping', () => {
    it('a tap that never travels does not sling the pirate', () => {
      const a = anchor();
      const target = { x: a.x - 200, y: a.y };
      intents.beginAim(at(target.x, target.y));
      // Released within the slop of where it started: a tap, not a drag.
      const result = intents.releaseAim(at(target.x + INPUT.tapSlopPx - 1, target.y), true);

      expect(result).toBe('cancelled');
      expect(sim.turn.snapshot().hasMoved).toBe(false);
      expect(sim.turn.canMove()).toBe(true);
    });

    it('a tap on a mate selects him, and spends nothing', () => {
      const team = sim.turn.team;
      const mate = sim.units(team).find((u) => u.id !== sim.turn.activeUnitId)!;
      const p = { x: mate.body.position.x, y: mate.body.position.y };

      intents.beginAim(at(p.x, p.y));
      expect(intents.releaseAim(at(p.x, p.y), true)).toBe('selectedUnit');

      expect(sim.turn.activeUnitId).toBe(mate.id);
      expect(sim.turn.canMove()).toBe(true);
      expect(sim.turn.snapshot().hasMoved).toBe(false);
      expect(sim.turn.turnNumber).toBe(1);
    });

    it('a tap just outside a mate does not select him', () => {
      const team = sim.turn.team;
      const mate = sim.units(team).find((u) => u.id !== sim.turn.activeUnitId)!;
      const before = sim.turn.activeUnitId;
      // Comfortably beyond the padded box, and by a stated distance.
      const dx = UNIT.width / 2 + TAP_SELECT_PADDING_PX + 8;
      const p = { x: mate.body.position.x + dx, y: mate.body.position.y };

      intents.beginAim(at(p.x, p.y));
      intents.releaseAim(at(p.x, p.y), true);

      expect(sim.turn.activeUnitId).toBe(before);
    });

    it('a travelled drag still slings, so tap detection has not eaten the gesture', () => {
      const a = anchor();
      intents.beginAim(at(a.x, a.y));
      intents.updateAim(at(a.x - 120, a.y + 40));
      expect(intents.releaseAim(at(a.x - 120, a.y + 40), true)).toBe('moved');
      expect(sim.turn.snapshot().hasMoved).toBe(true);
    });

    it('the sling reads the last reported MOVE, not the release event', () => {
      // A release event that reports a stale position — which is what a synthetic
      // `touchEnd` with no touch points produces, and what made a full-power drag land a
      // 9px hop on one browser and 106px on another — must not shorten the launch.
      const a = anchor();
      intents.beginAim(at(a.x, a.y));
      intents.updateAim(at(a.x - 130, a.y + 45));
      expect(intents.releaseAim(at(a.x, a.y), true)).toBe('moved');

      // The launch must be the one that was aimed, not a dead-zone stub.
      const solved = sim.previewSling('move', { x: -130, y: 45 });
      expect(solved!.solution.inDeadZone).toBe(false);
      expect(sim.turn.snapshot().hasMoved).toBe(true);
    });

    it('a drag that wanders out and comes back is a drag, and the sim still guards it', () => {
      const a = anchor();
      intents.beginAim(at(a.x, a.y));
      intents.updateAim(at(a.x - 120, a.y + 40));
      // Back to within the slop of the start. `travelled` has latched, so this is NOT
      // treated as a tap — but the resulting sling vector is inside `SLING.deadZonePx`,
      // and the simulation declines it on its own terms.
      intents.updateAim(at(a.x + 2, a.y + 2));
      expect(intents.aim!.travelled).toBe(true);
      expect(intents.releaseAim(at(a.x + 2, a.y + 2), true)).toBe('refused');
      expect(sim.turn.snapshot().hasMoved).toBe(false);
      expect(sim.turn.canMove()).toBe(true);
    });

    it('a drag that wanders out and comes back far enough still launches', () => {
      const a = anchor();
      intents.beginAim(at(a.x, a.y));
      intents.updateAim(at(a.x - 120, a.y + 40));
      intents.updateAim(at(a.x - 20, a.y + 60));
      expect(intents.releaseAim(at(a.x - 20, a.y + 60), true)).toBe('moved');
      expect(sim.turn.snapshot().hasMoved).toBe(true);
    });
  });

  describe('the weapon toggle', () => {
    it('tapping the armed weapon again puts it away', () => {
      expect(intents.selectWeapon('dynamite')).toBe('selectedWeapon');
      expect(intents.armed).toBe(true);
      expect(intents.selectWeapon('dynamite')).toBe('disarmed');
      expect(intents.armed).toBe(false);
      // The bar still shows which one was chosen; only the arming is undone.
      expect(intents.weapon).toBe('dynamite');
      expect(sim.inventory(sim.turn.team).dynamite).toBe(3);
    });

    it('tapping a different weapon switches rather than toggling', () => {
      intents.selectWeapon('dynamite');
      expect(intents.selectWeapon('boulder')).toBe('selectedWeapon');
      expect(intents.armed).toBe(true);
      expect(intents.weapon).toBe('boulder');
    });

    it('a weapon the rules refuse cannot be armed', () => {
      // Spend the single tidal wave, then try to arm it again next turn.
      intents.selectWeapon('tidalWave');
      const a = anchor();
      intents.beginAim(at(a.x, a.y));
      expect(intents.releaseAim(at(a.x + 200, a.y), true)).toBe('unleashed');
      expect(sim.canUseWeapon('tidalWave')).toBe(false);
      expect(intents.selectWeapon('tidalWave')).toBe('ignored');
    });
  });

  describe('the simulation stays the authority', () => {
    it('the boundary cannot move after firing', () => {
      intents.selectWeapon('dynamite');
      const a = anchor();
      intents.beginAim(at(a.x, a.y));
      intents.updateAim(at(a.x - 130, a.y + 30));
      expect(intents.releaseAim(at(a.x - 130, a.y + 30), true)).toBe('threw');
      expect(sim.turn.canMove()).toBe(false);

      // Now try to move anyway, through the same public surface a finger uses.
      settle(sim, 600);
      const b = anchor();
      intents.beginAim(at(b.x, b.y));
      intents.updateAim(at(b.x - 120, b.y + 40));
      const result = intents.releaseAim(at(b.x - 120, b.y + 40), true);

      expect(result).not.toBe('moved');
      expect(sim.turn.snapshot().hasMoved).toBe(false);
    });

    it('every intent is inert while the host is locked', () => {
      const team = sim.turn.team;
      const mate = sim.units(team).find((u) => u.id !== sim.turn.activeUnitId)!;
      host.locked = true;
      const a = anchor();

      expect(intents.selectUnit(mate.id)).toBe('ignored');
      expect(intents.selectWeapon('dynamite')).toBe('ignored');
      expect(intents.beginAim(at(a.x, a.y))).toBe('ignored');
      expect(intents.endTurn()).toBe('ignored');
      expect(intents.inputMode()).toBe('none');
      expect(intents.slingMode()).toBeNull();

      expect(sim.turn.turnNumber).toBe(1);
      expect(sim.turn.canMove()).toBe(true);
      expect(sim.turn.activeUnitId).not.toBe(mate.id);
    });

    it('a gesture that started legally does not fire once the host locks', () => {
      const a = anchor();
      intents.beginAim(at(a.x, a.y));
      intents.updateAim(at(a.x - 120, a.y + 40));
      host.locked = true;

      expect(intents.releaseAim(at(a.x - 120, a.y + 40), true)).toBe('cancelled');
      expect(sim.turn.snapshot().hasMoved).toBe(false);
    });

    it('willSkipMove is true exactly when an armed attack would forfeit a move', () => {
      expect(intents.willSkipMove).toBe(false);
      intents.selectWeapon('dynamite');
      expect(intents.willSkipMove).toBe(true);

      // Move first, and the warning is no longer true — there is nothing left to lose.
      intents.cancel('player');
      const a = anchor();
      intents.beginAim(at(a.x, a.y));
      intents.updateAim(at(a.x - 120, a.y + 40));
      intents.releaseAim(at(a.x - 120, a.y + 40), true);
      settle(sim, 600);
      intents.selectWeapon('dynamite');
      expect(intents.willSkipMove).toBe(false);
    });
  });

  describe('the crate burst', () => {
    /**
     * The regression this covers: `commitPlacement` used to re-arm from
     * `sim.canUseWeapon('crates')`, evaluated immediately after `placeCrate()` — at which
     * point `turn.beginAction()` has moved the phase to `resolvingAction`, so `canFire()`
     * is false and `canUseWeapon` is false for EVERY weapon. The burst therefore always
     * disarmed after its first crate while the HUD went on saying two were left.
     */
    const placeOne = (): string => {
      const u = sim.activeUnit!;
      for (const dx of [56, -56, 84, -84, 110, -110]) {
        for (const dy of [-4, -40, -76]) {
          const p = { x: u.body.position.x + dx, y: u.body.position.y + dy };
          if (!sim.placementAt(p).ok) continue;
          intents.beginAim(at(p.x, p.y));
          return intents.releaseAim(at(p.x, p.y), true);
        }
      }
      throw new Error('no legal crate placement near the active pirate');
    };

    it('stays armed between placements, so the ghost keeps drawing', () => {
      expect(intents.selectWeapon('crates')).toBe('selectedWeapon');
      expect(intents.inputMode()).toBe('place');

      expect(placeOne()).toBe('placed');
      expect(sim.turn.inBurst).toBe(true);
      expect(sim.turn.actionsRemaining).toBe(2);
      expect(intents.armed).toBe(true);

      // Let the crate land, and the phase come back to `awaitAction`.
      settle(sim, 600);
      expect(sim.canUseWeapon('crates')).toBe(true);
      expect(intents.inputMode()).toBe('place');
    });

    it('disarms once the burst is spent', () => {
      intents.selectWeapon('crates');
      for (let i = 0; i < 3; i++) {
        expect(placeOne()).toBe('placed');
        settle(sim, 600);
      }
      expect(sim.turn.actionsRemaining).toBe(0);
      expect(sim.turn.inBurst).toBe(false);
      expect(intents.armed).toBe(false);
    });
  });

  describe('per-turn state', () => {
    it('an armed weapon does not survive handover', () => {
      intents.selectWeapon('boulder');
      expect(intents.armed).toBe(true);
      intents.resetForNewTurn();
      expect(intents.armed).toBe(false);
      expect(intents.weapon).toBe('cherryBomb');
      expect(intents.aim).toBeNull();
    });

    it('endTurn goes through the turn controller and only when it is legal', () => {
      expect(intents.endTurn()).toBe('turnEnded');
      expect(sim.turn.canEndTurn()).toBe(false);
      expect(intents.endTurn()).toBe('ignored');
    });
  });
});
