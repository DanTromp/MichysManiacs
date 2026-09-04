/**
 * THE PLAYER-INTENT BOUNDARY.
 *
 * Everything the player can ask the game to do, expressed once:
 *
 *     selectUnit · selectWeapon · cancel · beginAim · updateAim · releaseAim
 *     endTurn · openPause
 *
 * A mouse, a finger, a hotkey, a HUD button and any future mobile adapter all call these
 * eight methods. Before this existed, input was inline in `ArenaScene.bindInput()` and the
 * desktop and touch stories were already diverging in the two ways the baseline audit
 * found: Tab and Space had no on-screen equivalent at all (DF-01), and `pointercancel`,
 * `pointerupoutside`, window `blur` and `visibilitychange` were unregistered, so a drag
 * interrupted by focus loss stayed live for ever (DF-02).
 *
 * WHAT THIS IS NOT. It is not a rules layer. `Simulation` and `TurnController` remain the
 * sole authority on what is legal: every method here either asks them first (`canUseWeapon`,
 * `canMove`, `canEndTurn`) or hands them an action and lets them refuse it. Nothing here
 * can grant an action the rules forbid, and nothing here touches a gameplay RNG stream.
 *
 * It owns exactly three pieces of state, all of them presentation:
 *
 *   `weapon`  which weapon the bar is showing as chosen
 *   `armed`   whether a drag will throw it rather than sling the pirate
 *   `aim`     the live gesture, if any
 *
 * Deliberately free of Phaser and the DOM, like the simulation, so it can be exercised
 * headlessly — though note that a passing unit test proves nothing about whether a button
 * can be tapped. That evidence comes from `tools/verify-touch.mjs`.
 */

import { INPUT, SLING, TAP_SELECT_PADDING_PX, UNIT, WEAPONS, type WeaponId } from '../config/tuning';
import type { Vec2 } from '../core/matter';
import type { Simulation } from '../game/simulation';
import type { SfxName } from '../audio/sfx';

/** For a drag: does it fling the pirate, or throw the armed weapon? */
export type AimMode = 'move' | 'throw';

/** What the pointer is currently for. */
export type InputMode = 'sling' | 'place' | 'global' | 'none';

/** A pointer position, in both spaces. See `INPUT.tapSlopPx` for why screen matters. */
export interface PointerAt {
  world: Vec2;
  screen: Vec2;
  /**
   * Which pointer this is.
   *
   * Optional so headless callers and hotkeys need not invent one, but every real pointer
   * path supplies it. A gesture is owned by the pointer that started it, and a second
   * finger is ignored rather than allowed to release the first one's drag (DF-05).
   */
  pointerId?: number;
}

/** The live gesture. */
export interface AimState {
  /** Which of the three input modes started this gesture. */
  kind: 'sling' | 'place' | 'global';
  /** Only meaningful for `sling`. */
  mode: AimMode;
  /** Latest pointer position, world space. This is what the aim line is drawn from. */
  pointer: Vec2;
  /** Where the gesture began, screen space, so a tap can be told from a drag. */
  fromScreen: Vec2;
  /** Latches once the gesture travels beyond `INPUT.tapSlopPx`. */
  travelled: boolean;
  /**
   * The pointer that started this gesture, if it identified itself.
   *
   * `null` means "unowned", which is what a hotkey-driven or headless gesture is, and an
   * unowned gesture accepts input from anybody. Only a gesture with a real owner rejects
   * a different pointer.
   */
  pointerId: number | null;
}

/**
 * Why a gesture ended without committing. Presentation uses it for feedback; the rules do
 * not care — every one of these spends nothing.
 */
export type CancelReason =
  | 'player'
  | 'weaponToggle'
  | 'releasedOutside'
  | 'pointerCancel'
  | 'focusLost'
  | 'hidden'
  | 'locked';

/** What an intent actually did. Returned so the caller can play a sound or coach. */
export type IntentResult =
  | 'ignored'
  | 'selectedUnit'
  | 'selectedWeapon'
  | 'disarmed'
  | 'cancelled'
  | 'aimStarted'
  | 'aimUpdated'
  | 'moved'
  | 'threw'
  | 'placed'
  | 'unleashed'
  | 'refused'
  | 'turnEnded'
  | 'paused';

export interface IntentHost {
  /** True while the player must not be able to act at all — the computer's turn. */
  isLocked(): boolean;
  /** True while a modal overlay owns the screen. */
  isBlocked(): boolean;
  /** Feedback only. Never affects the rules. */
  sound(name: SfxName): void;
  /**
   * The pause request.
   *
   * Session 1 adds the *intent*; the pause overlay itself is Session 3's, along with the
   * confirmation that stops a stray tap abandoning a live match (DF-03). Today this does
   * what Escape has always done.
   */
  pause(): void;
}

