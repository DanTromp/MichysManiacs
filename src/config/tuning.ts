/**
 * THE tuning module.
 *
 * Every physics constant, weapon value and feel parameter in the game lives here.
 * Gameplay code reads from this and never hard-codes a number. Changing how the game
 * feels should never require touching gameplay logic.
 *
 * UNITS
 * -----
 * Matter integrates in pixels per *frame* at a fixed 1/60 timestep, so all speeds and
 * impulses here are **px/frame**. Multiply by 60 for px/second. Gravity is expressed the
 * Matter way (`gravity.y * gravity.scale`) and works out to `y * scale * dt^2` px/frame^2.
 *
 * Numbers marked [S0] were established by the Stage 0 physics spike; see
 * docs/decisions/0001-physics-engine.md before changing them.
 * Numbers marked [S2] were measured with `npm run feel`; see
 * docs/decisions/0004-weapon-identity.md.
 */

export const FIXED_DT_MS = 1000 / 60;

export const WORLD = {
  /** Logical world size. The camera viewport is smaller and scrolls. */
  width: 1440,
  height: 760,
  /** Anything whose centre passes below this drowns instantly. */
  waterLine: 664,
  /** Bodies below this are unrecoverable and are culled (the "anchor bug" guard). */
  cullLine: 900,
} as const;

export const VIEW = {
  width: 960,
  height: 540,
  backgroundColor: 0x0d1b2a,
} as const;

/**
 * THE MOBILE TOUCH RULE, and the arithmetic that makes it checkable.
 *
 * A LOGICAL PIXEL IS NOT A CSS PIXEL. Everything else in this file is expressed in the
 * 960x540 logical stage, but `Phaser.Scale.FIT` rescales that stage to fit the viewport,
 * so what a finger actually has to hit is `logical * scale` CSS pixels. Confusing the two
 * is how a "90x58 button" turns out to be 65.0 x 41.9 under a real thumb — which is what
 * the shipped weapon bar measured at 844x390 before this session.
 *
 * `minTargetCssPx` is the target size WCAG 2.5.5 (AAA) and Apple's HIG both settle on.
 * `minViewport*` is the smallest landscape shape this game claims to support: 640x360 is
 * the common budget-Android 16:9 landscape, and the 20:9 (800x360) and 18.5:9 (740x360)
 * shapes are the same height, so 360 is the binding constraint for every phone. Tablets
 * and desktop are width-bound and scale UP, so they are never the worst case.
 *
 * Nothing below is authored: both figures are DERIVED, so a test that reads them is not
 * comparing two constants to each other. Change `minViewportCssHeight` and the required
 * logical size moves with it, and `tests/hudLayout.test.ts` re-measures every control.
 */
export const TOUCH = {
  /** Minimum comfortable interactive target, in CSS pixels, after FIT scaling. */
  minTargetCssPx: 44,
  /** The smallest supported landscape viewport, in CSS pixels. */
  minViewportCssWidth: 640,
  minViewportCssHeight: 360,
} as const;

/** FIT scale at the smallest supported viewport. `min(640/960, 360/540)` = 0.6667. */
export const MIN_SUPPORTED_SCALE = Math.min(
  TOUCH.minViewportCssWidth / VIEW.width,
  TOUCH.minViewportCssHeight / VIEW.height
);

/**
 * How many LOGICAL pixels a target must span for it to be `minTargetCssPx` CSS pixels at
 * the smallest supported viewport. `44 / 0.6667` = 66.
 */
export const MIN_TARGET_LOGICAL_PX = TOUCH.minTargetCssPx / MIN_SUPPORTED_SCALE;

export const PHYSICS = {
  gravityY: 1,
  gravityScale: 0.001,
  /** [S0] 8 position iterations hold a 6-crate stack to a floating-point fixed point. */
  positionIterations: 8,
  velocityIterations: 6,
  constraintIterations: 3,
  enableSleeping: true,
  /** Frames of near-stillness before Matter puts a body to sleep. */
  sleepThreshold: 60,

  /**
   * [S0] Matter has no CCD. Every dynamic body's speed is clamped to this before each
   * solver step so per-frame displacement can never exceed the thinnest legal terrain.
   * Raising this without also raising `minTerrainThickness` will reintroduce tunnelling.
   */
  maxSpeed: 18,

  /**
   * [S0] Minimum authored thickness for any static terrain slab. Thin slabs are
   * dangerous out of proportion to their thickness: once a single step's penetration
   * exceeds the half-thickness, the resolver ejects the body out the far side.
   */
  minTerrainThickness: 24,
} as const;

/** Per-frame gravitational acceleration, px/frame^2. Derived, not authored. */
export const GRAVITY_PER_FRAME =
  PHYSICS.gravityY * PHYSICS.gravityScale * FIXED_DT_MS * FIXED_DT_MS;

/** Blast model shared by every explosive. */
export const BLAST = {
  /**
   * damage = maxDamage * (1 - dist/radius)^falloffExponent
   * An exponent above 1 makes direct hits meaningfully better than splash, which is what
   * makes aiming worth doing.
   */
  falloffExponent: 1.6,
  /** Knockback velocity delta (px/frame) is scaled linearly by (1 - dist/radius). */
  knockbackFalloffExponent: 1.0,
  /** Explosions push slightly up as well as radially; pure radial reads flat. */
  upwardBias: 0.25,
  /** Bodies closer than this to ground zero are treated as being at ground zero. */
  minDistancePx: 4,
  screenShake: { duration: 260, intensity: 0.008 },
  /**
   * Hard ceiling on how many explosions one chain reaction may resolve. Each barrel can
   * only detonate once (it is dead afterwards) so a chain terminates on its own; this is
   * a belt-and-braces guard against a future exploding prop that respawns.
   */
  maxChainDepth: 32,
} as const;

/**
 * Peak knockback a single weapon may impart, as a velocity delta in px/frame.
 *
 * Knockback is applied through `addClampedVelocity`, so exceeding this cannot tunnel —
 * it just saturates. But a weapon whose peak exceeds the clamp would be silently capped
 * and would not behave as authored, so `assertWeaponsAreSafe()` rejects it at startup.
 */
export const MAX_KNOCKBACK_PEAK = PHYSICS.maxSpeed / (1 + BLAST.upwardBias);

export interface BlastTuning {
  radius: number;
  maxDamage: number;
  knockbackPeak: number;
}

export const MATERIALS = {
  terrain: { friction: 0.9, frictionStatic: 1.0, restitution: 0 },
  crate: {
    width: 34,
    height: 34,
    friction: 0.6,
    frictionStatic: 0.9,
    restitution: 0.02,
    density: 0.0016,
    frictionAir: 0.01,
    /**
     * Two cherry bombs, or one dynamite. Deliberately below
     * `WEAPONS.dynamite.blast.maxDamage` so the big bomb reliably clears cover.
     */
    hp: 16,
    /**
     * "Destroyed by any hit, no explosion of their own." A projectile that resolves
     * *against* a crate removes it outright rather than chipping it.
     */
    destroyedByDirectHit: true,
  },
  barrel: {
    radius: 18,
    friction: 0.45,
    frictionStatic: 0.7,
    restitution: 0.08,
    density: 0.0013,
    frictionAir: 0.01,
    /**
     * Very low, because the interesting thing a barrel does is go off. [S2] hp 6 is what
     * makes a chain actually chain: a barrel 80px from another barrel's blast takes 8.4
     * damage, and one 110px away takes 4.5 — so a line of barrels propagates up to about
     * 95px of spacing and no further. Raising this to 10 broke the chain entirely.
     */
    hp: 6,
    destroyedByDirectHit: true,
    /**
     * Gunpowder. Bigger than a cherry bomb, smaller than dynamite, and it chains: a
     * barrel caught in any blast detonates in turn. Two barrels beside a pirate turn a
     * cherry bomb into a kill.
     */
    blast: { radius: 138, maxDamage: 15.5, knockbackPeak: 10.5 } as BlastTuning,
    /** Frames between a barrel being destroyed and its blast, so a chain reads as a chain. */
    chainDelayFrames: 7,
  },
} as const;

export const UNIT = {
  maxHp: 28,
  width: 20,
  height: 30,
  /** Rotation is locked so a flung pirate always lands on his feet. */
  lockRotation: true,
  friction: 0.85,
  frictionStatic: 1.0,
  restitution: 0,
  density: 0.002,
  frictionAir: 0.012,
  /** Sprite is drawn larger than the collision box so the art reads clearly. */
  spriteScale: 1.0,
} as const;

/**
 * SLINGSHOT — the single most important set of numbers in the game.
 *
 * The player presses on or near the active unit and drags. The launch vector points from
 * the pointer back towards the unit (a real slingshot: pull back, fly forward). Drag
 * length maps to power through `powerCurve`.
 */
export const SLING = {
  /** Drag shorter than this is treated as a mis-click and cancels. */
  deadZonePx: 10,
  /** Drag length at which power reaches 1.0. Further dragging does nothing. */
  maxDragPx: 165,
  /**
   * Power curve exponent applied to normalised drag length.
   * >1 gives a soft start and a punchy top end, which makes short, precise
   * repositioning hops easy while still allowing a committed full-power launch.
   */
  powerCurve: 1.35,

  /** Launch speed (px/frame) at power 0 -> 1, for flinging the pirate himself. */
  move: {
    minSpeed: 4.0,
    maxSpeed: 15.5,
    /** Small upward bias so flat drags still arc rather than scrape the ground. */
    upwardBias: 0.6,
    /** Clamp so you cannot fling straight down into your own feet. */
    minAngleDeg: -178,
    maxAngleDeg: -2,
  },

  /** Launch speed (px/frame) at power 0 -> 1, for thrown weapons. */
  throw: {
    minSpeed: 4.5,
    maxSpeed: 17.0,
    upwardBias: 0.0,
    minAngleDeg: -180,
    maxAngleDeg: 0,
  },

  /** How far in front of the unit's centre a projectile spawns, along the launch axis. */
  muzzleOffsetPx: 26,
  /**
   * The muzzle is clamped back out of static terrain (`Simulation.muzzle()`). If the
   * clamp has to pull it closer to the unit's centre than this, the direction is treated
   * as BLOCKED and the throw is refused.
   *
   * Without a floor, a pirate stood flush against a wall spawned ordnance at his own
   * centre, where the resolver ejected it in an essentially arbitrary direction — a cherry
   * bomb aimed into the wall detonated 68px behind him. Refusing instead makes the aim
   * line and the shot agree by construction: the preview reports the direction blocked,
   * and a blocked direction cannot be fired. That matters most for the Stage 4 AI, which
   * scores shots from the preview and must never be handed a different outcome.
   *
   * `UNIT.width / 2`, so the muzzle must at least reach the edge of the thrower's own
   * footprint. Overlapping the thrower *slightly* is expected and is what
   * `ownerGraceFrames` is for; being buried at his centre is not.
   */
  minMuzzleClearancePx: 10,
  /**
   * Projectile-vs-terrain overlap tolerated at the muzzle, in px.
   *
   * Zero tolerance is wrong: a boulder released beside a pillar it grazes by 1.8px is
   * completely safe, and refusing it would stop a pirate lobbing anything straight up
   * merely for standing next to something. What must never happen is *deep* burial, where
   * the resolver's separation axis flips and ejects the shot out the far side — that
   * starts at the slab half-thickness, `PHYSICS.minTerrainThickness / 2` = 12px.
   * `assertWeaponsAreSafe` holds this well below it.
   *
   * It is also the tolerance handed to the predictor for thrown weapons
   * (`TrajectoryOptions.contactTolerance`). The two MUST agree: when the clamp permitted
   * more overlap than the predictor forgave, every muzzle in the gap was simultaneously
   * legal and reported as an impact at frame 0 — a zero-length aim line, with the blast
   * circle drawn on the thrower, for a shot that flew away perfectly happily.
   */
  muzzleOverlapAllowancePx: 2.5,

  /** Player must grab within this radius of the active unit to start a drag. */
  grabRadiusPx: 46,
  /**
   * When false the player can start the drag anywhere on screen and the band is still
   * anchored to the unit. This is noticeably better with a mouse — precise grabbing is
   * fiddly and adds nothing — but `grabRadiusPx` is kept so it can be turned back on.
   */
  requireGrab: false,

  /** If true the unit flies *along* the drag instead of opposite to it. */
  invertDrag: false,
} as const;

