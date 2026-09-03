/**
 * THE ONBOARDING DIRECTOR — "the first five minutes".
 *
 * It watches the simulation and the player's intents and draws over the top: a ring around
 * the pirate whose turn it is, a mimed pull-back showing the one gesture the whole game is
 * built on, and — once a move has landed — a pointer at the weapon bar.
 *
 * IT CANNOT GRANT AN ACTION OR CHANGE A RULE. That is not a comment, it is the shape of
 * the file: it is handed a read-only snapshot, it returns a plan, and the only things it
 * touches are Graphics and Text. There is no reference to `Simulation` here at all, so
 * there is nothing for it to call.
 *
 * It is also not a tutorial level. It says one sentence at a time, stops the instant the
 * player does the thing, and does not come back for the second match of a session.
 */

import Phaser from 'phaser';
import { ONBOARDING, SLING, type WeaponId } from '../config/tuning';
import type { Vec2 } from '../core/matter';
import { hex, PALETTE, textStyle } from './kit';

export type CoachStep =
  /** Nothing to say. */
  | 'none'
  /** Point at the pirate and mime the pull-back. */
  | 'move'
  /** A move drag is live. */
  | 'aimingMove'
  /** The move has landed; point at the weapon bar. */
  | 'attack'
  /** A weapon is armed but not yet thrown. */
  | 'armed'
  /** A throw drag is live. */
  | 'aimingThrow';

/** Everything the director decided this frame. Read by the browser suite. */
export interface CoachPlan {
  step: CoachStep;
  message: string;
  /** Second line, only when it adds something. */
  aside: string;
  /** World point to ring, or null. */
  ringAt: Vec2 | null;
  /** Draw the mimed pull-back. */
  mime: boolean;
  /** Screen point to point an arrow at, or null. */
  pointAt: Vec2 | null;
  /** Which weapon button to highlight, or null. */
  highlight: WeaponId | null;
}

/** The read-only view of the game the director is allowed to see. */
export interface CoachSnapshot {
  /** Elapsed scene time, ms. Drives every animation here. */
  nowMs: number;
  turnNumber: number;
  /** True only when a human holds the turn and may act. */
  playerMayAct: boolean;
  canMove: boolean;
  canFire: boolean;
  hasFired: boolean;
  armed: boolean;
  /** The live gesture's mode, or null when there is none. */
  aiming: 'move' | 'throw' | null;
  /** Where the active pirate is, world space. */
  unitAt: Vec2 | null;
  /** How many of the acting crew are still alive. */
  crewAlive: number;
  /** Screen position of the weapon button the coach should point at. */
  weaponButtonAt: Vec2 | null;
}

const NOTHING: CoachPlan = {
  step: 'none',
  message: '',
  aside: '',
  ringAt: null,
  mime: false,
  pointAt: null,
  highlight: null,
};

/**
 * Set once the player has taken a weapon action, and never cleared.
 *
 * Module scope, deliberately, exactly like `lastSetup` in `MenuScene`: there is no
 * persistence layer in this project (DF-10, deliberate for `file://`), and a rematch
 * inside the same session must not re-teach somebody who has just played a turn.
 */
let taughtThisSession = false;

export class Onboarding {
  /** The plan from the most recent frame. Exposed for the browser suite to assert on. */
  current: CoachPlan = NOTHING;

  /** Scene time at which the move landed, so the step-2 highlight can expire. */
  private movedAtMs: number | null = null;
  /** 0 -> 1, so the layer fades rather than popping. */
  private fade = 0;

  private readonly coachGfx: Phaser.GameObjects.Graphics;
  private readonly uiGfx: Phaser.GameObjects.Graphics;
  private readonly text: Phaser.GameObjects.Text;
  private readonly aside: Phaser.GameObjects.Text;

  /**
   * `worldLayer` is drawn by the arena camera (so the ring tracks the pirate); `uiLayer`
   * is drawn by the HUD camera (so the arrow at the weapon bar is not scaled by aim zoom).
   */
  constructor(
    scene: Phaser.Scene,
    worldLayer: Phaser.GameObjects.Container,
    uiLayer: Phaser.GameObjects.Container
  ) {
    this.coachGfx = scene.add.graphics();
    worldLayer.add(this.coachGfx);

    this.uiGfx = scene.add.graphics();
    this.text = scene.add.text(0, 0, '', textStyle(14, hex(PALETTE.gold))).setOrigin(0.5, 0);
    this.aside = scene.add.text(0, 0, '', textStyle(11, PALETTE.inkDim)).setOrigin(0.5, 0);
    uiLayer.add([this.uiGfx, this.text, this.aside]);
  }

