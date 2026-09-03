/**
 * The two-step action rail: `1 MOVE (optional)  ->  2 ATTACK`.
 *
 * It replaces a status sentence that read, in full:
 *
 *     drag from your pirate to sling him          move: ready
 *
 * which is a paragraph pretending to be a label. It said what the *pointer* did, not what
 * the *turn* was, and "move: ready" was the only place the turn's actual shape appeared.
 *
 * Two pills instead, each visibly available -> active -> spent, plus one caption carrying
 * `TURN_RULE.sentence`. The whole point is that a first-time player can see where they are
 * in the turn without reading anything, and see the consequence of attacking without
 * having to discover it.
 *
 * Drawn, never clicked. `ArenaScene.overHud()` treats `bounds` as interface so a press on
 * the rail cannot start a sling behind it.
 */

import Phaser from 'phaser';
import { HUD, TURN_RULE, VIEW } from '../config/tuning';
import { hex, PALETTE, textStyle } from './kit';

/** available: you may still do it · active: you are doing it · spent: it is gone. */
export type StepState = 'available' | 'active' | 'spent';

export interface ActionRail {
  container: Phaser.GameObjects.Container;
  /** Current step states, exposed so browser tests can read what the player can see. */
  readonly state: { move: StepState; attack: StepState; caption: string };
  update(move: StepState, attack: StepState, caption: string, warn: boolean): void;
  setVisible(visible: boolean): void;
}

export function makeActionRail(scene: Phaser.Scene): ActionRail {
  const spec = HUD.actionRail;
  const centreX = VIEW.width / 2;

  // Both pills are laid out from their LEFT edge, symmetrically about centre with the
  // arrow in the gap between them.
  const leftX = centreX - spec.gap / 2 - spec.stepWidth;
  const rightX = centreX + spec.gap / 2;

  const container = scene.add.container(0, 0);
  const g = scene.add.graphics();
  const top = spec.y - spec.stepHeight / 2;

  const label = (x: number, text: string): Phaser.GameObjects.Text =>
    scene.add
      .text(x + spec.stepWidth / 2 + 8, spec.y, text, textStyle(13))
      .setOrigin(0.5, 0.5);

  const numeral = (x: number, text: string): Phaser.GameObjects.Text =>
    scene.add.text(x + 13, spec.y, text, textStyle(14, hex(PALETTE.gold))).setOrigin(0.5, 0.5);

  const moveNum = numeral(leftX, '1');
  const moveLabel = label(leftX, TURN_RULE.moveStep);
  const attackNum = numeral(rightX, '2');
  const attackLabel = label(rightX, TURN_RULE.attackStep);

  const caption = scene.add
    .text(centreX, spec.y + spec.captionOffsetY, TURN_RULE.sentence, textStyle(11, PALETTE.inkDim))
    .setOrigin(0.5, 0);

  container.add([g, moveNum, moveLabel, attackNum, attackLabel, caption]);

  const state = { move: 'available' as StepState, attack: 'available' as StepState, caption: '' };

  /** One pill. The strike-through is what makes `spent` unmistakable at a glance. */
  const pill = (
    x: number,
    stepState: StepState,
    num: Phaser.GameObjects.Text,
    text: Phaser.GameObjects.Text
  ): void => {
    const w = spec.stepWidth;
    const h = spec.stepHeight;
    const spent = stepState === 'spent';
    const active = stepState === 'active';
    const alpha = spent ? 0.42 : 1;

    g.fillStyle(0x000000, 0.45 * alpha);
    g.fillRoundedRect(x, top + 2, w, h, 6);
    g.fillStyle(spent ? PALETTE.plankDark : active ? PALETTE.plankLight : PALETTE.plank, alpha);
    g.fillRoundedRect(x, top, w, h, 6);
    g.lineStyle(active ? 3 : 2, PALETTE.gold, active ? 1 : spent ? 0.25 : 0.6);
    g.strokeRoundedRect(x, top, w, h, 6);
    if (active) {
      g.lineStyle(1, PALETTE.gold, 0.45);
      g.strokeRoundedRect(x - 4, top - 4, w + 8, h + 8, 8);
    }
    if (spent) {
      g.lineStyle(2, 0x000000, 0.55);
      g.lineBetween(x + 8, spec.y + 1, x + w - 8, spec.y + 1);
      g.lineStyle(1.5, PALETTE.gold, 0.55);
      g.lineBetween(x + 8, spec.y, x + w - 8, spec.y);
    }

    num.setAlpha(alpha).setColor(spent ? PALETTE.inkFaint : hex(PALETTE.gold));
    text.setAlpha(alpha).setColor(spent ? PALETTE.inkFaint : PALETTE.ink);
  };

  const redraw = (): void => {
    g.clear();
    pill(leftX, state.move, moveNum, moveLabel);
    pill(rightX, state.attack, attackNum, attackLabel);

    // The arrow between them: "then", not "must".
    const ax = centreX - spec.arrowWidth / 2;
    g.fillStyle(PALETTE.gold, state.move === 'spent' ? 0.4 : 0.75);
    g.fillTriangle(
      ax,
      spec.y - spec.arrowHeight / 2,
      ax,
      spec.y + spec.arrowHeight / 2,
      ax + spec.arrowWidth,
      spec.y
    );
  };

  redraw();

  return {
    container,
    state,
    update(move: StepState, attack: StepState, text: string, warn: boolean) {
      const changed = move !== state.move || attack !== state.attack;
      state.move = move;
      state.attack = attack;
      state.caption = text;
      caption.setText(text);
      caption.setColor(warn ? '#ff9c6b' : PALETTE.inkDim);
      if (changed) redraw();
    },
    setVisible(visible: boolean) {
      container.setVisible(visible);
    },
  };
}