/**
 * POINTER GESTURES — the same numbers for a mouse and for a finger.
 *
 * `requireGrab` is false, so a press anywhere on the play field slings the active pirate.
 * That makes a bare *tap* indistinguishable from a full-power launch, which on a
 * touchscreen is an accidental move waiting to happen — and it is also the only gesture
 * left over for "pick a different pirate", which had no pointer route at all (DF-01).
 *
 * So a gesture that never travels beyond `tapSlopPx` is a tap, and a tap never slings.
 * Measured in SCREEN pixels on purpose: the camera zooms towards `CAMERA.aimZoom` while a
 * drag is live, which drifts world coordinates under a perfectly still finger by several
 * pixels — enough to turn a tap into a launch at the far end of the arena.
 */
export const INPUT = {
  /** A press and release within this many screen px of each other is a tap. */
  tapSlopPx: 12,
} as const;

/**
 * How far beyond a mate's own box a tap still counts as picking him.
 *
 * DERIVED, not authored. Tap-to-select is the pointer-only replacement for the Tab key
 * (DF-01), so the pirate is an interactive target and the touch rule applies to him as
 * much as to a button. His collision box is `UNIT.width` = 20 logical px across, which is
 * 13.3 CSS px on a 360-tall phone — a third of the rule. The padding is therefore whatever
 * it takes to bring the SHORT axis of the tap box up to `MIN_TARGET_LOGICAL_PX`:
 *
 *     (MIN_TARGET_LOGICAL_PX - UNIT.width) / 2  =  (66 - 20) / 2  =  23
 *
 * It was 12, giving a 44x54 box that measured 29.3 CSS px. Widening it cannot cause an
 * accidental move: `releaseAim` only consults `unitAt` for a gesture that did NOT travel
 * beyond `tapSlopPx`, and `unitAt` returns the NEAREST mate, so overlapping boxes resolve
 * rather than collide.
 */
export const TAP_SELECT_PADDING_PX = Math.max(
  0,
  (MIN_TARGET_LOGICAL_PX - UNIT.width) / 2
);

/** Predictive aim line. Pure presentation, but it is most of the feel. */
export const AIM = {
  /** Simulated frames of trajectory to preview. 150 = 2.5s. */
  previewFrames: 150,
  /** Draw a dot every N simulated frames. */
  dotEveryFrames: 4,
  dotRadius: 2.6,
  /** Dots fade out along the path so the near-term arc reads strongest. */
  dotAlphaStart: 0.95,
  dotAlphaEnd: 0.18,
  /** Stop the preview at the first terrain contact and mark it. */
  stopAtImpact: true,
  impactMarkerRadius: 9,
  /** Rubber-band colours, lerped by power. */
  bandColorLow: 0x7fe3a1,
  bandColorHigh: 0xff5d5d,
  bandWidthPx: 3.5,
} as const;

// ---------------------------------------------------------------------------- weapons

/** How the tidal wave's shove is oriented. Implemented by `wavePush` in game/combat.ts. */
export type WavePushMode = 'sweep' | 'outward';

export type WeaponId = 'cherryBomb' | 'dynamite' | 'boulder' | 'crates' | 'tidalWave';

/** Display order in the weapon bar, and the order of the 1..5 keyboard shortcuts. */
export const WEAPON_ORDER: readonly WeaponId[] = [
  'cherryBomb',
  'dynamite',
  'boulder',
  'crates',
  'tidalWave',
];

/**
 * How the player commits the weapon. This is the actual reason these five were chosen:
 * three genuinely different input paths, not three flavours of bomb.
 */
export type WeaponKind =
  /** Slingshot a projectile. */
  | 'thrown'
  /** Click a spot in the world. */
  | 'placed'
  /** No aiming at all — it affects the whole arena. */
  | 'global';

/** When a thrown projectile resolves. */
export type DetonationRule =
  /** First contact with anything solid. */
  | 'impact'
  /** When it stops moving — it may bounce as much as it likes first. */
  | 'rest'
  /** It never explodes; its effect is purely kinetic. */
  | 'never';

interface WeaponCommon {
  id: WeaponId;
  name: string;
  /** One line for the weapon bar. */
  blurb: string;
  /** Keyboard shortcut label; index in WEAPON_ORDER + 1. */
  hotkey: string;
  /** Starting ammunition, per team. `Infinity` means never runs out. */
  ammo: number;
  /** UI accent colour. */
  tint: number;
}

/**
 * Damage that scales with how far a victim is *shoved*, rather than with proximity.
 * This is the boulder's whole identity, and the reason it kills by drowning.
 */
export interface ShoveTuning {
  /** Velocity delta (px/frame) handed to anything the boulder runs into. */
  impulse: number;
  /** Upward component, as a fraction of `impulse`. A boulder shoves; it does not launch. */
  upwardBias: number;
  /** Rolling speed at which the shove reaches full strength; it scales linearly below. */
  fullImpulseSpeed: number;
  /** Rolling speed above which it destroys crates and barrels outright. */
  smashSpeed: number;
  /** Damage per pixel the victim ends up displaced from where it was first struck. */
  damagePerPx: number;
  /** Displacement below this is a nudge and costs nothing. */
  deadZonePx: number;
  /** Ceiling, so a single boulder can never quite kill a full-health pirate outright. */
  maxDamage: number;
}

export interface ThrownWeapon extends WeaponCommon {
  kind: 'thrown';
  /** Collider radius. `assertWeaponsAreSafe` caps this against terrain thickness. */
  radius: number;
  density: number;
  restitution: number;
  friction: number;
  frictionAir: number;
  /** Scales SLING.throw speeds. Heavy ordnance leaves the hand slower. */
  throwSpeedScale: number;
  detonate: DetonationRule;
  /**
   * Frames after launch during which a contact with the *thrower* is ignored, so ordnance
   * does not go off in your own hands as it leaves the muzzle. Per-weapon because heavy,
   * slow ordnance clears the body later.
   */
  ownerGraceFrames: number;
  /** Safety net if it somehow never resolves (e.g. skims out over water). */
  fuseFrames: number;
  /** `rest`/`never` weapons cannot resolve before this many frames have passed. */
  armFrames: number;
  /** Consecutive near-still frames required before a `rest`/`never` weapon resolves. */
  restFrames: number;
  blast?: BlastTuning;
  shove?: ShoveTuning;
}

export interface PlacedWeapon extends WeaponCommon {
  kind: 'placed';
  /** Placements granted by a single weapon action. The turn extends until they are spent. */
  burst: number;
  /** How far from the active unit a placement may be made. */
  maxRangePx: number;
  /** Free space required around the placement, on top of the crate's own half-extents. */
  clearancePx: number;
}

export interface GlobalWeapon extends WeaponCommon {
  kind: 'global';
  /** Height of the wave crest above the waterline. Everything below it is caught. */
  crestHeightPx: number;
  /** How fast the front sweeps across the arena, px/frame. */
  sweepSpeed: number;
  /** Damage to the caster's own crew. Friendly fire is the entire point. */
  ownDamage: number;
  /** Damage to everyone else. */
  damage: number;
  /** Velocity delta handed to anything the front passes over. */
  pushX: number;
  pushY: number;
  /**
   * Which way that push points. See `wavePush` in `game/combat.ts`; the choice was made
   * by measurement, not taste (docs/decisions/0004-weapon-identity.md).
   */
  pushMode: WavePushMode;
}

export type Weapon = ThrownWeapon | PlacedWeapon | GlobalWeapon;

/**
 * The weapon table typed as the interface union rather than as its literal shape.
 *
 * `WEAPONS.dynamite.blast` is known to exist and is convenient in tests and tuning docs,
 * but `WEAPONS[someId]` is a union in which only *some* members carry a blast. Going
 * through here gives callers `blast?: BlastTuning` and forces them to handle the boulder,
 * which is the one weapon that does not explode.
 */
export function weaponOf(id: WeaponId): Weapon {
  return WEAPONS[id];
}

export const WEAPONS = {
  /**
   * The floor of the game. Infinite, weak, instant. Everything else is measured by how it
   * differs from this.
   */
  cherryBomb: {
    kind: 'thrown',
    id: 'cherryBomb',
    name: 'Cherry Bomb',
    blurb: 'explodes on impact',
    hotkey: '1',
    tint: 0xff6b6b,
    /** Infinite ammo — a player is never stuck with nothing. */
    ammo: Infinity,
    /** [S0] radius 9, not 7: r9 survives impacts to 24 px/frame vs r7's 19. */
    radius: 9,
    density: 0.0011,
    restitution: 0.18,
    friction: 0.5,
    frictionAir: 0.008,
    throwSpeedScale: 1.0,
    detonate: 'impact',
    ownerGraceFrames: 3,
    fuseFrames: 60 * 6,
    armFrames: 0,
    restFrames: 0,
    blast: { radius: 108, maxDamage: 11.2, knockbackPeak: 9.5 },
  },

  /**
   * DYNAMITE — the bank shot.
   *
   * It does not go off where you hit it; it goes off where it *stops*. High restitution
   * and low air drag mean it ricochets off walls and crates, so the tactical use is
   * throwing it *past* cover, into a hollow, or down a slope onto somebody you cannot see
   * directly. The largest blast in the game (DESIGN.md section 4) is what pays for that
   * unpredictability — and it is what makes it genuinely dangerous to your own crew.
   *
   * [S2] restitution 0.58 gives three or four readable bounces before it settles. Above
   * ~0.7 it skitters off the map; below ~0.4 it may as well be a cherry bomb.
   */
  dynamite: {
    kind: 'thrown',
    id: 'dynamite',
    name: 'Dynamite',
    blurb: 'bounces, blows up at rest — biggest blast',
    hotkey: '2',
    tint: 0xff9f43,
    ammo: 3,
    radius: 10,
    density: 0.0013,
    restitution: 0.55,
    friction: 0.42,
    frictionAir: 0.01,
    throwSpeedScale: 0.95,
    detonate: 'rest',
    /** Bigger and slower off the muzzle than a cherry bomb, so it needs longer to clear. */
    ownerGraceFrames: 6,
    fuseFrames: 60 * 8,
    /** Cannot go off in the first half-second, however softly it is dropped. */
    armFrames: 26,
    restFrames: 16,
    blast: { radius: 168, maxDamage: 16.8, knockbackPeak: 11.5 },
  },

  /**
   * BOULDER — the shove.
   *
   * No explosion at all. It rolls, and it damages by *displacement*: whatever it runs
   * into takes damage in proportion to how far it ends up from where it was first struck.
   * That inverts the usual aiming problem — you are not hunting a direct hit, you are
   * hunting a victim who is standing between you and a long drop, because the real kill
   * is the water.
   *
   * [S2] friction 0.26 against 0.9 terrain is the roll/slide balance; Matter's contact
   * takes min(a, b), so this value is what the contact actually uses. frictionAir 0.0016
   * is a fifth of the cherry bomb's, which is why it keeps going.
   */
  boulder: {
    kind: 'thrown',
    id: 'boulder',
    name: 'Boulder',
    blurb: 'rolls — damage scales with how far it shoves you',
    hotkey: '3',
    tint: 0x9aa5ad,
    ammo: 3,
    /**
     * 24px across, which is exactly `PHYSICS.minTerrainThickness` — the largest
     * projectile this game can safely have. `assertWeaponsAreSafe` enforces the cap.
     */
    radius: 12,
    /** Five times a cherry bomb: it has to win every collision it is in. */
    density: 0.0055,
    restitution: 0.06,
    friction: 0.44,
    frictionAir: 0.007,
    /** Heavy: it leaves the hand meaningfully slower, which shortens its range. */
    throwSpeedScale: 0.82,
    detonate: 'never',
    ownerGraceFrames: 8,
    fuseFrames: 60 * 12,
    armFrames: 20,
    /** Long, because "stopped rolling" happens later than "stopped bouncing". */
    restFrames: 30,
    shove: {
      /**
       * [S2] A pirate's friction is 0.85 against 0.9 terrain, so he grips hard: at an
       * impulse of 9 a struck pirate slid barely 20px and took 2 damage, which is not a
       * weapon. 12.5 with a little lift bowls him 60-140px, which is the whole point.
       */
      impulse: 12.5,
      /** Enough lift to break the grip and tumble him, not enough to read as a blast. */
      upwardBias: 0.22,
      /** [S2] Reached quickly into the roll, so a rolling stone hits at full weight. */
      fullImpulseSpeed: 4.0,
      /**
       * [S2] Rolling speed above which it destroys crates and barrels outright. 3.5
       * px/frame is ~210 px/s — still visibly rolling. At 5.0 a boulder that had rolled
       * 60px past its landing point was already too slow to break anything, which lost
       * the weapon its "clears cover in a straight line" identity.
       */
      smashSpeed: 3.5,
      damagePerPx: 0.22,
      deadZonePx: 8,
      /** Under UNIT.maxHp: a boulder alone never kills. The drop does the killing. */
      maxDamage: 20,
    },
  },

  /**
   * CRATES — the only defensive item.
   *
   * One weapon action places `burst` of them, so the turn extends until they are spent or
   * forfeited. They are solid, stackable and destructible, they block shots, and they
   * finally give the Stage 0 stacking physics an actual purpose.
   */
  crates: {
    kind: 'placed',
    id: 'crates',
    name: 'Crates',
    blurb: 'place 3 — solid cover, destroyed by any hit',
    hotkey: '4',
    tint: 0xc8913f,
    ammo: 6,
    burst: 3,
    /**
     * The original allowed placement anywhere valid. A range limit keeps it a local,
     * tactical decision instead of a way to wall the enemy in from across the map.
     */
    maxRangePx: 300,
    clearancePx: 3,
  },

  /**
   * TIDAL WAVE — the panic button, and the only weapon that is a real decision.
   *
   * It sweeps the bottom of the arena at a fixed height and hits EVERYONE, including your
   * own crew (23 vs 24, from DESIGN.md section 4 — a 28 HP pirate survives exactly one).
   * High ground is safe, which is precisely what makes vertical positioning matter.
   *
   * [S2] crestHeightPx 258 puts the crest at y=406 in the shipped arena: the beaches, the
   * rock ledges and the stepping stones are caught; the wreck deck, both high platforms
   * and the crow's nest are not. Both starting formations have exactly one unit on each
   * side of that line, so on turn one it is a clean one-for-one trade.
   */
  tidalWave: {
    kind: 'global',
    id: 'tidalWave',
    name: 'Tidal Wave',
    blurb: 'sweeps the low ground — hits EVERYONE',
    hotkey: '5',
    tint: 0x5ec8f0,
    ammo: 1,
    crestHeightPx: 258,
    sweepSpeed: 13,
    ownDamage: 23,
    damage: 24,
    pushX: 6.5,
    pushY: -3.2,
    /**
     * [S2] MEASURED, not chosen by taste, on the shipped arena with both crews casting —
     * see docs/decisions/0004-weapon-identity.md.
     *
     * `sweep` (push along the front's travel) shoves the low crew inland, and lands on the
     * designed 23/24 exactly: caster's crew 5 HP, enemy's 4 HP, nobody drowns, either way
     * round. `outward` sounds more physical but is worse here — the low spawns sit only
     * ~104px from their own island's outer edge, so it pushes the caster's own pirate off
     * the map.
     *
     * The asymmetry originally blamed on this knob was not this knob: the wave was
     * *destroying* every prop it washed over, detonating both beaches' barrels, and the
     * front reaches the caster's crew before their barrels but the enemy's barrels before
     * their crew. Fixed at the source in `stepWave`.
     */
    pushMode: 'sweep',
  },
} satisfies Record<WeaponId, Weapon>;

