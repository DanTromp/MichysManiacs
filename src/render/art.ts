/**
 * Art pipeline.
 *
 * Stage 1 ships procedurally generated placeholder textures so the game is playable and
 * readable without waiting on assets. The important part is the *seam*: everything else
 * in the game refers to textures by the logical keys in `TEX`, and `loadArt` will prefer
 * a real spritesheet frame whenever one has been loaded under the same key. Dropping in
 * Pixel Frog's CC0 "Treasure Hunters" pack (see CREDITS.md) is then a preload change and
 * nothing more.
 */

import Phaser from 'phaser';
import { MATERIALS, TEAMS, UNIT, WEAPONS } from '../config/tuning';

export const TEX = {
  pirate: (team: number) => `pirate-${team}`,
  crate: 'crate',
  barrel: 'barrel',
  bomb: 'bomb',
  skull: 'skull',
  spark: 'spark',
} as const;

/**
 * Real art, when it exists, goes in public/assets and is listed here. An empty manifest
 * means "generate placeholders", which is the Stage 1 state.
 */
export interface ArtManifest {
  images?: { key: string; url: string }[];
}

export const ART_MANIFEST: ArtManifest = { images: [] };

export function preloadArt(scene: Phaser.Scene, manifest: ArtManifest = ART_MANIFEST): void {
  for (const img of manifest.images ?? []) {
    scene.load.image(img.key, img.url);
  }
}

/** Creates any texture that real art has not already supplied. */
export function ensurePlaceholderArt(scene: Phaser.Scene): void {
  for (const team of TEAMS) makePirate(scene, team.id, team.color, team.accent);
  makeCrate(scene);
  makeBarrel(scene);
  makeBomb(scene);
  makeSkull(scene);
  makeSpark(scene);
}

function draw(
  scene: Phaser.Scene,
  key: string,
  width: number,
  height: number,
  fn: (g: Phaser.GameObjects.Graphics) => void
): void {
  if (scene.textures.exists(key)) return;
  const g = scene.add.graphics();
  fn(g);
  g.generateTexture(key, width, height);
  g.destroy();
}

/** A chunky little pirate: boots, coat, sash, head, bandana. Reads at 24x38. */
function makePirate(scene: Phaser.Scene, team: number, color: number, accent: number): void {
  const w = 24;
  const h = 38;
  draw(scene, TEX.pirate(team), w, h, (g) => {
    // boots
    g.fillStyle(0x3a2a1d, 1);
    g.fillRect(4, 32, 7, 6);
    g.fillRect(13, 32, 7, 6);
    // legs
    g.fillStyle(0x4a3826, 1);
    g.fillRect(5, 24, 6, 9);
    g.fillRect(13, 24, 6, 9);
    // coat
    g.fillStyle(color, 1);
    g.fillRoundedRect(3, 14, 18, 12, 3);
    // sash
    g.fillStyle(0xf2c14e, 1);
    g.fillRect(3, 21, 18, 3);
    // arms
    g.fillStyle(color, 1);
    g.fillRect(0, 16, 4, 8);
    g.fillRect(20, 16, 4, 8);
    // hands
    g.fillStyle(0xe0a878, 1);
    g.fillRect(0, 23, 4, 3);
    g.fillRect(20, 23, 4, 3);
    // head
    g.fillStyle(0xe8b98a, 1);
    g.fillRoundedRect(5, 4, 14, 11, 3);
    // bandana
    g.fillStyle(accent, 1);
    g.fillRect(4, 3, 16, 4);
    g.fillStyle(color, 1);
    g.fillRect(4, 2, 16, 3);
    // bandana tail
    g.fillStyle(color, 1);
    g.fillTriangle(19, 4, 24, 7, 19, 9);
    // eyes
    g.fillStyle(0x1a1208, 1);
    g.fillRect(8, 9, 2, 2);
    g.fillRect(14, 9, 2, 2);
    // eyepatch strap on one side, so the two teams read differently up close
    if (team === 1) {
      g.fillStyle(0x1a1208, 1);
      g.fillRect(13, 8, 4, 4);
    }
    // beard
    g.fillStyle(0x5b3f22, 1);
    g.fillRect(7, 12, 10, 3);
  });
}

