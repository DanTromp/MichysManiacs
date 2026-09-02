/**
 * The playable scene: rendering, input and camera for the Stage 1 arena.
 *
 * This layer *observes* the simulation. It never decides what is legal — it asks
 * `sim.turn` what is permitted and reflects that. The physics is advanced on a strict
 * fixed timestep accumulator; requestAnimationFrame deltas are never fed to the solver.
 */

import Phaser from 'phaser';
import {
  AIM,
  BLAST,
  CAMERA,
  FIXED_DT_MS,
  SLING,
  TEAMS,
  UNIT,
  VIEW,
  WEAPONS,
} from '../config/tuning';
import { Simulation, type Entity, type SimEvent } from '../game/simulation';
import { createRng, type Rng } from '../core/rng';
import type { MatterNamespace, Vec2 } from '../core/matter';
import { ensurePlaceholderArt, preloadArt, spriteSize, TEX } from '../render/art';

type AimMode = 'move' | 'throw';

const HUD_BAR_HEIGHT = 76;

export class ArenaScene extends Phaser.Scene {
  private sim!: Simulation;
  private rng!: Rng;
  private accumulator = 0;

  private terrainGfx!: Phaser.GameObjects.Graphics;
  private waterGfx!: Phaser.GameObjects.Graphics;
  private aimGfx!: Phaser.GameObjects.Graphics;
  private hudGfx!: Phaser.GameObjects.Graphics;
  private fxLayer!: Phaser.GameObjects.Container;
  private entityLayer!: Phaser.GameObjects.Container;

  private views = new Map<number, Phaser.GameObjects.Image>();
  private hpBars = new Map<number, Phaser.GameObjects.Graphics>();

  private drag: { active: boolean; mode: AimMode; pointer: Vec2 } | null = null;
  private armed: AimMode | null = null;

  private hudText!: Phaser.GameObjects.Text;
  private hintText!: Phaser.GameObjects.Text;
  private bannerText!: Phaser.GameObjects.Text;
  private teamLabels: Phaser.GameObjects.Text[] = [];
  private overText!: Phaser.GameObjects.Text;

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
    this.drag = null;
    this.armed = null;
    this.accumulator = 0;
    this.waterPhase = 0;
    this.lastTurnNumber = 0;
    this.teamLabels = [];

    const seed = new URLSearchParams(location.search).get('seed') ?? 'michy';
    this.rng = createRng(seed);

    // Phaser's vendored Matter namespace — the exact copy the Stage 0 gate measured.
    const matter = (Phaser.Physics.Matter as unknown as { Matter: MatterNamespace }).Matter;
    this.sim = new Simulation({ matter, rng: this.rng.fork('sim') });

    const { width, height } = this.sim.bounds;
    this.cameras.main.setBounds(0, 0, width, height);
    this.cameras.main.setZoom(CAMERA.idleZoom);

    this.waterGfx = this.add.graphics().setDepth(5);
    this.terrainGfx = this.add.graphics().setDepth(10);
    this.entityLayer = this.add.container(0, 0).setDepth(20);
    this.aimGfx = this.add.graphics().setDepth(30);
    this.fxLayer = this.add.container(0, 0).setDepth(40);

    this.drawSky();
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

  private drawSky(): void {
    const { width, height } = this.sim.bounds;
    const sky = this.add.graphics().setDepth(0);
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
    this.hudGfx = this.add.graphics().setScrollFactor(0).setDepth(100);

    const style = { fontFamily: 'Georgia, "Times New Roman", serif', color: '#f6e7c8' };

    this.teamLabels = TEAMS.map((team, i) =>
      this.add
        .text(i === 0 ? 18 : VIEW.width - 18, 14, team.name, {
          ...style,
          fontSize: '17px',
          color: `#${team.color.toString(16).padStart(6, '0')}`,
        })
        .setOrigin(i === 0 ? 0 : 1, 0)
        .setScrollFactor(0)
        .setDepth(101)
    );

    this.bannerText = this.add
      .text(VIEW.width / 2, 16, '', { ...style, fontSize: '19px' })
      .setOrigin(0.5, 0)
      .setScrollFactor(0)
      .setDepth(101);

    this.hudText = this.add
      .text(VIEW.width / 2, VIEW.height - HUD_BAR_HEIGHT + 12, '', {
        ...style,
        fontSize: '16px',
        align: 'center',
      })
      .setOrigin(0.5, 0)
      .setScrollFactor(0)
      .setDepth(101);

    this.hintText = this.add
      .text(VIEW.width / 2, VIEW.height - 26, '', {
        ...style,
        fontSize: '13px',
        color: '#c9b48c',
        align: 'center',
      })
      .setOrigin(0.5, 0)
      .setScrollFactor(0)
      .setDepth(101);

    this.overText = this.add
      .text(VIEW.width / 2, VIEW.height / 2, '', {
        ...style,
        fontSize: '40px',
        align: 'center',
      })
      .setOrigin(0.5)
      .setScrollFactor(0)
      .setDepth(130)
      .setVisible(false);
  }

