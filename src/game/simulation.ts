/**
 * The simulation: Matter world, entities, and the rules that act on them.
 *
 * The Matter namespace is injected so this whole file runs headlessly in Node under
 * vitest. Nothing here touches Phaser or the DOM. The renderer observes this; it never
 * mutates it except through the documented action methods.
 *
 * Five weapons, deliberately five different code paths:
 *
 *   cherryBomb  detonate-on-impact           -> `onContact` queues a detonation
 *   dynamite    bounce, detonate-at-rest     -> `updateProjectiles` settle detection
 *   boulder     roll, damage-by-displacement -> the shove ledger
 *   crates      click-to-place, validated    -> `placementAt` + a turn burst
 *   tidalWave   global sweep, hits everyone  -> `activeWave`, stepped per frame
 */

import {
  assertWeaponsAreSafe,
  assertTreasureIsSafe,
  AIM,
  BLAST,
  FIXED_DT_MS,
  MATERIALS,
  PHYSICS,
  SLING,
  startingAmmo,
  TREASURE,
  TURN,
  UNIT,
  WEAPONS,
  WORLD,
  type BlastTuning,
  type ThrownWeapon,
  type WavePushMode,
  type WeaponId,
} from '../config/tuning';
import {
  addClampedVelocity,
  CATEGORY,
  type MatterBody,
  type MatterEngineLike,
  type MatterNamespace,
  type Vec2,
} from '../core/matter';
import type { Rng } from '../core/rng';
import { predictTrajectory, solveSling, clearOffsetAlong, type Rect, type Trajectory } from '../core/ballistics';
import {
  applyDamage,
  blastDamage,
  blastDamagePoint,
  blastKnockback,
  shoveDamage,
  shoveImpulse,
  wavePush,
  type BlastSpec,
} from './combat';
import { createArena, validateArena, type Arena } from './arena';
import {
  boxesOverlap,
  chooseTreasureSpot,
  rollTreasureReward,
  treasureCollectBox,
  treasureWouldCollect,
  type Box,
  type TreasureAward,
  type TreasureContext,
} from './treasure';
import { TurnController, type TurnHost } from './turn';

export type EntityKind = 'unit' | 'crate' | 'barrel' | 'projectile' | 'terrain';

/** Anything that can be the origin of a blast. Barrels are not weapons but explode alike. */
export type BlastSource = WeaponId | 'barrel';

export interface Entity {
  id: number;
  kind: EntityKind;
  body: MatterBody;
  hp: number;
  maxHp: number;
  team: number;
  dead: boolean;
  /** Projectiles only. */
  weapon?: WeaponId;
  ownerId?: number;
  /** Summary attribution for the action that created this projectile. */
  actionId?: number;
  fuse?: number;
  /** Frames since the projectile was launched; drives arming and settle detection. */
  age?: number;
  /** Consecutive near-still frames, for `detonate: 'rest'` and `'never'`. */
  stillFrames?: number;
  /**
   * Boulder only. Where each victim stood when this boulder first touched it. Damage is
   * settled against these positions once the boulder stops.
   */
  shoveOrigins?: Map<number, Vec2>;
}

export interface WaveState {
  /** Current x of the wave front. */
  x: number;
  /** +1 sweeps left-to-right. */
  dir: 1 | -1;
  /** Everything whose centre is at or below this y is caught. */
  crestY: number;
  /** The team that called it, which takes slightly less damage than everyone else. */
  team: number;
  actionId: number;
}

/**
 * A chest on the board.
 *
 * It has NO Matter body, and that is the central design decision of the feature rather
 * than a shortcut — see ADR 0010. A physical chest would have had to be handled in
 * `explode`, `applyHit`, `destroyProp`, `recordShove`, `resolveShoveLedger`, `stepWave`,
 * `cullDrowned`, `forceSettle`, `placementAt` and `isWorldSettled`, and the last of those
 * is the dangerous one: `isWorldSettled` counts every non-static live body, so a chest that
 * failed to fall asleep would hold the turn open until `maxResolveFrames` fired. A chest
 * that is a validated position plus a countdown cannot do any of that.
 *
 * `phase` is the announcement gate. `announced` draws the marker and plays the fanfare and
 * CANNOT be collected; `available` can.
 */
export interface TreasureState {
  x: number;
  y: number;
  phase: 'announced' | 'available';
  /** Frames left before it becomes collectible. Zero once `available`. */
  framesUntilAvailable: number;
  /** The turn it landed on, for the summary. */
  spawnedOnTurn: number;
}

export type SimEvent =
  | {
      type: 'explosion';
      x: number;
      y: number;
      radius: number;
      source: BlastSource;
      sourceTeam: number | null;
      actionId: number;
    }
  | {
      type: 'damage';
      entityId: number;
      kind: EntityKind;
      amount: number;
      x: number;
      y: number;
      team: number;
      sourceTeam: number | null;
      actionId: number;
      cause: 'blast' | 'wave' | 'smashed';
    }
  | {
      type: 'death';
      entityId: number;
      kind: EntityKind;
      team: number;
      x: number;
      y: number;
      cause: 'blast' | 'water' | 'smashed' | 'wave';
    }
  | { type: 'launch'; entityId: number; kind: 'move' | 'throw'; weapon?: WeaponId; power: number }
  | { type: 'place'; entityId: number; x: number; y: number }
  | { type: 'shove'; entityId: number; distance: number; x: number; y: number }
  | { type: 'settle'; entityId: number; weapon: WeaponId; x: number; y: number }
  | { type: 'wave'; stage: 'start' | 'end'; crestY: number; dir: 1 | -1 }
  | { type: 'treasure'; stage: 'announced' | 'ready'; x: number; y: number; turnNumber: number }
  | {
      type: 'treasure';
      stage: 'collected';
      x: number;
      y: number;
      turnNumber: number;
      team: number;
      entityId: number;
      /** Empty when every awardable weapon was already at its cap. */
      awards: TreasureAward[];
    }
  | { type: 'phase'; phase: string; team: number; turnNumber: number }
  | { type: 'gameOver'; winner: number | null; draw: boolean; turnNumber: number };

export interface SimOptions {
  matter: MatterNamespace;
  rng: Rng;
  arena?: Arena;
  startingTeam?: number;
}

/** A queued detonation, plus whichever body the projectile struck directly (if any). */
interface PendingDetonation {
  projectile: Entity;
  directHitEntityId?: number;
}

/** A prop that has been destroyed and owes the world an explosion a few frames from now. */
interface PendingChainBlast {
  at: Vec2;
  frame: number;
  blast: BlastTuning;
  source: BlastSource;
  originRadius: number;
  sourceTeam: number | null;
  actionId: number;
}

export type PlacementRejection =
  | 'ok'
  | 'noAmmo'
  | 'notYourTurn'
  | 'outOfRange'
  | 'outOfBounds'
  | 'blocked';

export interface PlacementCheck {
  ok: boolean;
  reason: PlacementRejection;
}

export class Simulation {
  readonly M: MatterNamespace;
  /**
   * Reserved no longer — see ADR 0008 / DF-17, which named Session 5's treasure spawning
   * as the activation point, and ADR 0010, which is what activated it.
   *
   * The core combat rules still make no random decisions: damage, trajectories and
   * settling remain deterministic from the player's inputs, which is what makes the
   * headless suite and both benches trustworthy. This stream is drawn from only by the
   * treasure system, and only through the `treasureRng` fork below, so the rest of the
   * simulation is exactly as reproducible as it was.
   *
   * Consequence worth knowing before writing a test: "same seed, same hot-seat match" is
   * still a weak assertion for everything except treasure. Treasure is the one mechanic
   * for which a seed genuinely decides an outcome, so it is the one place that claim can
   * be made to fail — `tests/treasure.test.ts` makes it fail on purpose.
   */
  readonly rng: Rng;
  /**
   * The treasure system's own stream, forked off `rng`. `Rng.fork` derives from the
   * parent's state WITHOUT advancing it, so adding this consumer shifts no existing
   * stream — which is the guarantee ADR 0008 exists to provide.
   */
  private readonly treasureRng: Rng;
  readonly arena: Arena;
  readonly engine: MatterEngineLike;
  readonly turn: TurnController;