/** Every player action, behind one surface. Eight methods, and nothing else. */
export class PlayerIntents {
  /** The weapon the bar shows as chosen. Movement is always available alongside it. */
  weapon: WeaponId = 'cherryBomb';
  /** True once the player has explicitly armed it; a bare drag still moves. */
  armed = false;
  /** The live gesture, or null. */
  aim: AimState | null = null;

  /** Why the last gesture ended without committing. Presentation-only. */
  lastCancel: CancelReason | null = null;

  constructor(
    private readonly sim: Simulation,
    private readonly host: IntentHost
  ) {}

  // ---------------------------------------------------------------- the eight intents

  /** Pick a different pirate on the acting crew. The turn controller decides if it may. */
  selectUnit(unitId: number): IntentResult {
    if (this.host.isLocked() || this.host.isBlocked()) return 'ignored';
    if (unitId === this.sim.turn.activeUnitId) return 'ignored';
    if (!this.sim.turn.selectUnit(unitId)) return 'ignored';
    this.aim = null;
    this.host.sound('click');
    return 'selectedUnit';
  }

  /**
   * Arm a weapon — or, if it is already armed, put it away again.
   *
   * The toggle is the point. "I selected a weapon and now I cannot get back to moving" had
   * exactly one escape, the Space hotkey, so on a touchscreen it was a dead end.
   */
  selectWeapon(id: WeaponId): IntentResult {
    if (this.host.isLocked() || this.host.isBlocked()) return 'ignored';
    if (!this.sim.canUseWeapon(id)) return 'ignored';
    if (this.armed && this.weapon === id) {
      this.cancel('weaponToggle');
      this.host.sound('click');
      return 'disarmed';
    }
    this.weapon = id;
    this.armed = true;
    this.aim = null;
    this.host.sound('click');
    return 'selectedWeapon';
  }

  /**
   * Put the weapon away and drop any live gesture.
   *
   * Spends nothing — no movement, no ammunition, no turn. That is not a convention here,
   * it is structural: nothing on this path calls `performMove`, `performThrow`,
   * `placeCrate`, `performTidalWave` or `endTurnEarly`.
   */
  cancel(reason: CancelReason = 'player'): IntentResult {
    if (!this.aim && !this.armed) return 'ignored';
    this.aim = null;
    this.armed = false;
    this.lastCancel = reason;
    return 'cancelled';
  }

  /** Begin a gesture. Refused outright if the player may not act. */
  beginAim(at: PointerAt): IntentResult {
    if (this.host.isLocked() || this.host.isBlocked()) {
      // Belt and braces: a gesture still marked live here was stranded by a release
      // something else swallowed.
      this.aim = null;
      return 'ignored';
    }
    // A second finger while a gesture is already live is IGNORED — it does not start a
    // competing gesture and it does not take over the live one. A thumb resting on the
    // screen is the commonest thing a hand does while holding a phone in landscape, and
    // it must cost the shot being aimed exactly nothing (DF-05).
    if (this.isForeignPointer(at)) return 'ignored';
    const kind = this.inputMode();
    if (kind === 'none') return 'ignored';

    if (kind === 'sling') {
      const mode = this.slingMode();
      if (mode === null) return 'ignored';
      if (SLING.requireGrab) {
        const unit = this.sim.activeUnit;
        if (!unit) return 'ignored';
        const d = Math.hypot(
          at.world.x - unit.body.position.x,
          at.world.y - unit.body.position.y
        );
        if (d > SLING.grabRadiusPx) return 'ignored';
      }
      this.aim = {
        kind: 'sling',
        mode,
        pointer: at.world,
        fromScreen: at.screen,
        travelled: false,
        pointerId: at.pointerId ?? null,
      };
      return 'aimStarted';
    }

    // `place` and `global` commit on RELEASE, like every button in the kit, so a
    // mis-aimed tap can be slid off and abandoned instead of dropping a crate. It also
    // gives a finger — which has no hover — somewhere to see the placement ghost before
    // committing to it.
    this.aim = {
      kind,
      mode: 'throw',
      pointer: at.world,
      fromScreen: at.screen,
      travelled: false,
      pointerId: at.pointerId ?? null,
    };
    return 'aimStarted';
  }