/** Starting inventory is per *team*: in multiplayer both crews get identical loadouts. */
export function startingAmmo(): Record<WeaponId, number> {
  const out = {} as Record<WeaponId, number>;
  for (const id of WEAPON_ORDER) out[id] = WEAPONS[id].ammo;
  return out;
}

/**
 * CONTESTED TREASURE DROPS.
 *
 * A chest lands mid-match, is announced before it can be taken, and is collectible by
 * EITHER crew by touching it — including mid-sling. It pays out ammunition for finite
 * weapons only, up to a per-weapon cap.
 *
 * Three things this deliberately is NOT, because the milestone excludes them (execution
 * contract section 3): a currency, a shop, and a progression economy. A chest hands over
 * rounds of a weapon the crew already owns. Nothing is unlocked, nothing is bought, and
 * nothing persists past the match.
 *
 * The one hard product rule: **the Cherry Bomb is never a reward.** It is the infinite
 * safety net that guarantees no player is ever stuck with nothing (`assertAiIsSane` leans
 * on the same fact for the AI), so "+2 Cherry Bombs" is not a reward, it is a no-op with a
 * fanfare. `assertTreasureIsSafe` refuses to start if the table ever names it.
 */
export const TREASURE = {
  /**
   * Named stream forked off the simulation's own PRNG. This is the activation point for
   * DF-17 / ADR 0008: the reserved `Simulation.rng` gets its first real consumer here.
   * `fork()` reads the parent's state without advancing it, so adding this stream cannot
   * shift the AI's sequence.
   */
  rngLabel: 'treasure',

  /**
   * WHEN. An authored window, not a fixed turn.
   *
   * The drop turn is drawn once, at construction, from `[firstTurn, lastTurn]`. Drawing it
   * up front rather than rolling a per-turn chance is what makes "deterministic spawn
   * timing for an explicit seed" a property a test can assert directly instead of a
   * distribution it has to sample.
   *
   * `turnNumber` counts TEAM turns, not rounds, so turn 3 is the second crew's second
   * outing. The window is early because it has to be: the AI bench measures matches that
   * finish in 4.8 turns at `hard vs hard` on Powder Run, and a chest nobody ever sees is
   * not a contested objective.
   */
  firstTurn: 3,
  lastTurn: 8,
  /**
   * If no valid location can be found on the drawn turn, the drop retries at the start of
   * each later turn until this one. Without it, an unlucky board state silently cancels
   * the whole feature for that match.
   */
  retryUntilTurn: 12,
  /** Chests per match. One. More than one turns a contested objective into a supply line. */
  dropsPerMatch: 1,

  /**
   * THE CHEST. Half-extents in px; it is drawn and collided as an axis-aligned box.
   *
   * Deliberately a little wider than it is tall so it reads as a chest at a glance and so
   * touching it during a sling is forgiving.
   */
  halfWidthPx: 17,
  halfHeightPx: 13,

  /**
   * ANNOUNCEMENT. The marker and the fanfare play first; the chest cannot be taken until
   * the countdown expires.
   *
   * 66 frames is 1.1s at the fixed 1/60 step — long enough to see where it landed and
   * shorter than the AI's own 1.2-1.9s thinking pause, so the computer never gets to act
   * on a chest the human has not been shown yet.
   */
  announceFrames: 66,

  /**
   * COLLECTION. How much a pirate's own box is grown by when testing the touch.
   *
   * Zero would require pixel-exact contact, which is unreadable at a sling's speed; this
   * is the same forgiveness idea as `HUD.hitPaddingPx`, applied to the world.
   */
  collectPaddingPx: 4,

  /**
   * WHERE. The table-driven validity rules, in `src/game/treasure.ts`.
   *
   * Candidates are generated by walking each terrain slab's top surface at
   * `candidateStepPx` and sitting the chest on it, then filtered through every rule in
   * `TREASURE_RULES`. Nothing is placed that a rule has not passed.
   */
  candidateStepPx: 8,
  /**
   * Clear space demanded around the chest, on top of its own half-extents. Same idea and
   * same value as `WEAPONS.crates.clearancePx`.
   */
  clearancePx: 3,
  /**
   * Slab left on BOTH sides of the chest, so it never perches on a lip.
   *
   * Tied to `AI.move.minFootingPx` by `assertTreasureIsSafe`, and that link is the point:
   * a chest may only sit where a pirate is allowed to land, or the game would be inviting
   * a crew onto ground its own movement solver refuses.
   */
  minFootingPx: 26,
  /** Vertical gap between the chest's underside and the slab it rests on. */
  restGapPx: 0,
  /**
   * How far below the chest a live prop may not be. A chest resting over a crate stack is
   * one cherry bomb away from falling in the sea, which is the "unstable prop stacks"
   * clause of the acceptance criteria.
   */
  propClearanceBelowPx: 120,

  /**
   * CONTEST. Both crews must have a plausible route, and the chest should not be parked in
   * somebody's back garden.
   *
   * `reachRadiusPx` is a straight-line reachability prefilter measured from each team's
   * living units — a hard rule, so a chest is never dropped where one crew simply cannot
   * go. `balanceShortlist` then keeps the most even candidates and draws from those, which
   * is what turns "legal" into "contested".
   */
  reachRadiusPx: 620,
  balanceShortlist: 12,

  /**
   * The one-sling reachability sweep, used to check the shortlist (see
   * `reachableInOneSling`).
   *
   * Straight-line distance is not reachability. Crow's Perch's most evenly-placed ground is
   * its summit, which DF-20 measured as unreachable in one sling from either spawn — a
   * chest there passed every distance rule and was collected in **0 of 8** matches. This
   * sweep asks the real question through the real predictor.
   *
   * Deliberately coarser than the AI's own search grid: it is answering "is there any way
   * at all", not "what is the best way", and it runs once per match rather than once per
   * turn.
   */
  reach: {
    minElevationDeg: 10,
    maxElevationDeg: 85,
    elevationStepDeg: 5,
    dragSteps: 8,
    /** Passed to the predictor so a flight that ends in the sea is not counted as a route. */
    waterLine: WORLD.waterLine,
  },

  /**
   * THE REWARD TABLE.
   *
   * Finite weapons only. `weight` is a relative draw weight, `amount` is rounds granted,
   * `cap` is the ceiling the team's stock is clamped to. Caps sit one full reward above
   * the starting stock, so a chest is always worth taking on a fresh crew and never turns
   * into a stockpile.
   *
   * Read the caps against `WEAPONS[id].ammo`: dynamite 3 -> 5, boulder 3 -> 5,
   * crates 6 -> 9, tidal wave 1 -> 2.
   */
  rewards: [
    { weapon: 'dynamite', amount: 2, cap: 5, weight: 3 },
    { weapon: 'boulder', amount: 2, cap: 5, weight: 3 },
    { weapon: 'crates', amount: 3, cap: 9, weight: 2 },
    { weapon: 'tidalWave', amount: 1, cap: 2, weight: 1 },
  ] as const satisfies readonly { weapon: WeaponId; amount: number; cap: number; weight: number }[],

  /**
   * WHAT THE COMPUTER MAKES OF IT.
   *
   * These join `AI.move`'s landing score, which runs roughly -30..+50 for viable
   * candidates. They are sized against THAT scale, not against the throw scale: whether a
   * shot beats a chest is already decided structurally, one level up, by
   * `beginMoveStage`'s `AI.score.holdPosition` gate, which does not even search for a move
   * when a shot worth taking exists.
   *
   * Every factor below is a MULTIPLIER on `maxBonus` in [0,1], so no combination of them
   * can produce a bonus large enough to out-vote `AI.move.waterPenalty` or to survive the
   * `AI.move.minFootingPx` hard filter — both of which run before this term is ever
   * reached. That is the mechanical form of "it must not sacrifice a pirate merely because
   * treasure exists".
   */
  ai: {
    /**
     * Ceiling on the whole treasure term. Comparable to `AI.move.edgePenalty` (26): enough
     * to redirect a reposition, not enough to buy a bad landing.
     */
    maxBonus: 22,
    /**
     * Whether a landing collects is decided by `treasureWouldCollect` — the SAME predicate
     * the simulation uses — rather than by a radius of the AI's own.
     *
     * There used to be a `pickupRadiusPx` of 46 here. It was a second model of a rule, and
     * it cost two stalled matches in `ai:bench:all`: the real collection box tops out at
     * 31px horizontally, so landings between 31px and 46px scored as a pickup and delivered
     * nothing, and the computer chased one chest for 36 consecutive turns. The lesson is
     * the project's oldest one — do not restate a rule, call it.
     */
    /**
     * Beyond an actual pickup, credit decays linearly to zero across this distance. This is
     * the gradient the move search climbs — without it a chest is invisible to every
     * candidate that does not land exactly on it. Same purpose as `AI.score.graze`.
     */
    approachRadiusPx: 300,
    /** Credit for merely closing on the chest, as a fraction of `maxBonus`. */
    approachShare: 0.35,
    /**
     * How many times one crew will commit a move for the same chest before giving up on it.
     *
     * The computer has no memory of a plan that did not work, and a chest is a *static*
     * attractor — unlike an enemy, it does not move away and stop being the best idea. So
     * any move the AI believes in but cannot deliver becomes an identical decision, every
     * turn, forever.
     *
     * PROVEN TO FAIL: without this, `ai:bench:all` stalled `powder-run normal vs easy` seed
     * 8 at the 80-turn cap after **36** consecutive treasure moves. The underlying cause is
     * a predictor/solver divergence on weak slings (recorded as DF-22): a 13.3px drag was
     * predicted to travel 47px and delivered 2.6px, so the pirate never arrived. Three
     * attempts is enough to be unlucky twice and not enough to hang a match, and giving up
     * on a chest you keep failing to reach is also just better play.
     */
    maxAttempts: 3,
    /**
     * Minimum height a predicted sling must rise before its landing may earn treasure
     * credit at all.
     *
     * The ballistic predictor models no sliding friction, so a weak nearly-horizontal
     * launch is predicted to skim a long way down a flat deck while the real body stops in
     * about a pixel. Ordinarily that costs nothing, because the movement score is smooth
     * and some other candidate wins. With a chest as a fixed attractor the unreachable skim
     * became the unique best move and the AI replanned it every turn until the match hit
     * its turn cap. Measured: a 13.3px drag on Powder Run predicted a 47px travel and
     * delivered 1.5px.
     */
    minAirbornePx: 8,
    /**
     * HARD ZERO: a landing this close to a living enemy earns no treasure credit at all.
     * Standing next to the guns for a box of dynamite is how a pirate dies holding it.
     * Defaults to the cherry bomb's blast radius plus a margin.
     */
    enemyReachPx: 140,
    /**
     * The chest is worth less when the enemy is closer to it than we are — they will
     * simply take it first. Credit falls off to zero once they are this much nearer.
     */
    contestFalloffPx: 260,
    /** Treasure credit is scaled down as the landing approaches the waterline. */
    waterSafetyPx: 150,
  },
} as const;

