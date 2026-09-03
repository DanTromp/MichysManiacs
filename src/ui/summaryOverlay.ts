import Phaser from 'phaser';
import { TEAMS, VIEW } from '../config/tuning';
import type { MatchSummary } from '../game/summary';
import { hex, PALETTE, textStyle } from './kit';

export function addSummaryOverlay(
  scene: Phaser.Scene,
  container: Phaser.GameObjects.Container,
  summary: MatchSummary,
  top: number
): void {
  const biggest = summary.biggestHit
    ? `${summary.biggestHit.amount.toFixed(1)} damage`
    : 'no damage';
  const facts = [
    `Turns ${summary.turnsPlayed}`,
    `Biggest hit ${biggest}`,
    `Drowned ${summary.piratesDrowned}`,
    `Barrel chain ${summary.longestBarrelChain}`,
    `Friendly fire ${summary.friendlyFireIncidents}`,
  ];
  container.add(
    scene.add
      .text(VIEW.width / 2, top, facts.join('  ·  '), textStyle(12, PALETTE.inkDim))
      .setOrigin(0.5)
  );
  container.add(
    scene.add
      .text(
        VIEW.width / 2,
        top + 24,
        `Moment of the match: ${summary.moment.label}`,
        textStyle(14, hex(PALETTE.gold))
      )
      .setOrigin(0.5)
  );

  if (summary.draw && summary.mutualDestruction) {
    container.add(
      scene.add
        .text(
          VIEW.width / 2,
          top + 45,
          `${TEAMS[0]!.name} and ${TEAMS[1]!.name} went down together`,
          textStyle(11, PALETTE.inkDim)
        )
        .setOrigin(0.5)
    );
  }
}