  updateAim(at: PointerAt): IntentResult {
    const aim = this.aim;
    if (!aim) return 'ignored';
    // A stray finger sliding across the screen must not drag the aim line the owning
    // finger is holding.
    if (this.isForeignPointer(at)) return 'ignored';
    aim.pointer = at.world;
    if (!aim.travelled) {
      const travel = Math.hypot(
        at.screen.x - aim.fromScreen.x,
        at.screen.y - aim.fromScreen.y
      );
      // Latches. A finger that wanders out and comes back was still a drag.
      if (travel > INPUT.tapSlopPx) aim.travelled = true;
    }
    return 'aimUpdated';
  }

  /**
   * True when this pointer is not the one holding the live gesture.
   *
   * An unowned gesture (`pointerId` null — a hotkey, or a headless caller) belongs to
   * everybody, and a pointer that does not identify itself is not treated as an intruder.
   * The rejection is narrow on purpose: it fires only when two DIFFERENT identified
   * pointers are in play at once, which is exactly the multi-touch case and nothing else.
   */
  private isForeignPointer(at: PointerAt): boolean {
    const aim = this.aim;
    if (!aim || aim.pointerId === null) return false;
    if (at.pointerId === undefined) return false;
    return at.pointerId !== aim.pointerId;
  }

  /**
   * End the gesture.
   *
   * `commit` false is every interrupted path — `pointercancel`, a release off-canvas,
   * losing focus, the tab being hidden, the right mouse button. All of them clear the aim
   * and spend nothing.
   */
  releaseAim(at: PointerAt, commit: boolean, reason: CancelReason = 'player'): IntentResult {
    const aim = this.aim;
    // Checked BEFORE the aim is cleared. A second finger lifting off must leave the first
    // finger's drag exactly as it found it — this is the case that would otherwise throw
    // away a shot mid-aim, and it is why the check cannot live after `this.aim = null`.
    if (aim && this.isForeignPointer(at)) return 'ignored';
    this.aim = null;
    if (!aim) return 'ignored';
    if (!commit) {
      this.lastCancel = reason;
      return 'cancelled';
    }
    if (this.host.isLocked() || this.host.isBlocked()) {
      // A gesture that started legally and finished after the computer took over must not
      // fire. It cannot normally happen — handover needs a settled world — but the rule is
      // "the player never acts on the computer's turn", not "usually does not".
      this.lastCancel = 'locked';
      return 'cancelled';
    }

    if (aim.kind === 'place') return this.commitPlacement(at.world);
    if (aim.kind === 'global') return this.commitGlobal();

    const travelled =
      aim.travelled ||
      Math.hypot(at.screen.x - aim.fromScreen.x, at.screen.y - aim.fromScreen.y) >
        INPUT.tapSlopPx;

    if (!travelled) {
      // A TAP, not a sling.
      //
      // With `requireGrab` false a press anywhere launches the pirate, so a tap used to be
      // a full-power launch towards wherever the finger happened to land — an accidental
      // move on the very first touch. It is now the pointer-only route to "pick a
      // different pirate", which was Tab and nothing else (DF-01).
      const mate = this.unitAt(at.world);
      if (mate !== null) return this.selectUnit(mate);
      this.lastCancel = 'player';
      return 'cancelled';
    }

    const unit = this.sim.activeUnit;
    if (!unit) return 'ignored';
    // The sling vector is taken from the last position the POINTER STREAM reported —
    // `aim.pointer`, set by `updateAim` — and not from the release event.
    //
    // A real mouse or finger always delivers a move at (or within a pixel of) the release
    // position before the release itself, so in practice the two agree. Where they do not
    // agree, the last move is the one to trust: a release event that reports a stale or
    // reconstructed position turns a committed full-power drag into a stub just outside
    // the dead zone, and the player gets a 9px hop instead of the launch they aimed. The
    // release position is still used for the tap test above, where there are no moves to
    // read and it is the only thing there is.
    const vector = {
      x: aim.pointer.x - unit.body.position.x,
      y: aim.pointer.y - unit.body.position.y,
    };

    // The simulation silently ignores a drag inside `SLING.deadZonePx` rather than
    // throwing, so "did it actually happen" has to be read off the turn, not off the
    // absence of an exception.
    const before = this.sim.turn.snapshot();
    try {
      if (aim.mode === 'move') {
        this.sim.performMove(vector);
        return this.sim.turn.snapshot().hasMoved === before.hasMoved ? 'refused' : 'moved';
      }
      this.sim.performThrow(vector, this.weapon);
      if (this.sim.turn.snapshot().hasFired === before.hasFired) return 'refused';
      this.host.sound('throw');
      this.armed = false;
      return 'threw';
    } catch {
      // The simulation is the authority on legality; a rejected action is a no-op.
      return 'refused';
    }
  }