/** Turn structure and settle detection. */
export const TURN = {
  /**
   * A body counts as settled when Matter reports isSleeping, or when it has been slower
   * than `settleSpeed` for `settleFrames` consecutive frames. The second condition is a
   * backstop for bodies resting on a slope, which can creep below the sleep threshold's
   * motion bias without ever sleeping.
   */
  settleSpeed: 0.14,
  settleFrames: 24,
  /** Minimum frames a turn phase runs before settle checks begin. */
  minResolveFrames: 12,
  /**
   * Hard ceiling on any resolve phase. Guards the original game's documented
   * anchor-never-lands bug: something in permanent free fall never sleeps.
   */
  maxResolveFrames: 60 * 9,
  /** Pause between a turn ending and the next team getting control, in ms. */
  handoverDelayMs: 700,
} as const;

export const CAMERA = {
  lerp: 0.09,
  /** Extra zoom-out while the player is dragging, so the arc fits on screen. */
  aimZoom: 0.94,
  idleZoom: 1.0,
  /** Pulled well back for the tidal wave — the whole point is watching it come. */
  waveZoom: 0.66,
  zoomLerp: 0.06,
  /**
   * Turn handover. The camera is "settled on the next crew" once it is within
   * `handoverCentrePx` of the unit on both axes and within `handoverZoomEpsilon` of
   * `idleZoom`; that is the moment input unlocks and the dead time is recorded.
   * `handoverLerp` is the floor applied to `lerp` and `zoomLerp` while framing, so the
   * handover converges faster than ordinary following. These govern how long the player
   * waits between turns, which is a gameplay-pacing figure, not a rendering detail.
   */
  handoverCentrePx: 10,
  handoverZoomEpsilon: 0.005,
  handoverLerp: 0.3,
} as const;

export const AUDIO = {
  defaultVolume: 0.55,
  /** Procedural, so the single-file release has no audio assets to inline or fetch. */
  startMuted: false,
  volumeStep: 0.1,
} as const;

/**
 * INTERFACE LAYOUT.
 *
 * All of it, in one place, in screen pixels against `VIEW`. The HUD is drawn by a second
 * camera (`uiCam`) precisely so that camera zoom cannot touch it, which means these are
 * real pixels and stay real pixels.
 *
 * Nothing here fixes "the buttons are hard to click". That was a geometry bug — the hit
 * areas were displaced half a button to the left — and it is fixed in `setHitArea` in
 * `src/ui/kit.ts`. `hitPaddingPx` is a separate, additive usability choice: Fitts's law,
 * so a near-miss on a correctly positioned target still lands. It could not have fixed the
 * displacement, because padding enlarges a region without moving it.
 */
export const HUD = {
  /** How far beyond its art a correctly positioned button still counts as clicked. */
  hitPaddingPx: 8,
  /** Hover raises a button by this much, and a press pushes it down by half. */
  hoverLiftPx: 2,

  /** Anything above this is interface, not play field. */
  topBarHeight: 58,
  /** Centre line of the turn banner, above the action rail. Both fit inside the strip. */
  bannerY: 14,
  /** Anything below `VIEW.height - this` is interface. */
  bottomBarHeight: 118,

  minimap: {
    x: 12,
    y: 12,
    width: 168,
    /** Derived from the arena aspect ratio in `ArenaScene`; this is the cap. */
    height: 92,
    /** Radius of a unit dot. The active unit gets a ring on top. */
    unitDotRadius: 3,
    propDotRadius: 2,
    /** Barrels and crates, per DESIGN.md section 9. */
    propColor: 0xf2c14e,
    frameAlpha: 0.9,
  },

  /** Round icon buttons, top-right: sound, menu, and Cancel's neighbours. */
  iconButton: {
    radius: 21,
    /**
     * Art-edge to art-edge. Chosen so the two hit CIRCLES are exactly
     * `MIN_TARGET_LOGICAL_PX` apart centre to centre and therefore only touch: at radius
     * 21 the art is 42 wide, so 66 - 42 = 24. Any smaller and the sound button's inflated
     * target would sit over the menu button's art, which is worse than a small target
     * because it mis-fires rather than merely missing.
     */
    gap: 24,
    marginRight: 14,
    y: 30,
  },

  /**
   * The "End turn" pill and the Cancel pill, left of the icon buttons.
   *
   * Both are NARROWER and TALLER than they were (104x34 / 96x34). The height went up
   * because 34 + 2*8 of padding is 50 logical px, which is 33.3 CSS px on a 360-tall
   * phone and fails the touch rule outright; the width came down to buy the space the
   * taller targets need, because the top strip has to carry the action rail as well and
   * the two were 3 px from overlapping once the targets were made legal.
   *
   * Cancel is visible only while a weapon is armed or a drag is live — it is the
   * on-screen equivalent of Escape and of the Space "sling instead" hotkey, both of which
   * were keyboard-only (DF-01).
   */
  endTurn: { width: 84, height: 36 },
  cancel: { width: 76, height: 36 },

  /**
   * THE ACTION RAIL — `1 MOVE (optional) -> 2 ATTACK`.
   *
   * This replaces a dense status sentence that read "drag from your pirate to sling him
   * ... move: ready". Two labelled steps, each visibly available -> active -> spent, say
   * the same thing without asking anybody to parse a paragraph mid-turn.
   *
   * The two pills sit INSIDE `topBarHeight`, which the pointer test already treats as
   * interface, so the rail adds no new dead zone over the play field. That matters: a
   * pirate on the crow's nest can sit high on screen, and a pirate you cannot tap because
   * a readout is drawn over him would have undone the whole point of tap-to-select. Only
   * the caption — plain text, nothing to press — hangs below the band.
   */
  actionRail: {
    /** Centre line of the pills, from the top of the view. */
    y: 42,
    stepWidth: 134,
    stepHeight: 26,
    /** Gap between the two steps, which is where the arrow is drawn. */
    gap: 20,
    arrowWidth: 12,
    arrowHeight: 9,
    /** The consequence line, directly under the rail. */
    captionOffsetY: 20,
  },

  /** Team health, bottom corners, with a circular portrait as the endcap. */
  teamBar: {
    portraitRadius: 27,
    marginX: 14,
    width: 152,
    height: 20,
    /** Gap between the portrait and the bar. */
    gap: 8,
    /** Centre line of the whole block, from the bottom of the view. */
    centreFromBottom: 64,
    /** Below this fraction the bar turns red regardless of team colour. */
    dangerFraction: 0.25,
    /** One pip per pirate in the original roster, filled while he lives. */
    pipRadius: 3,
    pipSpacing: 13,
  },

  weaponBar: {
    buttonWidth: 90,
    buttonHeight: 58,
    gap: 8,
    iconSize: 22,
    /** Centre line, from the bottom of the view. */
    centreFromBottom: 64,
  },

  /** The "P1"/"P2" plaque above the active pirate. Drawn in WORLD space. */
  activeMarker: {
    width: 30,
    height: 19,
    /** Above the unit's centre. Clears his own little health bar, which sits at -33. */
    riseAbovePx: 56,
    /** Peak-to-peak bob, and its period in ms. */
    bobPx: 3,
    bobPeriodMs: 1400,
    arrowWidth: 11,
    arrowHeight: 8,
  },

  /** Status line (what a click does now) and the keyboard hint, from the bottom. */
  statusFromBottom: 114,
  hintFromBottom: 20,
} as const;

/**
 * THE TURN RULE, in one sentence, used verbatim everywhere it is explained.
 *
 * The simulation has always permitted firing before moving — `TurnController.canFire()` is
 * true in `awaitMove` — and doing so forfeits the move, because `_hasFired` latches and
 * `canMove()` reads it. Some of the shipped copy implied the opposite: the instructions
 * screen numbered the turn `1 ... 2 ... 3` and only corrected itself in a later footer.
 *
 * One string, imported by the HUD and by "How to play", so the two can never drift.
 */
export const TURN_RULE = {
  /** The whole rule. Used under the action rail and on the instructions screen. */
  sentence: 'Move if you want to, then attack. Attacking ends your turn and gives up any unused move.',
  /** Shown the moment a weapon is armed while the move is still available. */
  skipWarning: 'Attack now to skip your move.',
  /** The two rail steps, in order. */
  moveStep: 'MOVE (optional)',
  attackStep: 'ATTACK',
} as const;

/**
 * ONBOARDING — the first five minutes.
 *
 * A presentation-only director. It *observes* the simulation and the player's intents and
 * draws over the top; it cannot grant an action, change a rule, or touch a gameplay RNG
 * stream. Everything below is either a duration, a distance, or a string.
 *
 * It is deliberately not a scripted tutorial level: it points at the pirate, mimes the
 * pull-back once, and gets out of the way the moment the player does the thing.
 */
export const ONBOARDING = {
  /**
   * The coach only speaks during the player's first match, and only while the match is
   * this young. Past it, a player who is still lost is better served by "How to play".
   */
  maxTurnNumber: 4,
  /** Radius of the ring drawn around the pirate the coach is pointing at. */
  ringRadiusPx: 32,
  /** Peak-to-peak pulse on that ring, and its period in ms. */
  ringPulsePx: 7,
  ringPeriodMs: 1150,
  /** Length of the mimed pull-back, and how long one full mime takes. */
  demoDragPx: 76,
  demoPeriodMs: 2100,
  /** Direction of the mimed pull, in degrees. Down and behind him, as a real drag is. */
  demoAngleDeg: 152,
  /** Dots along the mimed launch arc. */
  demoArcDots: 12,
  demoArcRisePx: 46,
  /** Fade in/out of the whole coach layer, in ms. */
  fadeMs: 320,
  /** How long the "step 2" highlight stays on the weapon bar after a move lands. */
  attackHighlightMs: 6000,

  /**
   * The coach's caption, in SCREEN space.
   *
   * It sits above the bottom bar rather than following the pirate: a caption pinned to a
   * body that is about to be flung across the arena is a caption you read twice.
   */
  captionX: 480,
  captionY: 344,
  asideOffsetY: 20,
  /** The scrim behind the caption, so gold text stays readable over sunlit sand. */
  captionPadX: 12,
  captionPadY: 5,
  captionPlateH: 28,

  /** The arrow that points down at the Cherry Bomb button, and the ring around it. */
  pointerRiseAbovePx: 40,
  pointerRingWidthPx: 100,
  pointerRingHeightPx: 66,

  /**
   * Every string the coach can say. One sentence each — a paragraph is the thing this
   * whole session exists to remove.
   */
  copy: {
    pickUp: 'Drag away from your pirate and let go.',
    aiming: 'Let go to launch. Tap without dragging to cancel.',
    attack: 'Now tap a weapon, then drag to throw it.',
    armed: 'Drag from your pirate to throw it.',
    throwing: 'Let go to throw it.',
    tapMate: 'Tap another of your crew to switch to him.',
  },
} as const;

