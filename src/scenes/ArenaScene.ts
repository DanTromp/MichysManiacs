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
 *   place  — tap a validated spot (crates), with an X cursor when it is not valid
 *   global — one tap anywhere to commit (tidal wave)
 *
 * INPUT DOES NOT LIVE HERE ANY MORE. Every mouse event, touch event, hotkey and HUD
 * button in this file resolves to one of the eight intents in `src/input/intents.ts`, and
 * that module is the only thing that talks to the simulation about player actions. The
 * point is that a finger and a mouse cannot drift apart: there is one implementation of
 * "what does releasing a drag mean", not two.
 *
 * What this file still owns, deliberately: pointer *plumbing* (screen -> world, which
 * region is interface, which native events mean "that gesture is over"), the camera, and
 * every pixel drawn.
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
  ONBOARDING,
  SLING,
  TEAMS,
  TREASURE,
  TURN_RULE,
  UNIT,
  VIEW,
  WEAPONS,
  WEAPON_ORDER,
  weaponOf,
  type WeaponId,
} from '../config/tuning';
import { Simulation, type Entity, type SimEvent } from '../game/simulation';
import { TREASURE_SPRITE } from '../game/treasure';
import { AiBrain, AiDriver } from '../game/ai';
import { type Rng } from '../core/rng';
import { firstBlockingBox, surfaceBelow, type Rect } from '../core/ballistics';
import type { MatterNamespace, Vec2 } from '../core/matter';
import { ensurePlaceholderArt, preloadArt, spriteSize, TEX } from '../render/art';
import { sfx, type SfxName } from '../audio/sfx';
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
import { makeActionRail, type ActionRail, type StepState } from '../ui/actionRail';
import { computeHudLayout, pointOverHud, type HudLayout } from '../ui/hudLayout';
import { fitMetrics, insetsEqual, insetsToLogical, readCssInsets, type Insets } from '../ui/safeArea';
import { settings } from '../config/settings';
import { pointerGate } from '../input/pointerGate';
import { Onboarding, type CoachSnapshot } from '../ui/onboarding';
import { PlayerIntents, type AimMode, type PointerAt } from '../input/intents';
import { currentSetup, rememberCompletedSetup, type MatchSetup } from './MenuScene';
import {
  createMatchStreams,
  setupForNextArena,
  setupForRematch,
  startingTeam,
} from '../game/matchSetup';
import { ARENAS, resolveArena } from '../game/arenas';
import { MatchSummaryTracker } from '../game/summary';
import { makePauseOverlay, type PauseOverlayMode } from '../ui/pauseOverlay';
import { addSummaryOverlay } from '../ui/summaryOverlay';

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

  /**
   * The chest and its landing marker.
   *
   * Treasure has no simulation entity (ADR 0010), so it is not part of `syncViews`'s
   * entity loop and gets its own pair of objects driven from `sim.activeTreasure`. Both
   * are pure presentation: the scene reads the chest's position and readiness, and never
   * decides either.
   */
  private treasureView: Phaser.GameObjects.Image | null = null;
  private treasureMarker: Phaser.GameObjects.Graphics | null = null;
  private treasurePhase = 0;

  /**
   * Every player action, behind one surface. See `src/input/intents.ts`.
   *
   * Non-null from `create()` onwards. `weapon`, `armed` and `drag` below are accessors
   * onto it, kept because `tools/verify-release.mjs` reads and writes them by name and a
   * guard that has to be rewritten alongside the code it guards has stopped being a guard.
   */
  private intents!: PlayerIntents;

  /** The last pointer position seen, in world space. Drives the placement ghost. */
  private pointerWorld: Vec2 = { x: 0, y: 0 };

  /** @deprecated for external inspection only — the intent layer owns this. */
  get drag(): { active: boolean; mode: AimMode; pointer: Vec2 } | null {
    const aim = this.intents?.aim;
    return aim && aim.kind === 'sling'
      ? { active: true, mode: aim.mode, pointer: aim.pointer }
      : null;
  }
  /** The weapon the player has selected. Movement is always available alongside it. */
  get weapon(): WeaponId {
    return this.intents.weapon;
  }
  set weapon(id: WeaponId) {
    this.intents.weapon = id;
  }
  /** True once the player has explicitly armed the weapon; a bare drag still moves. */
  get armed(): boolean {
    return this.intents.armed;
  }
  set armed(v: boolean) {
    this.intents.armed = v;
  }

  private hudText!: Phaser.GameObjects.Text;
  private hintText!: Phaser.GameObjects.Text;
  private bannerText!: Phaser.GameObjects.Text;
  private teamNameLabels: Phaser.GameObjects.Text[] = [];
  /** Portrait + name for each crew, repositioned rather than rebuilt on a relayout. */
  private teamBarBlocks: {
    block: Phaser.GameObjects.Container;
    portrait: Phaser.GameObjects.Container;
    label: Phaser.GameObjects.Text;
  }[] = [];
  private weaponButtons = new Map<WeaponId, Button>();
  private endTurnButton!: Button;
  /** The on-screen equivalent of Escape and of the Space "sling instead" hotkey. */
  private cancelButton!: Button;
  private soundButton!: IconButton;
  private menuButton!: IconButton;
  /** `1 MOVE (optional) -> 2 ATTACK`, each step available / active / spent. */
  private actionRail!: ActionRail;
  /** Points at the pirate and mimes the sling for a first-time player. */
  onboarding!: Onboarding;
  /** Ring drawn on a weapon button while the coach is pointing at it. */
  private coachHighlightGfx!: Phaser.GameObjects.Graphics;
  /** The minimap and the team bars, repainted every frame. */
  private minimapGfx!: Phaser.GameObjects.Graphics;
  /** The "P1"/"P2" plaque above the active pirate. Lives in WORLD space. */
  private activeMarker!: Phaser.GameObjects.Container;
  private activeMarkerText!: Phaser.GameObjects.Text;
  private activeMarkerGfx!: Phaser.GameObjects.Graphics;
  /** Screen rect of the minimap panel, so pointer handling can treat it as interface. */
  private minimapRect!: Phaser.Geom.Rectangle;
  /** Derived from the arena's aspect ratio; the layout needs it before it can compose. */
  private minimapHeight: number = HUD.minimap.height;
  /** Safe-area insets in LOGICAL px. Zeros on anything without a notch. */
  private safeInsets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

  private overlay: Phaser.GameObjects.Container | null = null;
  private overlayKind: PauseOverlayMode | 'gameOver' | null = null;
  private summary = new MatchSummaryTracker();
  private handoverFraming = false;
  private handoverElapsedMs = 0;
  private handoverText!: Phaser.GameObjects.Text;
  readonly diagnostics: {
    seed: string | number;
    explicitSeed: boolean;
    arenaId: string;
    arenaName: string;
    arenaSelection: string;
    turnDeadTimeMs: number[];
    /** Fork states of the live streams, so a browser check can compare them across loads. */
    streams: { sim: number; ai: number };
    /** Safe-area insets in logical px, and the FIT scale they were converted through. */
    safeInsets: Insets;
    fitScale: number;
    /** True while the pause screen is up because the app was backgrounded. */
    autoPaused: boolean;
    /** Which storage the settings landed in: `memory` under `file://`, `web` otherwise. */
    settingsStorage: string;
  } = {
    seed: 0,
    explicitSeed: false,
    arenaId: 'two-sisters',
    arenaName: 'Two Sisters',
    arenaSelection: 'default',
    turnDeadTimeMs: [],
    streams: { sim: 0, ai: 0 },
    safeInsets: { top: 0, right: 0, bottom: 0, left: 0 },
    fitScale: 1,
    autoPaused: false,
    settingsStorage: 'unknown',
  };

  /**
   * Native lifecycle listeners, kept so `shutdown` can remove them.
   *
   * They are not optional garnish. `pointercancel`, `pointerupoutside`, window `blur` and
   * `visibilitychange` were all unregistered (DF-02), and each of them ends a drag in the
   * browser's eyes while leaving it live in ours. The touch case was the worst of the
   * three: Phaser routes `touchcancel` through `processUpEvents`, so it arrives as an
   * ordinary scene-level `pointerup` with `pointer.wasCanceled` set — which the old
   * handler treated as a deliberate release and *fired the weapon*.
   */
  private onWindowBlur: (() => void) | null = null;
  private onVisibilityChange: (() => void) | null = null;
  private onPageHide: (() => void) | null = null;
  /** Unsubscribes the scale-manager resize hook that re-reads the safe-area insets. */
  private detachSafeArea: (() => void) | null = null;
  /**
   * True while the pause screen is up because the app went to the background rather than
   * because the player asked for it. Reported in diagnostics so a browser check can tell
   * an auto-pause from a deliberate one; the two are otherwise identical by design.
   */
  private autoPausedByBackground = false;
  /** The interface geometry, rebuilt whenever the safe-area insets change. */
  private hudLayout: HudLayout = computeHudLayout();

  private waterPhase = 0;
  private cameraTargetX = 0;
  private cameraTargetY = 0;
  /** Tracks turn changes so per-turn UI state can be cleared exactly once. */
  private lastTurnNumber = 0;

  /** Hot seat, or one human against the computer. Chosen in the menu. */
  private setup: MatchSetup = {
    mode: 'hotseat',
    difficulty: 'normal',
    seed: 0,
    explicitSeed: false,
    hotseatStartingTeam: 0,
    arenaId: 'two-sisters',
    arenaSelection: 'default',
    arenaRotation: 0,
  };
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
      seed: data?.seed ?? fallback.seed,
      explicitSeed: data?.explicitSeed ?? fallback.explicitSeed,
      hotseatStartingTeam: data?.hotseatStartingTeam ?? fallback.hotseatStartingTeam,
      arenaId: data?.arenaId ?? fallback.arenaId,
      arenaSelection: data?.arenaSelection ?? fallback.arenaSelection,
      arenaRotation: data?.arenaRotation ?? fallback.arenaRotation,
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
    this.accumulator = 0;
    this.waterPhase = 0;
    this.lastTurnNumber = 0;
    this.teamNameLabels = [];
    this.teamBarBlocks = [];
    this.overlay = null;
    this.overlayKind = null;
    this.autoPausedByBackground = false;
    this.safeInsets = { top: 0, right: 0, bottom: 0, left: 0 };
    // A gate still held by a pointer from the previous match would refuse every touch in
    // this one, and the game would look frozen while running perfectly.
    pointerGate.reset();
    this.diagnostics.settingsStorage = settings.storageKind;
    this.summary = new MatchSummaryTracker(this.setup.arenaId, ARENAS[this.setup.arenaId].name);
    this.handoverFraming = false;
    this.handoverElapsedMs = 0;
    this.diagnostics.seed = this.setup.seed;
    this.diagnostics.explicitSeed = this.setup.explicitSeed;
    this.diagnostics.arenaId = this.setup.arenaId;
    this.diagnostics.arenaName = ARENAS[this.setup.arenaId].name;
    this.diagnostics.arenaSelection = this.setup.arenaSelection;
    this.diagnostics.turnDeadTimeMs = [];

    const params = new URLSearchParams(location.search);
    // One seed, three streams, derived in a Phaser-free function so a headless test can
    // reach the wiring. `diagnostics.streams` records what the scene actually built, which
    // is what `verify:release` compares across reloads to prove `?seed=` arrives here.
    const streams = createMatchStreams(this.setup);
    this.rng = streams.root;
    this.diagnostics.streams = { sim: streams.sim.state, ai: streams.ai.state };
    const pace = Number(params.get('aiPace'));
    this.aiPace = Number.isFinite(pace) && pace > 0 ? pace : 1;

    // Phaser's vendored Matter namespace — the exact copy the Stage 0 gate measured.
    const matter = (Phaser.Physics.Matter as unknown as { Matter: MatterNamespace }).Matter;
    this.sim = new Simulation({
      matter,
      rng: streams.sim,
      startingTeam: startingTeam(this.setup),
      arena: resolveArena(this.setup.arenaId),
    });

    // Everything the player can ask for, behind one surface. Built here rather than in a
    // field initialiser because it holds a reference to `sim`, which a rematch replaces.
    this.intents = new PlayerIntents(this.sim, {
      isLocked: () => this.cpuTurn() || this.handoverFraming,
      isBlocked: () => this.overlay !== null,
      sound: (name: SfxName) => sfx.play(name),
      // Session 1 adds the intent; Session 3 owns the pause overlay and the confirmation
      // that stops a stray tap abandoning a live match (DF-03). Until then this is exactly
      // what Escape and the Menu icon have always done.
      pause: () => this.togglePause(),
    });

    // The computer crew, if there is one. It gets its own PRNG stream so its dice never
    // shift the simulation's. Note that the simulation draws from its stream nowhere today
    // (ADR 0008 / DF-17): the seed reproduces the AI and the presentation, and the core
    // rules are deterministic from the player's inputs alone.
    this.ai =
      this.setup.mode === 'cpu'
        ? new AiDriver(
            new AiBrain(this.setup.difficulty, streams.ai),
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
    this.handoverText = this.add
      .text(VIEW.width / 2, VIEW.height / 2 - 88, '', {
        ...textStyle(26),
        backgroundColor: '#150e09',
        padding: { x: 18, y: 10 },
      })
      .setOrigin(0.5)
      .setDepth(900)
      .setVisible(false);
    this.uiRoot.add(this.handoverText);
    this.bindInput();
    this.bindLifecycle();

    const unit = this.sim.activeUnit;
    if (unit) {
      this.cameraTargetX = unit.body.position.x;
      this.cameraTargetY = unit.body.position.y;
      this.cameras.main.centerOn(this.cameraTargetX, this.cameraTargetY);
    }
  }

  /**
   * Native events that mean "that gesture is over, and not because the player finished it"
   * — and, now, "the app is no longer on screen".
   *
   * Registered on `window` and `document` rather than through Phaser's `Core.Events`,
   * because the DF this closes is written in terms of these exact events and a guard that
   * removes "the blur listener" should have one unambiguous line to remove. All of them are
   * torn down on scene shutdown, which also covers `scene.restart()` for a rematch.
   *
   * THE THREE SIGNALS, and why they do different things:
   *
   *   `blur`             the window lost focus. Common, cheap, and often transient — a
   *                      devtools panel, an alt-tab, a notification. Drops the gesture and
   *                      nothing else. Auto-pausing here would fire constantly on desktop.
   *   `visibilitychange` the page is genuinely not on screen. This is the Page Visibility
   *                      API signal a native webview raises when the app is backgrounded,
   *                      so it is the one that AUTO-PAUSES, and on the way back it resumes
   *                      the audio context the platform suspended (DF-09).
   *   `pagehide`         the page is being torn down or frozen into the back/forward
   *                      cache. Mobile Safari can fire this WITHOUT a preceding `blur` or
   *                      `visibilitychange`, so without it a drag could survive into a
   *                      restored page still marked live.
   */
  private bindLifecycle(): void {
    this.onWindowBlur = () => {
      pointerGate.reset();
      this.intents.cancel('focusLost');
    };
    this.onVisibilityChange = () => {
      if (document.hidden) {
        this.handleBackgrounded();
      } else {
        this.handleForegrounded();
      }
    };
    this.onPageHide = () => {
      pointerGate.reset();
      this.intents.cancel('hidden');
    };
    window.addEventListener('blur', this.onWindowBlur);
    window.addEventListener('pagehide', this.onPageHide);
    document.addEventListener('visibilitychange', this.onVisibilityChange);

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      if (this.onWindowBlur) window.removeEventListener('blur', this.onWindowBlur);
      if (this.onPageHide) window.removeEventListener('pagehide', this.onPageHide);
      if (this.onVisibilityChange) {
        document.removeEventListener('visibilitychange', this.onVisibilityChange);
      }
      this.onWindowBlur = null;
      this.onVisibilityChange = null;
      this.onPageHide = null;
      if (this.detachSafeArea) this.detachSafeArea();
      this.detachSafeArea = null;
      // A gate left held by a pointer whose release was eaten during teardown would
      // refuse every touch in the rebuilt scene, and the game would look frozen while
      // running perfectly.
      pointerGate.reset();
    });
  }

  /**
   * The app went to the background.
   *
   * Two things happen, and they are deliberately separate. The drag is dropped, which
   * spends nothing — that has been true since Session 1. And the match is PAUSED, which is
   * new, and is what makes the behaviour deterministic rather than merely survivable.
   *
   * Why pause rather than rely on the frame loop stopping. In a browser tab,
   * `requestAnimationFrame` is throttled or stopped when the page is hidden, so the game
   * did stop — by accident, at whatever moment the browser chose, with no state saying so.
   * A native webview is not obliged to do that at all, and the ones that keep animating a
   * backgrounded view would have let the computer take its whole turn in a match nobody was
   * looking at. Pausing states the intention instead of inheriting it: `overlayKind` is
   * set, `update()` returns early, the simulation and the AI are frozen, and the player
   * comes back to a pause screen with a Resume button rather than to an aftermath.
   *
   * It does NOT auto-resume on return. Coming back to a running physics simulation you did
   * not restart is exactly how an unattended turn gets spent.
   */
  private handleBackgrounded(): void {
    pointerGate.reset();
    this.intents.cancel('hidden');
    this.autoPausedByBackground = false;
    // Nothing to pause if the match is over, or if a modal already owns the screen —
    // re-showing the pause panel over a confirmation would lose the confirmation.
    if (this.overlayKind !== null) return;
    if (this.sim.turn.phase === 'gameOver') return;
    this.autoPausedByBackground = true;
    this.showPause('pause');
  }

  /**
   * The app came back.
   *
   * The AudioContext is the only thing resumed automatically. The browser suspends it when
   * the page is hidden and never resumes it, and until now the sole `resume()` in the
   * codebase lived inside `Sfx.unlock()`, which only the MENU calls — so a player who
   * backgrounded a match came back to a permanently silent game, with no error, curable
   * only by quitting to the menu (DF-09). Resuming a context that already exists is not a
   * new AudioContext and does not need a fresh user gesture.
   *
   * The MATCH is not resumed: `handleBackgrounded` left a pause screen up, and dismissing
   * it is the player's decision.
   */
  private handleForegrounded(): void {
    // Fire-and-forget with an explicit catch: nothing here depends on the answer, and an
    // unhandled rejection in a `visibilitychange` handler would surface as a console error
    // that the browser suites correctly refuse to ignore.
    void sfx.resume().catch(() => undefined);
    this.refreshSafeArea();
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

    // The minimap's height comes from the arena's aspect ratio, so the layout has to be
    // told before anything is positioned against it.
    this.minimapHeight = Math.min(
      HUD.minimap.height,
      (HUD.minimap.width * this.sim.bounds.height) / this.sim.bounds.width
    );
    this.hudLayout = this.composeLayout();
    this.minimapRect = new Phaser.Geom.Rectangle(
      this.hudLayout.minimap.x,
      this.hudLayout.minimap.y,
      this.hudLayout.minimap.width,
      this.hudLayout.minimap.height
    );

    // The banner moves up to make room for the action rail beneath it. Both live inside
    // the top strip, so neither adds a region where a press does nothing.
    //
    // `bannerMaxWidth` is not decoration: the banner is a full sentence — turn number,
    // crew name and phase — and at a long crew name it used to run straight under the
    // End turn pill. It is the layout that knows how much room is left, so the layout is
    // what says so.
    this.bannerText = this.add
      .text(this.hudLayout.topCentreX, this.hudLayout.bannerY, '', {
        ...textStyle(15),
        align: 'center',
        wordWrap: { width: this.hudLayout.bannerMaxWidth },
      })
      .setOrigin(0.5);
    this.uiRoot.add(this.bannerText);

    this.buildTopRightControls();
    this.buildTeamBars();
    this.buildWeaponBar();
    this.buildActiveMarker();

    // The action rail: the primary readout of where the player is in the turn.
    this.actionRail = makeActionRail(this, this.hudLayout);
    this.uiRoot.add(this.actionRail.container);

    // The coach's own layers. The ring lives in world space so it tracks the pirate; the
    // arrow at the weapon bar lives in screen space so aim zoom cannot shrink it.
    this.coachHighlightGfx = this.add.graphics();
    this.uiRoot.add(this.coachHighlightGfx);
    const coachUi = this.add.container(0, 0);
    this.uiRoot.add(coachUi);
    this.onboarding = new Onboarding(this, this.fxLayer, coachUi);

    this.hudText = this.add
      .text(VIEW.width / 2, this.hudLayout.statusY, '', {
        ...textStyle(13, PALETTE.ink, { align: 'center' }),
      })
      .setOrigin(0.5, 0);
    /**
     * The keyboard hint line.
     *
     * It is 11 px, which is 7.3 CSS px on a 360-tall phone — unreadable, and it always was.
     * The response is NOT to make it bigger. Everything it lists is an accelerator for a
     * control that is on screen (the weapon bar, the Cancel pill, tapping a mate, the End
     * turn pill, the sound icon), so on a touch device it is a list of things a player
     * cannot do and does not need. It is hidden entirely on touch and kept for desktop,
     * where it is genuinely useful and legible.
     */
    this.hintText = this.add
      .text(VIEW.width / 2, this.hudLayout.hintY, '', {
        ...textStyle(11, PALETTE.inkFaint, { align: 'center' }),
      })
      .setOrigin(0.5, 0);
    this.uiRoot.add([this.hudText, this.hintText]);

    this.bindSafeArea();
  }

  /** The current interface geometry, for the arena's minimap shape and Cancel's state. */
  private composeLayout(): HudLayout {
    return computeHudLayout({
      insets: this.safeInsets,
      minimapHeight: this.minimapHeight,
    });
  }

  /**
   * Watch for the safe-area insets changing, and relay out when they do.
   *
   * They change on rotation, when a native wrapper's status bar appears or disappears, and
   * on iOS when the URL bar collapses. Phaser's scale manager raises `RESIZE` for all of
   * those, and it is also polled by `resizeInterval` (see `src/main.ts`) because mobile
   * Safari changes the visual viewport without firing a DOM `resize` event.
   *
   * `insetsEqual` is what keeps this cheap: on desktop the answer is zeros for ever and
   * nothing is rebuilt.
   */
  private bindSafeArea(): void {
    const onResize = (): void => this.refreshSafeArea();
    this.scale.on(Phaser.Scale.Events.RESIZE, onResize);
    this.detachSafeArea = () => this.scale.off(Phaser.Scale.Events.RESIZE, onResize);
    this.refreshSafeArea();
  }

  /**
   * Re-read the insets, convert them into the HUD's units, and move the interface if they
   * moved.
   *
   * The conversion is the part worth reading, and it lives in `src/ui/safeArea.ts`: an
   * `env()` inset is CSS pixels from the edge of the VIEWPORT, and the HUD is logical
   * pixels from the edge of a letterboxed 960x540 stage. On a 19.5:9 phone the FIT
   * letterbox is already 75 CSS px down each side and the notch inset is 47, so the correct
   * indent is zero — a game that skipped that subtraction would indent its own interface
   * to avoid a notch the canvas never reaches.
   */
  private refreshSafeArea(): void {
    if (typeof window === 'undefined') return;
    const metrics = fitMetrics(
      this.scale.parentSize.width || this.scale.displaySize.width,
      this.scale.parentSize.height || this.scale.displaySize.height,
      VIEW.width,
      VIEW.height
    );
    const next = insetsToLogical(readCssInsets(window), metrics);
    this.diagnostics.safeInsets = next;
    this.diagnostics.fitScale = metrics.scale;
    if (insetsEqual(next, this.safeInsets)) return;
    this.safeInsets = next;
    this.applyLayout();
  }

  /**
   * Move every positioned element onto the current layout.
   *
   * Nothing is destroyed and rebuilt. A relayout during a live drag must not take the
   * player's aim away, and re-creating the weapon bar mid-gesture would drop the pointer
   * handlers the gesture is riding on.
   */
  private applyLayout(): void {
    const layout = this.composeLayout();
    this.hudLayout = layout;
    this.minimapRect.setTo(
      layout.minimap.x,
      layout.minimap.y,
      layout.minimap.width,
      layout.minimap.height
    );
    this.bannerText.setPosition(layout.topCentreX, layout.bannerY);
    this.bannerText.setWordWrapWidth(layout.bannerMaxWidth);
    this.hudText.setPosition(VIEW.width / 2, layout.statusY);
    this.hintText.setPosition(VIEW.width / 2, layout.hintY);

    const place = (container: Phaser.GameObjects.Container, id: string): void => {
      const e = layout.byId(id);
      container.setPosition(e.cx, e.cy);
    };
    place(this.endTurnButton.container, 'endTurn');
    place(this.cancelButton.container, 'cancel');
    place(this.soundButton.container, 'sound');
    if (this.menuButton) place(this.menuButton.container, 'menu');
    for (const [id, button] of this.weaponButtons) place(button.container, `weapon:${id}`);
    this.actionRail.layout(layout);
    this.layoutTeamBars(layout);
  }

  /**
   * End turn, Cancel, sound and menu, clustered where they cannot be hit by accident
   * mid-aim.
   *
   * Cancel is new, and it is the point of the cluster now: Escape and Space were the only
   * ways to put a weapon away or get back to moving, so a touch player who armed a bomb
   * had no route back (DF-01). It is hidden while there is nothing to cancel, because a
   * permanently dead button teaches people to ignore that corner of the screen.
   */
  private buildTopRightControls(): void {
    const layout = this.hudLayout;

    this.endTurnButton = makeButton(
      this,
      layout.byId('endTurn').cx,
      layout.byId('endTurn').cy,
      'End turn',
      () => this.intents.endTurn(),
      {
        width: HUD.endTurn.width,
        height: HUD.endTurn.height,
        fontSize: 14,
        badge: '\u21b5',
      }
    );

    this.cancelButton = makeButton(
      this,
      layout.byId('cancel').cx,
      layout.byId('cancel').cy,
      'Cancel',
      () => {
        sfx.play('click');
        this.intents.cancel('player');
      },
      {
        width: HUD.cancel.width,
        height: HUD.cancel.height,
        fontSize: 14,
        badge: 'esc',
      }
    );
    this.cancelButton.container.setVisible(false);

    this.soundButton = makeIconButton(
      this,
      layout.byId('sound').cx,
      layout.byId('sound').cy,
      sfx.muted ? TEX.uiSoundOff : TEX.uiSoundOn,
      () => {
        const muted = sfx.toggleMute();
        this.soundButton.setTexture(muted ? TEX.uiSoundOff : TEX.uiSoundOn);
        if (!muted) sfx.play('click');
      },
      { tooltip: 'sound [m]' }
    );

    this.menuButton = makeIconButton(
      this,
      layout.byId('menu').cx,
      layout.byId('menu').cy,
      TEX.uiMenu,
      () => {
        sfx.play('click');
        this.intents.openPause();
      },
      { tooltip: 'menu [esc]' }
    );

    this.uiRoot.add([
      this.endTurnButton.container,
      this.cancelButton.container,
      this.soundButton.container,
      this.menuButton.container,
    ]);
  }

  /**
   * Team health: a big bar in each bottom corner with the crew's pirate as a circular
   * endcap. The portrait is what makes it read at a glance as "this bar is YOU" in a
   * hot-seat game where the only other cue is a colour.
   */
  private buildTeamBars(): void {
    this.teamBarBlocks = TEAMS.map((team) => {
      const block = this.add.container(0, 0);
      const portrait = makePortrait(this, 0, 0, TEX.pirate(team.id), HUD.teamBar.portraitRadius, team.color);
      const label = this.add.text(0, 0, team.name, {
        ...textStyle(13),
        color: hex(team.color),
      });
      block.add([portrait, label]);
      this.uiRoot.add(block);
      return { block, portrait, label };
    });
    this.teamNameLabels = this.teamBarBlocks.map((b) => b.label);
    this.layoutTeamBars(this.hudLayout);
  }

  /**
   * Position the two team blocks against the current layout.
   *
   * Split out from construction so a safe-area change can move them without rebuilding
   * them. The portrait is the endcap and the bar is drawn by `drawTeamBars` against the
   * same layout element, so the two cannot disagree about where the block is.
   */
  private layoutTeamBars(layout: HudLayout): void {
    const bar = HUD.teamBar;
    const width = layout.teamBarWidth;
    this.teamBarBlocks.forEach(({ block, portrait, label }, teamId) => {
      const element = layout.byId(`teamBar:${teamId}`);
      const left = teamId === 0;
      const portraitX = left
        ? element.art.x + bar.portraitRadius
        : element.art.x + element.art.width - bar.portraitRadius;
      const barX = left
        ? portraitX + bar.portraitRadius + bar.gap
        : portraitX - bar.portraitRadius - bar.gap - width;
      block.setPosition(0, element.cy);
      portrait.setPosition(portraitX, 0);
      label.setPosition(left ? barX : barX + width, -bar.height / 2 - 15).setOrigin(left ? 0 : 1, 0);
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

    WEAPON_ORDER.forEach((id) => {
      const weapon = WEAPONS[id];
      const element = this.hudLayout.byId(`weapon:${id}`);
      const button = makeButton(
        this,
        element.cx,
        element.cy,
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
    this.intents.selectWeapon(id);
  }

  // ------------------------------------------------------------------ input

  /**
   * Camera shake, behind the reduced-motion setting (DF-08).
   *
   * ONE choke point rather than a condition at each of the two call sites, so an effect
   * added later cannot forget to ask. Shake fired unconditionally before this — on wave
   * start and on every single explosion — with no way to turn it down. On a handheld
   * device that is not a stylistic preference: a shaking camera 30 cm from the face is
   * where vestibular discomfort starts, and a chain of five barrels shakes it five times.
   */
  private shakeCamera(durationMs: number, intensity: number): void {
    if (settings.reducedMotion) return;
    this.cameras.main.shake(durationMs, intensity);
  }

  /**
   * True when the pointer is over a HUD element rather than the play field.
   *
   * DF-12. This used to be two comparisons against `HUD.topBarHeight` and
   * `HUD.bottomBarHeight`, which made every pixel above y=58 and below y=422 interface
   * across the FULL WIDTH — 176 px of a 540 px stage in which a press did nothing at all.
   * Since Session 1 made a tap the pointer-only way to select a mate, that also meant a
   * pirate standing behind either band could not be selected, and the shipped arenas put
   * pirates there: with the crow's-nest mate active on `two-sisters` the camera sits at
   * `scrollY = 0` and his mate on the rock ledge is at screen y 425, inside the bottom
   * band; on `crows-perch` a low mate pins `scrollY` to 220 and the pirate in the nest is
   * at screen y -25, entirely behind the top strip.
   *
   * It is now a test against the rectangles the interface is actually drawn in, taken from
   * the same layout the art and the hit areas come from, so the three cannot drift apart.
   * A hidden control — Cancel, when there is nothing to cancel — is not in the set, so the
   * space it would occupy belongs to the play field until it appears.
   */
  private overHud(p: Phaser.Input.Pointer): boolean {
    return pointOverHud(this.hudLayout, p.x, p.y);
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

  /**
   * A pointer, in both spaces.
   *
   * The intent layer needs screen coordinates as well as world ones to tell a tap from a
   * drag: the camera lerps towards `CAMERA.aimZoom` for the whole duration of a drag, so a
   * perfectly still finger slides several world pixels while it is held. Measuring the
   * gesture in world space made "did the player move their finger?" depend on how far the
   * camera had got with its zoom, which is not a question about the player at all.
   */
  private pointerAt(p: Phaser.Input.Pointer): PointerAt {
    return { world: this.worldPoint(p), screen: { x: p.x, y: p.y }, pointerId: p.id };
  }

  private bindInput(): void {
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      // A stray finger must not drag the aim line the owning finger is holding. The
      // intent layer refuses it too; this stops `pointerWorld` — which `gameout` uses as
      // the last known position — being moved by the wrong hand.
      if (pointerGate.isForeign(p.id)) return;
      const at = this.pointerAt(p);
      this.pointerWorld = at.world;
      this.intents.updateAim(at);
    });

    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      // A second finger while another pointer owns the interface is ignored outright.
      // Not cancelled: a thumb resting on the screen is the commonest thing a hand does
      // while holding a phone in landscape, and it must not throw away the shot being
      // aimed (DF-05).
      if (pointerGate.isForeign(p.id)) return;
      const at = this.pointerAt(p);
      if (this.overlay || this.overHud(p)) {
        // Belt and braces. A press on the HUD can only happen with no button held, so any
        // gesture still marked live here was stranded by a release the HUD swallowed.
        // Drop the GESTURE only — pressing the bar between two weapon buttons must not
        // disarm the weapon, and must not abandon a crate burst halfway through.
        this.intents.releaseAim(at, false, 'player');
        return;
      }
      pointerGate.claim(p.id);
      this.pointerWorld = at.world;
      // Right-click is the desktop accelerator for Cancel. It is not the only route —
      // that is what the Cancel pill is for.
      if (p.rightButtonDown()) {
        this.intents.cancel('player');
        return;
      }
      this.intents.beginAim(at);
    });

    this.input.on('pointerup', (p: Phaser.Input.Pointer) => {
      if (pointerGate.isForeign(p.id)) return;
      const at = this.pointerAt(p);
      this.pointerWorld = at.world;
      pointerGate.release(p.id);
      // `wasCanceled` is Phaser's flag for a native `touchcancel`, which it routes through
      // `processUpEvents` — so it arrives here as an ordinary release. Not checking it
      // meant a gesture the *browser* had abandoned (a system gesture, a call, the app
      // being swiped away mid-drag) still threw the weapon.
      if (p.wasCanceled) {
        this.intents.releaseAim(at, false, 'pointerCancel');
        return;
      }
      if (p.rightButtonReleased()) {
        this.intents.releaseAim(at, false, 'player');
        return;
      }
      // A crate or a tidal wave must not be committed by a release over the interface.
      //
      // Moving those two from press to release is what made this reachable: the press was
      // already `overHud`-gated, the release was not, and the kit only swallows a release
      // a button actually CLAIMED — so a gesture that started on the play field and
      // finished over the weapon bar reached the scene and committed. For the wave that is
      // unconditional: it ignores the pointer position entirely.
      //
      // A SLING released over the HUD must still fire. Aiming up-and-right means dragging
      // DOWN, straight into the weapon bar, and swallowing that is the exact regression
      // `verify-release.mjs` guards against.
      const kind = this.intents.aim?.kind;
      if ((kind === 'place' || kind === 'global') && this.overHud(p)) {
        this.intents.releaseAim(at, false, 'player');
        return;
      }
      this.intents.releaseAim(at, true);
    });

    // Released off the canvas entirely. Phaser emits this instead of `pointerup`, and it
    // was unregistered, so the gesture stayed live and the aim line kept drawing with no
    // button held (DF-02).
    this.input.on('pointerupoutside', (p: Phaser.Input.Pointer) => {
      if (pointerGate.isForeign(p.id)) return;
      pointerGate.release(p.id);
      this.intents.releaseAim(this.pointerAt(p), false, 'releasedOutside');
    });

    // The pointer left the game canvas.
    //
    // Only acted on when nothing is held down. A mouse dragged off the canvas and back is
    // an ordinary gesture — Phaser listens for the move on `window` — and cancelling it
    // here would break aiming at anything near the edge of the arena. With no button
    // held, though, a gesture still marked live was stranded by a release that never
    // arrived, and this is the last net under it.
    this.input.on('gameout', () => {
      if (this.input.activePointer.isDown) return;
      pointerGate.reset();
      this.intents.releaseAim(
        { world: this.pointerWorld, screen: { x: 0, y: 0 } },
        false,
        'releasedOutside'
      );
    });

    WEAPON_ORDER.forEach((id, i) => {
      this.input.keyboard?.on(`keydown-${['ONE', 'TWO', 'THREE', 'FOUR', 'FIVE'][i]}`, () =>
        this.intents.selectWeapon(id)
      );
    });

    // Every hotkey below is an ACCELERATOR for something with an on-screen control.
    //   1-5     the weapon bar
    //   space   the Cancel pill
    //   tab     tapping another of your crew
    //   enter   the End turn pill
    //   esc     the Cancel pill, then the Menu icon
    //   m       the sound icon
    //   r / n   the Rematch / Next Arena buttons on the win screen
    this.input.keyboard?.on('keydown-SPACE', () => {
      this.intents.cancel('player');
    });
    this.input.keyboard?.on('keydown-TAB', (e: KeyboardEvent) => {
      e.preventDefault();
      this.cycleUnit();
    });
    this.input.keyboard?.on('keydown-ENTER', () => {
      this.intents.endTurn();
    });
    this.input.keyboard?.on('keydown-ESC', () => {
      // Cancel first, leave second. Escape has always done both; keeping the order means
      // one key never both disarms and abandons the match.
      if (this.intents.cancel('player') === 'cancelled') return;
      this.intents.openPause();
    });
    this.input.keyboard?.on('keydown-R', () => {
      if (this.sim.turn.phase === 'gameOver') this.scene.restart(setupForRematch(this.setup));
    });
    this.input.keyboard?.on('keydown-N', () => {
      if (this.sim.turn.phase === 'gameOver') this.scene.restart(setupForNextArena(this.setup));
    });
    this.input.keyboard?.on('keydown-M', () => {
      const muted = sfx.toggleMute();
      // The corner button is the visible state of the mute flag; the hotkey must not be
      // able to desynchronise it.
      this.soundButton.setTexture(muted ? TEX.uiSoundOff : TEX.uiSoundOn);
    });
  }

  /** The Tab accelerator. Pointer players tap the mate they want instead. */
  private cycleUnit(): void {
    const units = this.sim.units(this.sim.turn.team);
    if (units.length < 2) return;
    const current = this.sim.turn.activeUnitId;
    const index = units.findIndex((u) => u.id === current);
    const next = units[(index + 1) % units.length]!;
    this.intents.selectUnit(next.id);
  }

  /** True while the computer holds the turn. The player must not be able to act at all. */
  private cpuTurn(): boolean {
    return this.ai !== null && this.sim.turn.team === CPU_TEAM && this.sim.turn.phase !== 'gameOver';
  }

  // ------------------------------------------------------------------ main loop

  override update(_time: number, deltaMs: number): void {
    if (
      this.overlayKind === 'pause' ||
      this.overlayKind === 'settings' ||
      this.overlayKind === 'confirmRestart' ||
      this.overlayKind === 'confirmMenu'
    ) {
      return;
    }
    if (this.handoverFraming) this.handoverElapsedMs += Math.min(deltaMs, 200);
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
    this.drawTreasure(deltaMs);
    this.drawWater(deltaMs);
    this.drawWave();
    this.drawAim();
    this.updateCamera();
    this.updateHandoverFraming();
    this.updateHud();
    this.onboarding.render(this.coachSnapshot(), deltaMs);
    this.drawCoachHighlight();
  }

  /**
   * Per-turn UI state must not survive handover. Arming a weapon and then ending the turn
   * used to leave the next player armed, so their first drag threw a bomb instead of
   * slinging — permanently losing their move, because the no-move-after-firing rule is
   * correctly irreversible.
   */
  private resetPerTurnState(): void {
    if (this.overlay !== null) return;
    const turnNumber = this.sim.turn.turnNumber;
    if (turnNumber === this.lastTurnNumber) return;
    if (this.lastTurnNumber !== 0) sfx.play('turn');
    if (this.lastTurnNumber !== 0) {
      this.handoverFraming = true;
      this.handoverElapsedMs = 0;
      const team = this.sim.turn.team;
      const ownership =
        this.setup.mode === 'hotseat'
          ? `Player ${team + 1} — ${TEAMS[team]!.name}`
          : team === CPU_TEAM
            ? `Computer — ${TEAMS[team]!.name}`
            : `Your turn — ${TEAMS[team]!.name}`;
      this.handoverText.setText(ownership).setColor(hex(TEAMS[team]!.color)).setVisible(true);
    }
    this.lastTurnNumber = turnNumber;
    this.intents.resetForNewTurn();
  }

  private updateHandoverFraming(): void {
    if (!this.handoverFraming) return;
    const unit = this.sim.activeUnit;
    if (!unit) {
      this.handoverFraming = false;
      this.handoverText.setVisible(false);
      return;
    }
    const centred =
      Math.abs(this.cameraTargetX - unit.body.position.x) < CAMERA.handoverCentrePx &&
      Math.abs(this.cameraTargetY - unit.body.position.y) < CAMERA.handoverCentrePx &&
      Math.abs(this.cameras.main.zoom - CAMERA.idleZoom) < CAMERA.handoverZoomEpsilon;
    if (!centred) return;
    this.handoverFraming = false;
    this.handoverText.setVisible(false);
    this.diagnostics.turnDeadTimeMs.push(this.handoverElapsedMs);
    this.handoverElapsedMs = 0;
  }

  // ------------------------------------------------------------------ onboarding

  /** The read-only view of the game the coach is allowed to see. */
  private coachSnapshot(): CoachSnapshot {
    const t = this.sim.turn;
    const unit = this.sim.activeUnit;
    const aim = this.intents.aim;
    const button = this.weaponButtons.get('cherryBomb');
    return {
      nowMs: this.time.now,
      turnNumber: t.turnNumber,
      playerMayAct:
        !this.cpuTurn() &&
        this.overlay === null &&
        (t.phase === 'awaitMove' || t.phase === 'awaitAction'),
      canMove: t.canMove(),
      canFire: t.canFire(),
      hasFired: t.snapshot().hasFired,
      armed: this.intents.armed,
      aiming: aim && aim.kind === 'sling' ? aim.mode : null,
      unitAt: unit ? { x: unit.body.position.x, y: unit.body.position.y } : null,
      crewAlive: this.sim.units(t.team).length,
      weaponButtonAt: button ? { x: button.container.x, y: button.container.y } : null,
    };
  }

  /** The ring the coach puts round the weapon button it is pointing at. */
  private drawCoachHighlight(): void {
    const g = this.coachHighlightGfx;
    g.clear();
    const highlight = this.onboarding.current.highlight;
    if (!highlight) return;
    const button = this.weaponButtons.get(highlight);
    if (!button) return;
    const spec = HUD.weaponBar;
    const pulse =
      (Math.sin((this.time.now / ONBOARDING.ringPeriodMs) * Math.PI * 2) + 1) / 2;
    g.lineStyle(2 + pulse * 1.5, PALETTE.gold, 0.55 + pulse * 0.4);
    g.strokeRoundedRect(
      button.container.x - spec.buttonWidth / 2 - 5,
      button.container.y - spec.buttonHeight / 2 - 5,
      spec.buttonWidth + 10,
      spec.buttonHeight + 10,
      9
    );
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

  /**
   * Draw the chest, and the landing marker that announces it.
   *
   * Two states, matching the simulation's two: while `announced` the chest drops onto a
   * pulsing target ring and cannot be taken; once `available` the ring goes and the chest
   * bobs. The drop is a tween of the SPRITE only — the collectible position is the
   * validated spot the whole time, so what the player sees falling can never disagree with
   * what the rules will accept.
   */
  private drawTreasure(deltaMs: number): void {
    const chest = this.sim.activeTreasure;
    if (!chest) {
      this.treasureView?.destroy();
      this.treasureMarker?.destroy();
      this.treasureView = null;
      this.treasureMarker = null;
      return;
    }

    if (!this.treasureView) {
      this.treasureView = this.add.image(chest.x, chest.y, TEX.treasure);
      this.treasureView.setDisplaySize(TREASURE_SPRITE.width, TREASURE_SPRITE.height);
      this.entityLayer.add(this.treasureView);
    }
    if (!this.treasureMarker) {
      this.treasureMarker = this.add.graphics().setDepth(40);
      this.fxLayer.add(this.treasureMarker);
    }

    this.treasurePhase += deltaMs * 0.005;
    const announcing = chest.phase === 'announced';
    const g = this.treasureMarker;
    g.clear();

    if (announcing) {
      // How far through the announcement we are, straight off the simulation's own
      // countdown rather than off a second timer that could drift away from it.
      const done = 1 - chest.framesUntilAvailable / TREASURE.announceFrames;
      const drop = Math.max(0, 1 - done) ** 2;
      this.treasureView.setPosition(chest.x, chest.y - drop * 190);
      this.treasureView.setAlpha(0.55 + 0.45 * done);

      const r = TREASURE_SPRITE.markerRadius * (1 + 0.18 * Math.sin(this.treasurePhase * 2));
      g.lineStyle(3, 0xffd166, 0.85);
      g.strokeCircle(chest.x, chest.y, r);
      g.lineStyle(2, 0xffd166, 0.45);
      g.strokeCircle(chest.x, chest.y, r * 1.6);
      // Sweep hand, so "not yet" is legible without reading a number.
      g.lineStyle(3, 0xffffff, 0.8);
      g.beginPath();
      g.arc(chest.x, chest.y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * done, false);
      g.strokePath();
    } else {
      this.treasureView.setAlpha(1);
      this.treasureView.setPosition(chest.x, chest.y + Math.sin(this.treasurePhase) * 2);
      g.lineStyle(2, 0xffd166, 0.35 + 0.2 * Math.sin(this.treasurePhase * 1.5));
      g.strokeCircle(chest.x, chest.y, TREASURE_SPRITE.markerRadius);
    }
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

    if (this.intents.inputMode() === 'place') {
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
    const live = this.drag;
    const aim: { mode: AimMode; vector: Vec2; weaponId: WeaponId; byComputer: boolean } | null =
      telegraph
        ? {
            mode: telegraph.mode,
            vector: telegraph.drag,
            weaponId: telegraph.mode === 'throw' ? telegraph.weapon : 'cherryBomb',
            byComputer: true,
          }
        : live
          ? {
              mode: live.mode,
              vector: {
                x: live.pointer.x - anchor.x,
                y: live.pointer.y - anchor.y,
              },
              weaponId:
                live.mode === 'throw' && WEAPONS[this.weapon].kind === 'thrown'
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
    //
    // DF-22. `predictTrajectory` knows only static terrain, so the arc and the marker run
    // straight through the barrel the pirate is about to bounce off. Measured on Powder
    // Run: a 13.3px drag from x=300 draws a landing at x=344.4 and delivers x=315.5. The
    // AI has post-processed its shots for exactly this since Stage 4; the player was still
    // being shown the uncorrected line. Same function, same arithmetic, one place.
    const solids: Rect[] = this.sim.liveEntities
      .filter(
        (e) =>
          e.id !== unit.id &&
          (e.kind === 'unit' || e.kind === 'crate' || e.kind === 'barrel')
      )
      .map((e) => ({
        x: e.body.bounds.min.x,
        y: e.body.bounds.min.y,
        width: e.body.bounds.max.x - e.body.bounds.min.x,
        height: e.body.bounds.max.y - e.body.bounds.min.y,
      }));
    const aimWeapon = weaponOf(weaponId);
    const thrownAim = aimWeapon.kind === 'thrown' ? aimWeapon : null;
    const half =
      throwing && thrownAim
        ? { x: thrownAim.radius, y: thrownAim.radius }
        : { x: UNIT.width / 2, y: UNIT.height / 2 };
    const graceFrames = throwing && thrownAim ? thrownAim.ownerGraceFrames : 0;
    const block = firstBlockingBox(trajectory, solids, half, graceFrames);
    const terrainFirst =
      block !== null && trajectory.impactFrame >= 0 && trajectory.impactFrame < block.frame;
    /**
     * Where the aim line honestly ends, and what the marker should be drawn on.
     *
     * A thrown weapon detonates ON the body it strikes, so the marker belongs at the
     * contact point. A slung PIRATE does not stop in mid-air against a crate — he drops to
     * the deck beside it — so his marker is projected down onto the first slab beneath the
     * contact. Both match what the simulation then delivers.
     */
    const stopAt = block && !terrainFirst ? block.at : null;
    let marker: Vec2 | null = trajectory.impact;
    let markerIsWater = trajectory.impactKind === 'water';
    if (stopAt) {
      if (throwing) {
        marker = stopAt;
        markerIsWater = false;
      } else {
    const surface = surfaceBelow(
      [...this.sim.terrainRects, ...solids],
      stopAt.x,
      stopAt.y,
      UNIT.width / 2
    );
        marker = surface === null ? null : { x: stopAt.x, y: surface - UNIT.height / 2 };
        markerIsWater = surface === null;
      }
    }

    const points = trajectory.points;
    const lastDot = stopAt ? block!.frame : points.length;
    for (let i = AIM.dotEveryFrames; i < lastDot; i += AIM.dotEveryFrames) {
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
    if (marker) {
      const isWater = markerIsWater;
      const color = isWater ? 0x6fd3f0 : 0xffd166;
      g.lineStyle(2, color, 0.9);
      g.strokeCircle(marker.x, marker.y, AIM.impactMarkerRadius);
      g.lineBetween(marker.x - 13, marker.y, marker.x + 13, marker.y);

      if (throwing && !isWater) {
        const thrown = weaponOf(weaponId);
        if (thrown.kind === 'thrown' && thrown.blast) {
          // Dashed, not solid: for dynamite this is where it FIRST lands, and it will
          // bounce on from there. Promising a blast circle at that exact spot would be a
          // lie, and the dashes are what say "about here".
          const dashed = thrown.detonate !== 'impact';
          this.circle(g, marker, thrown.blast.radius, thrown.tint, dashed);
        }
        if (thrown.kind === 'thrown' && thrown.shove) {
          g.lineStyle(1.5, thrown.tint, 0.45);
          const dir = Math.cos(solution.angleRad) >= 0 ? 1 : -1;
          g.lineBetween(marker.x, marker.y, marker.x + dir * 150, marker.y);
          g.fillStyle(thrown.tint, 0.55);
          g.fillTriangle(
            marker.x + dir * 160,
            marker.y,
            marker.x + dir * 146,
            marker.y - 6,
            marker.x + dir * 146,
            marker.y + 6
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
      const lerp = this.handoverFraming
        ? Math.max(CAMERA.lerp, CAMERA.handoverLerp)
        : CAMERA.lerp;
      this.cameraTargetX = Phaser.Math.Linear(this.cameraTargetX, target.x, lerp);
      this.cameraTargetY = Phaser.Math.Linear(this.cameraTargetY, target.y, lerp);
      this.cameras.main.centerOn(this.cameraTargetX, this.cameraTargetY);
    }

    // Pull right back for the wave — the whole point is watching it come.
    //
    // `this.drag` is null the instant a gesture ends for ANY reason, including a
    // `pointercancel` or a lost focus, so the aim zoom cannot be left held by an
    // interrupted drag. That was the second half of DF-02: the stranded aim line was
    // visible, the stuck zoom merely felt wrong.
    const aiming = this.drag !== null || this.ai?.telegraph;
    const wantZoom = wave
      ? CAMERA.waveZoom
      : aiming || this.intents.inputMode() === 'global'
        ? CAMERA.aimZoom
        : CAMERA.idleZoom;
    const zoomLerp = this.handoverFraming
      ? Math.max(CAMERA.zoomLerp, CAMERA.handoverLerp)
      : CAMERA.zoomLerp;
    const zoom = Phaser.Math.Linear(this.cameras.main.zoom, wantZoom, zoomLerp);
    this.cameras.main.setZoom(zoom);
  }

  // ------------------------------------------------------------------ events + vfx

  private consumeEvents(events: SimEvent[]): void {
    this.summary.consume(events);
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
          sfx.play('place');
          break;
        case 'shove':
          if (ev.distance > WEAPONS.boulder.shove.deadZonePx) {
            this.floatText(ev.x, ev.y - 16, `shoved ${ev.distance.toFixed(0)}px`, '#cfd8de');
            sfx.play('shove');
          }
          break;
        case 'death':
          if (ev.cause === 'water') {
            this.splashVfx(ev.x);
            sfx.play('splash');
          } else {
            if (ev.kind === 'unit') this.skullVfx(ev.x, ev.y);
            else this.dustVfx(ev.x, ev.y);
            sfx.play('death');
          }
          break;
        case 'launch':
          sfx.play('throw');
          break;
        case 'settle':
          sfx.play('settle');
          break;
        case 'wave':
          // Wave 'end' stage is handled implicitly: updateCamera() polls sim.activeWave
          // every frame and returns to unit-tracking when wave ends (activeWave becomes null).
          // This violates explicit "one-way drain" pattern but is intentional and safe.
          // See updateCamera() line ~1372 for the polling fallback.
          if (ev.stage === 'start') {
            this.shakeCamera(900, 0.004);
            sfx.play('wave');
          }
          break;
        case 'phase':
          if (ev.phase === 'awaitTurn') sfx.play('turn');
          break;
        case 'treasure':
          if (ev.stage === 'announced') {
            // The fanfare plays on the DROP, before the chest can be taken, which is the
            // point of the announcement: both crews are told at the same moment.
            sfx.play('treasure');
            this.floatText(ev.x, ev.y - 40, 'Treasure!', '#ffd166');
          } else if (ev.stage === 'collected') {
            sfx.play('collect');
            this.dustVfx(ev.x, ev.y);
            // Exactly what was awarded and the resulting count, in the same words the
            // post-match summary uses.
            const lines =
              ev.awards.length > 0
                ? ev.awards.map((a) => `${WEAPONS[a.weapon].name} +${a.amount} → ${a.total}`)
                : ['Lockers full'];
            lines.forEach((line, n) =>
              this.floatText(ev.x, ev.y - 20 - n * 18, line, hex(TEAMS[ev.team]?.color ?? 0xffd166))
            );
          }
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
    this.shakeCamera(BLAST.screenShake.duration, BLAST.screenShake.intensity * scale);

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
    this.tweens.add({
      targets: skull,
      y: y - 14,
      alpha: 0.75,
      duration: 500,
      onComplete: () => skull.destroy(),
    });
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

  private togglePause(): void {
    if (this.overlayKind === 'gameOver') {
      this.scene.start('menu');
      return;
    }
    if (this.overlayKind === 'pause') {
      this.closePause();
      return;
    }
    if (this.overlayKind === 'settings' || this.overlayKind === 'confirmRestart' || this.overlayKind === 'confirmMenu') {
      this.showPause('pause');
      return;
    }
    this.intents.cancel('locked');
    this.showPause('pause');
  }

  private showPause(mode: PauseOverlayMode): void {
    this.overlay?.destroy(true);
    this.overlayKind = mode;
    this.diagnostics.autoPaused = this.autoPausedByBackground;
    this.overlay = makePauseOverlay(this, mode, {
      resume: () => this.closePause(),
      restart: () => {
        sfx.play('click');
        this.scene.restart(this.setup);
      },
      mainMenu: () => {
        sfx.play('click');
        this.scene.start('menu');
      },
      show: (next) => {
        sfx.play('click');
        this.showPause(next);
      },
    });
    this.uiRoot.add(this.overlay);
  }

  private closePause(): void {
    this.overlay?.destroy(true);
    this.overlay = null;
    this.overlayKind = null;
    this.autoPausedByBackground = false;
    this.diagnostics.autoPaused = false;
    this.soundButton.setTexture(sfx.muted ? TEX.uiSoundOff : TEX.uiSoundOn);
    // A pause that began while the app was in the background has a suspended audio
    // context behind it. Resuming here as well as on `visibilitychange` covers the
    // webview that restores the page without ever reporting it visible.
    void sfx.resume().catch(() => undefined);
    sfx.play('click');
  }

  private showGameOver(winner: number | null, draw: boolean): void {
    if (this.overlay) return;
    const w = 500;
    const h = 370;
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

    addSummaryOverlay(this, container, this.summary.snapshot(), y + 174);

    const rematch = makeButton(
      this,
      VIEW.width / 2 - 164,
      y + 308,
      'Rematch',
      () => {
        sfx.play('click');
        // Same opponent, same difficulty. A rematch that silently dropped back to hot seat
        // would be the last thing anybody expects from a button called "Rematch".
        this.scene.restart(setupForRematch(this.setup));
      },
      { width: 148, height: 48, badge: 'R' }
    );
    const nextArena = makeButton(
      this,
      VIEW.width / 2,
      y + 308,
      'Next Arena',
      () => {
        sfx.play('click');
        this.scene.restart(setupForNextArena(this.setup));
      },
      { width: 148, height: 48, badge: 'N' }
    );
    const menu = makeButton(
      this,
      VIEW.width / 2 + 164,
      y + 308,
      'New Match',
      () => {
        sfx.play('click');
        rememberCompletedSetup(this.setup);
        this.scene.start('menu');
      },
      { width: 148, height: 48, badge: 'M' }
    );
    container.add([rematch.container, nextArena.container, menu.container]);

    this.uiRoot.add(container);
    this.overlay = container;
    this.overlayKind = 'gameOver';
  }

  // ------------------------------------------------------------------ hud paint

  private updateHud(): void {
    const g = this.hudGfx;
    g.clear();

    const layout = this.hudLayout;
    const topStripBottom = layout.insets.top + HUD.topBarHeight;
    const barTop = VIEW.height - layout.insets.bottom - HUD.bottomBarHeight;

    // A soft scrim rather than a hard strip: the arena is the thing worth looking at, and
    // the top elements only need enough contrast behind them to stay legible. Note this
    // is PAINT and nothing else — since DF-12 the strip no longer decides where a press
    // goes, so the scrim can cover ground a tap still reaches.
    for (let i = 0; i < 8; i++) {
      g.fillStyle(0x0b0906, 0.09);
      g.fillRect(0, 0, VIEW.width, topStripBottom - i * 5);
    }

    // Bottom bar.
    g.fillStyle(0x140f0a, 0.82);
    g.fillRect(0, barTop, VIEW.width, VIEW.height - barTop);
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
          return t.canMove() ? 'your move' : 'your attack';
        case 'resolvingMove':
          return 'flying...';
        case 'awaitAction':
          return t.inBurst ? `${t.actionsRemaining} crate(s) left to place` : 'your attack';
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
    this.updateActionRail();

    const mode = this.intents.inputMode();
    const spec = WEAPONS[this.weapon];
    const cancelVisible = !cpu && (this.armed || this.drag !== null);
    this.cancelButton.container.setVisible(cancelVisible);
    this.cancelButton.setEnabled(!cpu);
    // `overHud` must not claim the pixels a hidden Cancel would occupy: while there is
    // nothing to cancel, that space is play field and a pirate standing there is tappable.
    this.setCancelPresent(cancelVisible);

    if (t.phase === 'gameOver') {
      // "drag from your pirate to sling him" is not advice anybody needs now.
      this.hudText.setText('');
      this.hintText.setText('');
      this.actionRail.setVisible(false);
      this.cancelButton.container.setVisible(false);
      this.setCancelPresent(false);
      return;
    }
    this.actionRail.setVisible(true);

    if (cpu) {
      // The INTENT, never the reason: `reason` carries the scorer's own numbers, and putting
      // them on screen hands the player the search's internals instead of the computer's
      // plan. See `AiAction.intent`.
      this.hudText.setText(
        this.ai?.intent ? `the computer is ${this.ai.intent}` : 'the computer is taking its turn'
      );
      this.hudText.setColor(hex(TEAMS[CPU_TEAM]!.color));
      this.hintText.setText(this.hasTouch ? '' : 'sit tight \u00b7  [m] mute  \u00b7  [esc] main menu');
      return;
    }

    // One short line about the gesture, and nothing about the turn — the rail says that.
    //
    // The wording is deliberately gesture-neutral. "click" appeared nowhere and "drag"
    // means the same thing to a finger, which is the point: a touch player must never be
    // read instructions for hardware they are not holding.
    const action =
      mode === 'place'
        ? `tap a valid spot to drop a crate  (${t.actionsRemaining} left)`
        : mode === 'global'
          ? 'tap anywhere to unleash it \u2014 it will hit YOUR crew too'
          : this.armed && spec.kind === 'thrown'
            ? `drag from your pirate to throw the ${spec.name.toLowerCase()}`
            : 'drag from your pirate to sling him';
    this.hudText.setText(action);
    this.hudText.setColor(mode === 'global' ? '#5ec8f0' : this.armed ? '#ff9c6b' : '#9ce8a8');

    /**
     * The keyboard hint line — DESKTOP ONLY from here on.
     *
     * Every entry is an accelerator for a control that is already on screen: the weapon
     * bar, the Cancel pill, tapping a mate, the End turn pill, the sound icon. On a touch
     * device it is therefore a list of things the player cannot do, rendered at 11 logical
     * px, which is 7.3 CSS px on a 360-tall phone. Nothing in the game's comprehension may
     * depend on a line nobody can read and half the players cannot act on, so on touch it
     * is simply not drawn, and the space belongs to the status line above it.
     *
     * It is kept for desktop, where it is legible and genuinely useful.
     */
    this.hintText.setText(
      this.hasTouch
        ? ''
        : 'shortcuts:  [1-5] weapon  \u00b7  [space] cancel  \u00b7  [tab] other pirate  \u00b7  ' +
            '[enter] end turn  \u00b7  [m] mute'
    );
  }

  /**
   * Whether the Cancel pill's rectangle currently belongs to the interface.
   *
   * Kept in the layout rather than read off the button, because `overHud` runs on every
   * pointer event and must not have to walk the display list to answer.
   */
  private setCancelPresent(present: boolean): void {
    const cancel = this.hudLayout.byId('cancel');
    if (cancel.present !== present) cancel.present = present;
  }

  /**
   * Does this device report a touchscreen?
   *
   * Phaser's own detection, not a user-agent string. Used only to decide whether to draw
   * the keyboard hint line; nothing about what the game ACCEPTS depends on it, because a
   * laptop with a touchscreen must keep both.
   */
  private get hasTouch(): boolean {
    return this.game.device.input.touch;
  }

  /**
   * The action rail, and the one line under it that explains the consequence.
   *
   * MOVE is spent the moment `canMove()` goes false, which happens either because the
   * pirate has been flung or because a weapon action latched `hasFired` — the two ways a
   * move can be used up. ATTACK is spent when `canFire()` goes false. Both read straight
   * off the turn controller, so the rail cannot claim something the rules disagree with.
   */
  private updateActionRail(): void {
    const t = this.sim.turn;
    const live = this.drag;
    const move: StepState = t.canMove()
      ? live?.mode === 'move'
        ? 'active'
        : 'available'
      : 'spent';
    const attack: StepState = t.canFire()
      ? this.armed || live?.mode === 'throw'
        ? 'active'
        : 'available'
      : 'spent';

    const warn = this.intents.willSkipMove;
    this.actionRail.update(
      move,
      attack,
      warn ? TURN_RULE.skipWarning : TURN_RULE.sentence,
      warn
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
    // The layout narrows this when a safe-area inset squeezes the bottom row; the drawing
    // has to use the same figure or the frame and the fill disagree.
    const width = this.hudLayout.teamBarWidth;

    for (const team of TEAMS) {
      const element = this.hudLayout.byId(`teamBar:${team.id}`);
      const y = element.cy;
      const top = y - bar.height / 2;
      const left = team.id === 0;
      const portraitX = left
        ? element.art.x + bar.portraitRadius
        : element.art.x + element.art.width - bar.portraitRadius;
      const x = left
        ? portraitX + bar.portraitRadius + bar.gap
        : portraitX - bar.portraitRadius - bar.gap - width;

      const hp = this.sim.teamHp(team.id);
      const frac = hp.max === 0 ? 0 : hp.current / hp.max;
      const filled = width * frac;
      const active = this.sim.turn.team === team.id;

      g.fillStyle(0x000000, 0.55);
      g.fillRoundedRect(x - 2, top - 2, width + 4, bar.height + 4, 5);
      g.fillStyle(0x2c2118, 1);
      g.fillRoundedRect(x, top, width, bar.height, 4);
      g.fillStyle(frac < bar.dangerFraction ? 0xff4d4d : team.color, 1);
      g.fillRoundedRect(left ? x : x + width - filled, top, filled, bar.height, 4);
      // A highlight along the top of the fill, so it reads as a bar and not a block.
      g.fillStyle(0xffffff, 0.18);
      g.fillRoundedRect(left ? x : x + width - filled, top + 2, filled, 4, 2);
      g.lineStyle(active ? 2 : 1, PALETTE.gold, active ? 0.9 : 0.3);
      g.strokeRoundedRect(x, top, width, bar.height, 4);

      // One pip per pirate in the original roster, filled while he lives.
      const roster = this.sim.allEntities.filter((e) => e.kind === 'unit' && e.team === team.id);
      roster.forEach((u, i) => {
        const px = left ? x + 8 + i * bar.pipSpacing : x + width - 8 - i * bar.pipSpacing;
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

    // The chest. Drawn between the props and the crews so it reads as a thing to go for
    // rather than as another barrel, and drawn during the announcement too — the marker is
    // on screen at that point, so hiding it from the minimap would tell the player less
    // than the arena already does.
    const chest = this.sim.activeTreasure;
    if (chest) {
      const cx = r.x + chest.x * scale;
      const cy = r.y + chest.y * scale;
      g.fillStyle(0xffd166, chest.phase === 'available' ? 1 : 0.6);
      g.fillCircle(cx, cy, m.unitDotRadius + 0.5);
      g.lineStyle(1, 0x4a3018, 0.9);
      g.strokeCircle(cx, cy, m.unitDotRadius + 0.5);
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