  /**
   * Decide what to say. Pure: no drawing, no simulation, no side effect beyond the two
   * timestamps that make the animations run.
   */
  plan(s: CoachSnapshot): CoachPlan {
    if (taughtThisSession) return NOTHING;
    if (!s.playerMayAct) return NOTHING;
    // Latched only for a HUMAN weapon action. `hasFired` is read off whichever team holds
    // the turn, and `plan()` runs every frame including the computer's — so testing it
    // before the `playerMayAct` guard retired the coach the moment the CPU threw its
    // first bomb, which is not "somebody who has just played a turn".
    if (s.hasFired) {
      taughtThisSession = true;
      return NOTHING;
    }
    if (s.turnNumber > ONBOARDING.maxTurnNumber) return NOTHING;
    if (!s.unitAt) return NOTHING;

    if (s.aiming === 'move') {
      return {
        step: 'aimingMove',
        message: ONBOARDING.copy.aiming,
        aside: '',
        ringAt: null,
        mime: false,
        pointAt: null,
        highlight: null,
      };
    }
    if (s.aiming === 'throw') {
      return {
        step: 'aimingThrow',
        message: ONBOARDING.copy.throwing,
        aside: '',
        ringAt: null,
        mime: false,
        pointAt: null,
        highlight: null,
      };
    }

    if (s.armed) {
      return {
        step: 'armed',
        message: ONBOARDING.copy.armed,
        aside: '',
        ringAt: s.unitAt,
        mime: false,
        pointAt: null,
        highlight: null,
      };
    }

    if (s.canMove) {
      this.movedAtMs = null;
      return {
        step: 'move',
        message: ONBOARDING.copy.pickUp,
        // Only worth saying when there is somebody else to switch to.
        aside: s.crewAlive > 1 ? ONBOARDING.copy.tapMate : '',
        ringAt: s.unitAt,
        mime: true,
        pointAt: null,
        highlight: null,
      };
    }

    if (s.canFire) {
      if (this.movedAtMs === null) this.movedAtMs = s.nowMs;
      const expired = s.nowMs - this.movedAtMs > ONBOARDING.attackHighlightMs;
      return {
        step: 'attack',
        message: ONBOARDING.copy.attack,
        aside: '',
        ringAt: null,
        mime: false,
        pointAt: expired ? null : s.weaponButtonAt,
        highlight: expired ? null : 'cherryBomb',
      };
    }

    return NOTHING;
  }

  /** Decide, then draw. Called once a frame from `ArenaScene.update()`. */
  render(s: CoachSnapshot, deltaMs: number): CoachPlan {
    const plan = this.plan(s);
    this.current = plan;

    // Fade towards visible or invisible over `fadeMs`, so nothing pops.
    const towards = plan.step === 'none' ? 0 : 1;
    const stepAmount = ONBOARDING.fadeMs > 0 ? deltaMs / ONBOARDING.fadeMs : 1;
    this.fade = Phaser.Math.Clamp(
      this.fade + (towards > this.fade ? stepAmount : -stepAmount),
      0,
      1
    );

    this.coachGfx.clear();
    this.uiGfx.clear();

    if (this.fade <= 0.001) {
      this.text.setVisible(false);
      this.aside.setVisible(false);
      return plan;
    }

    const a = this.fade;

    if (plan.ringAt) this.drawRing(plan.ringAt, s.nowMs, a);
    if (plan.mime && plan.ringAt) this.drawMime(plan.ringAt, s.nowMs, a);
    if (plan.pointAt) this.drawPointer(plan.pointAt, s.nowMs, a);

    // The caption sits at a fixed spot in SCREEN space rather than following the pirate: a
    // caption pinned to a body that is about to be flung across the arena is a caption you
    // read twice. It gets a scrim because it lands over sand as often as over sky, and
    // gold text on a sunlit island is not text.
    this.text.setText(plan.message);
    this.aside.setText(plan.aside);
    if (plan.message.length > 0) {
      const w = Math.max(this.text.width, this.aside.width) + ONBOARDING.captionPadX * 2;
      const h =
        (plan.aside.length > 0 ? ONBOARDING.asideOffsetY : 0) + ONBOARDING.captionPlateH;
      this.uiGfx.fillStyle(0x14100c, 0.72 * a);
      this.uiGfx.fillRoundedRect(
        ONBOARDING.captionX - w / 2,
        ONBOARDING.captionY - ONBOARDING.captionPadY,
        w,
        h,
        6
      );
    }
    this.text
      .setVisible(plan.message.length > 0)
      .setAlpha(a)
      .setPosition(ONBOARDING.captionX, ONBOARDING.captionY);
    this.aside
      .setVisible(plan.aside.length > 0)
      .setAlpha(a * 0.9)
      .setPosition(ONBOARDING.captionX, ONBOARDING.captionY + ONBOARDING.asideOffsetY);

    return plan;
  }

