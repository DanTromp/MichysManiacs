/**
 * The front door: title, play, instructions and sound controls.
 *
 * It also exists for a technical reason. Browsers will not start an AudioContext without
 * a user gesture, and under `file://` there is no way around that — so the Play button is
 * where `sfx.unlock()` happens. A game that opens straight into the arena is silent until
 * the player happens to click something.
 */

import Phaser from 'phaser';
import { AUDIO, TEAMS, VIEW, WEAPONS, WEAPON_ORDER } from '../config/tuning';
import { sfx } from '../audio/sfx';
import { makeButton, PALETTE, panel, rule, textStyle, type Button } from '../ui/kit';
import { ensurePlaceholderArt, TEX } from '../render/art';

export class MenuScene extends Phaser.Scene {
  private muteButton!: Button;
  private volLabel!: Phaser.GameObjects.Text;

  constructor() {
    super('menu');
  }

  create(): void {
    ensurePlaceholderArt(this);
    this.drawBackdrop();

    const g = this.add.graphics().setDepth(10);
    panel(g, VIEW.width / 2 - 250, 54, 500, 400);
    rule(g, VIEW.width / 2 - 200, 152, 400);

    this.add
      .text(VIEW.width / 2, 86, "Michy's Maniacs", textStyle(40))
      .setOrigin(0.5)
      .setDepth(11);
    this.add
      .text(VIEW.width / 2, 126, 'a two-crew pirate artillery scrap', textStyle(15, PALETTE.inkDim))
      .setOrigin(0.5)
      .setDepth(11);

    // A pirate from each crew, glaring at each other over the title.
    this.add.image(VIEW.width / 2 - 200, 104, TEX.pirate(0)).setDisplaySize(38, 60).setDepth(11);
    this.add
      .image(VIEW.width / 2 + 200, 104, TEX.pirate(1))
      .setDisplaySize(38, 60)
      .setFlipX(true)
      .setDepth(11);

    const play = makeButton(
      this,
      VIEW.width / 2,
      196,
      'Play — hot seat, 2 players',
      () => {
        // The gesture that lets the AudioContext start.
        sfx.unlock();
        sfx.play('click');
        this.scene.start('arena');
      },
      { width: 380, height: 54, fontSize: 21, subtitle: `${TEAMS[0]!.name} vs ${TEAMS[1]!.name}` }
    );
    play.container.setDepth(12);

    const how = makeButton(
      this,
      VIEW.width / 2,
      262,
      'How to play',
      () => {
        sfx.unlock();
        sfx.play('click');
        this.scene.start('instructions');
      },
      { width: 380, height: 46, fontSize: 17 }
    );
    how.container.setDepth(12);

    this.buildSoundControls(324);
    this.buildWeaponStrip(402);

    this.add
      .text(
        VIEW.width / 2,
        VIEW.height - 24,
        'Art and audio are original or CC0 — see CREDITS.md. No Nitrome assets.',
        textStyle(11, PALETTE.inkFaint)
      )
      .setOrigin(0.5)
      .setDepth(11);

    this.input.keyboard?.on('keydown-ENTER', () => {
      sfx.unlock();
      this.scene.start('arena');
    });
  }

  private drawBackdrop(): void {
    const g = this.add.graphics().setDepth(0);
    const top = Phaser.Display.Color.IntegerToColor(0x11253c);
    const bottom = Phaser.Display.Color.IntegerToColor(0x3f7fa3);
    const bands = 40;
    for (let i = 0; i < bands; i++) {
      const c = Phaser.Display.Color.Interpolate.ColorWithColor(top, bottom, bands - 1, i);
      g.fillStyle(Phaser.Display.Color.GetColor(c.r, c.g, c.b), 1);
      g.fillRect(0, (VIEW.height * i) / bands, VIEW.width, VIEW.height / bands + 1);
    }
    g.fillStyle(0x14486e, 1);
    g.fillRect(0, VIEW.height - 90, VIEW.width, 90);
    g.lineStyle(2, 0x8fd3f0, 0.5);
    for (let x = 0; x <= VIEW.width; x += 18) {
      g.lineBetween(
        x,
        VIEW.height - 90 + Math.sin(x * 0.03) * 4,
        x + 18,
        VIEW.height - 90 + Math.sin((x + 18) * 0.03) * 4
      );
    }
  }

  private buildSoundControls(y: number): void {
    this.add
      .text(VIEW.width / 2 - 186, y, 'Sound', textStyle(15, PALETTE.inkDim))
      .setOrigin(0, 0.5)
      .setDepth(11);

    this.muteButton = makeButton(
      this,
      VIEW.width / 2 - 88,
      y,
      sfx.muted ? 'Off' : 'On',
      () => {
        sfx.unlock();
        const muted = sfx.toggleMute();
        this.muteButton.setLabel(muted ? 'Off' : 'On');
        if (!muted) sfx.play('click');
      },
      { width: 84, height: 36, fontSize: 15 }
    );
    this.muteButton.container.setDepth(12);

    const down = makeButton(
      this,
      VIEW.width / 2 + 10,
      y,
      '−',
      () => {
        sfx.unlock();
        sfx.setVolume(sfx.volume - AUDIO.volumeStep);
        this.refreshVolume();
        sfx.play('click');
      },
      { width: 44, height: 36, fontSize: 20 }
    );
    const up = makeButton(
      this,
      VIEW.width / 2 + 60,
      y,
      '+',
      () => {
        sfx.unlock();
        sfx.setVolume(sfx.volume + AUDIO.volumeStep);
        this.refreshVolume();
        sfx.play('click');
      },
      { width: 44, height: 36, fontSize: 20 }
    );
    down.container.setDepth(12);
    up.container.setDepth(12);

    this.volLabel = this.add
      .text(VIEW.width / 2 + 130, y, '', textStyle(15, PALETTE.ink))
      .setOrigin(0.5)
      .setDepth(11);
    this.refreshVolume();
  }

  private refreshVolume(): void {
    const steps = Math.round(1 / AUDIO.volumeStep);
    const bars = Math.round(sfx.volume * steps);
    this.volLabel.setText(`${'|'.repeat(bars)}${'·'.repeat(Math.max(0, steps - bars))}`);
    this.muteButton.setLabel(sfx.muted ? 'Off' : 'On');
  }

  /** A row of weapon icons, so the menu shows what the game actually contains. */
  private buildWeaponStrip(y: number): void {
    const gap = 76;
    const startX = VIEW.width / 2 - ((WEAPON_ORDER.length - 1) * gap) / 2;
    WEAPON_ORDER.forEach((id, i) => {
      const x = startX + i * gap;
      this.add.image(x, y, TEX.icon(id)).setDisplaySize(26, 26).setDepth(11);
      this.add
        .text(x, y + 20, WEAPONS[id].name, textStyle(10, PALETTE.inkFaint))
        .setOrigin(0.5)
        .setDepth(11);
    });
  }
}
