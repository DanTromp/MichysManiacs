/**
 * The playable scene: rendering, input and camera.
 *
 * This layer *observes* the simulation. It never decides what is legal — it asks
 * `sim.turn` and `sim.canUseWeapon()` what is permitted and reflects that. The physics is
 * advanced on a strict fixed timestep accumulator; requestAnimationFrame deltas are never
 * fed to the solver.
 *
 * Three input modes, because the five weapons genuinely need three:
 *   sling  — drag from the pirate (movement, and every thrown weapon)
 *   place  — click a validated spot (crates), with an X cursor when it is not valid
 *   global — one click anywhere to commit (tidal wave)
 */

import Phaser from 'phaser';
import {
  AIM,
  BLAST,
  CAMERA,
  FIXED_DT_MS,
  MATERIALS,
  SLING,
  TEAMS,
  UNIT,
  VIEW,
  WEAPONS,
  WEAPON_ORDER,
  weaponOf,
  type WeaponId,
} from '../config/tuning';
import { Simulation, type Entity, type SimEvent } from '../game/simulation';
import { createRng, type Rng } from '../core/rng';
import type { MatterNamespace, Vec2 } from '../core/matter';
import { ensurePlaceholderArt, preloadArt, spriteSize, TEX } from '../render/art';
import { sfx } from '../audio/sfx';
import { FONT, makeButton, PALETTE, panel, textStyle, type Button } from '../ui/kit';

type AimMode = 'move' | 'throw';
/** What the pointer is currently for. */
type InputMode = 'sling' | 'place' | 'global' | 'none';

const HUD_BAR_HEIGHT = 92;
const TOP_BAR_HEIGHT = 46;

export class ArenaScene extends Phaser.Scene {
  private sim!: Simulation;
  private rng!: Rng;
  private accumulator = 0;

  private terrainGfx!: Phaser.GameObjects.Graphics;
  private waterGfx!: Phaser.GameObjects.Graphics;
  private waveGfx!: Phaser.GameObjects.Graphics;
  private aimGfx!: Phaser.GameObjects.Graphics;
  private hudGfx!: Phaser.GameObjects.Graphics;
  private fxLayer!: Phaser.GameObjects.Container;
  private entityLayer!: Phaser.GameObjects.Container;
  private hpLayer!: Phaser.GameObjects.Container;
  /**
   * Everything that lives in world space, under one root.
   *
   * This exists so the HUD can be given its OWN camera. Phaser's zoom scales
   * `scrollFactor(0)` objects too, so pulling the main camera back for the tidal wave was
   * shrinking the entire interface into the middle of the screen along with the arena.
   */
  private world!: Phaser.GameObjects.Container;
  /** Everything that lives in screen space. Rendered only by `uiCam`. */
  private uiRoot!: Phaser.GameObjects.Container;
  private uiCam!: Phaser.Cameras.Scene2D.Camera;

  private views = new Map<number, Phaser.GameObjects.Image>();
  private hpBars = new Map<number, Phaser.GameObjects.Graphics>();

  private drag: { active: boolean; mode: AimMode; pointer: Vec2 } | null = null;
  /** The weapon the player has selected. Movement is always available alongside it. */
  private weapon: WeaponId = 'cherryBomb';
  /** True once the player has explicitly armed the weapon; a bare drag still moves. */
  private armed = false;
  private pointerWorld: Vec2 = { x: 0, y: 0 };

  private hudText!: Phaser.GameObjects.Text;
  private hintText!: Phaser.GameObjects.Text;
  private bannerText!: Phaser.GameObjects.Text;
  private teamLabels: Phaser.GameObjects.Text[] = [];
  private weaponButtons = new Map<WeaponId, Button>();
  private endTurnButton!: Button;
  private menuButton!: Button;

  private overlay: Phaser.GameObjects.Container | null = null;

  private waterPhase = 0;
  private cameraTargetX = 0;
  private cameraTargetY = 0;
  /** Tracks turn changes so per-turn UI state can be cleared exactly once. */
  private lastTurnNumber = 0;

  constructor() {
    super('arena');
  }

  preload(): void {
    preloadArt(this);
  }

  create(): void {
    ensurePlaceholderArt(this);

    // Phaser reuses the scene instance across scene.restart(), and field initialisers only
    // run in the constructor — so every mutable field has to be reset here. Phaser's
    // DisplayList.shutdown() has already destroyed the old game objects, which would
    // otherwise leave `views` holding destroyed Images and render an empty arena.
    this.views.clear();
    this.hpBars.clear();
    this.weaponButtons.clear();
    this.drag = null;
    this.armed = false;
    this.weapon = 'cherryBomb';
    this.accumulator = 0;
    this.waterPhase = 0;
    this.lastTurnNumber = 0;
    this.teamLabels = [];
    this.overlay = null;

    const seed = new URLSearchParams(location.search).get('seed') ?? 'michy';
    this.rng = createRng(seed);

    // Phaser's vendored Matter namespace — the exact copy the Stage 0 gate measured.
    const matter = (Phaser.Physics.Matter as unknown as { Matter: MatterNamespace }).Matter;
    this.sim = new Simulation({ matter, rng: this.rng.fork('sim') });

    const { width, height } = this.sim.bounds;
    this.cameras.main.setBounds(0, 0, width, height);
    this.cameras.main.setZoom(CAMERA.idleZoom);

    // World space. Order in the container IS the draw order.
    this.world = this.add.container(0, 0);
    const sky = this.add.graphics();
    this.waterGfx = this.add.graphics();
    this.terrainGfx = this.add.graphics();
    this.entityLayer = this.add.container(0, 0);
    this.hpLayer = this.add.container(0, 0);
    this.aimGfx = this.add.graphics();
    this.fxLayer = this.add.container(0, 0);
    this.waveGfx = this.add.graphics();
    this.world.add([
      sky,
      this.waterGfx,
      this.terrainGfx,
      this.entityLayer,
      this.hpLayer,
      this.aimGfx,
      this.fxLayer,
      this.waveGfx,
    ]);

    // Screen space, on its own camera so camera zoom can never touch it.
    this.uiRoot = this.add.container(0, 0);
    this.uiCam = this.cameras.add(0, 0, VIEW.width, VIEW.height);
    this.uiCam.setName('ui');
    this.uiCam.ignore(this.world);
    this.cameras.main.ignore(this.uiRoot);

    this.drawSky(sky);
    this.drawTerrain();

    this.buildHud();
    this.bindInput();

    const unit = this.sim.activeUnit;
    if (unit) {
      this.cameraTargetX = unit.body.position.x;
      this.cameraTargetY = unit.body.position.y;
      this.cameras.main.centerOn(this.cameraTargetX, this.cameraTargetY);
    }
  }

