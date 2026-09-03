import Phaser from 'phaser';
import { AUDIO, VIEW } from '../config/tuning';
import { sfx } from '../audio/sfx';
import { makeButton, PALETTE, panel, textStyle } from './kit';

export type PauseOverlayMode = 'pause' | 'settings' | 'confirmRestart' | 'confirmMenu';

export interface PauseOverlayActions {
  resume(): void;
  restart(): void;
  mainMenu(): void;
  show(mode: PauseOverlayMode): void;
}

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
  const h = mode === 'pause' ? 370 : 280;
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
  container.add(
    scene.add.text(VIEW.width / 2, y + 44, heading, textStyle(28)).setOrigin(0.5)
  );

  const button = (
    atY: number,
    label: string,
    click: () => void,
    accent: number = PALETTE.gold
  ) => {
    const made = makeButton(scene, VIEW.width / 2, atY, label, click, {
      width: 310,
      height: 46,
      accent,
    });
    container.add(made.container);
  };

  if (mode === 'pause') {
    button(y + 102, 'Resume', actions.resume);
    button(y + 158, 'Restart match', () => actions.show('confirmRestart'));
    button(y + 214, 'Settings', () => actions.show('settings'));
    button(y + 270, 'Main menu', () => actions.show('confirmMenu'), PALETTE.danger);
    container.add(
      scene.add
        .text(VIEW.width / 2, y + 326, 'Esc resumes', textStyle(12, PALETTE.inkDim))
        .setOrigin(0.5)
    );
  } else if (mode === 'settings') {
    const state = scene.add
      .text(VIEW.width / 2, y + 92, '', textStyle(16, PALETTE.inkDim))
      .setOrigin(0.5);
    const refresh = () => {
      state.setText(`Sound ${sfx.muted ? 'off' : 'on'}  ·  Volume ${Math.round(sfx.volume * 100)}%`);
    };
    const mute = makeButton(scene, VIEW.width / 2, y + 140, 'Toggle sound', () => {
      sfx.toggleMute();
      refresh();
    }, { width: 310, height: 42 });
    const down = makeButton(scene, VIEW.width / 2 - 80, y + 190, '−', () => {
      sfx.setVolume(sfx.volume - AUDIO.volumeStep);
      refresh();
    }, { width: 130, height: 40 });
    const up = makeButton(scene, VIEW.width / 2 + 80, y + 190, '+', () => {
      sfx.setVolume(sfx.volume + AUDIO.volumeStep);
      refresh();
    }, { width: 130, height: 40 });
    const back = makeButton(scene, VIEW.width / 2, y + 240, 'Back', () => actions.show('pause'), {
      width: 310,
      height: 42,
    });
    container.add([state, mute.container, down.container, up.container, back.container]);
    refresh();
  } else {
    const copy =
      mode === 'confirmRestart'
        ? 'Current progress will be lost.'
        : 'Return to the main menu and lose this match?';
    container.add(
      scene.add
        .text(VIEW.width / 2, y + 96, copy, textStyle(15, PALETTE.inkDim))
        .setOrigin(0.5)
    );
    button(
      y + 160,
      mode === 'confirmRestart' ? 'Yes, restart' : 'Yes, abandon',
      mode === 'confirmRestart' ? actions.restart : actions.mainMenu,
      PALETTE.danger
    );
    button(y + 220, 'No, go back', () => actions.show('pause'));
  }

  container.setDepth(1000);
  return container;
}