  /** A pulsing ring: "this one, this is yours". */
  private drawRing(at: Vec2, nowMs: number, alpha: number): void {
    const pulse =
      (Math.sin((nowMs / ONBOARDING.ringPeriodMs) * Math.PI * 2) * ONBOARDING.ringPulsePx) / 2;
    const g = this.coachGfx;
    g.lineStyle(2.5, PALETTE.gold, 0.85 * alpha);
    g.strokeCircle(at.x, at.y, ONBOARDING.ringRadiusPx + pulse);
    g.lineStyle(1, PALETTE.gold, 0.3 * alpha);
    g.strokeCircle(at.x, at.y, ONBOARDING.ringRadiusPx + pulse + 5);
  }

  /**
   * The mimed pull-back, and the arc it would produce.
   *
   * This is the whole reason the director exists. "Press near your pirate and drag AWAY
   * from where you want to go" is one sentence on a screen nobody opens; a ghost hand
   * doing it, in the arena, is not.
   */
  private drawMime(at: Vec2, nowMs: number, alpha: number): void {
    const g = this.coachGfx;
    const t = (nowMs % ONBOARDING.demoPeriodMs) / ONBOARDING.demoPeriodMs;
    // Pull out over the first 70%, snap back over the last 30% — the rhythm of a real
    // drag and release.
    const pull = t < 0.7 ? t / 0.7 : 0;
    const rad = (ONBOARDING.demoAngleDeg * Math.PI) / 180;
    const dist = ONBOARDING.demoDragPx * pull;
    const hand = { x: at.x + Math.cos(rad) * dist, y: at.y - Math.sin(rad) * dist };

    if (pull > 0.02) {
      g.lineStyle(3, 0xff5d5d, 0.55 * alpha);
      g.lineBetween(at.x, at.y, hand.x, hand.y);
      g.fillStyle(0xff5d5d, 0.8 * alpha);
      g.fillCircle(hand.x, hand.y, 6);
      g.lineStyle(1.5, 0xffffff, 0.5 * alpha);
      g.strokeCircle(hand.x, hand.y, 9);
    }

    // Where full power saturates, so "harder" has a visible ceiling.
    g.lineStyle(1, 0xffffff, 0.12 * alpha);
    g.strokeCircle(at.x, at.y, SLING.maxDragPx);

    // The resulting arc: opposite the pull, rising and falling.
    const reach = ONBOARDING.demoDragPx * 1.9 * (pull || 1);
    const dir = Math.cos(rad) >= 0 ? -1 : 1;
    g.fillStyle(0xfff2c8, 0.55 * alpha);
    for (let i = 1; i <= ONBOARDING.demoArcDots; i++) {
      const u = i / ONBOARDING.demoArcDots;
      g.fillCircle(
        at.x + dir * reach * u,
        at.y - Math.sin(u * Math.PI) * ONBOARDING.demoArcRisePx,
        2.4
      );
    }
  }

  /** A bobbing arrow pointing down at a HUD button. */
  private drawPointer(at: Vec2, nowMs: number, alpha: number): void {
    const g = this.uiGfx;
    const bob = Math.sin((nowMs / ONBOARDING.ringPeriodMs) * Math.PI * 2) * ONBOARDING.ringPulsePx;
    const y = at.y - ONBOARDING.pointerRiseAbovePx + bob;
    g.fillStyle(PALETTE.gold, 0.9 * alpha);
    g.fillTriangle(at.x - 9, y - 12, at.x + 9, y - 12, at.x, y + 2);
    g.fillStyle(PALETTE.gold, 0.55 * alpha);
    g.fillRect(at.x - 3, y - 24, 6, 12);
    // A ring around the button itself, so the arrow has an unambiguous destination.
    const w = ONBOARDING.pointerRingWidthPx;
    const h = ONBOARDING.pointerRingHeightPx;
    g.lineStyle(2, PALETTE.gold, 0.8 * alpha);
    g.strokeRoundedRect(at.x - w / 2, at.y - h / 2, w, h, 7);
  }
}