  // ------------------------------------------------------------------ static art

  private drawSky(sky: Phaser.GameObjects.Graphics): void {
    const { width, height } = this.sim.bounds;
    const top = Phaser.Display.Color.IntegerToColor(0x1d3f63);
    const bottom = Phaser.Display.Color.IntegerToColor(0x8ec4dd);
    const bands = 48;
    for (let i = 0; i < bands; i++) {
      const c = Phaser.Display.Color.Interpolate.ColorWithColor(top, bottom, bands - 1, i);
      sky.fillStyle(Phaser.Display.Color.GetColor(c.r, c.g, c.b), 1);
      sky.fillRect(0, (height * i) / bands, width, height / bands + 1);
    }
    // Sun with a soft halo.
    sky.fillStyle(0xffe9b8, 0.18);
    sky.fillCircle(width * 0.5, 118, 96);
    sky.fillStyle(0xffe9b8, 0.35);
    sky.fillCircle(width * 0.5, 118, 66);
    sky.fillStyle(0xfff6dd, 0.85);
    sky.fillCircle(width * 0.5, 118, 42);

    // A couple of far-off sails, purely for depth.
    sky.fillStyle(0xffffff, 0.13);
    for (const [x, y, s] of [
      [230, 470, 1],
      [1180, 462, 0.8],
    ] as const) {
      sky.fillTriangle(x, y - 46 * s, x + 26 * s, y, x - 26 * s, y);
    }
  }

  private drawTerrain(): void {
    const g = this.terrainGfx;
    g.clear();
    for (const slab of this.sim.arena.terrain) {
      const { x, y, width: w, height: h, style } = slab;
      if (style === 'wood') {
        g.fillStyle(0x6b4420, 1);
        g.fillRect(x, y, w, h);
        g.fillStyle(0x8a5a2b, 1);
        g.fillRect(x + 2, y + 2, w - 4, h - 4);
        g.lineStyle(1.5, 0x53381b, 0.8);
        for (let px = x + 12; px < x + w - 4; px += 22) g.lineBetween(px, y + 3, px, y + h - 3);
        for (let py = y + 10; py < y + h - 4; py += 12) g.lineBetween(x + 3, py, x + w - 3, py);
      } else if (style === 'rock') {
        g.fillStyle(0x4a4f52, 1);
        g.fillRect(x, y, w, h);
        g.fillStyle(0x5e6669, 1);
        g.fillRect(x + 2, y + 2, w - 4, h - 5);
        g.fillStyle(0x757e82, 0.7);
        g.fillRect(x + 3, y + 2, w - 6, 4);
      } else {
        // sand island: grass cap over sand body
        g.fillStyle(0xd9b571, 1);
        g.fillRect(x, y, w, h);
        g.fillStyle(0xc9a25e, 1);
        for (let py = y + 22; py < y + h; py += 26) g.fillRect(x + 6, py, w - 12, 6);
        g.fillStyle(0x5aa25a, 1);
        g.fillRect(x, y, w, 12);
        g.fillStyle(0x6fbf6a, 1);
        g.fillRect(x + 2, y, w - 4, 8);
      }
    }
  }

  // ------------------------------------------------------------------ hud

  private buildHud(): void {
    this.hudGfx = this.add.graphics();
    this.uiRoot.add(this.hudGfx);

    this.teamLabels = TEAMS.map((team, i) => {
      const t = this.add
        .text(i === 0 ? 18 : VIEW.width - 18, 8, team.name, {
          ...textStyle(17),
          color: `#${team.color.toString(16).padStart(6, '0')}`,
        })
        .setOrigin(i === 0 ? 0 : 1, 0);
      this.uiRoot.add(t);
      return t;
    });

    this.bannerText = this.add.text(VIEW.width / 2, 11, '', textStyle(18)).setOrigin(0.5, 0);
    this.uiRoot.add(this.bannerText);

    this.buildWeaponBar();

    this.hudText = this.add
      .text(VIEW.width / 2, VIEW.height - 38, '', textStyle(14, PALETTE.ink, { align: 'center' }))
      .setOrigin(0.5, 0);
    this.hintText = this.add
      .text(
        VIEW.width / 2,
        VIEW.height - 20,
        '',
        textStyle(11, PALETTE.inkFaint, { align: 'center' })
      )
      .setOrigin(0.5, 0);
    this.uiRoot.add([this.hudText, this.hintText]);
  }

  /**
   * The weapon bar. Mouse-driven, with the keyboard shortcut printed on each button, and
   * live ammunition — the whole point being that the player never has to remember what is
   * left or which key does what.
   */
  private buildWeaponBar(): void {
    const y = VIEW.height - HUD_BAR_HEIGHT + 30;
    const sideW = 104;
    const sideMargin = 10;

    this.menuButton = makeButton(
      this,
      sideMargin + sideW / 2,
      y,
      'Menu',
      () => {
        sfx.play('click');
        this.scene.start('menu');
      },
      { width: sideW, height: 44, fontSize: 14, subtitle: '[esc]' }
    );
    this.endTurnButton = makeButton(
      this,
      VIEW.width - sideMargin - sideW / 2,
      y,
      'End turn',
      () => {
        sfx.play('click');
        this.sim.endTurnEarly();
      },
      { width: sideW, height: 44, fontSize: 14, subtitle: '[enter]' }
    );
    this.uiRoot.add([this.menuButton.container, this.endTurnButton.container]);

    // Whatever is left between the two side buttons, shared out evenly.
    const gap = 7;
    const available = VIEW.width - 2 * (sideMargin + sideW) - 2 * sideMargin;
    const count = WEAPON_ORDER.length;
    const w = Math.floor((available - (count - 1) * gap) / count);
    const totalW = count * w + (count - 1) * gap;
    const startX = (VIEW.width - totalW) / 2 + w / 2;

    WEAPON_ORDER.forEach((id, i) => {
      const spec = WEAPONS[id];
      const button = makeButton(
        this,
        startX + i * (w + gap),
        y,
        spec.name,
        () => this.selectWeapon(id),
        { width: w, height: 44, fontSize: 13, accent: spec.tint, subtitle: '' }
      );
      // Icon on the left, hotkey badge on the right, name in the middle.
      const icon = this.add.image(-w / 2 + 15, -6, TEX.icon(id)).setDisplaySize(19, 19);
      const key = this.add
        .text(w / 2 - 12, -7, spec.hotkey, textStyle(13, PALETTE.inkDim))
        .setOrigin(0.5);
      button.container.add([icon, key]);
      this.uiRoot.add(button.container);
      this.weaponButtons.set(id, button);
    });
  }

