/**
 * How to play.
 *
 * The two things a new player cannot guess are the slingshot (you pull *away* from the
 * pirate and he flies the other way) and the move→fire→end rule (firing permanently ends
 * your movement for the turn). Everything else on this screen is detail; those two are
 * the ones that make the game make sense.
 */

import Phaser from 'phaser';
import { UNIT, VIEW, WEAPONS, WEAPON_ORDER } from '../config/tuning';
import { sfx } from '../audio/sfx';
import { hex, inset, makeButton, PALETTE, panel, textStyle, title } from '../ui/kit';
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
  }

  /** A worked example of the one gesture the whole game is built on. */
  private drawSlingshotDiagram(g: Phaser.GameObjects.Graphics, cx: number, cy: number): void {
    inset(g, 40, 76, 304, 164);

    this.add
      .text(cx, cy - 72, '1.  The slingshot', textStyle(17, hex(PALETTE.gold)))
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
        'The dotted line is the same maths the physics runs.',
        textStyle(11, PALETTE.inkFaint, { align: 'center' })
      )
      .setOrigin(0.5)
      .setDepth(2);
  }

  private drawTurnRule(g: Phaser.GameObjects.Graphics, x: number, y: number): void {
    inset(g, x - 20, 76, VIEW.width - x - 24, 164);

    this.add.text(x, y, '2.  Your turn, in order', textStyle(17, hex(PALETTE.gold))).setDepth(2);

    const steps: [string, string][] = [
      ['ONE free throw', 'sling your pirate anywhere you can reach'],
      ['ONE weapon action', 'throw, place or unleash — your choice'],
      ['Turn ends', 'when everything has stopped moving'],
    ];
    steps.forEach(([label, detail], i) => {
      const sy = y + 30 + i * 34;
      this.add.text(x, sy, `${i + 1}.  ${label}`, textStyle(14)).setDepth(2);
      this.add.text(x + 150, sy + 1, detail, textStyle(12, PALETTE.inkDim)).setDepth(2);
    });

    this.add
      .text(
        x,
        y + 122,
        'You may fire before or after moving — but once you have fired, your move\nis gone. The water is instant death, for both crews.',
        textStyle(12, '#ff9c6b')
      )
      .setDepth(2);
  }

  /**
   * The one thing that is different when the opponent is the computer, and the one thing a
   * player will otherwise think is a bug: the controls stop responding on its turn.
   */
  private drawComputerNote(y: number): void {
    this.add
      .text(
        VIEW.width / 2,
        y,
        'Against the computer you are the Red Crew. Your controls lock while the Blue Crew ' +
          'thinks — watch its aim line to see what is coming.',
        textStyle(11, PALETTE.inkFaint)
      )
      .setOrigin(0.5)
      .setDepth(2);
  }

  private drawWeaponTable(g: Phaser.GameObjects.Graphics, x: number, y: number): void {
    inset(g, x - 8, y - 6, VIEW.width - 2 * x + 16, 172, PALETTE.goldDim);

    this.add.text(x + 8, y, '3.  The five weapons', textStyle(17, hex(PALETTE.gold))).setDepth(2);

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