  /** Static terrain as plain rects, for the ballistic predictor. */
  readonly terrainRects: Rect[];

  /**
   * Every entity ever created, including dead ones. Dead entities keep their record (with
   * `dead = true` and their body removed from the world) so the full roster stays
   * knowable — `teamHp` needs the original denominator, and the Stage 4 AI needs a kill to
   * register as progress rather than as a shrinking maximum. Every iteration site filters
   * on `!e.dead`.
   */
  private entities = new Map<number, Entity>();
  private bodyToEntity = new Map<number, Entity>();
  private events: SimEvent[] = [];
  private quietFrames = new Map<number, number>();
  private pendingDetonations: PendingDetonation[] = [];
  private pendingChain: PendingChainBlast[] = [];
  private frame = 0;
  /** Per-instance, so entity ids are reproducible from a seed. */
  private nextEntityId = 1;
  private nextActionId = 1;

  /** Per-team inventories. In multiplayer both crews get identical loadouts. */
  private ammo: Record<WeaponId, number>[] = [];
  /**
   * The weapon that opened a multi-shot burst, if any. While set, no other weapon may be
   * used — otherwise placing one crate would buy you a free cherry bomb.
   */
  private burstWeapon: WeaponId | null = null;

  private wave: WaveState | null = null;
  private waveHit = new Set<number>();

  /** The chest on the board, if any. Null before the drop and after it is collected. */
  private treasure: TreasureState | null = null;
  /**
   * The turn this match's chest is scheduled to land on, drawn once at construction from
   * the treasure stream.
   *
   * Drawing the turn up front rather than rolling a per-turn chance is what makes
   * "deterministic spawn timing for an explicit seed" something a test can assert
   * directly. `null` means the schedule is exhausted — either the chest has dropped, or
   * the retry deadline passed without a legal spot.
   */
  private treasureDropTurn: number | null = null;
  private treasureDrops = 0;
  private treasureCollections = 0;
  /**
   * Overridable purely so `npm run feel` can measure the alternative push rule against the
   * shipped one. Gameplay never changes it; the default is the tuning value.
   */
  private wavePushMode: WavePushMode = WEAPONS.tidalWave.pushMode;

  /** Measurement hook for tools/feel.ts. Not used by the game. */
  setWavePushMode(mode: WavePushMode): void {
    this.wavePushMode = mode;
  }

  constructor(opts: SimOptions) {
    this.M = opts.matter;
    this.rng = opts.rng;
    this.treasureRng = opts.rng.fork(TREASURE.rngLabel);
    this.arena = opts.arena ?? createArena();
    validateArena(this.arena);
    assertWeaponsAreSafe();
    assertTreasureIsSafe();

    this.ammo = [startingAmmo(), startingAmmo()];
    this.treasureDropTurn = this.treasureRng.int(TREASURE.firstTurn, TREASURE.lastTurn);

    this.engine = this.M.Engine.create({
      enableSleeping: PHYSICS.enableSleeping,
      positionIterations: PHYSICS.positionIterations,
      velocityIterations: PHYSICS.velocityIterations,
      constraintIterations: PHYSICS.constraintIterations,
    });
    this.engine.gravity.y = PHYSICS.gravityY;
    this.engine.gravity.scale = PHYSICS.gravityScale;

    this.terrainRects = this.arena.terrain.map((t) => ({
      x: t.x,
      y: t.y,
      width: t.width,
      height: t.height,
    }));

    this.buildTerrain();
    this.buildUnits();
    this.buildProps();

    const host: TurnHost = {
      livingUnits: (team) =>
        [...this.entities.values()]
          .filter((e) => e.kind === 'unit' && e.team === team && !e.dead)
          .map((e) => e.id),
      isWorldSettled: () => this.isWorldSettled(),
      forceSettle: () => this.forceSettle(),
      teamsAlive: () => {
        const alive = new Set<number>();
        for (const e of this.entities.values()) {
          if (e.kind === 'unit' && !e.dead) alive.add(e.team);
        }
        return [...alive].sort();
      },
      onTurnStart: () => {
        this.burstWeapon = null;
        this.considerTreasureDrop();
      },
    };

    this.turn = new TurnController(
      host,
      {
        minResolveFrames: TURN.minResolveFrames,
        maxResolveFrames: TURN.maxResolveFrames,
        handoverDelayMs: TURN.handoverDelayMs,
      },
      opts.startingTeam ?? 0
    );

    this.M.Events.on(this.engine, 'collisionStart', (raw) => {
      const ev = raw as { pairs: { bodyA: MatterBody; bodyB: MatterBody }[] };
      for (const pair of ev.pairs) this.onContact(pair.bodyA, pair.bodyB);
    });
  }

  // ---------------------------------------------------------------- construction

  private addEntity(e: Entity): Entity {
    this.entities.set(e.id, e);
    this.bodyToEntity.set(e.body.id, e);
    this.M.Composite.add(this.engine.world, e.body);
    return e;
  }

  private buildTerrain(): void {
    for (const slab of this.arena.terrain) {
      const body = this.M.Bodies.rectangle(
        slab.x + slab.width / 2,
        slab.y + slab.height / 2,
        slab.width,
        slab.height,
        {
          isStatic: true,
          label: 'terrain',
          friction: MATERIALS.terrain.friction,
          frictionStatic: MATERIALS.terrain.frictionStatic,
          restitution: MATERIALS.terrain.restitution,
          collisionFilter: { category: CATEGORY.terrain, mask: 0xffff, group: 0 },
        }
      );
      this.M.Composite.add(this.engine.world, body);
    }
  }

  private buildUnits(): void {
    for (const spawn of this.arena.spawns) {
      const body = this.M.Bodies.rectangle(spawn.x, spawn.y, UNIT.width, UNIT.height, {
        label: 'unit',
        friction: UNIT.friction,
        frictionStatic: UNIT.frictionStatic,
        restitution: UNIT.restitution,
        density: UNIT.density,
        frictionAir: UNIT.frictionAir,
        sleepThreshold: PHYSICS.sleepThreshold,
        // Locked rotation: a flung pirate always lands on his feet.
        inertia: UNIT.lockRotation ? Infinity : undefined,
        collisionFilter: { category: CATEGORY.unit, mask: 0xffff, group: 0 },
      });
      this.addEntity({
        id: this.nextEntityId++,
        kind: 'unit',
        body,
        hp: UNIT.maxHp,
        maxHp: UNIT.maxHp,
        team: spawn.team,
        dead: false,
      });
    }
  }

  private buildProps(): void {
    for (const prop of this.arena.props) {
      if (prop.kind === 'crate') this.spawnCrate(prop.x, prop.y);
      else this.spawnBarrel(prop.x, prop.y);
    }
  }

