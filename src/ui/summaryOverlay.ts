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
    `Treasure ${summary.treasureCollected}/${summary.treasureDropped}`,
  ];
  container.add(
    scene.add
      .text(VIEW.width / 2, top, `Arena: ${summary.arenaName}`, textStyle(13, hex(PALETTE.gold)))
      .setOrigin(0.5)
  );
  container.add(
    scene.add
      .text(VIEW.width / 2, top + 20, facts.join('  ·  '), textStyle(12, PALETTE.inkDim))
      .setOrigin(0.5)
  );
  container.add(
    scene.add
      .text(
        VIEW.width / 2,
        top + 44,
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
          top + 65,
          `${TEAMS[0]!.name} and ${TEAMS[1]!.name} went down together`,
          textStyle(11, PALETTE.inkDim)
        )
        .setOrigin(0.5)
    );
  } else if (summary.treasureHeadline) {
    // Only when the chest actually changed hands. An uncollected chest already shows in
    // the fact line as `Treasure 0/1`, and repeating "nobody took it" as a headline would
    // give a non-event the same weight as the moment of the match.
    container.add(
      scene.add
        .text(VIEW.width / 2, top + 65, summary.treasureHeadline, textStyle(11, PALETTE.inkDim))
        .setOrigin(0.5)
    );
  }
}