  private selectWeapon(id: WeaponId): void {
    if (!this.sim.canUseWeapon(id)) return;
    sfx.play('click');
    this.weapon = id;
    this.armed = true;
    this.drag = null;
  }

  // ------------------------------------------------------------------ input

  /** True when the pointer is over a HUD strip rather than the play field. */
  private overHud(p: Phaser.Input.Pointer): boolean {
    return p.y < TOP_BAR_HEIGHT || p.y > VIEW.height - HUD_BAR_HEIGHT;
  }

  /**
   * Screen -> world, explicitly against the MAIN camera.
   *
   * `pointer.worldX` cannot be used any more: it is resolved against whichever camera is
   * top-most under the pointer, and that is now the un-zoomed UI camera, which would hand
   * back screen coordinates dressed up as world ones.
   */
  private worldPoint(p: Phaser.Input.Pointer): Vec2 {
    const wp = this.cameras.main.getWorldPoint(p.x, p.y);
    return { x: wp.x, y: wp.y };
  }

  private bindInput(): void {
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      this.pointerWorld = this.worldPoint(p);
      if (this.drag?.active) this.drag.pointer = this.pointerWorld;
    });

    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (this.overlay || this.overHud(p)) return;
      const at = this.worldPoint(p);
      this.pointerWorld = at;

      switch (this.inputMode()) {
        case 'place':
          if (p.rightButtonDown()) {
            this.armed = false;
            return;
          }
          this.tryPlaceCrate(at);
          return;

        case 'global':
          if (p.rightButtonDown()) {
            this.armed = false;
            return;
          }
          this.tryTidalWave();
          return;

        case 'sling': {
          const mode = this.slingMode();
          if (mode === null) return;
          if (SLING.requireGrab) {
            const unit = this.sim.activeUnit;
            if (!unit) return;
            const d = Phaser.Math.Distance.Between(
              at.x,
              at.y,
              unit.body.position.x,
              unit.body.position.y
            );
            if (d > SLING.grabRadiusPx) return;
          }
          this.drag = { active: true, mode, pointer: at };
          return;
        }

        default:
          return;
      }
    });

    this.input.on('pointerup', (p: Phaser.Input.Pointer) => {
      if (!this.drag?.active) return;
      const drag = this.drag;
      this.drag = null;
      if (p.rightButtonReleased()) return; // right click cancels

      const unit = this.sim.activeUnit;
      if (!unit) return;
      const vector = {
        x: drag.pointer.x - unit.body.position.x,
        y: drag.pointer.y - unit.body.position.y,
      };

      try {
        if (drag.mode === 'move') {
          this.sim.performMove(vector);
        } else {
          this.sim.performThrow(vector, this.weapon);
          sfx.play('throw');
        }
        this.armed = false;
      } catch {
        // The simulation is the authority on legality; a rejected action is a no-op.
      }
    });

    WEAPON_ORDER.forEach((id, i) => {
      this.input.keyboard?.on(`keydown-${['ONE', 'TWO', 'THREE', 'FOUR', 'FIVE'][i]}`, () =>
        this.selectWeapon(id)
      );
    });

    this.input.keyboard?.on('keydown-SPACE', () => {
      if (this.sim.turn.canMove()) {
        this.armed = false;
        sfx.play('click');
      }
    });
    this.input.keyboard?.on('keydown-TAB', (e: KeyboardEvent) => {
      e.preventDefault();
      this.cycleUnit();
    });
    this.input.keyboard?.on('keydown-ENTER', () => this.sim.endTurnEarly());
    this.input.keyboard?.on('keydown-ESC', () => {
      if (this.drag || this.armed) {
        this.drag = null;
        this.armed = false;
        return;
      }
      this.scene.start('menu');
    });
    this.input.keyboard?.on('keydown-R', () => {
      if (this.sim.turn.phase === 'gameOver') this.scene.restart();
    });
    this.input.keyboard?.on('keydown-M', () => sfx.toggleMute());
  }

  private tryPlaceCrate(at: Vec2): void {
    if (!this.sim.placementAt(at).ok) return;
    try {
      this.sim.placeCrate(at);
      sfx.play('place');
      // Stay armed while the burst still owes placements.
      this.armed = this.sim.canUseWeapon('crates');
    } catch {
      /* rejected by the simulation; nothing to do */
    }
  }

  private tryTidalWave(): void {
    try {
      this.sim.performTidalWave();
      sfx.play('wave');
      this.armed = false;
    } catch {
      /* not available */
    }
  }

  private cycleUnit(): void {
    const units = this.sim.units(this.sim.turn.team);
    if (units.length < 2) return;
    const current = this.sim.turn.activeUnitId;
    const index = units.findIndex((u) => u.id === current);
    const next = units[(index + 1) % units.length]!;
    if (this.sim.turn.selectUnit(next.id)) sfx.play('click');
  }

  /** What a click right now would do. */
  private inputMode(): InputMode {
    const spec = WEAPONS[this.weapon];
    if (this.armed && this.sim.canUseWeapon(this.weapon)) {
      if (spec.kind === 'placed') return 'place';
      if (spec.kind === 'global') return 'global';
      return 'sling';
    }
    if (this.sim.turn.canMove() || this.sim.turn.canFire()) return 'sling';
    return 'none';
  }

  /**
   * For a drag: does it move the pirate or throw the selected weapon? Movement is the
   * default so the most common gesture never needs a mode switch, and arming a weapon is
   * what opts into throwing it.
   */
  private slingMode(): AimMode | null {
    const t = this.sim.turn;
    const thrown = WEAPONS[this.weapon].kind === 'thrown';
    if (this.armed && thrown && this.sim.canUseWeapon(this.weapon)) return 'throw';
    if (t.canMove()) return 'move';
    if (thrown && this.sim.canUseWeapon(this.weapon)) return 'throw';
    return null;
  }

  // ------------------------------------------------------------------ main loop

  override update(_time: number, deltaMs: number): void {
    // Fixed timestep. rAF deltas never reach the solver; a long frame (tab switch,
    // breakpoint) is clamped rather than replayed as one enormous step.
    this.accumulator += Math.min(deltaMs, 200);
    let steps = 0;
    while (this.accumulator >= FIXED_DT_MS && steps < 6) {
      this.sim.step();
      this.accumulator -= FIXED_DT_MS;
      steps++;
    }
    if (steps === 6) this.accumulator = 0;

    this.resetPerTurnState();
    this.consumeEvents(this.sim.drainEvents());
    this.syncViews();
    this.drawWater(deltaMs);
    this.drawWave();
    this.drawAim();
    this.updateCamera();
    this.updateHud();
  }

  /**
   * Per-turn UI state must not survive handover. Arming a weapon and then ending the turn
   * used to leave the next player armed, so their first drag threw a bomb instead of
   * slinging — permanently losing their move, because the no-move-after-firing rule is
   * correctly irreversible.
   */
  private resetPerTurnState(): void {
    const turnNumber = this.sim.turn.turnNumber;
    if (turnNumber === this.lastTurnNumber) return;
    if (this.lastTurnNumber !== 0) sfx.play('turn');
    this.lastTurnNumber = turnNumber;
    this.armed = false;
    this.weapon = 'cherryBomb';
    this.drag = null;
  }

  // ------------------------------------------------------------------ views

  private syncViews(): void {
    const alive = new Set<number>();

    for (const e of this.sim.liveEntities) {
      alive.add(e.id);
      let view = this.views.get(e.id);
      if (!view) {
        view = this.createView(e);
        this.views.set(e.id, view);
      }
      view.setPosition(e.body.position.x, e.body.position.y);
      view.setRotation(e.body.angle);

      // Dynamite blinks faster as it settles, so "it is about to go off" is legible.
      if (e.kind === 'projectile' && e.weapon === 'dynamite') {
        const t = Math.min(1, (e.stillFrames ?? 0) / WEAPONS.dynamite.restFrames);
        view.setTint(Math.floor(this.time.now / (140 - t * 100)) % 2 === 0 ? 0xffffff : 0xffb0b0);
      }

      if (e.kind === 'unit') this.drawUnitHp(e);
    }

    for (const [id, view] of this.views) {
      if (alive.has(id)) continue;
      view.destroy();
      this.views.delete(id);
      this.hpBars.get(id)?.destroy();
      this.hpBars.delete(id);
    }
  }

  private createView(e: Entity): Phaser.GameObjects.Image {
    let key: string;
    switch (e.kind) {
      case 'unit':
        key = TEX.pirate(e.team);
        break;
      case 'crate':
        key = TEX.crate;
        break;
      case 'barrel':
        key = TEX.barrel;
        break;
      default:
        key = TEX.projectile(e.weapon ?? 'cherryBomb');
    }
    const img = this.add.image(e.body.position.x, e.body.position.y, key);
    const size = spriteSize(e.kind, e.weapon);
    img.setDisplaySize(size.w, size.h);
    this.entityLayer.add(img);
    return img;
  }

  private drawUnitHp(e: Entity): void {
    let bar = this.hpBars.get(e.id);
    if (!bar) {
      bar = this.add.graphics();
      this.hpLayer.add(bar);
      this.hpBars.set(e.id, bar);
    }
    const w = 30;
    const x = e.body.position.x - w / 2;
    const y = e.body.position.y - UNIT.height / 2 - 18;
    const frac = Math.max(0, e.hp / e.maxHp);
    const team = TEAMS[e.team]!;
    bar.clear();
    bar.fillStyle(0x14100c, 0.78);
    bar.fillRect(x - 1, y - 1, w + 2, 7);
    bar.fillStyle(frac < 0.25 ? 0xff4d4d : team.color, 1);
    bar.fillRect(x, y, w * frac, 5);
    bar.lineStyle(1, 0x000000, 0.4);
    bar.strokeRect(x, y, w, 5);

    // A ring marks whose turn it is, so hot-seat players never lose track.
    if (e.id === this.sim.turn.activeUnitId && this.sim.turn.phase !== 'gameOver') {
      const pulse = 24 + Math.sin(this.time.now * 0.005) * 2.5;
      bar.lineStyle(2, 0xffe08a, 0.85);
      bar.strokeCircle(e.body.position.x, e.body.position.y, pulse);
      bar.fillStyle(0xffe08a, 0.9);
      bar.fillTriangle(
        e.body.position.x,
        y - 8,
        e.body.position.x - 5,
        y - 16,
        e.body.position.x + 5,
        y - 16
      );
    }
  }

  private drawWater(deltaMs: number): void {
    this.waterPhase += deltaMs * 0.0016;
    const { width, height, waterLine } = this.sim.bounds;
    const g = this.waterGfx;
    g.clear();
    g.fillStyle(0x14486e, 0.95);
    g.fillRect(0, waterLine, width, height - waterLine);
    g.fillStyle(0x1d5d8a, 0.9);
    g.fillRect(0, waterLine, width, 26);
    g.lineStyle(2, 0x8fd3f0, 0.55);
    let prevY = waterLine;
    for (let x = 0; x <= width; x += 16) {
      const y = waterLine + Math.sin(x * 0.021 + this.waterPhase) * 4;
      if (x > 0) g.lineBetween(x - 16, prevY, x, y);
      prevY = y;
    }
  }

  /**
   * The tidal wave itself, plus — while it is merely *selected* — a dashed crest line
   * across the arena. That line is the whole weapon: it tells the player exactly who is
   * about to be hit, including their own crew, before they commit.
   */
  private drawWave(): void {
    const g = this.waveGfx;
    g.clear();

    const wave = this.sim.activeWave;
    const { width, waterLine } = this.sim.bounds;

    if (!wave) {
      if (this.armed && this.weapon === 'tidalWave' && this.sim.canUseWeapon('tidalWave')) {
        const crest = this.sim.waveCrestY;
        g.lineStyle(2, 0x5ec8f0, 0.8);
        for (let x = 0; x < width; x += 26) g.lineBetween(x, crest, x + 14, crest);
        g.fillStyle(0x5ec8f0, 0.13);
        g.fillRect(0, crest, width, waterLine - crest);
      }
      return;
    }

    const crest = wave.crestY;
    const front = wave.x;
    // A long swell behind the front: it rises out of the sea and peaks as it arrives.
    const span = 420;
    const back = front - wave.dir * span;
    const foot = waterLine + 90;
    // The top edge, as a function of how far along the swell we are (0 at the back).
    const topAt = (t: number): number => {
      const rise = 1 - Math.pow(1 - t, 2.2);
      const ripple = Math.sin(t * 14 + this.time.now * 0.006) * 3 * t;
      return waterLine - (waterLine - (crest - 14)) * rise + ripple;
    };

    const body = (color: number, alpha: number, lift: number): void => {
      g.fillStyle(color, alpha);
      g.beginPath();
      g.moveTo(back, foot);
      for (let t = 0; t <= 1.0001; t += 0.025) {
        const x = back + (front - back) * t;
        g.lineTo(x, topAt(t) + lift);
      }
      g.lineTo(front, foot);
      g.closePath();
      g.fillPath();
    };

    body(0x14486e, 0.92, 0);
    body(0x2f86bd, 0.9, 14);
    body(0x4aa6dd, 0.75, 34);

    // Foam along the crest, densest at the front where it is breaking.
    for (let t = 0.15; t <= 1.0001; t += 0.03) {
      const x = back + (front - back) * t;
      const y = topAt(t);
      g.fillStyle(0xd8f3ff, 0.35 + t * 0.6);
      g.fillCircle(x, y + 2, 2.5 + t * 5 + Math.sin(t * 30 + this.time.now * 0.012) * 1.6);
    }
    // The curl at the very front.
    g.fillStyle(0xffffff, 0.9);
    g.fillCircle(front, topAt(1) + 4, 9);
    g.fillCircle(front - wave.dir * 16, topAt(1) + 10, 6.5);
    g.fillCircle(front - wave.dir * 30, topAt(1) + 16, 4.5);
  }

  // ------------------------------------------------------------------ aiming

  private drawAim(): void {
    const g = this.aimGfx;
    g.clear();

    const unit = this.sim.activeUnit;
    if (!unit) return;

    if (this.inputMode() === 'place') {
      this.drawPlacementCursor(g, unit);
      return;
    }

    if (!this.drag?.active) return;

    const anchor = { x: unit.body.position.x, y: unit.body.position.y };
    const vector = { x: this.drag.pointer.x - anchor.x, y: this.drag.pointer.y - anchor.y };
    const throwing = this.drag.mode === 'throw';
    const spec = WEAPONS[this.weapon];
    const weaponId: WeaponId = throwing && spec.kind === 'thrown' ? this.weapon : 'cherryBomb';
    const preview = this.sim.previewSling(this.drag.mode, vector, weaponId);
    if (!preview) return;

    const { solution, trajectory, origin, blocked } = preview;
    if (solution.inDeadZone) {
      g.lineStyle(1.5, 0xffffff, 0.35);
      g.strokeCircle(anchor.x, anchor.y, SLING.deadZonePx);
      return;
    }

    // Terrain leaves no room to release it this way, and `performThrow` will refuse.
    // Say so loudly rather than drawing a zero-length arc the player has to interpret.
    if (blocked) {
      g.lineStyle(3, 0xff4d4d, 0.95);
      const r = 15;
      const bx = anchor.x + Math.cos(solution.angleRad) * (SLING.minMuzzleClearancePx + r);
      const by = anchor.y + Math.sin(solution.angleRad) * (SLING.minMuzzleClearancePx + r);
      g.strokeCircle(bx, by, r);
      g.lineBetween(bx - r * 0.7, by - r * 0.7, bx + r * 0.7, by + r * 0.7);
      g.lineBetween(bx + r * 0.7, by - r * 0.7, bx - r * 0.7, by + r * 0.7);
      g.lineStyle(2, 0xff4d4d, 0.5);
      g.lineBetween(anchor.x, anchor.y, bx, by);
      return;
    }

    // Rubber band: from the pointer to the unit, coloured by power.
    const bandColor = Phaser.Display.Color.Interpolate.ColorWithColor(
      Phaser.Display.Color.IntegerToColor(AIM.bandColorLow),
      Phaser.Display.Color.IntegerToColor(AIM.bandColorHigh),
      100,
      Math.round(solution.rawPower * 100)
    );
    const bandHex = Phaser.Display.Color.GetColor(bandColor.r, bandColor.g, bandColor.b);

    const dragLen = Math.hypot(vector.x, vector.y);
    const clamped = Math.min(dragLen, SLING.maxDragPx);
    const bandEnd = {
      x: anchor.x + (vector.x / (dragLen || 1)) * clamped,
      y: anchor.y + (vector.y / (dragLen || 1)) * clamped,
    };
    g.lineStyle(AIM.bandWidthPx, bandHex, 0.9);
    g.lineBetween(anchor.x, anchor.y, bandEnd.x, bandEnd.y);
    g.fillStyle(bandHex, 1);
    g.fillCircle(bandEnd.x, bandEnd.y, 5);
    // Max-drag ring: shows exactly where power saturates.
    g.lineStyle(1, 0xffffff, 0.22);
    g.strokeCircle(anchor.x, anchor.y, SLING.maxDragPx);

    // Predicted arc.
    const points = trajectory.points;
    for (let i = AIM.dotEveryFrames; i < points.length; i += AIM.dotEveryFrames) {
      const t = i / points.length;
      const alpha = Phaser.Math.Linear(AIM.dotAlphaStart, AIM.dotAlphaEnd, t);
      g.fillStyle(throwing ? WEAPONS[weaponId].tint : 0xfff2c8, alpha);
      g.fillCircle(points[i]!.x, points[i]!.y, AIM.dotRadius);
    }

    // Launch direction stub, drawn from the actual muzzle.
    g.lineStyle(2, bandHex, 0.6);
    g.lineBetween(
      origin.x,
      origin.y,
      origin.x + Math.cos(solution.angleRad) * SLING.muzzleOffsetPx,
      origin.y + Math.sin(solution.angleRad) * SLING.muzzleOffsetPx
    );

    // Impact marker, plus the blast footprint when throwing something explosive.
    if (trajectory.impact) {
      const isWater = trajectory.impactKind === 'water';
      const color = isWater ? 0x6fd3f0 : 0xffd166;
      g.lineStyle(2, color, 0.9);
      g.strokeCircle(trajectory.impact.x, trajectory.impact.y, AIM.impactMarkerRadius);
      g.lineBetween(
        trajectory.impact.x - 13,
        trajectory.impact.y,
        trajectory.impact.x + 13,
        trajectory.impact.y
      );

      if (throwing && !isWater) {
        const thrown = weaponOf(weaponId);
        if (thrown.kind === 'thrown' && thrown.blast) {
          // Dashed, not solid: for dynamite this is where it FIRST lands, and it will
          // bounce on from there. Promising a blast circle at that exact spot would be a
          // lie, and the dashes are what say "about here".
          const dashed = thrown.detonate !== 'impact';
          this.circle(g, trajectory.impact, thrown.blast.radius, thrown.tint, dashed);
        }
        if (thrown.kind === 'thrown' && thrown.shove) {
          g.lineStyle(1.5, thrown.tint, 0.45);
          const dir = Math.cos(solution.angleRad) >= 0 ? 1 : -1;
          g.lineBetween(
            trajectory.impact.x,
            trajectory.impact.y,
            trajectory.impact.x + dir * 150,
            trajectory.impact.y
          );
          g.fillStyle(thrown.tint, 0.55);
          g.fillTriangle(
            trajectory.impact.x + dir * 160,
            trajectory.impact.y,
            trajectory.impact.x + dir * 146,
            trajectory.impact.y - 6,
            trajectory.impact.x + dir * 146,
            trajectory.impact.y + 6
          );
        }
      }
    }

    // Power arc above the unit.
    const pw = 46;
    g.fillStyle(0x14100c, 0.6);
    g.fillRect(anchor.x - pw / 2 - 1, anchor.y - 48, pw + 2, 7);
    g.fillStyle(bandHex, 1);
    g.fillRect(anchor.x - pw / 2, anchor.y - 47, pw * solution.power, 5);
  }

  private circle(
    g: Phaser.GameObjects.Graphics,
    at: Vec2,
    radius: number,
    color: number,
    dashed: boolean
  ): void {
    if (!dashed) {
      g.lineStyle(1.5, color, 0.5);
      g.strokeCircle(at.x, at.y, radius);
      return;
    }
    g.lineStyle(1.5, color, 0.5);
    const step = 0.16;
    for (let a = 0; a < Math.PI * 2; a += step * 2) {
      g.beginPath();
      g.moveTo(at.x + Math.cos(a) * radius, at.y + Math.sin(a) * radius);
      g.lineTo(at.x + Math.cos(a + step) * radius, at.y + Math.sin(a + step) * radius);
      g.strokePath();
    }
  }

  /**
   * Crate placement feedback: a ghost crate where it would land, or the X cursor from the
   * original where it would not, plus the range ring so "too far" is never a mystery.
   */
  private drawPlacementCursor(g: Phaser.GameObjects.Graphics, unit: Entity): void {
    const at = this.pointerWorld;
    const check = this.sim.placementAt(at);
    const half = MATERIALS.crate.width / 2;

    g.lineStyle(1, 0xffffff, 0.18);
    g.strokeCircle(unit.body.position.x, unit.body.position.y, WEAPONS.crates.maxRangePx);

    if (check.ok) {
      g.fillStyle(0xc8913f, 0.35);
      g.fillRect(at.x - half, at.y - half, half * 2, half * 2);
      g.lineStyle(2, 0xffd166, 0.9);
      g.strokeRect(at.x - half, at.y - half, half * 2, half * 2);
      return;
    }

    g.fillStyle(0xff4d4d, 0.14);
    g.fillRect(at.x - half, at.y - half, half * 2, half * 2);
    g.lineStyle(3, 0xff4d4d, 0.95);
    g.strokeRect(at.x - half, at.y - half, half * 2, half * 2);
    g.lineBetween(at.x - half, at.y - half, at.x + half, at.y + half);
    g.lineBetween(at.x + half, at.y - half, at.x - half, at.y + half);
  }

  // ------------------------------------------------------------------ camera

  private updateCamera(): void {
    let target: Vec2 | null = null;

    // Follow whatever is interesting: a live projectile beats a moving unit.
    const projectile = this.sim.liveEntities.find((e) => e.kind === 'projectile');
    const wave = this.sim.activeWave;
    if (wave) target = { x: wave.x, y: wave.crestY + 40 };
    else if (projectile) target = projectile.body.position;
    else if (this.sim.activeUnit) target = this.sim.activeUnit.body.position;

    if (target) {
      this.cameraTargetX = Phaser.Math.Linear(this.cameraTargetX, target.x, CAMERA.lerp);
      this.cameraTargetY = Phaser.Math.Linear(this.cameraTargetY, target.y, CAMERA.lerp);
      this.cameras.main.centerOn(this.cameraTargetX, this.cameraTargetY);
    }

    // Pull right back for the wave — the whole point is watching it come.
    const wantZoom = wave
      ? CAMERA.waveZoom
      : this.drag?.active || this.inputMode() === 'global'
        ? CAMERA.aimZoom
        : CAMERA.idleZoom;
    const zoom = Phaser.Math.Linear(this.cameras.main.zoom, wantZoom, CAMERA.zoomLerp);
    this.cameras.main.setZoom(zoom);
  }

  // ------------------------------------------------------------------ events + vfx

  private consumeEvents(events: SimEvent[]): void {
    for (const ev of events) {
      switch (ev.type) {
        case 'explosion':
          this.explosionVfx(ev.x, ev.y, ev.radius);
          sfx.play('explosion', ev.radius / WEAPONS.cherryBomb.blast.radius);
          break;
        case 'damage':
          this.floatText(ev.x, ev.y, `-${ev.amount.toFixed(1)}`, '#ff9c6b');
          sfx.play('hit');
          break;
        case 'place':
          this.dustVfx(ev.x, ev.y);
          break;
        case 'shove':
          if (ev.distance > WEAPONS.boulder.shove.deadZonePx) {
            this.floatText(ev.x, ev.y - 16, `shoved ${ev.distance.toFixed(0)}px`, '#cfd8de');
          }
          break;
        case 'death':
          if (ev.cause === 'water') {
            this.splashVfx(ev.x);
            sfx.play('splash');
          } else {
            if (ev.kind === 'unit') this.skullVfx(ev.x, ev.y);
            else this.dustVfx(ev.x, ev.y);
          }
          if (ev.kind === 'unit') sfx.play('death');
          break;
        case 'wave':
          if (ev.stage === 'start') this.cameras.main.shake(900, 0.004);
          break;
        case 'gameOver':
          this.showGameOver(ev.winner, ev.draw);
          sfx.play('win');
          break;
        default:
          break;
      }
    }
  }

  private explosionVfx(x: number, y: number, radius: number): void {
    const scale = radius / WEAPONS.cherryBomb.blast.radius;
    this.cameras.main.shake(BLAST.screenShake.duration, BLAST.screenShake.intensity * scale);

    const ring = this.add.graphics().setDepth(45);
    ring.lineStyle(4, 0xffd166, 1);
    ring.strokeCircle(0, 0, radius * 0.35);
    ring.setPosition(x, y);
    this.fxLayer.add(ring);
    this.tweens.add({
      targets: ring,
      scale: 2.6,
      alpha: 0,
      duration: 380,
      ease: 'Cubic.easeOut',
      onComplete: () => ring.destroy(),
    });

    const flash = this.add.image(x, y, TEX.spark).setDepth(46).setTint(0xfff0c0);
    flash.setDisplaySize(radius * 0.9, radius * 0.9);
    this.fxLayer.add(flash);
    this.tweens.add({
      targets: flash,
      alpha: 0,
      scale: 0.2,
      duration: 220,
      onComplete: () => flash.destroy(),
    });

    // Sparks. Seeded, so a replay of the same match looks identical too.
    const count = Math.round(14 * Math.min(2, scale));
    for (let i = 0; i < count; i++) {
      const angle = this.rng.range(0, Math.PI * 2);
      const speed = this.rng.range(40, 170) * scale;
      const p = this.add.image(x, y, TEX.spark).setDepth(46).setTint(0xffb03a);
      p.setDisplaySize(5, 5);
      this.fxLayer.add(p);
      this.tweens.add({
        targets: p,
        x: x + Math.cos(angle) * speed,
        y: y + Math.sin(angle) * speed,
        alpha: 0,
        scale: 0.2,
        duration: this.rng.range(300, 620),
        ease: 'Quad.easeOut',
        onComplete: () => p.destroy(),
      });
    }
  }

  private splashVfx(x: number): void {
    const y = this.sim.bounds.waterLine;
    for (let i = 0; i < 14; i++) {
      const p = this.add.image(x, y, TEX.foam).setDepth(46).setTint(0xa9e4ff);
      p.setDisplaySize(7, 7);
      this.fxLayer.add(p);
      this.tweens.add({
        targets: p,
        x: x + this.rng.range(-60, 60),
        y: y - this.rng.range(30, 110),
        alpha: 0,
        duration: this.rng.range(400, 800),
        ease: 'Quad.easeOut',
        onComplete: () => p.destroy(),
      });
    }
  }

  /** Splinters, for a crate breaking or a crate being placed. */
  private dustVfx(x: number, y: number): void {
    for (let i = 0; i < 8; i++) {
      const p = this.add.image(x, y, TEX.spark).setDepth(46).setTint(0xa5712f);
      p.setDisplaySize(4, 4);
      this.fxLayer.add(p);
      this.tweens.add({
        targets: p,
        x: x + this.rng.range(-34, 34),
        y: y + this.rng.range(-30, 12),
        alpha: 0,
        duration: this.rng.range(240, 520),
        ease: 'Quad.easeOut',
        onComplete: () => p.destroy(),
      });
    }
  }

  private skullVfx(x: number, y: number): void {
    const skull = this.add.image(x, y, TEX.skull).setDepth(18);
    skull.setDisplaySize(22, 22);
    this.entityLayer.add(skull);
    this.tweens.add({ targets: skull, y: y - 14, alpha: 0.75, duration: 500 });
  }

  private floatText(x: number, y: number, text: string, color: string): void {
    const t = this.add
      .text(x, y - 20, text, { fontFamily: FONT, fontSize: '15px', color })
      .setOrigin(0.5)
      .setDepth(50);
    this.fxLayer.add(t);
    this.tweens.add({
      targets: t,
      y: y - 62,
      alpha: 0,
      duration: 900,
      ease: 'Quad.easeOut',
      onComplete: () => t.destroy(),
    });
  }

  // ------------------------------------------------------------------ game over

  private showGameOver(winner: number | null, draw: boolean): void {
    if (this.overlay) return;
    const w = 440;
    const h = 250;
    const x = (VIEW.width - w) / 2;
    const y = (VIEW.height - h) / 2;

    const container = this.add.container(0, 0);
    const g = this.add.graphics();
    g.fillStyle(0x000000, 0.55);
    g.fillRect(0, 0, VIEW.width, VIEW.height);
    panel(g, x, y, w, h);
    container.add(g);

    const title = draw ? 'Both crews lost!' : `${TEAMS[winner ?? 0]!.name} wins!`;
    container.add(
      this.add
        .text(VIEW.width / 2, y + 42, title, textStyle(30, draw ? PALETTE.inkDim : PALETTE.ink))
        .setOrigin(0.5)
    );
    container.add(
      this.add
        .text(
          VIEW.width / 2,
          y + 80,
          draw ? 'Mutual destruction. Nobody sails home.' : 'The sea is theirs.',
          textStyle(14, PALETTE.inkDim)
        )
        .setOrigin(0.5)
    );

    const rematch = makeButton(
      this,
      VIEW.width / 2 - 92,
      y + 150,
      'Rematch',
      () => {
        sfx.play('click');
        this.scene.restart();
      },
      { width: 168, height: 46, subtitle: '[r]' }
    );
    const menu = makeButton(
      this,
      VIEW.width / 2 + 92,
      y + 150,
      'Main menu',
      () => {
        sfx.play('click');
        this.scene.start('menu');
      },
      { width: 168, height: 46, subtitle: '[esc]' }
    );
    rematch.container.setScrollFactor(0);
    menu.container.setScrollFactor(0);
    container.add([rematch.container, menu.container]);

    this.uiRoot.add(container);
    this.overlay = container;
  }

  // ------------------------------------------------------------------ hud paint

  private updateHud(): void {
    const g = this.hudGfx;
    g.clear();

    // Top strip
    g.fillStyle(0x140f0a, 0.66);
    g.fillRect(0, 0, VIEW.width, TOP_BAR_HEIGHT);
    g.lineStyle(2, 0x6b4420, 0.8);
    g.lineBetween(0, TOP_BAR_HEIGHT, VIEW.width, TOP_BAR_HEIGHT);
    // Bottom strip
    g.fillStyle(0x140f0a, 0.8);
    g.fillRect(0, VIEW.height - HUD_BAR_HEIGHT, VIEW.width, HUD_BAR_HEIGHT);
    g.lineStyle(2, 0x6b4420, 0.9);
    g.lineBetween(0, VIEW.height - HUD_BAR_HEIGHT, VIEW.width, VIEW.height - HUD_BAR_HEIGHT);

    // Aggregate team health bars, as in the original HUD, plus a pip per pirate.
    const barW = 200;
    const barH = 11;
    for (const team of TEAMS) {
      const hp = this.sim.teamHp(team.id);
      const frac = hp.max === 0 ? 0 : hp.current / hp.max;
      const x = team.id === 0 ? 18 : VIEW.width - 18 - barW;
      const y = 30;
      g.fillStyle(0x000000, 0.5);
      g.fillRect(x - 1, y - 1, barW + 2, barH + 2);
      g.fillStyle(0x2c2118, 1);
      g.fillRect(x, y, barW, barH);
      g.fillStyle(team.color, 1);
      const w = barW * frac;
      g.fillRect(team.id === 0 ? x : x + barW - w, y, w, barH);
      g.lineStyle(1, 0xf6e7c8, 0.35);
      g.strokeRect(x, y, barW, barH);

      // One pip per pirate in the original roster, filled while he lives.
      const roster = this.sim.allEntities.filter((e) => e.kind === 'unit' && e.team === team.id);
      roster.forEach((u, i) => {
        const px = team.id === 0 ? x + 6 + i * 13 : x + barW - 6 - i * 13;
        g.fillStyle(u.dead ? 0x000000 : 0xf6e7c8, u.dead ? 0.5 : 0.9);
        g.fillCircle(px, y + barH / 2, 3);
      });

      const alive = this.sim.units(team.id).length;
      this.teamLabels[team.id]!.setText(`${team.name}  ${alive} left`);
      this.teamLabels[team.id]!.setAlpha(this.sim.turn.team === team.id ? 1 : 0.5);
    }

    const t = this.sim.turn;
    const team = TEAMS[t.team]!;
    const phaseLabel = (() => {
      switch (t.phase) {
        case 'awaitMove':
          return t.canMove() ? 'MOVE or FIRE' : 'FIRE';
        case 'resolvingMove':
          return 'flying...';
        case 'awaitAction':
          return t.inBurst ? `${t.actionsRemaining} crate(s) left to place` : 'FIRE';
        case 'resolvingAction':
          return this.sim.activeWave ? 'here it comes...' : 'boom...';
        case 'handover':
          return 'turn over';
        case 'gameOver':
          return 'game over';
      }
    })();

    this.bannerText.setText(`Turn ${t.turnNumber}  ·  ${team.name}  ·  ${phaseLabel}`);
    this.bannerText.setColor(`#${team.color.toString(16).padStart(6, '0')}`);

    this.updateWeaponBar();

    const mode = this.inputMode();
    const spec = WEAPONS[this.weapon];
    const moveState = t.canMove() ? 'ready' : 'used';
    const action =
      mode === 'place'
        ? `click a valid spot to drop a crate  (${t.actionsRemaining} left this turn)`
        : mode === 'global'
          ? 'click anywhere to unleash it — it will hit YOUR crew too'
          : this.armed && spec.kind === 'thrown'
            ? `drag from your pirate to throw the ${spec.name.toLowerCase()}`
            : 'drag from your pirate to sling him';
    this.hudText.setText(`${action}          move: ${moveState}`);
    this.hudText.setColor(
      mode === 'global' ? '#5ec8f0' : this.armed ? '#ff9c6b' : '#9ce8a8'
    );

    this.hintText.setText(
      '[1-5] weapon  ·  [space] sling instead  ·  [tab] other pirate  ·  ' +
        '[enter] end turn  ·  [m] mute  ·  right-click / [esc] cancels'
    );
  }

  private updateWeaponBar(): void {
    for (const id of WEAPON_ORDER) {
      const button = this.weaponButtons.get(id);
      if (!button) continue;
      const ammo = this.sim.ammoFor(this.sim.turn.team, id);
      button.setEnabled(this.sim.canUseWeapon(id));
      button.setSelected(this.armed && this.weapon === id);
      button.setSubtitle(ammo === Infinity ? 'unlimited' : `${ammo} left`);
    }
    this.endTurnButton.setEnabled(this.sim.turn.canEndTurn());
  }
}