  private spawnCrate(x: number, y: number): Entity {
    const m = MATERIALS.crate;
    const body = this.M.Bodies.rectangle(x, y, m.width, m.height, {
      label: 'crate',
      friction: m.friction,
      frictionStatic: m.frictionStatic,
      restitution: m.restitution,
      density: m.density,
      frictionAir: m.frictionAir,
      slop: 0.05,
      sleepThreshold: PHYSICS.sleepThreshold,
      collisionFilter: { category: CATEGORY.prop, mask: 0xffff, group: 0 },
    });
    return this.addEntity({
      id: this.nextEntityId++,
      kind: 'crate',
      body,
      hp: m.hp,
      maxHp: m.hp,
      team: -1,
      dead: false,
    });
  }

  private spawnBarrel(x: number, y: number): Entity {
    const m = MATERIALS.barrel;
    const body = this.M.Bodies.circle(x, y, m.radius, {
      label: 'barrel',
      friction: m.friction,
      frictionStatic: m.frictionStatic,
      restitution: m.restitution,
      density: m.density,
      frictionAir: m.frictionAir,
      sleepThreshold: PHYSICS.sleepThreshold,
      collisionFilter: { category: CATEGORY.prop, mask: 0xffff, group: 0 },
    });
    return this.addEntity({
      id: this.nextEntityId++,
      kind: 'barrel',
      body,
      hp: m.hp,
      maxHp: m.hp,
      team: -1,
      dead: false,
    });
  }

  // ---------------------------------------------------------------- queries

  /** Everything ever created, dead included. Most callers want `liveEntities`. */
  get allEntities(): Entity[] {
    return [...this.entities.values()];
  }

  /** Everything currently in the world. */
  get liveEntities(): Entity[] {
    return this.allEntities.filter((e) => !e.dead);
  }

  entity(id: number): Entity | undefined {
    return this.entities.get(id);
  }

  get activeUnit(): Entity | undefined {
    const id = this.turn.activeUnitId;
    if (id === null) return undefined;
    const unit = this.entities.get(id);
    return unit && !unit.dead ? unit : undefined;
  }

  units(team?: number): Entity[] {
    return this.allEntities.filter(
      (e) => e.kind === 'unit' && !e.dead && (team === undefined || e.team === team)
    );
  }

  /** Live wave, for the renderer and for settle detection. Null when nothing is sweeping. */
  get activeWave(): WaveState | null {
    return this.wave;
  }

  /** The y of the tidal wave crest in this arena. Everything at or below it is caught. */
  get waveCrestY(): number {
    return this.arena.waterLine - WEAPONS.tidalWave.crestHeightPx;
  }

  ammoFor(team: number, weapon: WeaponId): number {
    return this.ammo[team]?.[weapon] ?? 0;
  }

  /** Snapshot of a team's whole inventory, for the HUD. */
  inventory(team: number): Record<WeaponId, number> {
    return { ...(this.ammo[team] ?? startingAmmo()) };
  }

  /**
   * Whether the active team could commit this weapon right now. Ammo, the turn rules and
   * the multi-shot burst lock all have to agree.
   */
  canUseWeapon(weapon: WeaponId): boolean {
    if (!this.turn.canFire()) return false;
    if (this.burstWeapon !== null && this.burstWeapon !== weapon) return false;
    return this.ammoFor(this.turn.team, weapon) > 0;
  }

  /**
   * Current and maximum HP for a team.
   *
   * `max` deliberately counts the *original* roster including the dead, so the HUD bar
   * actually depletes when a pirate dies. (This is also the natural evaluation signal for
   * the Stage 4 AI: if the denominator shrank with each death, a kill would score as zero
   * improvement and the AI would prefer chip damage over kills.)
   */
  teamHp(team: number): { current: number; max: number } {
    let current = 0;
    let max = 0;
    for (const e of this.entities.values()) {
      if (e.kind !== 'unit' || e.team !== team) continue;
      current += e.dead ? 0 : e.hp;
      max += e.maxHp;
    }
    return { current, max };
  }

  drainEvents(): SimEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  /**
   * A body counts as settled when Matter says it is sleeping, or when it has been slower
   * than the settle threshold for enough consecutive frames. The second test is a
   * backstop: a body resting on a slope can creep below the sleep motion bias forever.
   *
   * A sweeping tidal wave also counts as "not settled" — the turn must not hand over
   * while the wave is still crossing the map.
   */
  isWorldSettled(): boolean {
    if (this.wave !== null) return false;
    if (this.pendingChain.length > 0) return false;
    for (const e of this.entities.values()) {
      if (e.dead || e.body.isStatic) continue;
      // Live ordnance is unfinished business, however still it looks. A weapon's own
      // `restFrames` is deliberately allowed to differ from `TURN.settleFrames`, and a
      // boulder (restFrames 30) was being declared settled by the world at 24 — so the
      // turn handed over before its shove ledger was ever paid out, and the stone stayed
      // in the world for the rest of the match blocking shots.
      if (e.kind === 'projectile') return false;
      if (e.body.isSleeping) continue;
      const speed = Math.hypot(e.body.velocity.x, e.body.velocity.y);
      const quiet = this.quietFrames.get(e.id) ?? 0;
      if (speed > TURN.settleSpeed || quiet < TURN.settleFrames) return false;
    }
    return true;
  }

  // ---------------------------------------------------------------- aiming

  /**
   * Where a launch originates for the active unit, along the given direction.
   *
   * The offset is CLAMPED back so the projectile never spawns inside static terrain.
   * Without that, a pirate stood against a wall throwing into it spawned ordnance up to
   * `muzzleOffsetPx - UNIT.width/2 + radius` = 28px inside solid rock — well past the
   * 12px half-thickness of a minimum-thickness slab. Matter, fighting a 15px/frame launch
   * velocity while ejecting an overlapping body, then frequently ejected it out the FAR
   * side, so the shot passed through the wall.
   *
   * The aim line was simultaneously telling the exact opposite story: the predictor
   * correctly saw the overlap and reported a terrain impact at frame 0, i.e. a
   * zero-length "blocked here" line. That divergence is worse for the Stage 4 AI than for
   * a human — it would score the shot as blocked and then land the blast on the other
   * side — so the clamp shares `clearOffsetAlong` with the predictor rather than
   * reimplementing the geometry.
   */
  muzzle(unit: Entity, dir: Vec2, radius = WEAPONS.cherryBomb.radius): Vec2 {
    const offset = this.muzzleOffset(unit, dir, radius);
    return {
      x: unit.body.position.x + dir.x * offset,
      y: unit.body.position.y + dir.y * offset,
    };
  }

  /** The clamped offset itself, so callers can tell a blocked direction from a clear one. */
  private muzzleOffset(unit: Entity, dir: Vec2, radius: number): number {
    return clearOffsetAlong(
      { x: unit.body.position.x, y: unit.body.position.y },
      dir,
      SLING.muzzleOffsetPx,
      radius,
      this.terrainRects,
      { allowance: SLING.muzzleOverlapAllowancePx }
    );
  }

