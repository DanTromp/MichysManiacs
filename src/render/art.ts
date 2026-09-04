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
import { MATERIALS, TEAMS, UNIT, WEAPONS, WEAPON_ORDER, type WeaponId } from '../config/tuning';
import { TREASURE_SPRITE } from '../game/treasure';

export const TEX = {
  pirate: (team: number) => `pirate-${team}`,
  crate: 'crate',
  barrel: 'barrel',
  /** Per-weapon projectile art, keyed off the weapon id. */
  projectile: (weapon: WeaponId) => `proj-${weapon}`,
  /** Per-weapon icon for the weapon bar. */
  icon: (weapon: WeaponId) => `icon-${weapon}`,
  bomb: 'proj-cherryBomb',
  skull: 'skull',
  spark: 'spark',
  foam: 'foam',
  /** The contested treasure chest. */
  treasure: 'treasure',
  /** HUD control glyphs. */
  uiSoundOn: 'ui-sound-on',
  uiSoundOff: 'ui-sound-off',
  uiMenu: 'ui-menu',
  uiEndTurn: 'ui-end-turn',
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
  makeCherryBomb(scene);
  makeDynamite(scene);
  makeBoulder(scene);
  makeSkull(scene);
  makeSpark(scene);
  makeFoam(scene);
  makeTreasure(scene);
  makeUiGlyphs(scene);
  for (const id of WEAPON_ORDER) makeIcon(scene, id);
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

function makeCherryBomb(scene: Phaser.Scene): void {
  const r = WEAPONS.cherryBomb.radius;
  const d = r * 2 + 8;
  draw(scene, TEX.projectile('cherryBomb'), d, d, (g) => {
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

/** A bundled stick of dynamite: red sticks, a band, and a lit fuse. */
function makeDynamite(scene: Phaser.Scene): void {
  const r = WEAPONS.dynamite.radius;
  const d = r * 2 + 10;
  draw(scene, TEX.projectile('dynamite'), d, d, (g) => {
    const cx = d / 2;
    const cy = d / 2 + 2;
    g.fillStyle(0x8c2f2f, 1);
    g.fillRoundedRect(cx - r, cy - r * 0.8, r * 2, r * 1.6, 3);
    g.fillStyle(0xc4443f, 1);
    g.fillRoundedRect(cx - r + 1.5, cy - r * 0.8 + 1.5, r * 2 - 3, r * 1.6 - 3, 2.5);
    // Individual sticks.
    g.lineStyle(1, 0x7a2626, 0.9);
    g.lineBetween(cx - r * 0.33, cy - r * 0.7, cx - r * 0.33, cy + r * 0.7);
    g.lineBetween(cx + r * 0.33, cy - r * 0.7, cx + r * 0.33, cy + r * 0.7);
    // Binding.
    g.fillStyle(0x3a2a1d, 1);
    g.fillRect(cx - r, cy - 2, r * 2, 4);
    // Fuse.
    g.lineStyle(2, 0xb08040, 1);
    g.lineBetween(cx, cy - r * 0.8, cx + 4, cy - r - 4);
    g.fillStyle(0xffd166, 1);
    g.fillCircle(cx + 5, cy - r - 5, 2.6);
    g.fillStyle(0xfff3c4, 0.9);
    g.fillCircle(cx + 5, cy - r - 5, 1.3);
  });
}

/** A grey lump with facets, so its rotation reads as rolling. */
function makeBoulder(scene: Phaser.Scene): void {
  const r = WEAPONS.boulder.radius;
  const d = r * 2 + 2;
  draw(scene, TEX.projectile('boulder'), d, d, (g) => {
    const c = d / 2;
    g.fillStyle(0x4e565c, 1);
    g.fillCircle(c, c, r);
    g.fillStyle(0x6d777e, 1);
    g.fillCircle(c, c, r - 1.5);
    // Facets — the thing that makes the spin visible.
    g.fillStyle(0x59636a, 1);
    g.fillTriangle(c - r * 0.8, c - r * 0.2, c - r * 0.1, c - r * 0.85, c + r * 0.1, c - r * 0.1);
    g.fillTriangle(c + r * 0.15, c + r * 0.15, c + r * 0.85, c - r * 0.1, c + r * 0.5, c + r * 0.7);
    g.fillStyle(0x8b959c, 0.85);
    g.fillCircle(c - r * 0.35, c - r * 0.4, r * 0.22);
    g.lineStyle(1.5, 0x3b4247, 0.9);
    g.strokeCircle(c, c, r - 1);
  });
}

function makeFoam(scene: Phaser.Scene): void {
  draw(scene, TEX.foam, 12, 12, (g) => {
    g.fillStyle(0xffffff, 1);
    g.fillCircle(6, 6, 6);
    g.fillStyle(0xd8f3ff, 1);
    g.fillCircle(4, 4, 3);
  });
}

/**
 * The treasure chest: a banded wooden box with a gold clasp and a lid highlight.
 *
 * Drawn from `TREASURE_SPRITE`, which derives from the same half-extents the collision
 * test uses, so the thing the player aims at and the thing the game measures cannot drift
 * apart.
 */
function makeTreasure(scene: Phaser.Scene): void {
  const w = TREASURE_SPRITE.width;
  const h = TREASURE_SPRITE.height;
  draw(scene, TEX.treasure, w, h, (g) => {
    const lid = Math.round(h * 0.42);
    g.fillStyle(0x6b4420, 1);
    g.fillRect(0, 0, w, h);
    g.fillStyle(0x8a5a2b, 1);
    g.fillRect(2, lid, w - 4, h - lid - 2);
    // Curved lid, faked with a slightly inset lighter block.
    g.fillStyle(0xa5712f, 1);
    g.fillRect(3, 2, w - 6, lid - 2);
    g.lineStyle(2, 0x4a3018, 1);
    g.strokeRect(1, 1, w - 2, h - 2);
    g.lineBetween(1, lid, w - 1, lid);
    // Gold bands and clasp — the read at a glance is "gold", not "crate".
    g.fillStyle(0xffd166, 1);
    g.fillRect(5, 1, 4, h - 2);
    g.fillRect(w - 9, 1, 4, h - 2);
    g.fillRect(Math.round(w / 2) - 3, lid - 3, 6, 8);
    g.fillStyle(0xc8913f, 1);
    g.fillRect(Math.round(w / 2) - 1, lid - 1, 2, 4);
  });
}

/**
 * Weapon-bar icons, drawn at a fixed size so the bar is uniform regardless of how big the
 * projectile itself is.
 */
function makeIcon(scene: Phaser.Scene, id: WeaponId): void {
  const s = 30;
  draw(scene, TEX.icon(id), s, s, (g) => {
    const c = s / 2;
    switch (id) {
      case 'cherryBomb':
        g.fillStyle(0x1c1c22, 1);
        g.fillCircle(c, c + 2, 9);
        g.fillStyle(0x3a3a46, 1);
        g.fillCircle(c - 3, c - 1, 3);
        g.lineStyle(2, 0xb08040, 1);
        g.lineBetween(c + 2, c - 7, c + 6, c - 12);
        g.fillStyle(0xffcf5c, 1);
        g.fillCircle(c + 7, c - 13, 2.5);
        break;

      case 'dynamite':
        g.fillStyle(0xc4443f, 1);
        g.fillRoundedRect(c - 8, c - 5, 16, 13, 2);
        g.fillStyle(0x3a2a1d, 1);
        g.fillRect(c - 8, c, 16, 3);
        g.lineStyle(2, 0xb08040, 1);
        g.lineBetween(c, c - 5, c + 4, c - 11);
        g.fillStyle(0xffd166, 1);
        g.fillCircle(c + 5, c - 12, 2.4);
        break;

      case 'boulder':
        g.fillStyle(0x4e565c, 1);
        g.fillCircle(c, c + 1, 10);
        g.fillStyle(0x6d777e, 1);
        g.fillCircle(c, c + 1, 8.5);
        g.fillStyle(0x59636a, 1);
        g.fillTriangle(c - 7, c, c - 1, c - 7, c + 1, c);
        g.fillStyle(0x8b959c, 0.9);
        g.fillCircle(c - 3, c - 3, 2);
        break;

      case 'crates':
        g.fillStyle(0x8a5a2b, 1);
        g.fillRect(c - 10, c - 4, 12, 12);
        g.fillStyle(0xa5712f, 1);
        g.fillRect(c - 9, c - 3, 10, 10);
        g.lineStyle(1.5, 0x6b4420, 1);
        g.lineBetween(c - 9, c - 3, c + 1, c + 7);
        g.fillStyle(0x8a5a2b, 1);
        g.fillRect(c - 1, c - 9, 11, 11);
        g.fillStyle(0xb87f38, 1);
        g.fillRect(c, c - 8, 9, 9);
        g.lineStyle(1.5, 0x6b4420, 1);
        g.lineBetween(c, c - 8, c + 9, c + 1);
        break;

      case 'tidalWave': {
        g.fillStyle(0x1d5d8a, 1);
        g.fillRect(2, c + 3, s - 4, c - 4);
        g.fillStyle(0x2f86bd, 1);
        // A curling crest.
        g.beginPath();
        g.moveTo(2, c + 5);
        g.lineTo(2, c - 4);
        for (let x = 2; x <= s - 2; x += 2) {
          g.lineTo(x, c - 4 + Math.sin((x / (s - 4)) * Math.PI * 1.4) * -6);
        }
        g.lineTo(s - 2, c + 5);
        g.closePath();
        g.fillPath();
        g.fillStyle(0xa9e4ff, 1);
        g.fillCircle(s - 8, c - 8, 3.2);
        g.fillCircle(s - 13, c - 6, 2.2);
        g.fillCircle(s - 4, c - 5, 2);
        break;
      }
    }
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

/**
 * The four HUD control glyphs: sound on, sound off, menu, end turn.
 *
 * Drawn as flat cream shapes on transparent, so `makeIconButton` can tint the whole thing
 * by alpha for its hover and disabled states without the glyph fighting the plaque colour.
 */
function makeUiGlyphs(scene: Phaser.Scene): void {
  const s = 24;
  const ink = 0xf6e7c8;

  const speaker = (g: Phaser.GameObjects.Graphics): void => {
    g.fillStyle(ink, 1);
    g.fillRect(3, 9, 4, 6);
    g.fillTriangle(7, 12, 13, 4, 13, 20);
  };

  draw(scene, TEX.uiSoundOn, s, s, (g) => {
    speaker(g);
    // Two arcs, as nested rings clipped by a covering rect on the left.
    g.lineStyle(2, ink, 1);
    g.beginPath();
    g.arc(13, 12, 5, -Math.PI / 3, Math.PI / 3, false);
    g.strokePath();
    g.beginPath();
    g.arc(13, 12, 8.5, -Math.PI / 3, Math.PI / 3, false);
    g.strokePath();
  });

  draw(scene, TEX.uiSoundOff, s, s, (g) => {
    speaker(g);
    g.lineStyle(2.4, ink, 1);
    g.lineBetween(15, 8, 21, 16);
    g.lineBetween(21, 8, 15, 16);
  });

  draw(scene, TEX.uiMenu, s, s, (g) => {
    g.fillStyle(ink, 1);
    for (let i = 0; i < 3; i++) g.fillRoundedRect(4, 5 + i * 6, 16, 3, 1.5);
  });

  draw(scene, TEX.uiEndTurn, s, s, (g) => {
    // Skip-forward: two chevrons and a bar.
    g.fillStyle(ink, 1);
    g.fillTriangle(4, 5, 4, 19, 13, 12);
    g.fillTriangle(11, 5, 11, 19, 20, 12);
    g.fillRoundedRect(18, 5, 3, 14, 1.5);
  });
}

/** Sprite display size for an entity kind, so collision boxes and art stay in sync. */
export function spriteSize(kind: string, weapon?: WeaponId): { w: number; h: number } {
  switch (kind) {
    case 'unit':
      return { w: 24 * UNIT.spriteScale, h: 38 * UNIT.spriteScale };
    case 'crate':
      return { w: MATERIALS.crate.width, h: MATERIALS.crate.height };
    case 'barrel':
      return { w: MATERIALS.barrel.radius * 2, h: MATERIALS.barrel.radius * 2 };
    case 'projectile': {
      const spec = weapon ? WEAPONS[weapon] : WEAPONS.cherryBomb;
      // The art is drawn slightly larger than the collider so the fuse and highlights are
      // readable; the collider is still what the physics and the aim line use.
      const r = spec.kind === 'thrown' ? spec.radius : WEAPONS.cherryBomb.radius;
      return { w: r * 2 + 6, h: r * 2 + 6 };
    }
    default:
      return { w: 16, h: 16 };
  }
}
