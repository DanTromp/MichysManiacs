import Phaser from 'phaser';
import { VIEW } from './config/tuning';
import { ArenaScene } from './scenes/ArenaScene';
import { MenuScene } from './scenes/MenuScene';
import { InstructionsScene } from './scenes/InstructionsScene';

/**
 * Entry point.
 *
 * Kept deliberately small: everything interesting is in the simulation, and the release
 * artifact is a single self-contained HTML file, so the boot path must not depend on
 * anything being fetched at runtime.
 *
 * The menu is first, and not only for presentation: browsers refuse to start an
 * AudioContext without a user gesture, and its Play button is that gesture.
 */
const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  parent: 'game',
  width: VIEW.width,
  height: VIEW.height,
  backgroundColor: VIEW.backgroundColor,
  roundPixels: true,
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
  },
  // Physics is stepped by hand on a fixed timestep inside the simulation, so Phaser's
  // own physics managers are not enabled.
  scene: [MenuScene, InstructionsScene, ArenaScene],
};

const game = new Phaser.Game(config);

// Exposed so tools/verify-release.mjs can inspect the running simulation from outside.
(window as unknown as { __game: Phaser.Game }).__game = game;