export const TEAMS = [
  { id: 0, name: 'Red Crew', color: 0xd94f4f, accent: 0xffd9d9 },
  { id: 1, name: 'Blue Crew', color: 0x4f8fd9, accent: 0xd9e8ff },
] as const;

// ---------------------------------------------------------------------------- the AI

/** Hot seat, or one human against the computer. */
export type GameMode = 'hotseat' | 'cpu';

export type Difficulty = 'easy' | 'normal' | 'hard';

/** Menu order, and the order `assertAiIsSane` checks monotonicity in. */
export const DIFFICULTIES: readonly Difficulty[] = ['easy', 'normal', 'hard'];

/**
 * Which team the computer plays when the mode is `cpu`. Team 0 is always the human, so
 * the crew colours and the HUD read the same way in both modes.
 */
export const CPU_TEAM = 1;

export interface DifficultyTuning {
  label: string;
  blurb: string;
  /**
   * Coarse-grid elevation step, in degrees. This is difficulty layer 2 of 3: a coarser
   * grid does not merely aim worse, it *misses whole shots* — a gap that only exists at
   * one elevation is invisible to a 10-degree sweep.
   */
  elevationStepDeg: number;
  /** Coarse-grid drag-length samples between the dead zone and full power. */
  dragSteps: number;
  /**
   * Difficulty layer 3: whether the local hill-climb runs at all, and how many passes.
   * Easy never refines, so it fires whatever the coarse grid happened to land on.
   */
  refinePasses: number;
  /**
   * Difficulty layer 1: gaussian-ish noise added to the chosen launch, in radians.
   * Reference values (DESIGN.md, `squeak-and-destroy`): ~7deg / ~2.9deg / ~0.6deg.
   */
  angleErrorRad: number;
  /** The same, as a fraction of drag length. */
  powerError: number;
  /**
   * Probability of deliberately fluffing a shot completely. The original's AI was
   * described as fluctuating "between flawless play and utter stupidity" (DESIGN.md
   * section 12), and reproducing that is what makes Easy winnable and fun rather than
   * merely weak.
   */
  fluffChance: number;
  /** How much the angle error is multiplied by when a shot is fluffed. */
  fluffMultiplier: number;
  /** Whether it picks which of its pirates takes the turn, or just takes whoever is up. */
  choosesUnit: boolean;
  /** Whether it may reposition before firing. */
  repositions: boolean;
  /**
   * Weapons it will consider. Everyone gets the cherry bomb — it is infinite, so this is
   * what guarantees the AI is never stuck with nothing (`assertAiIsSane` enforces it).
   */
  weapons: readonly WeaponId[];
}

/**
 * THE AI.
 *
 * Every number the computer opponent uses. It scores shots by *outcome* — predicted
 * damage to the enemy, minus a much heavier weight on damage to its own crew — and never
 * by "how close did it land", which is what makes it read as playing the game rather than
 * as aiming at a dot.
 *
 * The AI drives `previewSling()` as its world model. It does not step the Matter world and
 * it does not carry a second predictor: the aim line, the shot and the AI's opinion of the
 * shot are all the same arithmetic, so a shot the preview calls `blocked` is one the AI
 * never even scores. See docs/decisions/0007-ai-shot-model.md for what that model can and
 * cannot see, and for the measurements the dynamite and boulder numbers below come from.
 */
