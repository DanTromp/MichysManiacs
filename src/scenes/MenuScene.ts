/**
 * The front door: title, opponent, difficulty, instructions and sound.
 *
 * It also exists for a technical reason. Browsers will not start an AudioContext without
 * a user gesture, and under `file://` there is no way around that — so the Play button is
 * where `sfx.unlock()` happens. A game that opens straight into the arena is silent until
 * the player happens to click something.
 */

import Phaser from 'phaser';
import {
  AI,
  AUDIO,
  DIFFICULTIES,
  HUD,
  TEAMS,
  VIEW,
  WEAPONS,
  WEAPON_ORDER,
  type Difficulty,
  type GameMode,
} from '../config/tuning';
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
import {
  setupForNewMatch,
  type MatchSetup,
  type TeamId,
} from '../game/matchSetup';

export type { MatchSetup } from '../game/matchSetup';

/**
 * The last choice, kept in module scope so it survives leaving and re-entering the menu,
 * and so a rematch straight off the victory screen replays the same kind of match.
 *
 * In memory only: `localStorage` is unreliable under `file://` (DESIGN.md), and losing a
 * menu choice on reload is not worth a storage exception on the player's desktop.
 */
type MenuChoice = Pick<MatchSetup, 'mode' | 'difficulty'>;

let lastSetup: MenuChoice = { mode: 'cpu', difficulty: 'normal' };
let hotseatStartingTeam: TeamId = 0;

export function currentSetup(): MatchSetup {
  return setupForNewMatch(
    { ...lastSetup, hotseatStartingTeam },
    typeof location === 'undefined' ? '' : location.search
  );
}

/** Layout, in one place. The menu is a fixed 960x540 composition. */
const MENU = {
  panel: { x: 190, y: 30, width: 580, height: 474 },
  titleY: 78,
  portraitRadius: 32,
  portraitInset: 228,
  opponentLabelY: 160,
  opponentY: 194,
  opponentWidth: 236,
  difficultyY: 254,
  difficultyWidth: 116,
  difficultyGap: 8,
  playY: 318,
  howY: 368,
  soundY: 418,
  weaponStripY: 476,
  weaponGap: 78,
} as const;

export class MenuScene extends Phaser.Scene {
  private soundButton!: IconButton;
  private muteLabel!: Phaser.GameObjects.Text;
  private volLabel!: Phaser.GameObjects.Text;
  private volDown!: Button;
  private volUp!: Button;

  private modeButtons = new Map<GameMode, Button>();
  private difficultyButtons = new Map<Difficulty, Button>();
  private playButton!: Button;
  private difficultyHint!: Phaser.GameObjects.Text;

  constructor() {
    super('menu');
  }

