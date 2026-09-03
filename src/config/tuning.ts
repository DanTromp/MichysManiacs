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

  /** Round icon buttons, top-right: sound and menu. */
  iconButton: {
    radius: 17,
    gap: 8,
    marginRight: 14,
    y: 30,
  },

  /** The "End turn" pill that sits left of the icon buttons. */
  endTurn: { width: 104, height: 34 },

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

export const TEAMS = [
  { id: 0, name: 'Red Crew', color: 0xd94f4f, accent: 0xffd9d9 },
  { id: 1, name: 'Blue Crew', color: 0x4f8fd9, accent: 0xd9e8ff },
] as const;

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
  TURN,
  CAMERA,
  AUDIO,
  TEAMS,
  DEFAULT_SEED,
};

export type Tuning = typeof TUNING;