export const AI = {
  /**
   * Pacing. An AI that fires the instant its turn starts reads as broken rather than as
   * fast — the player never sees a decision happen. DESIGN.md calls for 1.2-1.9s.
   */
  pace: {
    thinkMinMs: 1200,
    thinkMaxMs: 1900,
    /** A shorter pause before the second half of the turn; it has already "decided". */
    secondThoughtScale: 0.55,
    /** How long the aim line is shown before the shot is released. */
    telegraphMs: 620,
    /** Pause between the placements of a multi-shot weapon. */
    burstGapMs: 420,
    /** Pause before forfeiting, so a forfeit does not look like a crash. */
    forfeitMs: 700,
  },

  /**
   * The coarse search space. Drags are parameterised as (side, elevation, length), which
   * is the same space the player's hand moves through: elevation is the angle of the drag
   * below horizontal, and the launch comes out opposite it.
   */
  search: {
    minElevationDeg: 2,
    maxElevationDeg: 88,
    /** Just past `SLING.deadZonePx`, so no sampled drag is ever cancelled as a mis-click. */
    minDragPx: 14,
    maxDragPx: 165,
    /** Hill-climb window as a fraction of the coarse step, halved each pass. */
    refineShrink: 0.5,
    /**
     * HARD CEILING on preview evaluations per decision. The search is bounded by its grid
     * anyway; this is the guarantee that it is bounded *whatever* the grid says, so no
     * tuning change can make the AI hang the browser mid-turn.
     */
    maxPreviews: 12000,
    /**
     * How much of the search runs in one frame.
     *
     * The whole search on Hard is most of a second of arithmetic, and a browser that stops
     * for most of a second reads as a game that has crashed — which is exactly the
     * impression the 1.2-1.9s thinking pause exists to avoid. So it is sliced across the
     * frames of that pause. At 60fps a 1.2s pause is 72 frames, which is comfortably more
     * than the whole search needs at this rate.
     */
    previewsPerTick: 90,
    /** Hard ceiling on candidate placements considered for a crate. */
    maxPlacements: 240,
    /**
     * How many candidates per weapon survive the coarse grid into the robustness stage.
     *
     * Keeping runners-up is the whole point: the robustness pass needs something to prefer
     * over a knife-edge shot, and the second-best candidate on the grid is usually a
     * broader, duller version of the best one.
     */
    shortlistSize: 4,
  },

  /**
   * SCORING — the part that makes it look like it is thinking.
   *
   * `net = foe*1.0 - self*2.4 - aimDistance*0.14`, from DESIGN.md. The heavy self weight
   * is not politeness: friendly fire is fully on and blast radii are large, so without it
   * the AI reliably kills its own crew with its own dynamite.
   */
  score: {
    foeDamage: 1.0,
    /** Why it does not blow up its own pirates. */
    selfDamage: 2.4,
    /**
     * Per pixel from the detonation point to the NEAREST enemy — not to one nominated
     * target. Measuring to a single nominated target makes every shot at the *other*
     * enemy look terrible, which matters here because the arena is 1440px wide and holds
     * two enemies. Damage still dominates wherever damage is possible, because damage is
     * only possible at short distances, where this term is small.
     */
    aimDistance: 0.14,
    /**
     * A kill is worth more than the health it removes: it takes a whole future turn off
     * the board. Above `UNIT.maxHp` so finishing a wounded pirate beats chipping a fresh
     * one.
     */
    foeKill: 34,
    /** Correspondingly ruinous. This is what stops "I can kill two of theirs and one of mine". */
    selfKill: 120,
    /**
     * Graze credit for the closest approach of the flight path to an enemy, so a near
     * miss scores above an air shot and the search has a gradient to climb even where
     * nothing does damage.
     */
    graze: 4.0,
    grazeRadiusPx: 110,
    /** A shot that ends in the sea, or never lands at all, achieves nothing. */
    wasted: -8,
    /** Small credit for clearing cover, and for setting off an enemy-side barrel. */
    propKill: 0.8,
    /**
     * What it costs to spend one round of a finite weapon, at the crew's STARTING stock.
     *
     * Purely a tie-break in favour of the infinite cherry bomb: without it the AI empties
     * its three sticks of dynamite into chip damage in the opening turns and then has
     * nothing left for the endgame. See `AI.ammo` for the factors that scale it — a flat
     * cost was DF-24, and it is why collecting a chest did not change what the computer
     * spent.
     */
    ammoCost: 2.5,
    /**
     * Below this, the best available shot is not worth taking on its own terms and the AI
     * prefers a defensive or repositioning play. Roughly "a graze and nothing else".
     */
    worthTakingShot: 2.0,
    /**
     * Above this the AI already has a shot worth taking and will not risk repositioning
     * first. Roughly "half a cherry bomb landing on somebody".
     */
    holdPosition: 6.0,
  },

  /**
   * THE PRICE OF A ROUND — DF-24.
   *
   * `bestThrow` used to subtract a flat `score.ammoCost` from any finite weapon, so a crew
   * holding five sticks of dynamite priced the fifth exactly as it priced its last one.
   * Measured consequence over 324 benched matches: finite-weapon throws ran at 0.154/turn
   * BEFORE a crew collected a chest and **0.110/turn after** — collecting ammunition made
   * the computer spend *less*, on a thin post-collection sample. A chest was therefore
   * worth more to a human, who can see the number go up and choose to spend it.
   *
   * Five factors, and each one is a multiplier on `score.ammoCost` so the tie-break keeps
   * its original meaning at the starting locker:
   *
   *  1. REMAINING STOCK. The last stick is not the third stick. Cost scales with
   *     `referenceStock / stock`, clamped, so a topped-up crew prices a round cheaply and a
   *     crew down to one prices it dearly.
   *  2. CAP HEADROOM. A crew already at the treasure cap for a weapon cannot be topped up
   *     any further, so hoarding buys it nothing and the round gets cheaper.
   *  3. TACTICAL OPPORTUNITY. You never regret the stick that finished somebody. A shot
   *     that kills is priced at a fraction.
   *  4. WEAPON UTILITY, expressed as damage actually predicted rather than as a per-weapon
   *     constant — a boulder that drops a pirate in the sea and a stick that removes half a
   *     health bar are both worth their round, and the scorer already knows which is which.
   *  5. WASTE RISK. A round spent on chip damage is the thing the flat cost existed to
   *     prevent, so a low-damage shot pays MORE than the base cost, not less.
   */
  ammo: {
    /** The stock at which `score.ammoCost` applies unmodified: the starting locker. */
    referenceStock: 3,
    /** Floor and ceiling on the scarcity multiplier, so no stock level prices a round at 0. */
    minScarcity: 0.4,
    maxScarcity: 2.4,
    /** Multiplier once the crew is at or above the treasure cap for that weapon. */
    atCapScale: 0.5,
    /** Multiplier for a shot that kills an enemy and none of its own. */
    killScale: 0.15,
    /**
     * Predicted enemy damage, in HP, at which a shot is unambiguously "worth a round".
     * A pirate has 28 HP, so this is a quarter of a health bar.
     */
    worthwhileDamage: 7,
    /** The most a low-damage shot can be marked up by the waste-risk factor. */
    maxWasteScale: 2.0,
  },

  /**
   * The movement solver. Same search, same `previewSling`, scored on where the pirate
   * ENDS UP instead of on what blows up — one solver, two uses, mirroring how the game's
   * own physics is arranged.
   */
  move: {
    /**
     * Per pixel of progress TOWARDS THE PREFERRED BAND — `|d0 - ideal| - |d - ideal|`, not
     * raw distance closed.
     *
     * It used to credit `d0 - d`, which reads as "getting nearer is good" and is wrong at
     * short range in a way that produced an unwinnable position. Measured: `two-sisters`,
     * `bench-easy-easy-4`, turn 40 onwards — two survivors on 6.8 and 1.4 HP ended up 31px
     * apart on the mast platform. Neither could fire, because a cherry bomb's 108px blast
     * at 31px kills the thrower too and `selfKill` is -120; and neither could retreat,
     * because backing off to the wreck deck 156px away scored **-14.04** on this term alone
     * against a `rangeMiss` gain of +4.1. So they threw bombs at each other for 40 turns.
     *
     * Signed progress towards the band fixes it without weakening the advance: closing 400px
     * onto a 260px ideal is still worth exactly 36, because `|660-260| - |260-260|` is the
     * same 400 the old term measured. The only behaviour that changes is the one that was
     * broken — a pirate who is too CLOSE is now paid to back off.
     */
    approach: 0.09,
    /**
     * The band the AI wants to be in: close enough to reach, far enough that its own
     * blast does not come back. Cherry bomb radius is 108.
     */
    idealRangePx: 260,
    /**
     * How many consecutive turns of finding NOTHING worth shooting at before the crew
     * stops respecting that band and closes in.
     *
     * DF-23's other half. `two-sisters`, `bench-easy-easy-4`: two survivors on 6.8 and
     * 1.4 HP threw cherry bombs at each other for 70 turns. With the stuck-gain bar alone
     * one of them repositioned every other turn and oscillated between two spots — it was
     * moving, but it had no reason to move anywhere in particular, because at 260px it was
     * already exactly where its own range preference wanted it.
     *
     * The band is a preference, not a rule, and a human who has missed five turns running
     * walks up to the man. This is that, bounded: after `patienceTurns` dead turns the
     * preferred range collapses to `impatientRangePx` and the crew comes forward.
     */
    patienceTurns: 3,
    /**
     * Where an impatient crew wants to stand instead.
     *
     * Deliberately OUTSIDE the cherry bomb's 108px blast so closing in is aggression
     * rather than suicide — the self-damage weight would refuse the shot anyway, which
     * would simply produce a different stalemate.
     */
    impatientRangePx: 150,
    /**
     * ...and once a crew has been getting nowhere for this many turns, it stops asking
     * whether a move is an improvement at all and simply takes the best legal landing.
     *
     * This is the deadlock breaker, and it is deliberately blunt. Two crews can end up
     * separated by terrain neither can cross in one sling, with the wreck between them, and
     * then every turn is byte-identical to the last: same position, same best shot, same
     * hopeless bomb, for ever. Reproduced on `two-sisters` / `treasure-two-sisters-9`, turn
     * 55: team 0's pirate had 96 legal landings whose best scored **-37.40** against a stay
     * of **-37.77** — a gain of 0.37, under even the relaxed bar — so he stood still, and
     * the match ran to the 80-turn cap.
     *
     * Nothing in a one-turn-deep search can reason its way out of that, because there IS no
     * single move that improves anything. But there is always a move that CHANGES
     * something, and a changed board is a board that can develop. The safety rails are
     * untouched: the landing must still be on terrain, still clear the footing floor, and
     * still not be the sea. This buys a slightly worse position, never a drowning.
     */
    deadlockTurns: 6,
    /**
     * WHAT A DEADLOCKED CREW ASKS INSTEAD OF "HOW FAR AWAY IS HE?".
     *
     * The movement score values a landing by its DISTANCE to the target, and on broken
     * vertical terrain that proxy is simply wrong. Measured on `two-sisters` /
     * `bench-normal-easy-0`, turn 60: a survivor at (935, 525) had a best shot of **-32.55**
     * from where he stood, and a best shot of **+39.48** from a landing he could reach in
     * one sling — the platform at (1122, 285). The landing was in his move grid the whole
     * time. He ranked it below standing still, because the platform is 648px from the enemy
     * against his current 415px, and the range term reads that as worse.
     *
     * So a deadlocked crew stops guessing from distance and asks the real question, through
     * the SHARED predictor: *sweep a few trajectories from that landing — do any of them
     * reach him?* `predictTrajectory` takes an arbitrary origin (it is `previewSling` that
     * is anchored to a body), and Session 5's `reachableInOneSling` already established this
     * exact pattern for treasure placement.
     *
     * Deliberately narrow. It runs ONLY when a crew has been getting nowhere for
     * `deadlockTurns`, and only over the best `shortlistSize` landings, so ordinary play
     * never reaches it and the frame budget is untouched: 12 landings x 2 sides x 8
     * elevations x 4 lengths is at most 768 previews against the 12000 ceiling.
     */
    deadlockProbe: {
      /** How many of the best-scoring landings are probed. */
      shortlistSize: 12,
      elevationStepDeg: 12,
      dragSteps: 4,
      /**
       * How close a probed trajectory must pass to a foe's centre to count as reaching him,
       * as a share of the weapon's blast radius. Half the radius is "would do real damage"
       * rather than "landed in the same postcode".
       */
      hitShare: 0.5,
    },
    /**
     * What a landing is worth once the probe says a shot is available from it.
     *
     * Anchored between two measured quantities rather than chosen by taste. On the board
     * this was built for (`two-sisters` / `bench-normal-easy-0`, turn 60) the platform loses
     * to standing still by **40.37** on the distance terms — 19.4 of range plus 21.0 of
     * approach — and is worth **72.03** in real shot quality (+39.48 from there against
     * -32.55 from the stone). So the bonus has to clear the first figure and should not
     * exceed the second, or it would buy positions that cannot really fight.
     *
     * A first attempt used 40, which is *below* the swing it exists to overrule. The seeds
     * passed anyway — other terms happened to make up the difference — and the guard in
     * `tests/ai-scenarios.test.ts` failed on the arithmetic rather than the outcome, which
     * is exactly what it is for.
     */
    attackReachBonus: 56,
    /** Penalty per pixel of deviation from that band. */
    rangeMiss: 0.05,
    /**
     * Per pixel of height above the tidal wave crest. The whole point of the map's
     * verticality is that the low ground is where the wave kills you.
     */
    highGround: 0.05,
    /**
     * How close to the edge of the slab it lands on before the landing is treated as
     * risky. The greedy "get as close as possible" move is exactly how a pirate ends up
     * sliding off a stepping stone into the sea.
     */
    edgeMarginPx: 34,
    edgePenalty: 26,
    /**
     * And a HARD floor below it. The graded penalty above is worth at most `edgePenalty`,
     * while closing 400px of distance is worth 36 on the approach term alone — so a
     * landing on the very lip of a stone can out-score a safe one. Benched, the computer
     * drowned its own last pirate mid-reposition and ended the match that way.
     */
    minFootingPx: 26,
    /**
     * ...relaxed to this once a crew is DEADLOCKED.
     *
     * 26px forbids standing on any slab narrower than 52px, which is a sound default and
     * occasionally a prison. Two Sisters has two 84px stepping stones between its islands,
     * and a lone survivor on one of them has legal landings only on the stone he is already
     * on — measured on `bench-easy-normal-5` at turn 70: **11 legal landings, 284 rejected
     * on footing, 65 into the sea**. He can shuffle, but he cannot island-hop, so the match
     * runs to the cap.
     *
     * Gated on `deadlocked` rather than `impatient` — six dead turns, not three — because
     * this trades safety for mobility and should be the last thing tried, not the first.
     * `AI.move.waterPenalty` (400) still dwarfs every other term, so this buys a narrow
     * perch, never a swim.
     */
    deadlockFootingPx: 10,
    /** Landing in the water is not a move, it is a suicide. */
    waterPenalty: 400,
    /** A move must beat standing still by at least this much to be worth the risk. */
    minGain: 4.0,
    /**
     * ...unless the pirate has NOTHING to shoot at from where he is, in which case the
     * bar drops to this.
     *
     * The asymmetry is real rather than convenient: the value of the shot from THIS spot
     * has just been measured exactly, and the value of the shot from a candidate landing is
     * unknown — `previewSling` is anchored to the pirate's actual body, so the AI cannot
     * legally ask "what could I hit from over there?". A position known to be worthless
     * must therefore lose to an unknown one, not tie with it.
     *
     * FALSIFIED TWICE, AND THE FIRST ATTEMPT WAS WRONG. Setting this back to `minGain`
     * against an intermediate build left every known stall seed finishing, so it was
     * deleted as an unfalsifiable knob. It was then restored, because with the corrected
     * landing model in place the same edit puts `two-sisters` / `bench-easy-easy-4` back to
     * **81 turns, 14.4 / 22.3 HP** — a fresh stalemate, not the one it was written for. The
     * lesson is recorded rather than tidied away: a mutation run is only evidence about the
     * build it was run against.
     */
    minGainWhenStuck: 0.5,
    /**
     * Penalty for a landing whose straight line to the target passes through terrain.
     *
     * A PENALTY and not a filter, because lobbing over a wall is a legitimate shot and
     * plenty of good positions have no clear line. But standing on the deck the enemy is
     * sheltering under is the single most common way the computer talks itself into a
     * position it cannot fire from, and nothing in the movement score noticed. Sized above
     * the `highGround` credit that put it up there — 61px of height above the crest is
     * worth 3.05, so a penalty of 14 wins that argument without erasing high ground as a
     * consideration.
     */
    blockedLinePenalty: 14,
    /**
     * How much more coarsely the move grid is sampled than the shot grid.
     *
     * A landing spot is a blunter thing than a shot: the landing score is smooth in where
     * he ends up, with no sharp optimum to find, so spending as many previews on it as on
     * aiming buys nothing but frame time.
     */
    searchCoarseness: 1.6,
  },

  /**
   * DYNAMITE — the honest handling of a weapon whose detonation point the predictor
   * cannot see.
   *
   * Dynamite detonates at REST, after bouncing, so `previewSling()`'s first-impact point
   * is NOT where it goes off. Measured on the shipped arena over 445 throws
   * (docs/decisions/0007-ai-shot-model.md): drift from first impact to detonation is
   * p50 42px / p90 114px / max 325px across the board, which against a 168px blast radius
   * is not a detonation point at all.
   *
   * Three things together bring that under control, and all three were arrived at by
   * measurement rather than by taste: the first contact must be a slab's TOP face, there
   * must be clear run-off on both sides of it, and the stick must arrive slowly. Over the
   * 68 shots the gate admits from the AI's own search grid across all four spawn
   * positions, the drift is **p50 34.1px / p90 52.3px / max 55.4px** — pinned by
   * `tests/ai.test.ts`, which fires them for real and reports the distribution.
   *
   * The residual is then priced ASYMMETRICALLY: enemies are credited at the median drift,
   * its own crew is charged at the 90th percentile. Under-crediting an enemy wastes a
   * turn; over-crediting an ally kills a pirate.
   */
  dynamite: {
    /** How close to a slab's top surface the predicted impact must be to count as landing on it. */
    topFaceTolerancePx: 3,
    /** Clear slab ahead of the impact, in the direction of travel, before it may be used. */
    minEdgeClearancePx: 150,
    /** And behind it, so a bounce backwards does not drop off the edge it just cleared. */
    minEdgeBehindPx: 40,
    /**
     * Incoming speed, px/frame. A stick arriving fast bounces far; one dropped almost
     * vertically onto a wide deck stays put. This is the third leg of the gate, and
     * without it the gated p90 was 138.6px rather than 52.3px.
     */
    maxImpactSpeed: 9,
    /** Measured p50 drift for gated shots (34.1px), with a little headroom. */
    expectedDriftPx: 36,
    /** Measured p90 drift for gated shots (52.3px), with a little headroom. */
    safetyDriftPx: 60,
  },

  /**
   * BOULDER — it does not explode, it bowls. Damage scales with how far a victim ends up
   * from where it first touched them, so the kill is usually the water.
   *
   * Measured over 338 throws: after a top-face landing the stone rolls in the direction
   * of its horizontal velocity 86% of the time, p50 36px, p90 122px; 23% of all throws
   * ended with the boulder itself in the sea, which is the weapon working as designed.
   */
  boulder: {
    topFaceTolerancePx: 3,
    /** Measured p90 roll. Credit for anything in the corridor decays to zero across it. */
    rollReachPx: 130,
    /** Half-height of the rolling corridor: roughly a pirate's own height. */
    corridorHalfHeightPx: 26,
    /** Step used to walk the corridor looking for the edge it rolls off. */
    probeStepPx: 12,
    /** Being shoved off the end of the terrain is a kill, and it is the whole weapon. */
    dropKillBonus: 30,
    /**
     * How little ground a victim needs to have left behind him before the corridor's drop
     * counts as fatal rather than merely uncomfortable.
     */
    dropMarginPx: 60,
    /** Minimum horizontal speed at impact for the roll model to be worth believing. */
    minRollSpeed: 1.2,
  },

  /**
   * CRATES — the only defensive item, and the only weapon that is not aimed at anybody.
   * The AI uses them when it has no shot worth taking, to put something solid between its
   * pirate and the nearest gun.
   */
  crates: {
    /** Where along the line to the nearest enemy the wall is built, as a fraction. */
    minLineFraction: 0.12,
    maxLineFraction: 0.55,
    lineSamples: 7,
    /** Vertical offsets tried at each sample, so it can stack. */
    stackOffsetsPx: [0, -34, -68],
    /** Lateral jitter tried at each sample, in px, so a blocked spot has neighbours. */
    lateralOffsetsPx: [0, 26, -26, 52, -52],
    /** A crate wall is only worth a turn when the enemy is close enough to be shooting. */
    maxEnemyDistancePx: 620,
    /**
     * And only when the pirate is actually being hurt, as a fraction of full health.
     * Without this, two healthy AIs with no shot both reach for cover and spend four turns
     * building walls at each other while nothing happens — measured in the bench.
     */
    buildWhenHpBelow: 0.72,
  },

  /**
   * TIDAL WAVE — the one weapon that is a genuine decision, and the one a naive AI throws
   * away instantly. It hits EVERYONE: 23 to its own crew, 24 to the enemy, against 28 HP.
   * Casting it while its own crew is on the beach is a straight one-for-one trade at best
   * and suicide at worst.
   */
  wave: {
    /** Value of an enemy caught below the crest, as a multiple of the damage dealt. */
    enemyWeight: 1.0,
    /** And of its own crew, on the same scale as `score.selfDamage`. */
    ownWeight: 2.4,
    /**
     * It will never cast the wave if it would kill this many of its own pirates. Zero on
     * every difficulty: a mutual wipe is a DRAW, so trading its last pirate for their last
     * pirate wins nothing.
     */
    maxOwnDeaths: 0,
    /**
     * Total damage to its own crew it will accept, in HP. Also zero, and for a reason the
     * death count alone does not cover: a caught full-health pirate survives on 5 HP, but
     * the wave SHOVES what it catches and the AI cannot predict where the shove ends up —
     * ADR 0004 records that shove pushing a caster's own pirate clean off the map. With one
     * charge in the whole match, "only when my crew is on high ground" is the rule that is
     * actually defensible, and it is what the documentation already claimed.
     */
    maxOwnDamage: 0,
    /** It must kill at least this many enemies outright to be worth the only charge. */
    minEnemyDeaths: 1,
  },

  levels: {
    easy: {
      label: 'Easy',
      blurb: 'sloppy aim, no second thoughts',
      elevationStepDeg: 10,
      dragSteps: 8,
      refinePasses: 0,
      angleErrorRad: 0.13,
      powerError: 0.13,
      fluffChance: 0.3,
      fluffMultiplier: 3.5,
      choosesUnit: false,
      /**
       * It has to be allowed to move. The two crews start about 1040px apart and a
       * full-power cherry bomb only just reaches that far in still air, so a pirate who
       * never repositions cannot land a shot at all — measured at 0.3 damage per turn,
       * which is not an easy opponent, it is no opponent.
       */
      repositions: true,
      weapons: ['cherryBomb'],
    },
    normal: {
      label: 'Normal',
      blurb: 'aims properly, and moves first',
      elevationStepDeg: 6,
      dragSteps: 12,
      refinePasses: 1,
      angleErrorRad: 0.05,
      powerError: 0.028,
      fluffChance: 0.07,
      fluffMultiplier: 2.5,
      choosesUnit: true,
      repositions: true,
      weapons: ['cherryBomb', 'dynamite', 'boulder', 'crates'],
    },
    hard: {
      label: 'Hard',
      blurb: 'the whole arsenal, and it refines every shot',
      elevationStepDeg: 4,
      dragSteps: 18,
      refinePasses: 3,
      angleErrorRad: 0.011,
      powerError: 0.012,
      fluffChance: 0,
      fluffMultiplier: 1,
      choosesUnit: true,
      repositions: true,
      weapons: ['cherryBomb', 'dynamite', 'boulder', 'crates', 'tidalWave'],
    },
  } satisfies Record<Difficulty, DifficultyTuning>,
} as const;

