/**
 * How to play.
 *
 * The two things a new player cannot guess are the slingshot (you pull *away* from the
 * pirate and he flies the other way) and what attacking costs you (it ends the turn, and
 * gives up the move if you had not used it). Everything else on this screen is detail;
 * those two are the ones that make the game make sense.
 *
 * This screen used to number its sections `1 ... 2 ... 3` and, inside the turn section,
 * number the turn itself `1 ... 2 ... 3` as well — which reads as a mandatory order and
 * was only corrected by a sentence further down the box (DF-04). The simulation has always
 * allowed firing first. The numbering is gone from the sections, and the turn now uses the
 * same two-step rail and the same sentence as the match HUD, from `TURN_RULE`.
 */

import Phaser from 'phaser';
import { TURN_RULE, UNIT, VIEW, WEAPONS, WEAPON_ORDER } from '../config/tuning';
import { sfx } from '../audio/sfx';
import { hex, fitSceneToSafeArea, inset, makeButton, PALETTE, panel, textStyle, title } from '../ui/kit';
import { fitMetrics, insetsToLogical, readCssInsets } from '../ui/safeArea';
import { ensurePlaceholderArt, TEX } from '../render/art';

export class InstructionsScene extends Phaser.Scene {
  constructor() {
    super('instructions');
  }

  create(): void {
    ensurePlaceholderArt(this);

    const g = this.add.graphics().setDepth(1);
    g.fillStyle(0x102437, 1);
    g.fillRect(0, 0, VIEW.width, VIEW.height);
    panel(g, 20, 14, VIEW.width - 40, VIEW.height - 82);

    title(this, VIEW.width / 2, 44, 'How to play', 28).setDepth(3);

    this.drawSlingshotDiagram(g, 192, 152);
    this.drawTurnRule(g, 388, 86);
    this.drawComputerNote(250);
    this.drawWeaponTable(g, 44, 268);

    const back = makeButton(
      this,
      VIEW.width / 2,
      VIEW.height - 36,
      'Back to the menu',
      () => {
        sfx.play('click');
        this.scene.start('menu');
      },
      { width: 260, height: 44, fontSize: 17, badge: 'esc' }
    );
    back.container.setDepth(3);

    this.input.keyboard?.on('keydown-ESC', () => this.scene.start('menu'));
    this.input.keyboard?.on('keydown-ENTER', () => this.scene.start('menu'));
    this.bindSafeArea();
  }

