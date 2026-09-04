/**
 * THE MENU AND INSTRUCTIONS LAYOUT.
 *
 * Split out of `MenuScene` so the numbers can be checked headlessly. `MenuScene` imports
 * Phaser, and the unit suite has no `window`, so a test that reached into the scene for its
 * row positions could not run at all — which is how a layout constant ends up checked by
 * nothing.
 *
 * ROW PITCH IS DERIVED. Every gap between two pressable rows is `MIN_TARGET_LOGICAL_PX`,
 * because that is exactly how tall each row's target is once the touch rule is applied. Any
 * tighter and two targets overlap, and a tap near the bottom of "Play" opens "How to play"
 * instead. The old spacing was 50 px against 38-to-50 px buttons: already marginal at
 * desktop size, and a genuine mis-fire once the targets were inflated for a phone.
 *
 * The volume controls are no longer on this screen. They were a 36x28 pair — 44 logical px
 * of target, 29.3 CSS px on a 360-tall phone — and keeping them would have cost a whole row
 * that the five real choices need. Sound can still be muted here, with one large icon that
 * doubles as the AudioContext unlock gesture; volume moved to the pause screen's Settings
 * panel alongside the rest of the settings.
 */

import { MIN_TARGET_LOGICAL_PX } from '../config/tuning';

/** One row pitch, shared with the pause overlay. */
export const MENU_ROW_PITCH = MIN_TARGET_LOGICAL_PX;

export const MENU = {
  panel: { x: 190, y: 10, width: 580, height: 516 },
  titleY: 48,
  portraitRadius: 27,
  portraitInset: 228,
  opponentLabelY: 106,
  opponentY: 146,
  opponentWidth: 236,
  difficultyY: 212,
  difficultyWidth: 116,
  /** At least the inflation width, or adjacent targets cover each other's art. */
  difficultyGap: 16,
  difficultyHintY: 243,
  arenaY: 278,
  arenaWidth: 128,
  arenaGap: 16,
  playY: 344,
  howY: 410,
  /** Out of the vertical stack entirely — see the note above. */
  soundX: 724,
  soundY: 470,
  weaponStripY: 484,
  weaponGap: 78,
} as const;

/** The interactive row centre lines, in order, for the pitch assertion. */
export const MENU_ROWS = [
  MENU.opponentY,
  MENU.difficultyY,
  MENU.arenaY,
  MENU.playY,
  MENU.howY,
] as const;

/** Art heights of the controls on each of those rows, for the overlap assertion. */
export const MENU_ROW_HEIGHTS = [50, 46, 44, 50, 44] as const;
