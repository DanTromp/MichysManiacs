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
import { makeButton, PALETTE, panel, rule, textStyle } from '../ui/kit';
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
    panel(g, 24, 18, VIEW.width - 48, VIEW.height - 90);
    rule(g, 60, 62, VIEW.width - 120);

    this.add
      .text(VIEW.width / 2, 38, 'How to play', textStyle(26))
      .setOrigin(0.5)
      .setDepth(2);

    this.drawSlingshotDiagram(g, 190, 150);
    this.drawTurnRule(560, 96);
    this.drawWeaponTable(60, 268);

    const back = makeButton(
      this,
      VIEW.width / 2,
      VIEW.height - 40,
      'Back to the menu',
      () => {
        sfx.play('click');
        this.scene.start('menu');
      },
      { width: 260, height: 44, fontSize: 17, subtitle: '[esc]' }
    );
    back.container.setDepth(3);

    this.input.keyboard?.on('keydown-ESC', () => this.scene.start('menu'));
    this.input.keyboard?.on('keydown-ENTER', () => this.scene.start('menu'));
  }

  /** A worked example of the one gesture the whole game is built on. */
  private drawSlingshotDiagram(g: Phaser.GameObjects.Graphics, cx: number, cy: number): void {
    this.add
      .text(cx, cy - 82, '1.  The slingshot', textStyle(18, PALETTE.gold.toString(16) ? '#f2c14e' : undefined))
      .setOrigin(0.5)
      .setDepth(2);
    this.add
      .text(
        cx,
        cy - 58,
        'Press near your pirate and drag AWAY from where\nyou want to go, like a catapult. Release to launch.',
        textStyle(13, PALETTE.inkDim, { align: 'center' })
      )
      .setOrigin(0.5)
      .setDepth(2);

    const px = cx - 60;
    const py = cy + 40;
    this.add.image(px, py, TEX.pirate(0)).setDisplaySize(24, 38).setDepth(2);

    // Ground line.
    g.fillStyle(0x6b4420, 1);
    g.fillRect(cx - 130, py + UNIT.height / 2 + 4, 260, 10);

    // The drag: back and down.
    const dragEnd = { x: px - 62, y: py + 34 };
    g.lineStyle(3.5, 0xff5d5d, 0.9);
    g.lineBetween(px, py, dragEnd.x, dragEnd.y);
    g.fillStyle(0xff5d5d, 1);
    g.fillCircle(dragEnd.x, dragEnd.y, 5);
    this.add
      .text(dragEnd.x - 4, dragEnd.y + 14, 'drag', textStyle(11, '#ff9c9c'))
      .setOrigin(0.5)
      .setDepth(2);

    // The resulting arc, drawn as the game draws it.
    g.fillStyle(0xfff2c8, 0.9);
    for (let i = 1; i <= 14; i++) {
      const t = i / 14;
      const x = px + t * 150;
      const y = py - Math.sin(t * Math.PI) * 66;
      g.fillCircle(x, y, 2.6);
    }
    g.lineStyle(2, 0xffd166, 0.9);
    g.strokeCircle(px + 150, py, 9);
    this.add
      .text(px + 150, py - 26, 'he lands here', textStyle(11, '#ffd166'))
      .setOrigin(0.5)
      .setDepth(2);

    this.add
      .text(
        cx,
        cy + 96,
        'The dotted line is exact. It is the same maths the\nphysics runs, so it never lies to you.',
        textStyle(12, PALETTE.inkFaint, { align: 'center' })
      )
      .setOrigin(0.5)
      .setDepth(2);
  }

  private drawTurnRule(x: number, y: number): void {
    this.add.text(x, y, '2.  Your turn, in order', textStyle(18, '#f2c14e')).setDepth(2);

    const steps: [string, string][] = [
      ['ONE free throw', 'sling your pirate anywhere you can reach'],
      ['ONE weapon action', 'throw, place or unleash — your choice'],
      ['Turn ends', 'when everything has stopped moving'],
    ];
    steps.forEach(([title, detail], i) => {
      const sy = y + 34 + i * 44;
      this.add.text(x, sy, `${i + 1}.  ${title}`, textStyle(15)).setDepth(2);
      this.add.text(x + 18, sy + 18, detail, textStyle(12, PALETTE.inkDim)).setDepth(2);
    });

    this.add
      .text(
        x,
        y + 176,
        'You may fire before or after moving — but once you\nhave fired, your move is gone. Choose in that order.',
        textStyle(13, '#ff9c6b')
      )
      .setDepth(2);

    this.add
      .text(
        x,
        y + 220,
        'The water is instant death, for both crews.\nMost kills are a shove, not a hit.',
        textStyle(12, PALETTE.inkFaint)
      )
      .setDepth(2);
  }

  private drawWeaponTable(x: number, y: number): void {
    this.add.text(x, y, '3.  The five weapons', textStyle(18, '#f2c14e')).setDepth(2);

    WEAPON_ORDER.forEach((id, i) => {
      const spec = WEAPONS[id];
      const ry = y + 32 + i * 27;
      this.add.image(x + 12, ry + 6, TEX.icon(id)).setDisplaySize(20, 20).setDepth(2);
      this.add
        .text(x + 30, ry, `[${spec.hotkey}]  ${spec.name}`, textStyle(14))
        .setDepth(2);
      this.add.text(x + 196, ry + 1, spec.blurb, textStyle(12, PALETTE.inkDim)).setDepth(2);
      this.add
        .text(
          x + 560,
          ry + 1,
          spec.ammo === Infinity ? 'unlimited' : `${spec.ammo} per crew`,
          textStyle(12, PALETTE.inkFaint)
        )
        .setDepth(2);
    });
  }
}