  /**
   * Resolve a drag into a preview. `drag` is anchor -> pointer, in world space.
   * Used for the aim line, and by the AI in a later stage.
   *
   * The velocity handed back here is exactly the velocity `performMove`/`performThrow`
   * will hand to Matter, including the per-weapon `throwSpeedScale`, so the aim line and
   * the shot can never disagree about what the drag meant.
   */
  previewSling(
    mode: 'move' | 'throw',
    drag: Vec2,
    weaponId: WeaponId = 'cherryBomb'
  ): {
    solution: ReturnType<typeof solveSling>;
    trajectory: Trajectory;
    origin: Vec2;
    /**
     * True when terrain leaves no room to place the muzzle, and the throw would be
     * refused. `performThrow` enforces it, so anything that scores shots from this preview
     * — the renderer today, the Stage 4 AI later — sees exactly what the game will do.
     */
    blocked: boolean;
  } | null {
    const unit = this.activeUnit;
    if (!unit) return null;

    const weapon = this.thrownWeapon(weaponId);
    const profile = mode === 'move' ? SLING.move : SLING.throw;
    const solved = solveSling(drag, profile, {
      deadZonePx: SLING.deadZonePx,
      maxDragPx: SLING.maxDragPx,
      powerCurve: SLING.powerCurve,
      invertDrag: SLING.invertDrag,
    });

    const scale = mode === 'throw' ? weapon.throwSpeedScale : 1;
    const solution =
      scale === 1
        ? solved
        : {
            ...solved,
            velocity: { x: solved.velocity.x * scale, y: solved.velocity.y * scale },
          };

    const dir = { x: Math.cos(solution.angleRad), y: Math.sin(solution.angleRad) };
    const offset = mode === 'move' ? 0 : this.muzzleOffset(unit, dir, weapon.radius);
    const blocked = mode === 'throw' && offset < SLING.minMuzzleClearancePx;
    const origin =
      mode === 'move'
        ? { x: unit.body.position.x, y: unit.body.position.y }
        : {
            x: unit.body.position.x + dir.x * offset,
            y: unit.body.position.y + dir.y * offset,
          };

    const trajectory = predictTrajectory(origin, solution.velocity, {
      frictionAir: mode === 'move' ? UNIT.frictionAir : weapon.frictionAir,
      frames: AIM.previewFrames,
      // Per-axis: the pirate is a 20x30 box, so he meets the ground 15px below his centre
      // but a wall only 10px to the side. A single radius put the landing marker 5px
      // inside the terrain, which is the case the player looks at most.
      halfExtents:
        mode === 'move'
          ? { x: UNIT.width / 2, y: UNIT.height / 2 }
          : { x: weapon.radius, y: weapon.radius },
      // A pirate is a box (box-vs-box inflation is exact); ordnance is a circle, whose
      // Minkowski sum with a slab has rounded corners.
      shape: mode === 'move' ? 'box' : 'circle',
      // A thrown weapon's muzzle may legally graze terrain by up to the clamp's start-point
      // allowance (a pirate flush against a wall lobbing something straight up). At the
      // predictor's default resting tolerance those launches reported a terrain impact at
      // frame 0 — a zero-length aim line with the blast circle drawn on the thrower — for
      // shots the game fires happily. The two tolerances have to agree or the preview and
      // the shot disagree, which is the whole thing `blocked` exists to prevent.
      contactTolerance: mode === 'throw' ? SLING.muzzleOverlapAllowancePx : undefined,
      terrain: this.terrainRects,
      waterLine: this.arena.waterLine,
      stopAtImpact: AIM.stopAtImpact,
    });

    return { solution, trajectory, origin, blocked };
  }

  private thrownWeapon(id: WeaponId): ThrownWeapon {
    const weapon = WEAPONS[id];
    if (weapon.kind !== 'thrown') {
      throw new Error(`${weapon.name} is not a thrown weapon`);
    }
    return weapon;
  }

  // ---------------------------------------------------------------- actions

  /** Fling the active unit. Throws if the turn rules forbid it. */
  performMove(drag: Vec2): void {
    const unit = this.activeUnit;
    if (!unit) throw new Error('No active unit');
    const preview = this.previewSling('move', drag);
    if (!preview) throw new Error('No active unit');
    if (preview.solution.inDeadZone) return;

    // Throws if illegal. This is the enforcement point for "no move after firing".
    this.turn.beginMove();

    this.M.Sleeping.set(unit.body, false);
    this.M.Body.setVelocity(unit.body, preview.solution.velocity);
    this.resetQuiet(unit.id);
    this.events.push({
      type: 'launch',
      entityId: unit.id,
      kind: 'move',
      power: preview.solution.power,
    });
  }

  /** Throw one of the active unit's thrown weapons. Throws if the rules forbid it. */
  performThrow(drag: Vec2, weaponId: WeaponId = 'cherryBomb'): void {
    const unit = this.activeUnit;
    if (!unit) throw new Error('No active unit');
    const weapon = this.thrownWeapon(weaponId);
    if (!this.canUseWeapon(weaponId)) {
      throw new Error(`${weapon.name} is not available this turn`);
    }
    const preview = this.previewSling('throw', drag, weaponId);
    if (!preview) throw new Error('No active unit');
    if (preview.solution.inDeadZone) return;
    if (preview.blocked) {
      // Terrain leaves nowhere to put the muzzle. Refusing costs nothing — no ammo, no
      // turn — and is what the aim line has already been showing. The alternative was
      // spawning ordnance inside a wall and letting the resolver decide which side of it
      // to eject the shot from.
      throw new Error(
        `${weapon.name} cannot be thrown that way: there is no room between the pirate ` +
          `and the terrain to release it`
      );
    }

    this.turn.beginAction();
    this.spendAmmo(unit.team, weaponId);
    const actionId = this.nextActionId++;

    const body = this.M.Bodies.circle(preview.origin.x, preview.origin.y, weapon.radius, {
      label: 'projectile',
      restitution: weapon.restitution,
      friction: weapon.friction,
      frictionAir: weapon.frictionAir,
      density: weapon.density,
      sleepThreshold: PHYSICS.sleepThreshold,
      collisionFilter: { category: CATEGORY.projectile, mask: 0xffff, group: 0 },
    });

    const projectile = this.addEntity({
      id: this.nextEntityId++,
      kind: 'projectile',
      body,
      hp: 1,
      maxHp: 1,
      team: unit.team,
      actionId,
      dead: false,
      weapon: weaponId,
      ownerId: unit.id,
      fuse: weapon.fuseFrames,
      age: 0,
      stillFrames: 0,
      shoveOrigins: weapon.shove ? new Map() : undefined,
    });

    this.M.Body.setVelocity(body, preview.solution.velocity);
    this.resetQuiet(projectile.id);
    this.events.push({
      type: 'launch',
      entityId: projectile.id,
      kind: 'throw',
      weapon: weaponId,
      power: preview.solution.power,
    });
  }

  /**
   * Is this a legal spot for a crate? The renderer calls this every frame to decide
   * between a ghost crate and the invalid-placement cursor, and `placeCrate` calls it
   * again before committing — the UI is never the authority.
   */
  placementAt(pos: Vec2): PlacementCheck {
    const weapon = WEAPONS.crates;
    const unit = this.activeUnit;
    if (!unit || !this.turn.canFire()) return { ok: false, reason: 'notYourTurn' };
    if (this.burstWeapon !== null && this.burstWeapon !== 'crates') {
      return { ok: false, reason: 'notYourTurn' };
    }
    if (this.ammoFor(unit.team, 'crates') <= 0) return { ok: false, reason: 'noAmmo' };

    const range = Math.hypot(pos.x - unit.body.position.x, pos.y - unit.body.position.y);
    if (range > weapon.maxRangePx) return { ok: false, reason: 'outOfRange' };

    const halfW = MATERIALS.crate.width / 2 + weapon.clearancePx;
    const halfH = MATERIALS.crate.height / 2 + weapon.clearancePx;
    if (
      pos.x - halfW < 0 ||
      pos.x + halfW > this.arena.width ||
      pos.y - halfH < 0 ||
      // A crate dropped into the sea is just a wasted crate.
      pos.y + halfH > this.arena.waterLine
    ) {
      return { ok: false, reason: 'outOfBounds' };
    }

    for (const slab of this.arena.terrain) {
      if (
        pos.x + halfW > slab.x &&
        pos.x - halfW < slab.x + slab.width &&
        pos.y + halfH > slab.y &&
        pos.y - halfH < slab.y + slab.height
      ) {
        return { ok: false, reason: 'blocked' };
      }
    }

    for (const e of this.liveEntities) {
      if (e.body.isStatic) continue;
      const b = e.body.bounds;
      if (
        pos.x + halfW > b.min.x &&
        pos.x - halfW < b.max.x &&
        pos.y + halfH > b.min.y &&
        pos.y - halfH < b.max.y
      ) {
        return { ok: false, reason: 'blocked' };
      }
    }

    return { ok: true, reason: 'ok' };
  }