function makeCrate(scene: Phaser.Scene): void {
  const s = MATERIALS.crate.width;
  draw(scene, TEX.crate, s, s, (g) => {
    g.fillStyle(0x8a5a2b, 1);
    g.fillRect(0, 0, s, s);
    g.fillStyle(0xa5712f, 1);
    g.fillRect(2, 2, s - 4, s - 4);
    g.lineStyle(2.5, 0x6b4420, 1);
    g.strokeRect(1, 1, s - 2, s - 2);
    g.lineBetween(2, 2, s - 2, s - 2);
    g.lineBetween(s - 2, 2, 2, s - 2);
    g.lineStyle(2, 0x6b4420, 1);
    g.lineBetween(2, 7, s - 2, 7);
    g.lineBetween(2, s - 7, s - 2, s - 7);
  });
}

function makeBarrel(scene: Phaser.Scene): void {
  const r = MATERIALS.barrel.radius;
  const d = r * 2;
  draw(scene, TEX.barrel, d, d, (g) => {
    g.fillStyle(0x6b4420, 1);
    g.fillCircle(r, r, r);
    g.fillStyle(0x8a5a2b, 1);
    g.fillCircle(r, r, r - 2);
    g.lineStyle(3, 0x4a3018, 1);
    g.strokeCircle(r, r, r - 2);
    g.lineStyle(2.5, 0x53381b, 1);
    g.lineBetween(3, r - 6, d - 3, r - 6);
    g.lineBetween(3, r + 6, d - 3, r + 6);
    g.fillStyle(0xc8913f, 0.5);
    g.fillCircle(r - 5, r - 6, 3);
  });
}

function makeBomb(scene: Phaser.Scene): void {
  const r = WEAPONS.cherryBomb.radius;
  const d = r * 2 + 8;
  draw(scene, TEX.bomb, d, d, (g) => {
    const cx = d / 2;
    const cy = d / 2 + 2;
    g.fillStyle(0x1c1c22, 1);
    g.fillCircle(cx, cy, r);
    g.fillStyle(0x3a3a46, 1);
    g.fillCircle(cx - r * 0.3, cy - r * 0.35, r * 0.35);
    // fuse
    g.lineStyle(2, 0xb08040, 1);
    g.lineBetween(cx + 2, cy - r, cx + 5, cy - r - 5);
    g.fillStyle(0xffcf5c, 1);
    g.fillCircle(cx + 6, cy - r - 6, 2.5);
  });
}

function makeSkull(scene: Phaser.Scene): void {
  draw(scene, TEX.skull, 18, 18, (g) => {
    g.fillStyle(0xe8e4d8, 1);
    g.fillRoundedRect(3, 2, 12, 10, 3);
    g.fillRect(5, 11, 8, 3);
    g.fillStyle(0x2a2118, 1);
    g.fillRect(5, 5, 3, 3);
    g.fillRect(10, 5, 3, 3);
    g.fillRect(8, 11, 2, 3);
  });
}

function makeSpark(scene: Phaser.Scene): void {
  draw(scene, TEX.spark, 8, 8, (g) => {
    g.fillStyle(0xffffff, 1);
    g.fillCircle(4, 4, 4);
  });
}

/** Sprite display size for an entity kind, so collision boxes and art stay in sync. */
export function spriteSize(kind: string): { w: number; h: number } {
  switch (kind) {
    case 'unit':
      return { w: 24 * UNIT.spriteScale, h: 38 * UNIT.spriteScale };
    case 'crate':
      return { w: MATERIALS.crate.width, h: MATERIALS.crate.height };
    case 'barrel':
      return { w: MATERIALS.barrel.radius * 2, h: MATERIALS.barrel.radius * 2 };
    default:
      return { w: 16, h: 16 };
  }
}
