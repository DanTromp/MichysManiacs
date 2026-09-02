/**
 * The front door: title, play, instructions and sound controls.
 *
 * It also exists for a technical reason. Browsers will not start an AudioContext without
 * a user gesture, and under `file://` there is no way around that — so the Play button is
 * where `sfx.unlock()` happens. A game that opens straight into the arena is silent until
 * the player happens to click something.
 */

import Phaser from 'phaser';
import { AUDIO, HUD, TEAMS, VIEW, WEAPONS, WEAPON_ORDER } from '../config/tuning';
import { sfx } from '../audio/sfx';
import {
  hex,
  inset,
  makeButton,
  makeIconButton,
  makePortrait,
  PALETTE,
  panel,
  textStyle,
  title,
  type Button,
  type IconButton,
} from '../ui/kit';
import { ensurePlaceholderArt, TEX } from '../render/art';

/** Layout, in one place. The menu is a fixed 960x540 composition. */
const MENU = {
  panel: { x: 210, y: 40, width: 540, height: 452 },
  titleY: 92,
  portraitRadius: 38,
  portraitInset: 212,
  playY: 214,
  howY: 278,
  soundY: 338,
  weaponStripY: 412,
  weaponGap: 78,
} as const;

export class MenuScene extends Phaser.Scene {
  private soundButton!: IconButton;
  private muteLabel!: Phaser.GameObjects.Text;
  private volLabel!: Phaser.GameObjects.Text;
  private volDown!: Button;
  private volUp!: Button;

  constructor() {
    super('menu');
  }

  create(): void {
    ensurePlaceholderArt(this);
    this.drawBackdrop();

    const g = this.add.graphics().setDepth(10);
    const p = MENU.panel;
    panel(g, p.x, p.y, p.width, p.height);

    title(this, VIEW.width / 2, MENU.titleY, "Michy's Maniacs", 42).setDepth(12);
    this.add
      .text(
        VIEW.width / 2,
        MENU.titleY + 40,
        'a two-crew pirate artillery scrap',
        textStyle(15, PALETTE.inkDim)
      )
      .setOrigin(0.5)
      .setDepth(11);

    // A pirate from each crew, in large portraits, glaring across the title.
    TEAMS.forEach((team) => {
      const x =
        team.id === 0
          ? VIEW.width / 2 - MENU.portraitInset
          : VIEW.width / 2 + MENU.portraitInset;
      makePortrait(
        this,
        x,
        MENU.titleY + 14,
        TEX.pirate(team.id),
        MENU.portraitRadius,
        team.color
      ).setDepth(12);
      this.add
        .text(x, MENU.titleY + MENU.portraitRadius + 26, team.name, {
          ...textStyle(12),
          color: hex(team.color),
        })
        .setOrigin(0.5)
        .setDepth(12);
    });

    const play = makeButton(
      this,
      VIEW.width / 2,
      MENU.playY,
      'Play',
      () => {
        // The gesture that lets the AudioContext start.
        sfx.unlock();
        sfx.play('click');
        this.scene.start('arena');
      },
      {
        width: 360,
        height: 56,
        fontSize: 24,
        subtitle: `hot seat, 2 players \u00b7 ${TEAMS[0]!.name} vs ${TEAMS[1]!.name}`,
        badge: '\u21b5',
      }
    );
    play.container.setDepth(12);

    const how = makeButton(
      this,
      VIEW.width / 2,
      MENU.howY,
      'How to play',
      () => {
        sfx.unlock();
        sfx.play('click');
        this.scene.start('instructions');
      },
      { width: 360, height: 44, fontSize: 17 }
    );
    how.container.setDepth(12);

    this.buildSoundControls(g, MENU.soundY);
    this.buildWeaponStrip(g, MENU.weaponStripY);

    this.add
      .text(
        VIEW.width / 2,
        VIEW.height - 22,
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

  private buildSoundControls(g: Phaser.GameObjects.Graphics, y: number): void {
    const boxW = 360;
    const boxH = 44;
    const x = VIEW.width / 2 - boxW / 2;
    inset(g, x, y - boxH / 2, boxW, boxH);

    this.add
      .text(x + 16, y, 'Sound', textStyle(14, PALETTE.inkDim))
      .setOrigin(0, 0.5)
      .setDepth(11);

    this.soundButton = makeIconButton(
      this,
      x + 96,
      y,
      sfx.muted ? TEX.uiSoundOff : TEX.uiSoundOn,
      () => {
        sfx.unlock();
        const muted = sfx.toggleMute();
        this.refreshVolume();
        if (!muted) sfx.play('click');
      },
      { radius: 15, tooltip: '' }
    );
    this.soundButton.container.setDepth(12);

    this.muteLabel = this.add
      .text(x + 120, y, '', textStyle(13, PALETTE.ink))
      .setOrigin(0, 0.5)
      .setDepth(11);

    this.volDown = makeButton(
      this,
      x + 196,
      y,
      '\u2212',
      () => {
        sfx.unlock();
        sfx.setVolume(sfx.volume - AUDIO.volumeStep);
        this.refreshVolume();
        sfx.play('click');
      },
      { width: 38, height: 30, fontSize: 20, hitPadding: HUD.hitPaddingPx }
    );
    this.volUp = makeButton(
      this,
      x + 240,
      y,
      '+',
      () => {
        sfx.unlock();
        sfx.setVolume(sfx.volume + AUDIO.volumeStep);
        this.refreshVolume();
        sfx.play('click');
      },
      { width: 38, height: 30, fontSize: 20, hitPadding: HUD.hitPaddingPx }
    );
    this.volDown.container.setDepth(12);
    this.volUp.container.setDepth(12);

    this.volLabel = this.add
      .text(x + boxW - 16, y, '', textStyle(14, PALETTE.ink))
      .setOrigin(1, 0.5)
      .setDepth(11);
    this.refreshVolume();
  }

  private refreshVolume(): void {
    const steps = Math.round(1 / AUDIO.volumeStep);
    const bars = Math.round(sfx.volume * steps);
    this.volLabel.setText(`${'|'.repeat(bars)}${'\u00b7'.repeat(Math.max(0, steps - bars))}`);
    this.volLabel.setColor(sfx.muted ? PALETTE.inkFaint : PALETTE.ink);
    this.muteLabel.setText(sfx.muted ? 'off' : 'on');
    this.soundButton.setTexture(sfx.muted ? TEX.uiSoundOff : TEX.uiSoundOn);
    this.volDown.setEnabled(!sfx.muted);
    this.volUp.setEnabled(!sfx.muted);
  }

  /** A row of weapon icons, so the menu shows what the game actually contains. */
  private buildWeaponStrip(g: Phaser.GameObjects.Graphics, y: number): void {
    const boxW = 440;
    const boxH = 62;
    inset(g, VIEW.width / 2 - boxW / 2, y - boxH / 2 - 4, boxW, boxH, PALETTE.goldDim);

    const startX = VIEW.width / 2 - ((WEAPON_ORDER.length - 1) * MENU.weaponGap) / 2;
    WEAPON_ORDER.forEach((id, i) => {
      const x = startX + i * MENU.weaponGap;
      this.add.image(x, y - 10, TEX.icon(id)).setDisplaySize(26, 26).setDepth(11);
      this.add
        .text(x, y + 10, WEAPONS[id].name, textStyle(10, PALETTE.inkDim))
        .setOrigin(0.5)
        .setDepth(11);
    });
  }
}