  /**
   * Place one crate. A crate weapon action is worth `burst` placements, so the turn
   * extends until they are spent or the player ends the turn early.
   */
  placeCrate(pos: Vec2): Entity {
    const unit = this.activeUnit;
    if (!unit) throw new Error('No active unit');
    const check = this.placementAt(pos);
    if (!check.ok) throw new Error(`Cannot place a crate here: ${check.reason}`);

    const weapon = WEAPONS.crates;
    // The burst is only honoured on the first sub-action, so it has to be trimmed to the
    // stock on hand here — otherwise a team with two crates left would be handed three
    // placements and left staring at a cursor that could never be satisfied.
    const burst = Math.min(weapon.burst, this.ammoFor(unit.team, 'crates'));
    this.turn.beginAction(burst);
    this.burstWeapon = 'crates';
    this.spendAmmo(unit.team, 'crates');

    const crate = this.spawnCrate(pos.x, pos.y);
    this.resetQuiet(crate.id);
    this.events.push({ type: 'place', entityId: crate.id, x: pos.x, y: pos.y });
    return crate;
  }

  /**
   * TIDAL WAVE. No aiming: it sweeps the low ground and hits everyone, the caster's own
   * crew included. It starts at the active unit's side of the map and travels away from
   * him, so the crew he shoves towards the middle is his own.
   */
  performTidalWave(): void {
    const unit = this.activeUnit;
    if (!unit) throw new Error('No active unit');
    if (!this.canUseWeapon('tidalWave')) {
      throw new Error('Tidal Wave is not available this turn');
    }

    this.turn.beginAction();
    this.spendAmmo(unit.team, 'tidalWave');
    const actionId = this.nextActionId++;

    const weapon = WEAPONS.tidalWave;
    const dir: 1 | -1 = unit.body.position.x < this.arena.width / 2 ? 1 : -1;
    const crestY = this.waveCrestY;
    this.waveHit.clear();
    this.wave = {
      x: dir === 1 ? -weapon.crestHeightPx : this.arena.width + weapon.crestHeightPx,
      dir,
      crestY,
      team: unit.team,
      actionId,
    };
    this.events.push({ type: 'wave', stage: 'start', crestY, dir });
  }

  endTurnEarly(): void {
    this.turn.endTurnEarly();
  }

  private spendAmmo(team: number, weapon: WeaponId): void {
    const store = this.ammo[team];
    if (!store) return;
    if (store[weapon] === Infinity) return;
    store[weapon] = Math.max(0, store[weapon] - 1);
  }

  // ---------------------------------------------------------------- stepping

  /** One fixed 1/60 physics frame. This is the only place the world advances. */
  step(): void {
    this.frame++;

    // [S0] Matter has no CCD; clamp before the solver so per-frame displacement can
    // never exceed the thinnest legal terrain slab.
    for (const e of this.entities.values()) {
      if (e.dead || e.body.isStatic || e.body.isSleeping) continue;
      const v = e.body.velocity;
      const sp = Math.hypot(v.x, v.y);
      if (sp > PHYSICS.maxSpeed) {
        const s = PHYSICS.maxSpeed / sp;
        this.M.Body.setVelocity(e.body, { x: v.x * s, y: v.y * s });
      }
    }

    this.M.Engine.update(this.engine, FIXED_DT_MS);

    this.resolvePendingDetonations();
    this.resolveChainBlasts();
    this.stepWave();
    this.updateProjectiles();
    this.updateQuietFrames();
    this.cullDrowned();
    // AFTER cullDrowned, so a pirate who went into the sea this frame cannot collect on his
    // way down, and BEFORE turn.tick, so a collection that races the winning blow is
    // recorded before `gameOver` is pushed and the summary sees it.
    this.stepTreasure();

    const changed = this.turn.tick(FIXED_DT_MS);
    if (changed) {
    this.events.push({
      type: 'phase',
      phase: this.turn.phase,
      team: this.turn.team,
      turnNumber: this.turn.turnNumber,
    });
      if (this.turn.phase === 'gameOver') {
        this.events.push({
          type: 'gameOver',
          winner: this.turn.winner,
          draw: this.turn.isDraw,
          turnNumber: this.turn.turnNumber,
        });
      }
    }
  }

  private resetQuiet(id: number): void {
    this.quietFrames.set(id, 0);
  }

  private updateQuietFrames(): void {
    for (const e of this.entities.values()) {
      if (e.dead || e.body.isStatic) continue;
      const speed = Math.hypot(e.body.velocity.x, e.body.velocity.y);
      if (speed > TURN.settleSpeed) this.quietFrames.set(e.id, 0);
      else this.quietFrames.set(e.id, (this.quietFrames.get(e.id) ?? 0) + 1);
    }
  }

  /**
   * Ages every projectile and resolves the ones whose rule says it is time.
   *
   *  - `impact` weapons are resolved by `onContact`; here they only ever hit their fuse.
   *  - `rest` weapons (dynamite) detonate once they have armed and then stopped moving.
   *    That is the whole weapon: it may bounce as far as it likes first.
   *  - `never` weapons (boulder) do the same, but settle their shove ledger instead of
   *    exploding.
   */
  private updateProjectiles(): void {
    for (const e of this.entities.values()) {
      if (e.kind !== 'projectile' || e.dead) continue;
      const weapon = this.thrownWeapon(e.weapon ?? 'cherryBomb');

      e.age = (e.age ?? 0) + 1;
      if (e.fuse !== undefined) e.fuse--;

      const speed = Math.hypot(e.body.velocity.x, e.body.velocity.y);
      if (speed > TURN.settleSpeed) e.stillFrames = 0;
      else e.stillFrames = (e.stillFrames ?? 0) + 1;

      const alreadyQueued = this.pendingDetonations.some((p) => p.projectile.id === e.id);
      if (alreadyQueued) continue;

      const fuseOut = (e.fuse ?? Infinity) <= 0;
      const armed = e.age >= weapon.armFrames;
      const atRest =
        weapon.detonate !== 'impact' &&
        armed &&
        ((e.stillFrames ?? 0) >= weapon.restFrames || e.body.isSleeping);

      if (fuseOut || atRest) this.pendingDetonations.push({ projectile: e });
    }
  }

  private onContact(a: MatterBody, b: MatterBody): void {
    for (const [self, other] of [
      [a, b],
      [b, a],
    ] as const) {
      const entity = this.bodyToEntity.get(self.id);
      if (!entity || entity.kind !== 'projectile' || entity.dead) continue;

      const weapon = this.thrownWeapon(entity.weapon ?? 'cherryBomb');
      const otherEntity = this.bodyToEntity.get(other.id);

      // Don't resolve on the thrower while the ordnance is still clearing his body.
      const ownGrace =
        otherEntity !== undefined &&
        otherEntity.id === entity.ownerId &&
        (entity.age ?? 0) < weapon.ownerGraceFrames;
      if (ownGrace) continue;

      if (weapon.shove) {
        this.recordShove(entity, weapon, otherEntity);
        continue;
      }

      if (!weapon.detonate || weapon.detonate !== 'impact') continue;

      const queued = this.pendingDetonations.find((pending) => pending.projectile.id === entity.id);
      if (queued) {
        if (
          queued.directHitEntityId === undefined &&
          otherEntity &&
          otherEntity.id !== entity.ownerId
        ) {
          queued.directHitEntityId = otherEntity.id;
        }
        continue;
      }
      this.pendingDetonations.push({
        projectile: entity,
        directHitEntityId:
          otherEntity && otherEntity.id !== entity.ownerId ? otherEntity.id : undefined,
      });
    }
  }