/**
 * Startup guard for the AI table, in the same spirit as `assertWeaponsAreSafe`.
 *
 * The three difficulty levels are supposed to differ in three separate ways — noise,
 * search resolution, and whether the refine pass runs at all. It is very easy to retune
 * one of those and quietly leave "Hard" aiming worse than "Normal", which nothing else in
 * the project would notice.
 */
export function assertAiIsSane(): void {
  const problems: string[] = [];
  const levels = DIFFICULTIES.map((id) => ({ id, cfg: AI.levels[id] }));

  for (const { id, cfg } of levels) {
    if (!cfg.weapons.includes('cherryBomb')) {
      problems.push(
        `${id}: must include the cherry bomb — it is the only infinite weapon, and it is ` +
          `what guarantees the AI always has a legal action`
      );
    }
    for (const w of cfg.weapons) {
      if (!WEAPON_ORDER.includes(w)) problems.push(`${id}: unknown weapon "${w}"`);
    }
    if (cfg.elevationStepDeg <= 0) problems.push(`${id}: elevation step must be positive`);
    if (cfg.dragSteps < 2) problems.push(`${id}: needs at least 2 drag samples`);
    if (cfg.fluffChance < 0 || cfg.fluffChance > 1) {
      problems.push(`${id}: fluff chance must be a probability`);
    }
    if (cfg.fluffChance > 0 && cfg.fluffMultiplier <= 1) {
      problems.push(`${id}: a fluffed shot must be worse than an ordinary one`);
    }
  }

  // Strictly better as you go up: less noise, finer grid, more refinement.
  for (let i = 1; i < levels.length; i++) {
    const lo = levels[i - 1]!;
    const hi = levels[i]!;
    if (hi.cfg.angleErrorRad >= lo.cfg.angleErrorRad) {
      problems.push(
        `${hi.id} must aim more precisely than ${lo.id} ` +
          `(${hi.cfg.angleErrorRad} >= ${lo.cfg.angleErrorRad} rad)`
      );
    }
    if (hi.cfg.powerError >= lo.cfg.powerError) {
      problems.push(`${hi.id} must control power better than ${lo.id}`);
    }
    if (hi.cfg.elevationStepDeg >= lo.cfg.elevationStepDeg) {
      problems.push(`${hi.id} must search more finely than ${lo.id}`);
    }
    if (hi.cfg.dragSteps <= lo.cfg.dragSteps) {
      problems.push(`${hi.id} must sample more power settings than ${lo.id}`);
    }
    if (hi.cfg.refinePasses < lo.cfg.refinePasses) {
      problems.push(`${hi.id} must refine at least as much as ${lo.id}`);
    }
    if (hi.cfg.fluffChance > lo.cfg.fluffChance) {
      problems.push(`${hi.id} must fluff no more often than ${lo.id}`);
    }
    // The ARSENAL is a ladder too, and it is the one axis nothing else would notice:
    // every team starts with a tidal wave and six crates, so the simulation says yes to
    // both at every difficulty and only this table says otherwise.
    const above: readonly WeaponId[] = hi.cfg.weapons;
    const missing = lo.cfg.weapons.filter((w) => !above.includes(w));
    if (missing.length > 0) {
      problems.push(
        `${hi.id} must have at least ${lo.id}'s arsenal, but is missing ${missing.join(', ')}`
      );
    }
  }

  if (AI.search.minDragPx <= SLING.deadZonePx) {
    problems.push(
      `the AI's shortest sampled drag (${AI.search.minDragPx}px) is inside the ` +
        `${SLING.deadZonePx}px dead zone, so those candidates can never be fired`
    );
  }
  if (AI.search.maxDragPx > SLING.maxDragPx) {
    problems.push(
      `the AI samples drags longer than ${SLING.maxDragPx}px, where power has already ` +
        `saturated — every candidate past it is a duplicate`
    );
  }
  if (AI.pace.thinkMinMs > AI.pace.thinkMaxMs) problems.push('think delay range is inverted');
  if (AI.dynamite.expectedDriftPx >= AI.dynamite.safetyDriftPx) {
    problems.push(
      `dynamite's expected drift must be smaller than its safety drift, or the AI is not ` +
        `being more careful with its own crew than with the enemy's`
    );
  }
  if (AI.score.selfDamage <= AI.score.foeDamage) {
    problems.push(
      `self-damage must be weighted above enemy damage (${AI.score.selfDamage} vs ` +
        `${AI.score.foeDamage}), or the AI will happily trade its own crew`
    );
  }
  if (AI.score.selfKill <= AI.score.foeKill) {
    problems.push('killing its own pirate must cost more than killing an enemy');
  }
  if (AI.wave.maxOwnDeaths > 0) {
    problems.push(
      'the tidal wave must never be cast into its own crew: mutual destruction is a DRAW, ' +
        'so trading the last pirate for the last pirate wins nothing'
    );
  }
  if (AI.wave.maxOwnDamage > 0) {
    problems.push(
      'the tidal wave must not be cast over its own crew at all: it SHOVES what it catches ' +
        'and the AI cannot predict where the shove ends up, so a rule of "nobody of ours ' +
        'dies outright" is not safe (docs/decisions/0004-weapon-identity.md)'
    );
  }

  if (problems.length > 0) {
    throw new Error(`Unsafe AI tuning:\n  - ${problems.join('\n  - ')}`);
  }
}

/** Default seed. Overridable via `?seed=` so a specific match can be replayed. */
export const DEFAULT_SEED = 0xc0ffee;

/**
 * Startup guard for the weapon table. Called from the Simulation constructor alongside
 * `validateArena`.
 *
 * This is the second line of defence described in docs/decisions/0003-impulse-clamping.md
 * and it is deliberately strict: Matter has no CCD, so an over-tuned weapon does not
 * merely "feel too strong", it teleports pirates through the floor into the sea. If a new
 * weapon trips this, fix the weapon — never the assertion.
 */