  // ------------------------------------------------------------------ input

  private bindInput(): void {
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (p.y > VIEW.height - HUD_BAR_HEIGHT) return; // HUD strip is not the play field
      const mode = this.currentMode();
      if (mode === null) return;

      if (SLING.requireGrab) {
        const unit = this.sim.activeUnit;
        if (!unit) return;
        const d = Phaser.Math.Distance.Between(
          p.worldX,
          p.worldY,
          unit.body.position.x,
          unit.body.position.y
        );
        if (d > SLING.grabRadiusPx) return;
      }

      this.drag = { active: true, mode, pointer: { x: p.worldX, y: p.worldY } };
    });

    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      if (this.drag?.active) this.drag.pointer = { x: p.worldX, y: p.worldY };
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
        if (drag.mode === 'move') this.sim.performMove(vector);
        else this.sim.performThrow(vector);
        this.armed = null;
      } catch {
        // The simulation is the authority on legality; a rejected action is a no-op.
      }
    });

    this.input.keyboard?.on('keydown-ONE', () => {
      if (this.sim.turn.canFire()) this.armed = 'throw';
    });
    this.input.keyboard?.on('keydown-SPACE', () => {
      if (this.sim.turn.canMove()) this.armed = 'move';
    });
    this.input.keyboard?.on('keydown-TAB', (e: KeyboardEvent) => {
      e.preventDefault();
      this.cycleUnit();
    });
    this.input.keyboard?.on('keydown-ENTER', () => this.sim.endTurnEarly());
    this.input.keyboard?.on('keydown-ESC', () => {
      this.drag = null;
    });
    this.input.keyboard?.on('keydown-R', () => {
      if (this.sim.turn.phase === 'gameOver') this.scene.restart();
    });
  }

  private cycleUnit(): void {
    const units = this.sim.units(this.sim.turn.team);
    if (units.length < 2) return;
    const current = this.sim.turn.activeUnitId;
    const index = units.findIndex((u) => u.id === current);
    const next = units[(index + 1) % units.length]!;
    this.sim.turn.selectUnit(next.id);
  }

  /** What a drag right now would do, or null if nothing is permitted. */
  private currentMode(): AimMode | null {
    const t = this.sim.turn;
    if (this.armed === 'throw' && t.canFire()) return 'throw';
    if (this.armed === 'move' && t.canMove()) return 'move';
    if (t.canMove()) return 'move';
    if (t.canFire()) return 'throw';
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
    this.drawAim();
    this.updateCamera();
    this.updateHud();
  }

  /**
   * Per-turn UI state must not survive handover. Arming a weapon (`1`) and then ending
   * the turn used to leave the next player armed, so their first drag threw a bomb
   * instead of slinging — permanently losing their move, because the no-move-after-firing
   * rule is correctly irreversible.
   */
  private resetPerTurnState(): void {
    const turnNumber = this.sim.turn.turnNumber;
    if (turnNumber === this.lastTurnNumber) return;
    this.lastTurnNumber = turnNumber;
    this.armed = null;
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
        key = TEX.bomb;
    }
    const img = this.add.image(e.body.position.x, e.body.position.y, key);
    if (e.kind === 'unit' || e.kind === 'crate' || e.kind === 'barrel') {
      const size = spriteSize(e.kind);
      img.setDisplaySize(size.w, size.h);
    }
    this.entityLayer.add(img);
    return img;
  }

  private drawUnitHp(e: Entity): void {
    let bar = this.hpBars.get(e.id);
    if (!bar) {
      bar = this.add.graphics().setDepth(25);
      this.hpBars.set(e.id, bar);
    }
    const w = 30;
    const x = e.body.position.x - w / 2;
    const y = e.body.position.y - UNIT.height / 2 - 16;
    const frac = Math.max(0, e.hp / e.maxHp);
    const team = TEAMS[e.team]!;
    bar.clear();
    bar.fillStyle(0x14100c, 0.72);
    bar.fillRect(x - 1, y - 1, w + 2, 6);
    bar.fillStyle(team.color, 1);
    bar.fillRect(x, y, w * frac, 4);

    // A ring marks whose turn it is, so hot-seat players never lose track.
    if (e.id === this.sim.turn.activeUnitId && this.sim.turn.phase !== 'gameOver') {
      bar.lineStyle(2, 0xffe08a, 0.85);
      bar.strokeCircle(e.body.position.x, e.body.position.y, 26);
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

  // ------------------------------------------------------------------ aiming

  private drawAim(): void {
    const g = this.aimGfx;
    g.clear();

    const unit = this.sim.activeUnit;
    if (!unit || !this.drag?.active) return;

    const anchor = { x: unit.body.position.x, y: unit.body.position.y };
    const vector = { x: this.drag.pointer.x - anchor.x, y: this.drag.pointer.y - anchor.y };
    const preview = this.sim.previewSling(this.drag.mode, vector);
    if (!preview) return;

    const { solution, trajectory, origin } = preview;
    if (solution.inDeadZone) {
      g.lineStyle(1.5, 0xffffff, 0.35);
      g.strokeCircle(anchor.x, anchor.y, SLING.deadZonePx);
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
      g.fillStyle(0xfff2c8, alpha);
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

    // Impact marker, plus the blast footprint when throwing.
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
      if (this.drag.mode === 'throw' && !isWater) {
        g.lineStyle(1.5, 0xff8a5c, 0.5);
        g.strokeCircle(trajectory.impact.x, trajectory.impact.y, WEAPONS.cherryBomb.blast.radius);
      }
    }

    // Power arc above the unit.
    const pw = 46;
    g.fillStyle(0x14100c, 0.6);
    g.fillRect(anchor.x - pw / 2 - 1, anchor.y - 48, pw + 2, 7);
    g.fillStyle(bandHex, 1);
    g.fillRect(anchor.x - pw / 2, anchor.y - 47, pw * solution.power, 5);
  }

  // ------------------------------------------------------------------ camera

  private updateCamera(): void {
    let target: Vec2 | null = null;

    // Follow whatever is interesting: a live projectile beats a moving unit.
    const projectile = this.sim.liveEntities.find((e) => e.kind === 'projectile');
    const phase = this.sim.turn.phase;
    if (projectile) target = projectile.body.position;
    else if (this.sim.activeUnit) target = this.sim.activeUnit.body.position;

    if (target) {
      this.cameraTargetX = Phaser.Math.Linear(this.cameraTargetX, target.x, CAMERA.lerp);
      this.cameraTargetY = Phaser.Math.Linear(this.cameraTargetY, target.y, CAMERA.lerp);
      this.cameras.main.centerOn(this.cameraTargetX, this.cameraTargetY);
    }

    const wantZoom = this.drag?.active ? CAMERA.aimZoom : CAMERA.idleZoom;
    const zoom = Phaser.Math.Linear(this.cameras.main.zoom, wantZoom, CAMERA.zoomLerp);
    this.cameras.main.setZoom(zoom);
    void phase;
  }

  // ------------------------------------------------------------------ events + vfx

  private consumeEvents(events: SimEvent[]): void {
    for (const ev of events) {
      switch (ev.type) {
        case 'explosion':
          this.explosionVfx(ev.x, ev.y, ev.radius);
          break;
        case 'damage':
          this.floatText(ev.x, ev.y, `-${ev.amount.toFixed(1)}`, '#ff9c6b');
          break;
        case 'death':
          if (ev.cause === 'water') this.splashVfx(ev.x);
          else this.skullVfx(ev.x, ev.y);
          break;
        case 'gameOver':
          this.showGameOver(ev.winner, ev.draw);
          break;
        default:
          break;
      }
    }
  }

  private explosionVfx(x: number, y: number, radius: number): void {
    this.cameras.main.shake(BLAST.screenShake.duration, BLAST.screenShake.intensity);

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
    for (let i = 0; i < 14; i++) {
      const angle = this.rng.range(0, Math.PI * 2);
      const speed = this.rng.range(40, 170);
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
    for (let i = 0; i < 12; i++) {
      const p = this.add.image(x, y, TEX.spark).setDepth(46).setTint(0xa9e4ff);
      p.setDisplaySize(6, 6);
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

  private skullVfx(x: number, y: number): void {
    const skull = this.add.image(x, y, TEX.skull).setDepth(18);
    skull.setDisplaySize(22, 22);
    this.entityLayer.add(skull);
    this.tweens.add({ targets: skull, y: y - 14, alpha: 0.75, duration: 500 });
  }

  private floatText(x: number, y: number, text: string, color: string): void {
    const t = this.add
      .text(x, y - 20, text, {
        fontFamily: 'Georgia, serif',
        fontSize: '15px',
        color,
      })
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

  private showGameOver(winner: number | null, draw: boolean): void {
    const msg = draw
      ? 'Both crews lost!\nIt is a draw.'
      : `${TEAMS[winner ?? 0]!.name} wins!`;
    this.overText.setText(`${msg}\n\npress R for a rematch`).setVisible(true);
  }

  // ------------------------------------------------------------------ hud paint

  private updateHud(): void {
    const g = this.hudGfx;
    g.clear();

    // Top strip
    g.fillStyle(0x140f0a, 0.62);
    g.fillRect(0, 0, VIEW.width, 44);
    // Bottom strip
    g.fillStyle(0x140f0a, 0.72);
    g.fillRect(0, VIEW.height - HUD_BAR_HEIGHT, VIEW.width, HUD_BAR_HEIGHT);
    g.lineStyle(2, 0x6b4420, 0.9);
    g.lineBetween(0, VIEW.height - HUD_BAR_HEIGHT, VIEW.width, VIEW.height - HUD_BAR_HEIGHT);

    // Aggregate team health bars, as in the original HUD.
    const barW = 210;
    const barH = 12;
    for (const team of TEAMS) {
      const hp = this.sim.teamHp(team.id);
      const frac = hp.max === 0 ? 0 : hp.current / hp.max;
      const x = team.id === 0 ? 18 : VIEW.width - 18 - barW;
      const y = 36;
      g.fillStyle(0x000000, 0.5);
      g.fillRect(x - 1, y - 1, barW + 2, barH + 2);
      g.fillStyle(0x2c2118, 1);
      g.fillRect(x, y, barW, barH);
      g.fillStyle(team.color, 1);
      const w = barW * frac;
      g.fillRect(team.id === 0 ? x : x + barW - w, y, w, barH);
      g.lineStyle(1, 0xf6e7c8, 0.35);
      g.strokeRect(x, y, barW, barH);

      const alive = this.sim.units(team.id).length;
      this.teamLabels[team.id]!.setText(`${team.name}  ${alive} left`);
      this.teamLabels[team.id]!.setAlpha(this.sim.turn.team === team.id ? 1 : 0.55);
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
          return 'FIRE (you have already moved)';
        case 'resolvingAction':
          return 'boom...';
        case 'handover':
          return 'turn over';
        case 'gameOver':
          return 'game over';
      }
    })();

    this.bannerText.setText(`Turn ${t.turnNumber} — ${team.name} — ${phaseLabel}`);
    this.bannerText.setColor(`#${team.color.toString(16).padStart(6, '0')}`);

    const mode = this.currentMode();
    const modeLabel =
      mode === 'move' ? 'SLING YOURSELF' : mode === 'throw' ? 'CHERRY BOMB' : '—';
    const moveState = t.canMove() ? 'available' : 'used';
    const fireState = t.canFire() ? 'available' : 'used';
    this.hudText.setText(
      `${modeLabel}          move: ${moveState}     bomb: ${fireState}`
    );
    this.hudText.setColor(mode === 'throw' ? '#ff9c6b' : '#9ce8a8');

    this.hintText.setText(
      'drag away from your pirate and release — the further you pull, the harder it goes\n' +
        '[space] sling  ·  [1] cherry bomb  ·  [tab] other pirate  ·  [enter] end turn  ·  right-click cancels'
    );
  }
}