  /**
   * A boulder has touched something. Note where the victim was standing (once — the first
   * touch is what the damage is measured from), shove it along, and smash straight through
   * crates and barrels if it is still moving fast enough.
   */
  private recordShove(boulder: Entity, weapon: ThrownWeapon, victim: Entity | undefined): void {
    const shove = weapon.shove;
    if (!shove || !victim || victim.dead || victim.body.isStatic) return;
    if (victim.kind === 'projectile') return;

    const speed = Math.hypot(boulder.body.velocity.x, boulder.body.velocity.y);
    if (speed < TURN.settleSpeed) return;

    const ledger = boulder.shoveOrigins;
    if (ledger && !ledger.has(victim.id)) {
      ledger.set(victim.id, { x: victim.body.position.x, y: victim.body.position.y });
    }

    addClampedVelocity(
      this.M,
      victim.body,
      shoveImpulse(boulder.body.position, victim.body.position, speed, shove),
      PHYSICS.maxSpeed
    );
    this.resetQuiet(victim.id);

    // The boulder's other identity: it clears cover by going *through* it, in a line,
    // rather than by blowing it up in a circle.
    const smashable = victim.kind === 'crate' || victim.kind === 'barrel';
    if (smashable && speed >= shove.smashSpeed) {
      this.destroyProp(victim, 'smashed', boulder.team, boulder.actionId ?? 0);
    }
  }

  /**
   * Settle a boulder's ledger: everything it touched takes damage proportional to how far
   * it ended up from where it was first struck. Victims that drowned on the way are
   * already dead and are skipped — the water got there first, which is the point.
   */
  private resolveShoveLedger(boulder: Entity): void {
    const weapon = this.thrownWeapon(boulder.weapon ?? 'boulder');
    const shove = weapon.shove;
    const ledger = boulder.shoveOrigins;
    if (!shove || !ledger) return;

    for (const [victimId, from] of ledger) {
      const victim = this.entities.get(victimId);
      if (!victim || victim.dead) continue;
      const distance = Math.hypot(
        victim.body.position.x - from.x,
        victim.body.position.y - from.y
      );
      const dmg = shoveDamage(distance, shove);
      this.events.push({
        type: 'shove',
        entityId: victimId,
        distance,
        x: victim.body.position.x,
        y: victim.body.position.y,
      });
      if (dmg <= 0) continue;
      // 'smashed', not 'blast': nothing exploded. A boulder that bowls a crate along
      // until it comes apart is the same kind of kill as one that rolls straight
      // through it, and the renderer should not draw a fireball for either.
      this.applyHit(victim, dmg, 'smashed', boulder.team, boulder.actionId ?? 0);
    }
    ledger.clear();
  }

  /**
   * Detonations are queued during collision callbacks and resolved after the solver
   * finishes, because removing a body mid-callback corrupts Matter's pair iteration.
   */
  private resolvePendingDetonations(): void {
    if (this.pendingDetonations.length === 0) return;
    const queue = this.pendingDetonations;
    this.pendingDetonations = [];

    for (const pending of queue) {
      const { projectile, directHitEntityId } = pending;
      if (projectile.dead) continue;
      const weaponId = projectile.weapon ?? 'cherryBomb';
      const weapon = this.thrownWeapon(weaponId);
      const origin = { x: projectile.body.position.x, y: projectile.body.position.y };

      if (weapon.shove) this.resolveShoveLedger(projectile);

      this.removeEntity(projectile);
      this.events.push({ type: 'settle', entityId: projectile.id, weapon: weaponId, ...origin });

      if (weapon.blast) {
        this.explode(
          origin,
          weapon.blast,
          weaponId,
          weapon.radius,
          directHitEntityId,
          projectile.team,
          projectile.actionId ?? 0
        );
      }
    }
  }

  /**
   * Chain reactions. A barrel caught in a blast does not go off in the same instant — it
   * is queued a few frames later, so a chain reads as a chain rather than as one
   * simultaneous bang, and so `explode()` never recurses into itself.
   *
   * Termination is structural: a barrel is dead before it is queued, and a dead prop is
   * never queued again. `BLAST.maxChainDepth` bounds the work per frame regardless.
   */
  private resolveChainBlasts(): void {
    if (this.pendingChain.length === 0) return;
    const due = this.pendingChain.filter((c) => c.frame <= this.frame);
    if (due.length === 0) return;
    this.pendingChain = this.pendingChain.filter((c) => c.frame > this.frame);

    for (const blast of due.slice(0, BLAST.maxChainDepth)) {
      this.explode(
        blast.at,
        blast.blast,
        blast.source,
        blast.originRadius,
        undefined,
        blast.sourceTeam,
        blast.actionId
      );
    }
  }

  /** Public so weapons, props and tests can all reuse the one blast implementation. */
  explode(
    origin: Vec2,
    blast: BlastSpec,
    source: BlastSource,
    originRadius = 0,
    directHitEntityId?: number,
    sourceTeam: number | null = null,
    actionId = 0
  ): void {
    this.events.push({
      type: 'explosion',
      x: origin.x,
      y: origin.y,
      radius: blast.radius,
      source,
      sourceTeam,
      actionId,
    });

    // Snapshot: applying damage can kill entities mid-loop.
    for (const e of this.liveEntities) {
      if (e.body.isStatic) continue;
      const pos = { x: e.body.position.x, y: e.body.position.y };
      const dist = Math.hypot(pos.x - origin.x, pos.y - origin.y);
      if (dist > blast.radius) continue;

      const kb = blastKnockback(origin, pos, blast);
      // Clamp the *result* synchronously rather than applying a force. Matter's
      // Body.update turns force into velocity and integrates position in the same call,
      // so a force is invisible to the per-frame clamp that runs before Engine.update and
      // lands in full — measured at 50.7px displacement for three chained blasts against
      // an 18px clamp. Forces also accumulate, so a barrel chain would add up without
      // limit. See docs/decisions/0003-impulse-clamping.md.
      addClampedVelocity(this.M, e.body, kb, PHYSICS.maxSpeed);
      this.resetQuiet(e.id);

      if (e.kind === 'projectile') continue;

      const direct = directHitEntityId === e.id;

      // "Destroyed by any hit, no explosion of their own" — for barrels, read "no
      // explosion of their own until they go off, which they very much do".
      if (direct && (e.kind === 'crate' || e.kind === 'barrel')) {
        const material = e.kind === 'crate' ? MATERIALS.crate : MATERIALS.barrel;
        if (material.destroyedByDirectHit) {
          this.destroyProp(e, 'blast', sourceTeam, actionId);
          continue;
        }
      }

      // Friendly fire is fully on, exactly as in the original.
      const damagePoint = this.damagePoint(origin, e, originRadius);
      const dmg = direct ? blast.maxDamage : blastDamage(origin, damagePoint, blast);
      if (dmg <= 0) continue;
      this.applyHit(e, dmg, 'blast', sourceTeam, actionId);
    }
  }