  create(): void {
    ensurePlaceholderArt(this);
    // Phaser reuses the scene instance across scene.start(), and field initialisers only
    // run in the constructor, so the maps have to be cleared here or they hold destroyed
    // buttons from the previous visit.
    this.modeButtons.clear();
    this.difficultyButtons.clear();
    this.drawBackdrop();

    const g = this.add.graphics().setDepth(10);
    const p = MENU.panel;
    panel(g, p.x, p.y, p.width, p.height);

    title(this, VIEW.width / 2, MENU.titleY, "Michy's Maniacs", 36).setDepth(12);
    this.add
      .text(
        VIEW.width / 2,
        MENU.titleY + 32,
        'a two-crew pirate artillery scrap',
        textStyle(14, PALETTE.inkDim)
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
        MENU.titleY + 8,
        TEX.pirate(team.id),
        MENU.portraitRadius,
        team.color
      ).setDepth(12);
      this.add
        .text(x, MENU.titleY + MENU.portraitRadius + 20, team.name, {
          ...textStyle(11),
          color: hex(team.color),
        })
        .setOrigin(0.5)
        .setDepth(12);
    });

    this.buildOpponentChoice();
    this.buildDifficultyChoice();
    this.buildPlay();
    this.buildSoundControls(g, MENU.soundY);
    this.buildWeaponStrip(g, MENU.weaponStripY);
    this.refreshSetup();

    this.add
      .text(
        VIEW.width / 2,
        VIEW.height - 12,
        'Art and audio are original or CC0 — see CREDITS.md. No Nitrome assets.',
        textStyle(10, PALETTE.inkFaint)
      )
      .setOrigin(0.5)
      .setDepth(11);

    this.input.keyboard?.on('keydown-ENTER', () => this.start());
  }

  // ------------------------------------------------------------------ the choices

  /**
   * Who is on the other side. Two plaques rather than one toggle, because a toggle only
   * shows the state it is in, and this is the first decision the player makes.
   */
  private buildOpponentChoice(): void {
    this.add
      .text(
        VIEW.width / 2,
        MENU.opponentLabelY,
        'Who are you playing?',
        textStyle(13, PALETTE.inkDim)
      )
      .setOrigin(0.5)
      .setDepth(11);

    const options: { mode: GameMode; label: string; subtitle: string }[] = [
      { mode: 'cpu', label: 'vs Computer', subtitle: `one player \u00b7 you are ${TEAMS[0]!.name}` },
      { mode: 'hotseat', label: 'Hot seat', subtitle: 'two players \u00b7 share the mouse' },
    ];

    options.forEach((option, i) => {
      const x = VIEW.width / 2 + (i === 0 ? -1 : 1) * (MENU.opponentWidth / 2 + 6);
      const button = makeButton(
        this,
        x,
        MENU.opponentY,
        option.label,
        () => {
          sfx.unlock();
          sfx.play('click');
          lastSetup = { ...lastSetup, mode: option.mode };
          this.refreshSetup();
        },
        { width: MENU.opponentWidth, height: 50, fontSize: 18, subtitle: option.subtitle }
      );
      button.container.setDepth(12);
      this.modeButtons.set(option.mode, button);
    });
  }

  private buildDifficultyChoice(): void {
    const total =
      DIFFICULTIES.length * MENU.difficultyWidth + (DIFFICULTIES.length - 1) * MENU.difficultyGap;
    const startX = (VIEW.width - total + MENU.difficultyWidth) / 2;

    DIFFICULTIES.forEach((id, i) => {
      const button = makeButton(
        this,
        startX + i * (MENU.difficultyWidth + MENU.difficultyGap),
        MENU.difficultyY,
        AI.levels[id].label,
        () => {
          sfx.unlock();
          sfx.play('click');
          // Choosing a difficulty is also choosing to play the computer. Otherwise the
          // row is a set of controls that visibly do nothing in hot seat.
          lastSetup = { mode: 'cpu', difficulty: id };
          this.refreshSetup();
        },
        { width: MENU.difficultyWidth, height: 40, fontSize: 15 }
      );
      button.container.setDepth(12);
      this.difficultyButtons.set(id, button);
    });

    this.difficultyHint = this.add
      .text(VIEW.width / 2, MENU.difficultyY + 30, '', textStyle(11, PALETTE.inkFaint))
      .setOrigin(0.5)
      .setDepth(11);
  }

  private buildPlay(): void {
    this.playButton = makeButton(this, VIEW.width / 2, MENU.playY, 'Play', () => this.start(), {
      width: 380,
      height: 50,
      fontSize: 24,
      subtitle: ' ',
      badge: '\u21b5',
    });
    this.playButton.container.setDepth(12);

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
      { width: 380, height: 38, fontSize: 16 }
    );
    how.container.setDepth(12);
  }

  /** Paint the current choice onto every control that reflects it. */
  private refreshSetup(): void {
    for (const [mode, button] of this.modeButtons) button.setSelected(mode === lastSetup.mode);

    const vsCpu = lastSetup.mode === 'cpu';
    for (const [id, button] of this.difficultyButtons) {
      button.setEnabled(vsCpu);
      button.setSelected(vsCpu && id === lastSetup.difficulty);
    }

    const level = AI.levels[lastSetup.difficulty];
    this.difficultyHint.setText(vsCpu ? level.blurb : 'no computer crew in a hot seat game');
    this.difficultyHint.setColor(vsCpu ? PALETTE.inkDim : PALETTE.inkFaint);

    this.playButton.setSubtitle(
      vsCpu
        ? `${TEAMS[0]!.name} vs the computer \u00b7 ${level.label}`
        : `${TEAMS[0]!.name} vs ${TEAMS[1]!.name}`
    );
  }

  private start(): void {
    // The gesture that lets the AudioContext start.
    sfx.unlock();
    sfx.play('click');
    const setup = currentSetup();
    hotseatStartingTeam = setup.hotseatStartingTeam;
    this.scene.start('arena', setup);
  }

  // ------------------------------------------------------------------ decoration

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
    const boxW = 380;
    const boxH = 40;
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
      { radius: 14, tooltip: '' }
    );
    this.soundButton.container.setDepth(12);

    this.muteLabel = this.add
      .text(x + 118, y, '', textStyle(13, PALETTE.ink))
      .setOrigin(0, 0.5)
      .setDepth(11);

    this.volDown = makeButton(
      this,
      x + 208,
      y,
      '\u2212',
      () => {
        sfx.unlock();
        sfx.setVolume(sfx.volume - AUDIO.volumeStep);
        this.refreshVolume();
        sfx.play('click');
      },
      { width: 36, height: 28, fontSize: 20, hitPadding: HUD.hitPaddingPx }
    );
    this.volUp = makeButton(
      this,
      x + 250,
      y,
      '+',
      () => {
        sfx.unlock();
        sfx.setVolume(sfx.volume + AUDIO.volumeStep);
        this.refreshVolume();
        sfx.play('click');
      },
      { width: 36, height: 28, fontSize: 20, hitPadding: HUD.hitPaddingPx }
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
    const boxH = 50;
    inset(g, VIEW.width / 2 - boxW / 2, y - boxH / 2 - 2, boxW, boxH, PALETTE.goldDim);

    const startX = VIEW.width / 2 - ((WEAPON_ORDER.length - 1) * MENU.weaponGap) / 2;
    WEAPON_ORDER.forEach((id, i) => {
      const x = startX + i * MENU.weaponGap;
      this.add.image(x, y - 8, TEX.icon(id)).setDisplaySize(22, 22).setDepth(11);
      this.add
        .text(x, y + 9, WEAPONS[id].name, textStyle(9, PALETTE.inkDim))
        .setOrigin(0.5)
        .setDepth(11);
    });
  }
}