  endTurn(): IntentResult {
    if (this.host.isLocked() || this.host.isBlocked()) return 'ignored';
    if (!this.sim.turn.canEndTurn()) return 'ignored';
    this.aim = null;
    this.host.sound('click');
    this.sim.endTurnEarly();
    return 'turnEnded';
  }

  /**
   * Ask for the pause layer.
   *
   * Not gated on `isLocked`: getting out must work even while the computer is thinking.
   */
  openPause(): IntentResult {
    this.aim = null;
    this.host.pause();
    return 'paused';
  }

  // ---------------------------------------------------------------- commits

  private commitPlacement(at: Vec2): IntentResult {
    if (!this.sim.placementAt(at).ok) return 'refused';
    try {
      this.sim.placeCrate(at);
      this.host.sound('place');
      // Stay armed while the burst still owes placements.
      //
      // NOT `canUseWeapon('crates')`, which is what this used to ask: `placeCrate` has
      // just called `turn.beginAction()`, so the phase is `resolvingAction`, so
      // `canFire()` is false, so `canUseWeapon` is false for *every* weapon at this exact
      // instant. The burst therefore always disarmed after its first crate, while the HUD
      // went on saying "2 crate(s) left to place", the placement ghost vanished, and the
      // only gesture then offered ? a sling ? was refused by `slingMode()` because
      // `_hasFired` had latched. `turn.inBurst` is phase-independent, which is the whole
      // reason it exists.
      this.armed =
        this.sim.turn.inBurst && this.sim.ammoFor(this.sim.turn.team, 'crates') > 0;
      return 'placed';
    } catch {
      return 'refused';
    }
  }

  private commitGlobal(): IntentResult {
    try {
      this.sim.performTidalWave();
      this.host.sound('wave');
      this.armed = false;
      return 'unleashed';
    } catch {
      return 'refused';
    }
  }

  // ---------------------------------------------------------------- observation

  /**
   * What the pointer is currently for.
   *
   * The single structural lock. Every pointer path and every hotkey that can change the
   * game state passes through here, so "the player must never act during the computer's
   * turn" is one condition rather than a convention repeated in eight handlers.
   */
  inputMode(): InputMode {
    if (this.host.isLocked()) return 'none';
    const spec = WEAPONS[this.weapon];
    if (this.armed && this.sim.canUseWeapon(this.weapon)) {
      if (spec.kind === 'placed') return 'place';
      if (spec.kind === 'global') return 'global';
      return 'sling';
    }
    if (this.sim.turn.canMove() || this.sim.turn.canFire()) return 'sling';
    return 'none';
  }

  /**
   * For a drag: does it move the pirate or throw the selected weapon? Movement is the
   * default so the most common gesture never needs a mode switch, and arming a weapon is
   * what opts into throwing it.
   */
  slingMode(): AimMode | null {
    if (this.host.isLocked()) return null;
    const t = this.sim.turn;
    const thrown = WEAPONS[this.weapon].kind === 'thrown';
    if (this.armed && thrown && this.sim.canUseWeapon(this.weapon)) return 'throw';
    if (t.canMove()) return 'move';
    if (thrown && this.sim.canUseWeapon(this.weapon)) return 'throw';
    return null;
  }

  /**
   * True while an armed attack would throw away a move the player still has.
   *
   * Rendered as one short line, never as a confirmation dialog: an experienced player fires
   * before moving on purpose and must not be asked to approve it every turn.
   */
  get willSkipMove(): boolean {
    return this.armed && this.sim.turn.canMove() && this.sim.canUseWeapon(this.weapon);
  }

  /** A living pirate of the ACTING crew under this world point, if any. */
  unitAt(world: Vec2): number | null {
    const pad = TAP_SELECT_PADDING_PX;
    const halfW = UNIT.width / 2 + pad;
    const halfH = UNIT.height / 2 + pad;
    let best: { id: number; d: number } | null = null;
    for (const u of this.sim.units(this.sim.turn.team)) {
      const dx = Math.abs(world.x - u.body.position.x);
      const dy = Math.abs(world.y - u.body.position.y);
      if (dx > halfW || dy > halfH) continue;
      const d = dx + dy;
      if (!best || d < best.d) best = { id: u.id, d };
    }
    return best ? best.id : null;
  }

  /**
   * Per-turn state must not survive handover. Arming a weapon and then ending the turn
   * used to leave the next player armed, so their first drag threw a bomb instead of
   * slinging — permanently losing their move, because the no-move-after-firing rule is
   * correctly irreversible.
   */
  resetForNewTurn(): void {
    this.armed = false;
    this.weapon = 'cherryBomb';
    this.aim = null;
    this.lastCancel = null;
  }
}