  /**
   * Keep the whole page inside the safe area — DF-15.
   *
   * Every offset on this screen is pinned to 960x540 and always was. Under `Scale.FIT`
   * nothing runs off the logical stage, so nothing is clipped by the CANVAS; what a notch
   * or a home indicator can still cover is the part of the canvas underneath it, and the
   * Back button sits 36 px from the bottom edge, which is exactly where an iPhone's home
   * indicator lives. Scaling the composition into the visible rectangle costs nothing when
   * there are no insets and is the difference between a reachable button and one behind a
   * system gesture area when there are.
   */
  private bindSafeArea(): void {
    const apply = (): void => {
      const metrics = fitMetrics(
        this.scale.parentSize.width || this.scale.displaySize.width,
        this.scale.parentSize.height || this.scale.displaySize.height,
        VIEW.width,
        VIEW.height
      );
      fitSceneToSafeArea(
        this,
        insetsToLogical(readCssInsets(window), metrics),
        VIEW.width,
        VIEW.height
      );
    };
    apply();
    this.scale.on(Phaser.Scale.Events.RESIZE, apply);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () =>
      this.scale.off(Phaser.Scale.Events.RESIZE, apply)
    );
  }

  /** A worked example of the one gesture the whole game is built on. */
  private drawSlingshotDiagram(g: Phaser.GameObjects.Graphics, cx: number, cy: number): void {
    inset(g, 40, 76, 304, 164);

    this.add
      .text(cx, cy - 72, 'The slingshot', textStyle(17, hex(PALETTE.gold)))
      .setOrigin(0.5)
      .setDepth(2);
    this.add
      .text(cx, cy - 48, 'Press near your pirate and drag AWAY from where\nyou want to go, like a catapult. Release to launch.', textStyle(12, PALETTE.inkDim, { align: 'center' }))
      .setOrigin(0.5)
      .setDepth(2);

    const px = cx - 48;
    const py = cy + 30;
    this.add.image(px, py, TEX.pirate(0)).setDisplaySize(24, 38).setDepth(2);

    // Ground line, under his feet.
    g.fillStyle(0x6b4420, 1);
    g.fillRect(cx - 118, py + UNIT.height / 2 + 4, 236, 7);

    // The drag: back and down, but kept above the ground so it stays readable.
    const dragEnd = { x: px - 50, y: py + 14 };
    g.lineStyle(3.5, 0xff5d5d, 0.9);
    g.lineBetween(px, py, dragEnd.x, dragEnd.y);
    g.fillStyle(0xff5d5d, 1);
    g.fillCircle(dragEnd.x, dragEnd.y, 5);
    this.add
      .text(dragEnd.x - 9, dragEnd.y, 'drag', textStyle(11, '#ff9c9c'))
      .setOrigin(1, 0.5)
      .setDepth(2);

    // The resulting arc, drawn as the game draws it.
    g.fillStyle(0xfff2c8, 0.9);
    for (let i = 1; i <= 14; i++) {
      const t = i / 14;
      const x = px + t * 126;
      const y = py - Math.sin(t * Math.PI) * 54;
      g.fillCircle(x, y, 2.6);
    }
    g.lineStyle(2, 0xffd166, 0.9);
    g.strokeCircle(px + 126, py, 9);
    this.add
      .text(px + 126, py - 24, 'he lands here', textStyle(11, '#ffd166'))
      .setOrigin(0.5)
      .setDepth(2);

    this.add
      .text(
        cx,
        cy + 72,
        'Mouse or finger — the whole game plays with either.',
        textStyle(11, PALETTE.inkFaint, { align: 'center' })
      )
      .setOrigin(0.5)
      .setDepth(2);
  }

  /**
   * The turn, as the match HUD shows it: two steps, and one sentence about the cost.
   *
   * Not "1 ... 2 ... 3". The numbers are the rail's step numbers, and the second step is
   * reachable from the start — which is what `TURN_RULE.sentence` says, in the same words
   * the HUD uses.
   */
  private drawTurnRule(g: Phaser.GameObjects.Graphics, x: number, y: number): void {
    inset(g, x - 20, 76, VIEW.width - x - 24, 164);

    this.add.text(x, y, 'Your turn', textStyle(17, hex(PALETTE.gold))).setDepth(2);

    const steps: [string, string][] = [
      [`1   ${TURN_RULE.moveStep}`, 'sling your pirate — or skip it entirely'],
      [`2   ${TURN_RULE.attackStep}`, 'throw, place or unleash. Once.'],
    ];
    steps.forEach(([label, detail], i) => {
      const sy = y + 32 + i * 32;
      this.add.text(x, sy, label, textStyle(14)).setDepth(2);
      this.add.text(x + 170, sy + 1, detail, textStyle(12, PALETTE.inkDim)).setDepth(2);
    });

    this.add
      .text(x, y + 104, TURN_RULE.sentence, {
        ...textStyle(12, '#ff9c6b'),
        wordWrap: { width: VIEW.width - x - 64 },
      })
      .setDepth(2);

    this.add
      .text(
        x,
        y + 140,
        'Tapping the chosen weapon again puts it away. So does Cancel, top right.',
        textStyle(11, PALETTE.inkFaint)
      )
      .setDepth(2);
  }

  /**
   * The two things a player will otherwise think are bugs: the water kills instantly, and
   * the controls stop responding while the computer takes its turn.
   */
  private drawComputerNote(y: number): void {
    this.add
      .text(
        VIEW.width / 2,
        y,
        'The water is instant death, for both crews.  ·  Against the computer you are the Red Crew: ' +
          'your controls lock while the Blue Crew thinks — watch its aim line to see what is coming.',
        textStyle(11, PALETTE.inkFaint)
      )
      .setOrigin(0.5)
      .setDepth(2);
  }

  private drawWeaponTable(g: Phaser.GameObjects.Graphics, x: number, y: number): void {
    inset(g, x - 8, y - 6, VIEW.width - 2 * x + 16, 172, PALETTE.goldDim);

    this.add.text(x + 8, y, 'The five weapons', textStyle(17, hex(PALETTE.gold))).setDepth(2);

    WEAPON_ORDER.forEach((id, i) => {
      const spec = WEAPONS[id];
      const ry = y + 30 + i * 26;
      this.add.image(x + 20, ry + 7, TEX.icon(id)).setDisplaySize(20, 20).setDepth(2);
      this.add
        .text(x + 38, ry, `[${spec.hotkey}]  ${spec.name}`, {
          ...textStyle(13),
          color: hex(spec.tint),
        })
        .setDepth(2);
      this.add.text(x + 196, ry + 1, spec.blurb, textStyle(12, PALETTE.inkDim)).setDepth(2);
      this.add
        .text(
          VIEW.width - x - 16,
          ry + 1,
          spec.ammo === Infinity ? 'unlimited' : `${spec.ammo} per crew`,
          textStyle(12, PALETTE.inkFaint)
        )
        .setOrigin(1, 0)
        .setDepth(2);
    });
  }
}
