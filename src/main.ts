import Phaser from 'phaser';
import { VIEW } from './config/tuning';
import { ArenaScene } from './scenes/ArenaScene';
import { MenuScene } from './scenes/MenuScene';
import { InstructionsScene } from './scenes/InstructionsScene';
import { installTouchCancelGuard } from './platform/touchCancelGuard';
import { settings } from './config/settings';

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
    /**
     * Re-fit on rotation and on a soft-keyboard or browser-chrome resize.
     *
     * `Phaser.Scale.FIT` already listens for `resize`, but `resizeInterval` matters on
     * mobile: iOS Safari changes the visual viewport WITHOUT firing `resize` when the URL
     * bar collapses, and a poll is the only thing that notices. 200 ms is far below human
     * tolerance for a layout settling and far above anything that could cost a frame.
     */
    resizeInterval: 200,
  },
  input: {
    /**
     * TWO touch pointers, on purpose.
     *
     * Phaser's default is one, which meant a second finger was never dispatched — so the
     * game's multi-touch behaviour was a property of a library default rather than of
     * this code, and no instrument could exercise it. The rejection now lives in
     * `src/input/pointerGate.ts` and in `PlayerIntents`, where it can be shown to fail.
     * Two is enough to prove a second finger is refused; more would only test the same
     * branch again.
     */
    activePointers: 2,
  },
  // Physics is stepped by hand on a fixed timestep inside the simulation, so Phaser's
  // own physics managers are not enabled.
  scene: [MenuScene, InstructionsScene, ArenaScene],
};

const game = new Phaser.Game(config);

// DF-13. Must run after the game exists, because the TouchManager is built during boot.
installTouchCancelGuard(game);

// Exposed so tools/verify-release.mjs can inspect the running simulation from outside.
(window as unknown as { __game: Phaser.Game }).__game = game;

/**
 * Exposed for the browser suites, which have to be able to flip a setting and observe the
 * result — camera shake in particular, whose only other trigger is an explosion that would
 * have to be arranged first.
 *
 * Read-write on purpose, and harmless: `Settings` cannot reach the simulation, the turn
 * controller, or any RNG stream. The worst a caller can do from here is mute the game.
 */
(window as unknown as { __settings: typeof settings }).__settings = settings;
