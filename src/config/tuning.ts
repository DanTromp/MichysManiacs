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
   * Raising this without also raising TERRAIN.minThickness will reintroduce tunnelling.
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
    hp: 20,
  },
  barrel: {
    radius: 18,
    friction: 0.45,
    frictionStatic: 0.7,
    restitution: 0.08,
    density: 0.0013,
    frictionAir: 0.01,
    hp: 14,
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
} as const;

/**
 * Peak knockback a single weapon may impart, as a velocity delta in px/frame.
 *
 * Knockback is applied through `addClampedVelocity`, so exceeding this cannot tunnel —
 * it just saturates. But a weapon whose peak exceeds the clamp would be silently capped
 * and would not behave as authored, so `assertWeaponsAreSafe()` rejects it at startup.
 */
export const MAX_KNOCKBACK_PEAK = PHYSICS.maxSpeed / (1 + BLAST.upwardBias);

export type WeaponId = 'cherryBomb';

export const WEAPONS = {
  cherryBomb: {
    id: 'cherryBomb' as const,
    name: 'Cherry Bomb',
    /** Infinite ammo — a player is never stuck with nothing. */
    ammo: Infinity,
    /** [S0] radius 9, not 7: r9 survives impacts to 24 px/frame vs r7's 19. */
    radius: 9,
    density: 0.0011,
    restitution: 0.18,
    friction: 0.5,
    frictionAir: 0.008,
    /** Detonates on first contact with anything solid. */
    detonateOnImpact: true,
    /**
     * Frames after launch during which a contact with the *thrower* is ignored, so a bomb
     * does not detonate in your own hands as it leaves the muzzle. Per-weapon because
     * heavier, slower Stage 2 ordnance clears the body later.
     */
    ownerGraceFrames: 3,
    /** Safety net if it somehow never touches anything (e.g. skims out over water). */
    fuseFrames: 60 * 6,
    blast: {
      radius: 108,
      maxDamage: 11.2,
      knockbackPeak: 9.5,
    },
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
  zoomLerp: 0.06,
} as const;

export const TEAMS = [
  { id: 0, name: 'Red Crew', color: 0xd94f4f, accent: 0xffd9d9 },
  { id: 1, name: 'Blue Crew', color: 0x4f8fd9, accent: 0xd9e8ff },
] as const;

/** Default seed. Overridable via `?seed=` so a specific match can be replayed. */
export const DEFAULT_SEED = 0xc0ffee;

/**
 * Startup guard for the weapon table. Called from the Simulation constructor alongside
 * `validateArena`, so a Stage 2 weapon cannot silently reintroduce the knockback problem
 * that review finding #1 uncovered.
 */
export function assertWeaponsAreSafe(): void {
  const problems: string[] = [];

  for (const weapon of Object.values(WEAPONS)) {
    const peak = weapon.blast.knockbackPeak * (1 + BLAST.upwardBias);
    if (peak > PHYSICS.maxSpeed) {
      problems.push(
        `${weapon.name}: peak knockback ${peak.toFixed(2)} px/frame exceeds the ` +
          `${PHYSICS.maxSpeed} px/frame speed clamp, so it would be silently capped ` +
          `(max knockbackPeak is ${MAX_KNOCKBACK_PEAK.toFixed(2)})`
      );
    }
    if (weapon.blast.radius <= 0) problems.push(`${weapon.name}: blast radius must be positive`);
    if (weapon.radius * 2 > PHYSICS.minTerrainThickness) {
      // Larger bodies penetrate deeper before the resolver reacts; past the slab
      // half-thickness the separation axis flips and ejects them through it.
      problems.push(
        `${weapon.name}: projectile diameter ${weapon.radius * 2}px exceeds the minimum ` +
          `terrain thickness ${PHYSICS.minTerrainThickness}px`
      );
    }
  }

  if (problems.length > 0) {
    throw new Error(`Unsafe weapon tuning:\n  - ${problems.join('\n  - ')}`);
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
  TURN,
  CAMERA,
  TEAMS,
  DEFAULT_SEED,
};

export type Tuning = typeof TUNING;
