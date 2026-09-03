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
  AI,
  AIM,
  BLAST,
  CAMERA,
  CPU_TEAM,
  FIXED_DT_MS,
  HUD,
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
import { AiBrain, AiDriver } from '../game/ai';
import { createRng, type Rng } from '../core/rng';
import type { MatterNamespace, Vec2 } from '../core/matter';
import { ensurePlaceholderArt, preloadArt, spriteSize, TEX } from '../render/art';
import { sfx } from '../audio/sfx';
import {
  FONT,
  hex,
  makeButton,
  makeIconButton,
  makePortrait,
  PALETTE,
  panel,
  textStyle,
  type Button,
  type IconButton,
} from '../ui/kit';
import { currentSetup, type MatchSetup } from './MenuScene';

type AimMode = 'move' | 'throw';
/** What the pointer is currently for. */
type InputMode = 'sling' | 'place' | 'global' | 'none';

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
  private teamNameLabels: Phaser.GameObjects.Text[] = [];
  private weaponButtons = new Map<WeaponId, Button>();
  private endTurnButton!: Button;
  private soundButton!: IconButton;
  /** The minimap and the team bars, repainted every frame. */
  private minimapGfx!: Phaser.GameObjects.Graphics;
  /** The "P1"/"P2" plaque above the active pirate. Lives in WORLD space. */
  private activeMarker!: Phaser.GameObjects.Container;
  private activeMarkerText!: Phaser.GameObjects.Text;
  private activeMarkerGfx!: Phaser.GameObjects.Graphics;
  /** Screen rect of the minimap panel, so pointer handling can treat it as interface. */
  private minimapRect!: Phaser.Geom.Rectangle;

  private overlay: Phaser.GameObjects.Container | null = null;

  private waterPhase = 0;
  private cameraTargetX = 0;
  private cameraTargetY = 0;
  /** Tracks turn changes so per-turn UI state can be cleared exactly once. */
  private lastTurnNumber = 0;

  /** Hot seat, or one human against the computer. Chosen in the menu. */
  private setup: MatchSetup = { mode: 'hotseat', difficulty: 'normal' };
  /** Non-null only in `cpu` mode. Drives team `CPU_TEAM` through the public API. */
  private ai: AiDriver | null = null;
  /**
   * Divides the AI's think and telegraph pauses, from `?aiPace=`.
   *
   * Exists for `tools/verify-ai.mjs`, which plays whole matches against the computer in a
   * real browser: at the shipping pace one match is several minutes of wall clock, which
   * is not a thing to put in CI. It scales only the PAUSES — every decision, every rule
   * check and every physics frame is untouched, so the match it plays is the real one.
   *
   * The driver counts its pauses DOWN (`timerMs -= dtMs`), so making them elapse faster
   * means handing it MORE elapsed time per frame, not less. Shipped the wrong way round
   * first: `dt / 14` made one computer turn take 47.8s of wall clock against 6.6s at
   * shipping pace — 7.2x slower, when the flag exists to make it faster. `dt * 14` is
   * 4.6s, which is the physics settling and not the pauses.
   */
  private aiPace = 1;

  constructor() {
    super('arena');
  }

  /** Scene data comes from the menu, and survives a rematch. */
  init(data?: Partial<MatchSetup>): void {
    const fallback = currentSetup();
    this.setup = {
      mode: data?.mode ?? fallback.mode,
      difficulty: data?.difficulty ?? fallback.difficulty,
    };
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
    this.teamNameLabels = [];
    this.overlay = null;

    const params = new URLSearchParams(location.search);
    const seed = params.get('seed') ?? 'michy';
    this.rng = createRng(seed);
    const pace = Number(params.get('aiPace'));
    this.aiPace = Number.isFinite(pace) && pace > 0 ? pace : 1;

    // Phaser's vendored Matter namespace — the exact copy the Stage 0 gate measured.
    const matter = (Phaser.Physics.Matter as unknown as { Matter: MatterNamespace }).Matter;
    this.sim = new Simulation({ matter, rng: this.rng.fork('sim') });

    // The computer crew, if there is one. It gets its own PRNG stream so its dice never
    // shift the simulation's, and a match is reproducible from the seed either way.
    this.ai =
      this.setup.mode === 'cpu'
        ? new AiDriver(
            new AiBrain(this.setup.difficulty, this.rng.fork(`ai-${this.setup.difficulty}`)),
            this.sim,
            CPU_TEAM
          )
        : null;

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

  /**
   * Builds the interface.
   *
   * LAYOUT, and why it is this shape. The old HUD was two full-width strips: team health
   * across the top, everything else across the bottom. The top strip was the least
   * important information in the most valuable space, and the bottom strip was carrying
   * five weapons plus Menu plus End turn, which is what made everything in it small.
   *
   * Now: minimap top-left (the arena is 1440px against a 960px viewport, so it earns its
   * place — and it is what the original had), turn banner top-centre, session controls
   * top-right, team health as large bottom-corner bars with the crew's portrait as the
   * endcap, and the bottom bar carrying nothing but the five weapons.
   *
   * EVERYTHING here is added to `uiRoot`. That is not optional: `uiRoot` is the only thing
   * `cameras.main.ignore()` was called on, and the ignore applies to the container, so a
   * game object added anywhere else renders through BOTH cameras — once correctly and once
   * scaled by the arena camera's zoom.
   */
  private buildHud(): void {
    this.hudGfx = this.add.graphics();
    this.minimapGfx = this.add.graphics();
    this.uiRoot.add([this.hudGfx, this.minimapGfx]);

    this.minimapRect = new Phaser.Geom.Rectangle(
      HUD.minimap.x,
      HUD.minimap.y,
      HUD.minimap.width,
      Math.min(
        HUD.minimap.height,
        (HUD.minimap.width * this.sim.bounds.height) / this.sim.bounds.width
      )
    );

    this.bannerText = this.add
      .text(VIEW.width / 2, HUD.iconButton.y, '', textStyle(17))
      .setOrigin(0.5);
    this.uiRoot.add(this.bannerText);

    this.buildTopRightControls();
    this.buildTeamBars();
    this.buildWeaponBar();
    this.buildActiveMarker();

    this.hudText = this.add
      .text(
        VIEW.width / 2,
        VIEW.height - HUD.statusFromBottom,
        '',
        textStyle(13, PALETTE.ink, { align: 'center' })
      )
      .setOrigin(0.5, 0);
    this.hintText = this.add
      .text(
        VIEW.width / 2,
        VIEW.height - HUD.hintFromBottom,
        '',
        textStyle(11, PALETTE.inkFaint, { align: 'center' })
      )
      .setOrigin(0.5, 0);
    this.uiRoot.add([this.hudText, this.hintText]);
  }

  /** End turn, sound and menu, clustered where they cannot be hit by accident mid-aim. */
  private buildTopRightControls(): void {
    const { radius, gap, marginRight, y } = HUD.iconButton;

    const menuX = VIEW.width - marginRight - radius;
    const soundX = menuX - radius * 2 - gap;
    const endTurnX = soundX - radius - gap - HUD.endTurn.width / 2;

    this.endTurnButton = makeButton(
      this,
      endTurnX,
      y,
      'End turn',
      () => {
        sfx.play('click');
        this.sim.endTurnEarly();
      },
      {
        width: HUD.endTurn.width,
        height: HUD.endTurn.height,
        fontSize: 14,
        badge: '\u21b5',
      }
    );

    this.soundButton = makeIconButton(
      this,
      soundX,
      y,
      sfx.muted ? TEX.uiSoundOff : TEX.uiSoundOn,
      () => {
        const muted = sfx.toggleMute();
        this.soundButton.setTexture(muted ? TEX.uiSoundOff : TEX.uiSoundOn);
        if (!muted) sfx.play('click');
      },
      { tooltip: 'sound [m]' }
    );

    const menu = makeIconButton(
      this,
      menuX,
      y,
      TEX.uiMenu,
      () => {
        sfx.play('click');
        this.scene.start('menu');
      },
      { tooltip: 'menu [esc]' }
    );

    this.uiRoot.add([
      this.endTurnButton.container,
      this.soundButton.container,
      menu.container,
    ]);
  }

  /**
   * Team health: a big bar in each bottom corner with the crew's pirate as a circular
   * endcap. The portrait is what makes it read at a glance as "this bar is YOU" in a
   * hot-seat game where the only other cue is a colour.
   */
  private buildTeamBars(): void {
    const bar = HUD.teamBar;
    const y = VIEW.height - bar.centreFromBottom;

    this.teamNameLabels = TEAMS.map((team) => {
      const left = team.id === 0;
      const portraitX = left
        ? bar.marginX + bar.portraitRadius
        : VIEW.width - bar.marginX - bar.portraitRadius;
      const barX = left
        ? portraitX + bar.portraitRadius + bar.gap
        : portraitX - bar.portraitRadius - bar.gap - bar.width;

      this.uiRoot.add(
        makePortrait(this, portraitX, y, TEX.pirate(team.id), bar.portraitRadius, team.color)
      );

      const label = this.add
        .text(left ? barX : barX + bar.width, y - bar.height / 2 - 15, team.name, {
          ...textStyle(13),
          color: hex(team.color),
        })
        .setOrigin(left ? 0 : 1, 0);
      this.uiRoot.add(label);
      return label;
    });
  }

  /**
   * The weapon bar. Mouse-driven, with the keyboard shortcut printed on each button, and
   * live ammunition — the whole point being that the player never has to remember what is
   * left or which key does what.
   *
   * It now has the whole middle of the bottom bar to itself, because Menu and End turn
   * moved to the top-right, so the buttons are bigger and further apart than they were.
   */
  private buildWeaponBar(): void {
    const spec = HUD.weaponBar;
    const y = VIEW.height - spec.centreFromBottom;
    const count = WEAPON_ORDER.length;
    const totalW = count * spec.buttonWidth + (count - 1) * spec.gap;
    const startX = (VIEW.width - totalW + spec.buttonWidth) / 2;

    WEAPON_ORDER.forEach((id, i) => {
      const weapon = WEAPONS[id];
      const button = makeButton(
        this,
        startX + i * (spec.buttonWidth + spec.gap),
        y,
        weapon.name,
        () => this.selectWeapon(id),
        {
          width: spec.buttonWidth,
          height: spec.buttonHeight,
          fontSize: 11,
          accent: weapon.tint,
          subtitle: '',
          badge: weapon.hotkey,
          labelOffsetY: 6,
        }
      );
      // Into `content`, not `container`, so the icon rides the hover and press motion.
      button.content.add(
        this.add
          .image(0, -spec.buttonHeight / 2 + spec.iconSize / 2 + 4, TEX.icon(id))
          .setDisplaySize(spec.iconSize, spec.iconSize)
      );
      this.uiRoot.add(button.container);
      this.weaponButtons.set(id, button);
    });
  }

  /**
   * "P1" / "P2" on a plaque with an arrow, floating above the active pirate.
   *
   * This replaces a pulsing ring drawn around him. The ring said "something is happening
   * here"; in a hot-seat game what the player actually needs to know is *whose* pirate it
   * is, and a ring cannot say that. Drawn in world space so it tracks him exactly.
   */
  private buildActiveMarker(): void {
    const m = HUD.activeMarker;
    this.activeMarker = this.add.container(0, 0);
    this.activeMarkerGfx = this.add.graphics();
    this.activeMarkerText = this.add.text(0, 0, '', textStyle(13)).setOrigin(0.5);
    this.activeMarker.add([this.activeMarkerGfx, this.activeMarkerText]);
    this.activeMarker.setVisible(false);
    // Above the pirates, below the aim line, and inside the world so the camera moves it.
    this.hpLayer.add(this.activeMarker);
    this.activeMarker.setSize(m.width, m.height);
  }

  private updateActiveMarker(): void {
    const unit = this.sim.activeUnit;
    if (!unit || this.sim.turn.phase === 'gameOver') {
      this.activeMarker.setVisible(false);
      return;
    }
    const m = HUD.activeMarker;
    const team = TEAMS[unit.team]!;
    const bob = Math.sin((this.time.now / m.bobPeriodMs) * Math.PI * 2) * m.bobPx;

    this.activeMarker.setVisible(true);
    this.activeMarker.setPosition(unit.body.position.x, unit.body.position.y - m.riseAbovePx + bob);
    this.activeMarkerText.setText(
      this.setup.mode === 'cpu'
        ? unit.team === CPU_TEAM
          ? 'CPU'
          : 'YOU'
        : `P${unit.team + 1}`
    );
    this.activeMarkerText.setColor(PALETTE.ink);

    const g = this.activeMarkerGfx;
    g.clear();
    g.fillStyle(0x000000, 0.5);
    g.fillRoundedRect(-m.width / 2, -m.height / 2 + 2, m.width, m.height, 4);
    g.fillStyle(team.color, 1);
    g.fillRoundedRect(-m.width / 2, -m.height / 2, m.width, m.height, 4);
    g.lineStyle(1.5, 0xffffff, 0.65);
    g.strokeRoundedRect(-m.width / 2, -m.height / 2, m.width, m.height, 4);
    // The arrow, pointing down at him.
    g.fillStyle(team.color, 1);
    g.fillTriangle(
      -m.arrowWidth / 2,
      m.height / 2,
      m.arrowWidth / 2,
      m.height / 2,
      0,
      m.height / 2 + m.arrowHeight
    );
  }

  private selectWeapon(id: WeaponId): void {
    if (this.cpuTurn()) return;
    if (!this.sim.canUseWeapon(id)) return;
    sfx.play('click');
    this.weapon = id;
    this.armed = true;
    this.drag = null;
  }

  // ------------------------------------------------------------------ input

  /** True when the pointer is over a HUD element rather than the play field. */
  private overHud(p: Phaser.Input.Pointer): boolean {
    if (p.y < HUD.topBarHeight) return true;
    if (p.y > VIEW.height - HUD.bottomBarHeight) return true;
    // The minimap hangs below the top strip, so it needs testing on its own.
    return this.minimapRect.contains(p.x, p.y);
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
      if (this.overlay || this.overHud(p) || this.cpuTurn()) {
        // Belt and braces. A press on the HUD can only happen with no button held, so any
        // drag still marked active here was stranded by a release the HUD swallowed.
        this.drag = null;
        return;
      }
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
      // A drag that started legally and finished after the computer took over must not
      // fire. It cannot normally happen — handover needs a settled world — but the rule is
      // "the player never acts on the computer's turn", not "usually does not".
      if (this.cpuTurn()) return;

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
      if (this.cpuTurn()) return;
      if (this.sim.turn.canMove()) {
        this.armed = false;
        sfx.play('click');
      }
    });
    this.input.keyboard?.on('keydown-TAB', (e: KeyboardEvent) => {
      e.preventDefault();
      if (this.cpuTurn()) return;
      this.cycleUnit();
    });
    this.input.keyboard?.on('keydown-ENTER', () => {
      if (this.cpuTurn()) return;
      this.sim.endTurnEarly();
    });
    this.input.keyboard?.on('keydown-ESC', () => {
      if (this.drag || this.armed) {
        this.drag = null;
        this.armed = false;
        return;
      }
      this.scene.start('menu');
    });
    this.input.keyboard?.on('keydown-R', () => {
      if (this.sim.turn.phase === 'gameOver') this.scene.restart(this.setup);
    });
    this.input.keyboard?.on('keydown-M', () => {
      const muted = sfx.toggleMute();
      // The corner button is the visible state of the mute flag; the hotkey must not be
      // able to desynchronise it.
      this.soundButton.setTexture(muted ? TEX.uiSoundOff : TEX.uiSoundOn);
    });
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

  /** True while the computer holds the turn. The player must not be able to act at all. */
  private cpuTurn(): boolean {
    return this.ai !== null && this.sim.turn.team === CPU_TEAM && this.sim.turn.phase !== 'gameOver';
  }

  /** What the pointer is currently for. */
  private inputMode(): InputMode {
    // The single structural lock. Every pointer path and every hotkey that can change the
    // game state goes through here or through `cpuTurn()` directly, so "the player must
    // never act during the computer's turn" is one condition rather than a convention
    // repeated in eight handlers.
    if (this.cpuTurn()) return 'none';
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
    if (this.cpuTurn()) return null;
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

    // The computer crew. Driven with real wall-clock time so it visibly thinks and aims,
    // and so its search runs in slices across the frames of that pause rather than in one
    // frame-stalling lump. `aiPace` MULTIPLIES that elapsed time: the driver counts its
    // pauses down, so more elapsed time per frame is a shorter pause.
    this.ai?.tick(Math.min(deltaMs, 200) * this.aiPace);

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
    bar.fillStyle(frac < HUD.teamBar.dangerFraction ? 0xff4d4d : team.color, 1);
    bar.fillRect(x, y, w * frac, 5);
    bar.lineStyle(1, 0x000000, 0.4);
    bar.strokeRect(x, y, w, 5);
    // Whose turn it is used to be a pulsing ring here. It is now the P1/P2 plaque, which
    // says the one thing the ring could not: which player.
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

    const anchor = { x: unit.body.position.x, y: unit.body.position.y };

    /**
     * What to draw an aim line for: the player's live drag, or the shot the computer is
     * about to take.
     *
     * The AI's telegraph goes through the SAME rendering path on purpose. A separate
     * "computer aiming" visual would be a second thing to keep in step with the physics,
     * and the whole point is that the player sees exactly the arc the shot will follow —
     * the same `previewSling` output the AI scored it with.
     */
    const telegraph = this.ai?.telegraph ?? null;
    const aim: { mode: AimMode; vector: Vec2; weaponId: WeaponId; byComputer: boolean } | null =
      telegraph
        ? {
            mode: telegraph.mode,
            vector: telegraph.drag,
            weaponId: telegraph.mode === 'throw' ? telegraph.weapon : 'cherryBomb',
            byComputer: true,
          }
        : this.drag?.active
          ? {
              mode: this.drag.mode,
              vector: {
                x: this.drag.pointer.x - anchor.x,
                y: this.drag.pointer.y - anchor.y,
              },
              weaponId:
                this.drag.mode === 'throw' && WEAPONS[this.weapon].kind === 'thrown'
                  ? this.weapon
                  : 'cherryBomb',
              byComputer: false,
            }
          : null;
    if (!aim) return;

    const throwing = aim.mode === 'throw';
    const weaponId = aim.weaponId;
    const vector = aim.vector;
    const preview = this.sim.previewSling(aim.mode, vector, weaponId);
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

    // Rubber band: from the pointer to the unit, coloured by power. The computer's band is
    // painted in its crew colour instead, so a shot coming at you never looks like one of
    // your own.
    const bandColor = Phaser.Display.Color.Interpolate.ColorWithColor(
      Phaser.Display.Color.IntegerToColor(AIM.bandColorLow),
      Phaser.Display.Color.IntegerToColor(AIM.bandColorHigh),
      100,
      Math.round(solution.rawPower * 100)
    );
    const bandHex = aim.byComputer
      ? TEAMS[CPU_TEAM]!.color
      : Phaser.Display.Color.GetColor(bandColor.r, bandColor.g, bandColor.b);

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
    // Max-drag ring: shows exactly where power saturates. It is an affordance for a hand
    // on a mouse, so the computer does not get one.
    if (!aim.byComputer) {
      g.lineStyle(1, 0xffffff, 0.22);
      g.strokeCircle(anchor.x, anchor.y, SLING.maxDragPx);
    }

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
    const aiming = this.drag?.active || this.ai?.telegraph;
    const wantZoom = wave
      ? CAMERA.waveZoom
      : aiming || this.inputMode() === 'global'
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
    const w = 460;
    const h = 268;
    const x = (VIEW.width - w) / 2;
    const y = (VIEW.height - h) / 2;
    const winnerTeam = draw ? null : TEAMS[winner ?? 0]!;

    const container = this.add.container(0, 0);
    const g = this.add.graphics();
    g.fillStyle(0x000000, 0.62);
    g.fillRect(0, 0, VIEW.width, VIEW.height);
    panel(g, x, y, w, h, { accent: winnerTeam ? winnerTeam.color : PALETTE.gold });
    container.add(g);

    if (winnerTeam) {
      container.add(
        makePortrait(this, VIEW.width / 2, y + 56, TEX.pirate(winnerTeam.id), 30, winnerTeam.color)
      );
    }

    const vsCpu = this.setup.mode === 'cpu';
    const playerWon = vsCpu && !draw && winner !== CPU_TEAM;
    const headline = draw
      ? 'Both crews lost!'
      : vsCpu
        ? playerWon
          ? 'You win!'
          : 'The computer wins!'
        : `${winnerTeam!.name} wins!`;
    const subtitle = draw
      ? 'Mutual destruction. Nobody sails home.'
      : vsCpu
        ? playerWon
          ? `You beat the computer on ${AI.levels[this.setup.difficulty].label}.`
          : `The computer took it on ${AI.levels[this.setup.difficulty].label}. Again?`
        : 'The sea is theirs.';

    container.add(
      this.add
        .text(VIEW.width / 2, y + 108, headline, {
          ...textStyle(30),
          color: draw ? PALETTE.inkDim : hex(winnerTeam!.color),
        })
        .setOrigin(0.5)
    );
    container.add(
      this.add
        .text(VIEW.width / 2, y + 142, subtitle, textStyle(14, PALETTE.inkDim))
        .setOrigin(0.5)
    );

    const rematch = makeButton(
      this,
      VIEW.width / 2 - 96,
      y + 206,
      'Rematch',
      () => {
        sfx.play('click');
        // Same opponent, same difficulty. A rematch that silently dropped back to hot seat
        // would be the last thing anybody expects from a button called "Rematch".
        this.scene.restart(this.setup);
      },
      { width: 176, height: 48, badge: 'R' }
    );
    const menu = makeButton(
      this,
      VIEW.width / 2 + 96,
      y + 206,
      'Main menu',
      () => {
        sfx.play('click');
        this.scene.start('menu');
      },
      { width: 176, height: 48, badge: 'esc' }
    );
    container.add([rematch.container, menu.container]);

    this.uiRoot.add(container);
    this.overlay = container;
  }

  // ------------------------------------------------------------------ hud paint

  private updateHud(): void {
    const g = this.hudGfx;
    g.clear();

    // A soft scrim rather than a hard strip: the arena is the thing worth looking at, and
    // the top elements only need enough contrast behind them to stay legible.
    for (let i = 0; i < 8; i++) {
      g.fillStyle(0x0b0906, 0.09);
      g.fillRect(0, 0, VIEW.width, HUD.topBarHeight - i * 5);
    }

    // Bottom bar.
    const barTop = VIEW.height - HUD.bottomBarHeight;
    g.fillStyle(0x140f0a, 0.82);
    g.fillRect(0, barTop, VIEW.width, HUD.bottomBarHeight);
    g.lineStyle(2, PALETTE.plank, 0.9);
    g.lineBetween(0, barTop, VIEW.width, barTop);
    g.lineStyle(1, PALETTE.gold, 0.22);
    g.lineBetween(0, barTop + 3, VIEW.width, barTop + 3);

    this.drawTeamBars(g);
    this.drawMinimap();

    const t = this.sim.turn;
    const team = TEAMS[t.team]!;
    const cpu = this.cpuTurn();
    const phaseLabel = (() => {
      // While the computer holds the turn, the phase label reports what IT is doing.
      // "MOVE or FIRE" is an instruction, and instructing the player during a turn they
      // cannot act in is the single most confusing thing this HUD could say.
      if (cpu && this.ai) {
        switch (this.ai.phase) {
          case 'thinking':
            return 'thinking\u2026';
          case 'aiming':
            return 'taking aim\u2026';
          default:
            break;
        }
      }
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

    this.bannerText.setText(
      `Turn ${t.turnNumber}  \u00b7  ${this.crewLabel(t.team)}  \u00b7  ${phaseLabel}`
    );
    this.bannerText.setColor(hex(team.color));

    this.updateWeaponBar();
    this.updateActiveMarker();

    const mode = this.inputMode();
    const spec = WEAPONS[this.weapon];
    const moveState = t.canMove() ? 'ready' : 'used';
    if (t.phase === 'gameOver') {
      // "drag from your pirate to sling him" is not advice anybody needs now.
      this.hudText.setText('');
      this.hintText.setText('');
      return;
    }

    if (cpu) {
      this.hudText.setText(this.ai?.reason ? `the computer is ${this.ai.reason}` : 'the computer is taking its turn');
      this.hudText.setColor(hex(TEAMS[CPU_TEAM]!.color));
      this.hintText.setText('sit tight \u00b7  [m] mute  \u00b7  [esc] main menu');
      return;
    }

    const action =
      mode === 'place'
        ? `click a valid spot to drop a crate  (${t.actionsRemaining} left this turn)`
        : mode === 'global'
          ? 'click anywhere to unleash it — it will hit YOUR crew too'
          : this.armed && spec.kind === 'thrown'
            ? `drag from your pirate to throw the ${spec.name.toLowerCase()}`
            : 'drag from your pirate to sling him';
    this.hudText.setText(`${action}          move: ${moveState}`);
    this.hudText.setColor(mode === 'global' ? '#5ec8f0' : this.armed ? '#ff9c6b' : '#9ce8a8');

    this.hintText.setText(
      '[1-5] weapon  \u00b7  [space] sling instead  \u00b7  [tab] other pirate  \u00b7  ' +
        '[enter] end turn  \u00b7  [m] mute  \u00b7  right-click / [esc] cancels'
    );
  }

  /**
   * How a crew is named in the HUD.
   *
   * In hot seat both crews are players, so "P1"/"P2" is exactly right. Against the
   * computer it is not: the blue crew is not a second player, and labelling it "P2 Blue
   * Crew" is what made it unclear whose turn it was.
   */
  private crewLabel(team: number): string {
    const name = TEAMS[team]!.name;
    if (this.setup.mode !== 'cpu') return `P${team + 1} ${name}`;
    return team === CPU_TEAM
      ? `Computer \u00b7 ${name} (${AI.levels[this.setup.difficulty].label})`
      : `You \u00b7 ${name}`;
  }

  /**
   * Aggregate team health, bottom corners. The bar fills from the outside in on both
   * sides, so the two crews mirror each other and the portrait always anchors the full
   * end of the bar.
   */
  private drawTeamBars(g: Phaser.GameObjects.Graphics): void {
    const bar = HUD.teamBar;
    const y = VIEW.height - bar.centreFromBottom;
    const top = y - bar.height / 2;

    for (const team of TEAMS) {
      const left = team.id === 0;
      const portraitX = left
        ? bar.marginX + bar.portraitRadius
        : VIEW.width - bar.marginX - bar.portraitRadius;
      const x = left
        ? portraitX + bar.portraitRadius + bar.gap
        : portraitX - bar.portraitRadius - bar.gap - bar.width;

      const hp = this.sim.teamHp(team.id);
      const frac = hp.max === 0 ? 0 : hp.current / hp.max;
      const filled = bar.width * frac;
      const active = this.sim.turn.team === team.id;

      g.fillStyle(0x000000, 0.55);
      g.fillRoundedRect(x - 2, top - 2, bar.width + 4, bar.height + 4, 5);
      g.fillStyle(0x2c2118, 1);
      g.fillRoundedRect(x, top, bar.width, bar.height, 4);
      g.fillStyle(frac < bar.dangerFraction ? 0xff4d4d : team.color, 1);
      g.fillRoundedRect(left ? x : x + bar.width - filled, top, filled, bar.height, 4);
      // A highlight along the top of the fill, so it reads as a bar and not a block.
      g.fillStyle(0xffffff, 0.18);
      g.fillRoundedRect(left ? x : x + bar.width - filled, top + 2, filled, 4, 2);
      g.lineStyle(active ? 2 : 1, PALETTE.gold, active ? 0.9 : 0.3);
      g.strokeRoundedRect(x, top, bar.width, bar.height, 4);

      // One pip per pirate in the original roster, filled while he lives.
      const roster = this.sim.allEntities.filter((e) => e.kind === 'unit' && e.team === team.id);
      roster.forEach((u, i) => {
        const px = left
          ? x + 8 + i * bar.pipSpacing
          : x + bar.width - 8 - i * bar.pipSpacing;
        g.fillStyle(u.dead ? 0x000000 : 0xf6e7c8, u.dead ? 0.55 : 0.95);
        g.fillCircle(px, y, bar.pipRadius);
      });

      const alive = this.sim.units(team.id).length;
      const who =
        this.setup.mode === 'cpu' && team.id === CPU_TEAM ? 'Computer' : team.name;
      this.teamNameLabels[team.id]!.setText(`${who}  \u00b7  ${alive} left`);
      this.teamNameLabels[team.id]!.setAlpha(active ? 1 : 0.55);
    }
  }

  /**
   * The minimap, top-left.
   *
   * It earns its place: the arena is 1440px wide against a 960px viewport that also zooms,
   * so at any moment a third of the map is off screen — including, often, the crew you are
   * about to be attacked by. It is also what the original had, down to the colour code:
   * red for P1, blue for P2, yellow for the loose props (DESIGN.md section 9).
   */
  private drawMinimap(): void {
    const g = this.minimapGfx;
    const m = HUD.minimap;
    const r = this.minimapRect;
    const scale = r.width / this.sim.bounds.width;

    g.clear();
    g.fillStyle(0x000000, 0.5);
    g.fillRoundedRect(r.x - 3, r.y - 3 + 2, r.width + 6, r.height + 6, 6);
    g.fillStyle(0x1d3f63, m.frameAlpha);
    g.fillRoundedRect(r.x, r.y, r.width, r.height, 4);

    // Water.
    const waterY = r.y + this.sim.bounds.waterLine * scale;
    g.fillStyle(0x14486e, 0.95);
    g.fillRect(r.x, waterY, r.width, r.y + r.height - waterY);

    // Terrain.
    g.fillStyle(0x6d777e, 1);
    for (const slab of this.sim.arena.terrain) {
      g.fillRect(
        r.x + slab.x * scale,
        r.y + slab.y * scale,
        Math.max(1, slab.width * scale),
        Math.max(1, slab.height * scale)
      );
    }

    // Loose props: barrels and crates.
    for (const e of this.sim.liveEntities) {
      if (e.kind !== 'barrel' && e.kind !== 'crate') continue;
      g.fillStyle(m.propColor, 0.9);
      g.fillCircle(r.x + e.body.position.x * scale, r.y + e.body.position.y * scale, m.propDotRadius);
    }

    // Crews.
    for (const e of this.sim.liveEntities) {
      if (e.kind !== 'unit') continue;
      const px = r.x + e.body.position.x * scale;
      const py = r.y + e.body.position.y * scale;
      const isActive = e.id === this.sim.turn.activeUnitId;
      if (isActive) {
        g.lineStyle(1.5, 0xffffff, 0.95);
        g.strokeCircle(px, py, m.unitDotRadius + 2.5);
      }
      g.fillStyle(TEAMS[e.team]!.color, 1);
      g.fillCircle(px, py, m.unitDotRadius);
    }

    // What the main camera can currently see.
    const cam = this.cameras.main;
    g.lineStyle(1, 0xf6e7c8, 0.65);
    g.strokeRect(
      r.x + cam.worldView.x * scale,
      r.y + cam.worldView.y * scale,
      cam.worldView.width * scale,
      cam.worldView.height * scale
    );

    g.lineStyle(2, PALETTE.gold, 0.75);
    g.strokeRoundedRect(r.x, r.y, r.width, r.height, 4);
  }

  private updateWeaponBar(): void {
    const cpu = this.cpuTurn();
    for (const id of WEAPON_ORDER) {
      const button = this.weaponButtons.get(id);
      if (!button) continue;
      const ammo = this.sim.ammoFor(this.sim.turn.team, id);
      button.setEnabled(!cpu && this.sim.canUseWeapon(id));
      button.setSelected(!cpu && this.armed && this.weapon === id);
      button.setSubtitle(ammo === Infinity ? '\u221e' : `${ammo} left`);
    }
    this.endTurnButton.setEnabled(!cpu && this.sim.turn.canEndTurn());
  }
}
