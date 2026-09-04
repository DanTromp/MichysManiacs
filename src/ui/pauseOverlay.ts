import Phaser from 'phaser';
import { AUDIO, MIN_TARGET_LOGICAL_PX, VIEW } from '../config/tuning';
import { settings } from '../config/settings';
import { sfx } from '../audio/sfx';
import { makeButton, PALETTE, panel, textStyle } from './kit';

export type PauseOverlayMode = 'pause' | 'settings' | 'confirmRestart' | 'confirmMenu';

export interface PauseOverlayActions {
  resume(): void;
  restart(): void;
  mainMenu(): void;
  show(mode: PauseOverlayMode): void;
}

/**
 * The modal pause surface.
 *
 * LAYOUT NOTE. Every row pitch is `MIN_TARGET_LOGICAL_PX` rather than a hand-picked
 * number. It used to be 56 px against buttons that are 46 px of art plus 8 px of padding a
 * side — 62 px of target — so adjacent targets already overlapped by 6 px before this
 * session touched anything, and a tap near the top edge of "Main menu" could land on
 * "Settings". Inflating the targets to the touch rule would have made that overlap 10 px.
 * Deriving the pitch from the same constant keeps the two in step: tighten the rule and the
 * rows move apart by themselves.
 */
const ROW = MIN_TARGET_LOGICAL_PX;

export function makePauseOverlay(
  scene: Phaser.Scene,
  mode: PauseOverlayMode,
  actions: PauseOverlayActions
): Phaser.GameObjects.Container {
  const container = scene.add.container(0, 0);
  const g = scene.add.graphics();
  g.fillStyle(0x000000, 0.68);
  g.fillRect(0, 0, VIEW.width, VIEW.height);

  const w = 430;
  // Derived from the row pitch, so a taller row can never overflow the panel it sits in.
  const h =
    mode === 'pause'
      ? Math.round(96 + ROW * 3 + 92)
      : mode === 'settings'
        ? Math.round(104 + ROW * 3 + 84)
        : Math.round(118 + ROW + 76);
  const x = (VIEW.width - w) / 2;
  const y = (VIEW.height - h) / 2;
  panel(g, x, y, w, h);
  container.add(g);

  const heading =
    mode === 'pause'
      ? 'Match paused'
      : mode === 'settings'
        ? 'Settings'
        : mode === 'confirmRestart'
          ? 'Restart this match?'
          : 'Abandon this match?';
  container.add(scene.add.text(VIEW.width / 2, y + 40, heading, textStyle(26)).setOrigin(0.5));

  const button = (
    atY: number,
    label: string,
    click: () => void,
    accent: number = PALETTE.gold
  ): void => {
    const made = makeButton(scene, VIEW.width / 2, atY, label, click, {
      width: 310,
      height: 46,
      accent,
    });
    container.add(made.container);
  };

  if (mode === 'pause') {
    const first = y + 96;
    button(first, 'Resume', actions.resume);
    button(first + ROW, 'Restart match', () => actions.show('confirmRestart'));
    button(first + ROW * 2, 'Settings', () => actions.show('settings'));
    button(first + ROW * 3, 'Main menu', () => actions.show('confirmMenu'), PALETTE.danger);
    container.add(
      scene.add
        .text(VIEW.width / 2, first + ROW * 3 + 42, 'Esc resumes', textStyle(12, PALETTE.inkDim))
        .setOrigin(0.5)
    );
  } else if (mode === 'settings') {
    const state = scene.add
      .text(VIEW.width / 2, y + 76, '', textStyle(15, PALETTE.inkDim))
      .setOrigin(0.5);
    const first = y + 104;

    const mute = makeButton(
      scene,
      VIEW.width / 2,
      first,
      'Toggle sound',
      () => {
        sfx.toggleMute();
        refresh();
      },
      { width: 310, height: 46 }
    );

    // Volume, one step either way. Both are full height so the touch rule is met on the
    // short axis, and side by side rather than stacked because a volume control that reads
    // as two more menu rows is a menu, not a control.
    const down = makeButton(
      scene,
      VIEW.width / 2 - 80,
      first + ROW,
      '\u2212',
      () => {
        sfx.setVolume(settings.volume - AUDIO.volumeStep);
        refresh();
      },
      { width: 140, height: 46 }
    );
    const up = makeButton(
      scene,
      VIEW.width / 2 + 80,
      first + ROW,
      '+',
      () => {
        sfx.setVolume(settings.volume + AUDIO.volumeStep);
        refresh();
      },
      { width: 140, height: 46 }
    );

    /**
     * REDUCED MOTION — DF-08.
     *
     * Camera shake fired unconditionally on wave start and on every explosion, with no way
     * to turn it down; a five-barrel chain shook the camera five times. That is a comfort
     * preference on a desktop monitor and an accessibility need on a handheld screen 30 cm
     * from someone's face. It suppresses the shake and nothing else — no damage, no
     * trajectory, no timing, no RNG stream — so a match played with it on is the same
     * match, which is why it can live in presentation at all.
     */
    const motion = makeButton(
      scene,
      VIEW.width / 2,
      first + ROW * 2,
      '',
      () => {
        settings.update({ reducedMotion: !settings.reducedMotion });
        refresh();
      },
      { width: 310, height: 46 }
    );

    const back = makeButton(
      scene,
      VIEW.width / 2,
      first + ROW * 3,
      'Back',
      () => actions.show('pause'),
      { width: 310, height: 46 }
    );

    const storageNote = scene.add
      .text(VIEW.width / 2, first + ROW * 3 + 40, '', textStyle(11, PALETTE.inkFaint))
      .setOrigin(0.5);

    const refresh = (): void => {
      state.setText(
        `Sound ${settings.muted ? 'off' : 'on'}  \u00b7  Volume ${Math.round(settings.volume * 100)}%`
      );
      motion.setLabel(`Screen shake: ${settings.reducedMotion ? 'off' : 'on'}`);
      // Say plainly whether these survive a reload, and read it from the store that was
      // actually chosen rather than from the URL. Which one that is depends on the
      // BROWSER: the single-file release persists wherever `file://` storage works — a
      // current Chromium does — and falls back to memory where it is blocked, which some
      // browsers and some private modes do on any scheme. A settings screen that guessed
      // would be wrong for half its users either way.
      storageNote.setText(
        settings.persistent ? 'Settings are remembered' : 'Settings last for this session only'
      );
    };

    container.add([
      state,
      mute.container,
      down.container,
      up.container,
      motion.container,
      back.container,
      storageNote,
    ]);
    refresh();
  } else {
    const copy =
      mode === 'confirmRestart'
        ? 'Current progress will be lost.'
        : 'Return to the main menu and lose this match?';
    container.add(
      scene.add.text(VIEW.width / 2, y + 80, copy, textStyle(15, PALETTE.inkDim)).setOrigin(0.5)
    );
    const first = y + 118;
    button(
      first,
      mode === 'confirmRestart' ? 'Yes, restart' : 'Yes, abandon',
      mode === 'confirmRestart' ? actions.restart : actions.mainMenu,
      PALETTE.danger
    );
    button(first + ROW, 'No, go back', () => actions.show('pause'));
  }

  container.setDepth(1000);
  return container;
}