  /** Damage anything, and route props through the destruction path so barrels chain. */
  private applyHit(
    e: Entity,
    amount: number,
    cause: 'blast' | 'wave' | 'smashed',
    sourceTeam: number | null,
    actionId: number
  ): void {
    const result = applyDamage(e.hp, amount);
    e.hp = result.hp;
    this.events.push({
      type: 'damage',
      entityId: e.id,
      amount: result.applied,
      x: e.body.position.x,
      y: e.body.position.y,
      team: e.team,
      kind: e.kind,
      sourceTeam,
      actionId,
      cause,
    });
    if (!result.died) return;
    if (e.kind === 'crate' || e.kind === 'barrel') {
      this.destroyProp(e, cause, sourceTeam, actionId);
    }
    else this.kill(e, cause);
  }

  /**
   * Destroy a placed prop. Crates simply break; barrels are gunpowder, and queue a blast
   * of their own a few frames later — which is what makes a line of barrels worth aiming
   * at, and what makes standing beside one a mistake.
   */
  private destroyProp(
    e: Entity,
    cause: 'blast' | 'water' | 'smashed' | 'wave',
    sourceTeam: number | null = null,
    actionId = 0
  ): void {
    if (e.dead) return;
    if (e.kind === 'barrel') {
      this.pendingChain.push({
        at: { x: e.body.position.x, y: e.body.position.y },
        frame: this.frame + MATERIALS.barrel.chainDelayFrames,
        blast: MATERIALS.barrel.blast,
        source: 'barrel',
        originRadius: MATERIALS.barrel.radius,
        sourceTeam,
        actionId,
      });
    }
    this.kill(e, cause);
  }

  private damagePoint(origin: Vec2, entity: Entity, originRadius: number): Vec2 {
    // Shared with the AI (`blastDamagePoint` in game/combat.ts). The two must agree: the
    // AI decides whether a shot is worth taking from the same geometry that decides what
    // it does. Note that Matter's `Bodies.rectangle` sets `circleRadius` to 0, not
    // undefined — which is what once sent every box body down the circle branch with
    // radius 0 and made the AABB branch dead code.
    return blastDamagePoint(origin, entity.body, originRadius);
  }

  /**
   * Advance the tidal wave one frame. Everything whose centre is at or below the crest
   * takes damage the moment the front reaches it — your own crew included, at only one
   * point less. High ground is completely safe, which is the entire decision.
   */
  private stepWave(): void {
    const wave = this.wave;
    if (!wave) return;

    const weapon = WEAPONS.tidalWave;
    wave.x += wave.dir * weapon.sweepSpeed;

    for (const e of this.liveEntities) {
      if (e.body.isStatic || this.waveHit.has(e.id)) continue;
      if (e.body.position.y < wave.crestY) continue;
      const reached =
        wave.dir === 1 ? e.body.position.x <= wave.x : e.body.position.x >= wave.x;
      if (!reached) continue;

      this.waveHit.add(e.id);
      addClampedVelocity(
        this.M,
        e.body,
        wavePush(e.body.position.x, wave.dir, this.arena.width, weapon, this.wavePushMode),
        PHYSICS.maxSpeed
      );
      this.resetQuiet(e.id);

      if (e.kind !== 'unit') continue;
      // Props are tumbled, not destroyed. Obliterating them would set off every barrel on
      // the low ground, which dwarfs the wave's designed 23/24 and — because the front
      // reaches the caster's own crew BEFORE their barrels, and the enemy's barrels before
      // their crew — reliably killed the caster's own pirate while the enemy's survived.
      // Measured both ways in docs/decisions/0004-weapon-identity.md. Water soaking
      // gunpowder rather than igniting it is also the less silly reading.
      const amount = e.team === wave.team ? weapon.ownDamage : weapon.damage;
      this.applyHit(e, amount, 'wave', wave.team, wave.actionId);
    }

    const done =
      wave.dir === 1
        ? wave.x > this.arena.width + weapon.crestHeightPx
        : wave.x < -weapon.crestHeightPx;
    if (done) {
      this.events.push({ type: 'wave', stage: 'end', crestY: wave.crestY, dir: wave.dir });
      this.wave = null;
      this.waveHit.clear();
    }
  }

  private cullDrowned(): void {
    for (const e of this.liveEntities) {
      if (e.body.isStatic) continue;
      if (e.body.position.y < this.arena.waterLine) continue;
      // Water is instant death, and bottomless. Culling also guards the original game's
      // "anchor falls forever so the turn never ends" bug.
      if (e.kind === 'projectile') {
        const weapon = this.thrownWeapon(e.weapon ?? 'cherryBomb');
        // A boulder that rolls into the sea still owes damage for everyone it bowled
        // over on the way, and that ledger has to be settled before it is removed.
        if (weapon.shove) this.resolveShoveLedger(e);
      }
      this.kill(e, 'water');
    }
  }

  // ---------------------------------------------------------------- treasure

  /** The chest on the board, for the renderer and the AI. Null when there is none. */
  get activeTreasure(): TreasureState | null {
    return this.treasure;
  }

  /** True only once the announcement has finished and the chest can actually be taken. */
  get treasureIsCollectible(): boolean {
    return this.treasure?.phase === 'available';
  }

  /** Chests dropped and chests taken this match, for the bench and the tests. */
  get treasureCounts(): { dropped: number; collected: number } {
    return { dropped: this.treasureDrops, collected: this.treasureCollections };
  }

  /**
   * The world snapshot the placement rules are allowed to see.
   *
   * Built fresh at each drop rather than cached, because two of the rules
   * (`clearOfBodies`, `reachableByBothCrews`) are answers about where everything is
   * *right now* — props get blown across the map and pirates die.
   */
  private treasureContext(): TreasureContext {
    const bodies: Box[] = [];
    const props: Box[] = [];
    for (const e of this.liveEntities) {
      if (e.body.isStatic) continue;
      const box: Box = {
        min: { x: e.body.bounds.min.x, y: e.body.bounds.min.y },
        max: { x: e.body.bounds.max.x, y: e.body.bounds.max.y },
      };
      bodies.push(box);
      if (e.kind === 'crate' || e.kind === 'barrel') props.push(box);
    }

    const crews: Vec2[][] = [[], []];
    for (const u of this.units()) {
      const crew = crews[u.team];
      if (crew) crew.push({ x: u.body.position.x, y: u.body.position.y });
    }

    return { arena: this.arena, bodies, props, crews };
  }

  /**
   * Called once per turn handover. Decides whether this is the turn the chest lands on.
   *
   * The schedule was drawn at construction, so this is not a per-turn dice roll — it is a
   * comparison against a number the seed already fixed. The retry loop matters more than
   * it looks: if the drawn turn arrives and no candidate passes the rule table (every deck
   * crowded with props, a crew wiped down to one pirate in a corner), the drop rolls
   * forward rather than being silently cancelled for the match.
   */
  private considerTreasureDrop(): void {
    if (this.treasureDropTurn === null) return;
    if (this.treasureDrops >= TREASURE.dropsPerMatch) return;

    const turn = this.turn.turnNumber;
    if (turn < this.treasureDropTurn) return;
    if (turn > TREASURE.retryUntilTurn) {
      this.treasureDropTurn = null;
      return;
    }
    // A chest still sitting on the board is not replaced by another one.
    if (this.treasure !== null) return;

    const spot = chooseTreasureSpot(this.treasureContext(), this.treasureRng);
    if (!spot) return;

    this.treasure = {
      x: spot.x,
      y: spot.y,
      phase: 'announced',
      framesUntilAvailable: TREASURE.announceFrames,
      spawnedOnTurn: turn,
    };
    this.treasureDrops++;
    this.treasureDropTurn = null;
    this.events.push({
      type: 'treasure',
      stage: 'announced',
      x: spot.x,
      y: spot.y,
      turnNumber: turn,
    });
  }