export function assertWeaponsAreSafe(): void {
  const problems: string[] = [];

  const checkBlast = (label: string, blast: BlastTuning): void => {
    const peak = blast.knockbackPeak * (1 + BLAST.upwardBias);
    if (peak > PHYSICS.maxSpeed) {
      problems.push(
        `${label}: peak knockback ${peak.toFixed(2)} px/frame exceeds the ` +
          `${PHYSICS.maxSpeed} px/frame speed clamp, so it would be silently capped ` +
          `(max knockbackPeak is ${MAX_KNOCKBACK_PEAK.toFixed(2)})`
      );
    }
    if (blast.radius <= 0) problems.push(`${label}: blast radius must be positive`);
    if (blast.maxDamage < 0) problems.push(`${label}: blast damage must not be negative`);
  };

  for (const weapon of Object.values(WEAPONS) as Weapon[]) {
    if (weapon.ammo < 0) problems.push(`${weapon.name}: ammo must not be negative`);

    if (weapon.kind === 'thrown') {
      if (weapon.blast) checkBlast(weapon.name, weapon.blast);

      if (weapon.shove) {
        const peak = weapon.shove.impulse * (1 + weapon.shove.upwardBias);
        if (peak > PHYSICS.maxSpeed) {
          problems.push(
            `${weapon.name}: peak shove ${peak.toFixed(2)} px/frame exceeds the ` +
              `${PHYSICS.maxSpeed} px/frame speed clamp`
          );
        }
        if (weapon.shove.damagePerPx < 0) {
          problems.push(`${weapon.name}: shove damage per pixel must not be negative`);
        }
        if (weapon.shove.fullImpulseSpeed <= 0) {
          problems.push(`${weapon.name}: shove fullImpulseSpeed must be positive`);
        }
        // "The boulder can never kill alone; the water does that part" is a stated design
        // property (DESIGN.md, and docs/decisions/0004-weapon-identity.md), not a
        // coincidence of the current numbers.
        if (weapon.shove.maxDamage >= UNIT.maxHp) {
          problems.push(
            `${weapon.name}: shove maxDamage ${weapon.shove.maxDamage} would kill a ` +
              `full-health ${UNIT.maxHp} HP pirate outright — a shove weapon is meant to ` +
              `kill by pushing its victim somewhere fatal, not by the push itself`
          );
        }
      }

      if (!weapon.blast && !weapon.shove) {
        problems.push(
          `${weapon.name}: a thrown weapon must do something — give it a blast or a shove`
        );
      }

      // Larger bodies penetrate deeper before the resolver reacts; past the slab
      // half-thickness the separation axis flips and ejects them through it.
      if (weapon.radius * 2 > PHYSICS.minTerrainThickness) {
        problems.push(
          `${weapon.name}: projectile diameter ${weapon.radius * 2}px exceeds the minimum ` +
            `terrain thickness ${PHYSICS.minTerrainThickness}px`
        );
      }

      // A weapon that resolves on rest but never arms would sit in the world forever,
      // which is the documented "anchor never lands" turn-stall bug.
      if (weapon.detonate !== 'impact' && weapon.fuseFrames <= weapon.armFrames) {
        problems.push(
          `${weapon.name}: fuseFrames (${weapon.fuseFrames}) must outlast armFrames ` +
            `(${weapon.armFrames}) or the weapon can never resolve normally`
        );
      }
      if (weapon.throwSpeedScale <= 0) {
        problems.push(`${weapon.name}: throwSpeedScale must be positive`);
      }
    }

    if (weapon.kind === 'placed') {
      if (weapon.burst < 1) problems.push(`${weapon.name}: burst must place at least one`);
      if (weapon.maxRangePx <= 0) {
        problems.push(`${weapon.name}: placement range must be positive`);
      }
    }

    if (weapon.kind === 'global') {
      const peak = Math.hypot(weapon.pushX, weapon.pushY);
      if (peak > PHYSICS.maxSpeed) {
        problems.push(
          `${weapon.name}: push ${peak.toFixed(2)} px/frame exceeds the ` +
            `${PHYSICS.maxSpeed} px/frame speed clamp`
        );
      }
      if (weapon.sweepSpeed <= 0) problems.push(`${weapon.name}: sweep speed must be positive`);
      if (weapon.crestHeightPx <= 0) problems.push(`${weapon.name}: crest height must be positive`);
      if (weapon.ownDamage > weapon.damage) {
        problems.push(
          `${weapon.name}: own-team damage (${weapon.ownDamage}) should not exceed enemy ` +
            `damage (${weapon.damage}) — the risk is meant to be near-symmetric, not worse`
        );
      }
    }
  }

  // Exploding props go through the same `explode()` path as weapons, so they get the same
  // budget check. A barrel chain is the exact case that motivated the clamp.
  checkBlast('Gunpowder barrel', MATERIALS.barrel.blast);

  /*
   * MUZZLE BURIAL.
   *
   * `SLING.muzzleOffsetPx` (26) exceeds the pirate's half-width (10), so an unclamped
   * muzzle put ordnance up to `26 - 10 + radius` = 28px inside a wall the thrower was
   * touching — well past the 12px half-thickness of a minimum slab, which is where
   * Matter's resolver starts ejecting bodies out the FAR side.
   *
   * That is fixed structurally rather than by tuning: `Simulation.muzzle()` clamps the
   * offset back out of terrain, and a direction with no room left is refused outright.
   * Asserting the raw `26 - 10 + 12 <= 12` here would therefore be a false alarm — it can
   * only be satisfied by `muzzleOffsetPx <= 10`, which puts the muzzle inside the pirate
   * on every throw and makes the game worse.
   *
   * What IS worth asserting is the residual. The clamp will not place a muzzle overlapping
   * terrain by more than `muzzleOverlapAllowancePx`, and will not pull it closer to the
   * thrower than `minMuzzleClearancePx` (closer than that, the direction is refused
   * outright). Both must stay inside the half-thickness even if the clamp were bypassed.
   */
  const thrown = (Object.values(WEAPONS) as Weapon[]).filter(
    (w): w is ThrownWeapon => w.kind === 'thrown'
  );
  const widest = thrown.reduce((a, b) => (b.radius > a.radius ? b : a), thrown[0]!);
  const halfThickness = PHYSICS.minTerrainThickness / 2;

  if (SLING.muzzleOverlapAllowancePx > halfThickness) {
    problems.push(
      `muzzle overlap allowance ${SLING.muzzleOverlapAllowancePx}px is at or past the ` +
        `${halfThickness}px half-thickness of the thinnest legal slab, where the resolver ` +
        `starts ejecting bodies out the FAR side`
    );
  }
  const residual =
    SLING.minMuzzleClearancePx + widest.radius - Math.min(UNIT.width, UNIT.height) / 2;
  if (residual > halfThickness) {
    problems.push(
      `${widest.name}: a muzzle at the minimum clearance (${SLING.minMuzzleClearancePx}px) ` +
        `reaches ${residual.toFixed(1)}px past the thrower's own edge, beyond the ` +
        `${halfThickness}px half-thickness of the thinnest legal slab`
    );
  }
  if (SLING.minMuzzleClearancePx >= SLING.muzzleOffsetPx) {
    problems.push(
      `muzzle clearance floor (${SLING.minMuzzleClearancePx}px) must be below the offset ` +
        `(${SLING.muzzleOffsetPx}px), or every throw is either blocked or unclamped`
    );
  }

  // Design invariant from DESIGN.md section 4: dynamite has the largest blast in the game.
  // If tuning ever breaks this, dynamite has lost its identity and is just a big cherry bomb.
  const blasts = (Object.values(WEAPONS) as Weapon[]).filter(
    (w): w is ThrownWeapon => w.kind === 'thrown' && w.blast !== undefined
  );
  const largest = blasts.reduce((a, b) => (b.blast!.radius > a.blast!.radius ? b : a), blasts[0]!);
  if (largest.id !== 'dynamite') {
    problems.push(
      `Dynamite must have the largest blast radius in the game (DESIGN.md section 4), but ` +
        `${largest.name}'s ${largest.blast!.radius}px beats its ${WEAPONS.dynamite.blast.radius}px`
    );
  }

  if (problems.length > 0) {
    throw new Error(`Unsafe weapon tuning:\n  - ${problems.join('\n  - ')}`);
  }
}

/** One row of `TREASURE.rewards`. */
export interface TreasureReward {
  weapon: WeaponId;
  amount: number;
  cap: number;
  weight: number;
}

/**
 * Startup guard for the treasure table. Called from the Simulation constructor beside
 * `validateArena` and `assertWeaponsAreSafe`.
 *
 * Two of these are product rules rather than arithmetic, and they are the reason this
 * exists at all:
 *
 *  - **The Cherry Bomb may never be a reward.** It is infinite, so awarding it is a no-op
 *    dressed as a prize, and the roadmap's guardrail is explicit that no reward may remove
 *    the always-available safety net. `spendAmmo` already refuses to decrement an infinite
 *    store; the reward path must refuse to increment one, and the table must not ask.
 *  - **A chest may only sit where a pirate may land.** `TREASURE.minFootingPx` is tied to
 *    `AI.move.minFootingPx`, so the game can never drop a chest onto ground its own
 *    movement solver refuses to fling a crew towards.
 */
export function assertTreasureIsSafe(): void {
  const problems: string[] = [];
  const t = TREASURE;
  // Widened deliberately. `TREASURE.rewards` is `as const`, so against the literal type
  // every check below would be a comparison between two constants that TypeScript can
  // fold — which is the exact shape of assertion the standing verification rule warns
  // about, and `tsc` says so out loud for `length === 0`. Reading the table through its
  // interface makes these runtime checks that a bad edit can actually trip.
  const rewards: readonly TreasureReward[] = t.rewards;

  if (rewards.length === 0) {
    problems.push('the reward table is empty, so every chest would pay out nothing');
  }
  for (const reward of rewards) {
    const weapon = WEAPON_ORDER.includes(reward.weapon) ? WEAPONS[reward.weapon] : undefined;
    if (!weapon) {
      problems.push(`unknown reward weapon "${reward.weapon}"`);
      continue;
    }
    if (weapon.ammo === Infinity) {
      problems.push(
        `${weapon.name} has infinite ammo and must never be a treasure reward — it is the ` +
          `safety net that guarantees a crew always has a legal action, so awarding it is ` +
          `a no-op with a fanfare on it`
      );
    }
    if (reward.amount <= 0) problems.push(`${weapon.name}: reward amount must be positive`);
    if (reward.weight <= 0) problems.push(`${weapon.name}: reward weight must be positive`);
    if (reward.cap <= weapon.ammo) {
      problems.push(
        `${weapon.name}: cap ${reward.cap} is not above its starting stock ${weapon.ammo}, ` +
          `so a chest could never award it on a fresh crew`
      );
    }
  }

  if (t.firstTurn < 1) problems.push('the drop window must start on turn 1 or later');
  if (t.lastTurn < t.firstTurn) problems.push('the drop window is inverted');
  if (t.retryUntilTurn < t.lastTurn) {
    problems.push('the retry deadline must not be before the end of the drop window');
  }
  if (t.dropsPerMatch < 1) problems.push('a match must be able to drop at least one chest');
  if (t.announceFrames <= 0) {
    problems.push(
      'the announcement must last at least one frame, or the chest is collectible on the ' +
        'same frame it is revealed and no crew can contest it'
    );
  }
  if (t.halfWidthPx <= 0 || t.halfHeightPx <= 0) problems.push('the chest must have extent');
  if (t.candidateStepPx <= 0) problems.push('the candidate step must be positive');
  if (t.balanceShortlist < 1) problems.push('the balance shortlist must keep at least one spot');
  if (t.reachRadiusPx <= 0) problems.push('the reach radius must be positive');

  if (t.minFootingPx < AI.move.minFootingPx) {
    problems.push(
      `a chest may only rest where a pirate may land: TREASURE.minFootingPx ` +
        `(${t.minFootingPx}px) is below AI.move.minFootingPx (${AI.move.minFootingPx}px), so ` +
        `treasure could be dropped onto ground the movement solver refuses to use`
    );
  }
  if (t.ai.maxBonus <= 0) problems.push('the AI treasure bonus must be positive to have an effect');
  if (t.ai.maxBonus >= AI.move.waterPenalty) {
    problems.push(
      `the AI treasure bonus (${t.ai.maxBonus}) must stay well below the water penalty ` +
        `(${AI.move.waterPenalty}), or the computer would drown a pirate for a chest`
    );
  }
  if (t.ai.approachShare < 0 || t.ai.approachShare > 1) {
    problems.push('the AI approach share must be a fraction of the full bonus');
  }
  if (t.ai.approachRadiusPx <= 0) {
    problems.push('the approach radius must be positive to give the move search a gradient');
  }
  if (t.ai.minAirbornePx <= 0) {
    problems.push(
      'the airborne floor must be positive, or the AI can buy a chest with a sling that ' +
        'never leaves the ground and replan it forever'
    );
  }
  if (t.ai.maxAttempts < 1) {
    problems.push('a crew must be allowed at least one attempt at a chest');
  }
  if (t.ai.enemyReachPx < WEAPONS.cherryBomb.blast.radius) {
    problems.push(
      `the AI's treasure danger radius (${t.ai.enemyReachPx}px) must cover at least the ` +
        `cherry bomb's blast (${WEAPONS.cherryBomb.blast.radius}px), or it will happily ` +
        `stand inside the smallest blast in the game to pick a chest up`
    );
  }

  if (problems.length > 0) {
    throw new Error(`Unsafe treasure tuning:\n  - ${problems.join('\n  - ')}`);
  }
}

export const TUNING = {
  FIXED_DT_MS,
  WORLD,
  VIEW,
  PHYSICS,
  GRAVITY_PER_FRAME,
  MATERIALS,
  UNIT,
  SLING,
  AIM,
  BLAST,
  WEAPONS,
  WEAPON_ORDER,
  TREASURE,
  TURN,
  CAMERA,
  AUDIO,
  TEAMS,
  AI,
  DEFAULT_SEED,
};

export type Tuning = typeof TUNING;