  /**
   * One frame of the chest: run down the announcement, then look for a pirate touching it.
   *
   * Collection is tested by AABB overlap every frame rather than by a Matter contact, which
   * is what makes "including during a movement sling" fall out for free — a pirate in
   * mid-air is a moving box like any other, and there is no collision to arrange for a
   * chest that has no body.
   *
   * ATOMICITY. `this.treasure` is cleared BEFORE the award is computed or the event is
   * pushed, and the loop breaks. A second pirate overlapping on the same frame therefore
   * finds nothing to collect, and so does a re-entrant call. Units are walked in ascending
   * entity id so a genuine two-pirate tie resolves the same way on every run and on every
   * machine, rather than by whichever order Matter happened to report.
   */
  private stepTreasure(): void {
    const chest = this.treasure;
    if (!chest) return;

    if (chest.phase === 'announced') {
      chest.framesUntilAvailable--;
      if (chest.framesUntilAvailable > 0) return;
      chest.framesUntilAvailable = 0;
      chest.phase = 'available';
      this.events.push({
        type: 'treasure',
        stage: 'ready',
        x: chest.x,
        y: chest.y,
        turnNumber: this.turn.turnNumber,
      });
      return;
    }

    const reach = treasureCollectBox(chest);
    const candidates = this.units().sort((a, b) => a.id - b.id);
    for (const unit of candidates) {
      // Two tests, and the relationship between them is deliberate.
      //
      // `treasureWouldCollect` is the exact box the AI also reasons with, so the computer
      // can never believe in a pickup the rules refuse. Matter's `body.bounds` is SWEPT by
      // velocity, so the second test additionally catches a pirate who crossed the chest
      // at speed during a sling and would otherwise have tunnelled straight past it.
      //
      // The AI's predicate is therefore a strict subset of this one: the rules are more
      // generous than the computer expects, never less.
      if (!treasureWouldCollect(unit.body.position, chest)) {
        const swept: Box = {
          min: { x: unit.body.bounds.min.x, y: unit.body.bounds.min.y },
          max: { x: unit.body.bounds.max.x, y: unit.body.bounds.max.y },
        };
        if (!boxesOverlap(reach, swept)) continue;
      }
      this.collectTreasure(unit, chest);
      return;
    }
  }

  /**
   * Hand a chest over. The only place treasure ammunition is ever granted.
   *
   * Deliberately does NOT go through `TurnController.beginAction`: collecting is not a
   * weapon action, it costs no move and it does not end a turn. Routing it through the
   * turn machine would have made mid-sling collection impossible, because `canFire()` is
   * false for the whole of `resolvingMove`.
   *
   * The recipient is the team that touched it, which is not necessarily the team whose
   * turn it is — a pirate shoved across the map by a boulder collects on the enemy's turn,
   * and that is the feature working, not a bug.
   */
  private collectTreasure(unit: Entity, chest: TreasureState): void {
    // Cleared first. Everything after this point is bookkeeping on a chest that is already
    // off the board, so nothing below can be made to fire twice.
    this.treasure = null;
    this.treasureCollections++;

    const roll = rollTreasureReward(this.inventory(unit.team), this.treasureRng);
    const awards: TreasureAward[] = [];
    if (roll && roll.amount > 0) {
      const total = this.awardAmmo(unit.team, roll.weapon, roll.amount, roll.cap);
      awards.push({ weapon: roll.weapon, amount: roll.amount, total });
    }

    this.events.push({
      type: 'treasure',
      stage: 'collected',
      x: chest.x,
      y: chest.y,
      turnNumber: this.turn.turnNumber,
      team: unit.team,
      entityId: unit.id,
      awards,
    });
  }

  /**
   * Add rounds to a team's locker, clamped to `cap`. Returns the resulting stock.
   *
   * The `Infinity` guard mirrors `spendAmmo`'s exactly, and for the same reason from the
   * other direction: an infinite store must be left alone. Without it a numeric cap would
   * *demote* the Cherry Bomb from infinite down to the cap and quietly delete the only
   * guarantee that a crew always has a legal action. `assertTreasureIsSafe` makes the
   * reward table incapable of asking for that; this is the second line of defence.
   */
  private awardAmmo(team: number, weapon: WeaponId, amount: number, cap: number): number {
    const store = this.ammo[team];
    if (!store) return 0;
    if (store[weapon] === Infinity) return store[weapon];
    store[weapon] = Math.min(cap, store[weapon] + Math.max(0, amount));
    return store[weapon];
  }

  /**
   * Last-resort settlement, used only when a resolve phase hits its timeout.
   *
   * Everything that still owes the world something is made to pay up first: a wave still
   * crossing is run to the far edge, live ordnance is resolved where it lies, and queued
   * chain blasts go off. Only then is anything still moving stopped.
   *
   * Resolving the ordnance matters more than it looks. Abandoning a live projectile here
   * would leave a boulder's shove ledger unsettled (so a pirate who had just been bowled
   * across the beach would take no damage at all) and would leave its body in the world
   * permanently, blocking shots and absorbing explosions for the rest of the match.
   *
   * This exists so the game-over check never runs against a world with bodies still in
   * flight — otherwise a team could be declared the winner while its last pirate is still
   * falling towards the water.
   */
  forceSettle(): void {
    while (this.wave !== null) this.stepWave();

    for (const e of this.liveEntities) {
      if (e.kind !== 'projectile') continue;
      if (this.pendingDetonations.some((p) => p.projectile.id === e.id)) continue;
      this.pendingDetonations.push({ projectile: e });
    }
    this.resolvePendingDetonations();

    for (let guard = 0; this.pendingChain.length > 0 && guard < BLAST.maxChainDepth; guard++) {
      const due = this.pendingChain.splice(0, BLAST.maxChainDepth);
      for (const c of due) {
        this.explode(
          c.at,
          c.blast,
          c.source,
          c.originRadius,
          undefined,
          c.sourceTeam,
          c.actionId
        );
      }
    }
    this.pendingChain = [];

    for (const e of this.liveEntities) {
      if (e.body.isStatic) continue;
      if (e.body.position.y >= WORLD.cullLine) {
        this.kill(e, 'water');
        continue;
      }
      this.M.Body.setVelocity(e.body, { x: 0, y: 0 });
      this.M.Body.setAngularVelocity(e.body, 0);
      this.M.Sleeping.set(e.body, true);
      this.quietFrames.set(e.id, TURN.settleFrames);
    }
  }

  private kill(e: Entity, cause: 'blast' | 'water' | 'smashed' | 'wave'): void {
    if (e.dead) return;
    const x = e.body.position.x;
    const y = e.body.position.y;
    e.hp = 0;
    this.events.push({ type: 'death', entityId: e.id, kind: e.kind, team: e.team, x, y, cause });
    this.removeEntity(e);
  }

  /**
   * Takes the body out of the world but KEEPS the entity record, marked dead, so the
   * original roster stays knowable (see `teamHp`). All iteration sites filter on `!dead`.
   */
  private removeEntity(e: Entity): void {
    e.dead = true;
    this.M.Composite.remove(this.engine.world, e.body);
    this.bodyToEntity.delete(e.body.id);
    this.quietFrames.delete(e.id);
  }

  /** Bounds used by the camera and the water renderer. */
  get bounds(): { width: number; height: number; waterLine: number } {
    return {
      width: this.arena.width,
      height: this.arena.height,
      waterLine: this.arena.waterLine,
    };
  }

  get frameCount(): number {
    return this.frame;
  }
}

export { WORLD, BLAST };
