/**
 * The simulation: Matter world, entities, and the rules that act on them.
 *
 * The Matter namespace is injected so this whole file runs headlessly in Node under
 * vitest. Nothing here touches Phaser or the DOM. The renderer observes this; it never
 * mutates it except through the documented action methods.
 */

import {
  assertWeaponsAreSafe,
  AIM,
  BLAST,
  FIXED_DT_MS,
  MATERIALS,
  PHYSICS,
  SLING,
  TURN,
  UNIT,
  WEAPONS,
  WORLD,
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
import { predictTrajectory, solveSling, type Rect, type Trajectory } from '../core/ballistics';
import { applyDamage, blastDamage, blastKnockback, type BlastSpec } from './combat';
import { createArena, validateArena, type Arena } from './arena';
import { TurnController, type TurnHost } from './turn';

export type EntityKind = 'unit' | 'crate' | 'barrel' | 'projectile' | 'terrain';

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
  fuse?: number;
}

export type SimEvent =
  | { type: 'explosion'; x: number; y: number; radius: number; weapon: WeaponId }
  | { type: 'damage'; entityId: number; amount: number; x: number; y: number; team: number }
  | { type: 'death'; entityId: number; kind: EntityKind; team: number; x: number; y: number; cause: 'blast' | 'water' }
  | { type: 'launch'; entityId: number; kind: 'move' | 'throw'; power: number }
  | { type: 'phase'; phase: string }
  | { type: 'gameOver'; winner: number | null; draw: boolean };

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

export class Simulation {
  readonly M: MatterNamespace;
  readonly rng: Rng;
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
  private frame = 0;
  /** Per-instance, so entity ids are reproducible from a seed. */
  private nextEntityId = 1;

  constructor(opts: SimOptions) {
    this.M = opts.matter;
    this.rng = opts.rng;
    this.arena = opts.arena ?? createArena();
    validateArena(this.arena);
    assertWeaponsAreSafe();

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
      if (prop.kind === 'crate') {
        const m = MATERIALS.crate;
        const body = this.M.Bodies.rectangle(prop.x, prop.y, m.width, m.height, {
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
        this.addEntity({
          id: this.nextEntityId++,
          kind: 'crate',
          body,
          hp: m.hp,
          maxHp: m.hp,
          team: -1,
          dead: false,
        });
      } else {
        const m = MATERIALS.barrel;
        const body = this.M.Bodies.circle(prop.x, prop.y, m.radius, {
          label: 'barrel',
          friction: m.friction,
          frictionStatic: m.frictionStatic,
          restitution: m.restitution,
          density: m.density,
          frictionAir: m.frictionAir,
          sleepThreshold: PHYSICS.sleepThreshold,
          collisionFilter: { category: CATEGORY.prop, mask: 0xffff, group: 0 },
        });
        this.addEntity({
          id: this.nextEntityId++,
          kind: 'barrel',
          body,
          hp: m.hp,
          maxHp: m.hp,
          team: -1,
          dead: false,
        });
      }
    }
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
   */
  isWorldSettled(): boolean {
    for (const e of this.entities.values()) {
      if (e.dead || e.body.isStatic) continue;
      if (e.body.isSleeping) continue;
      const speed = Math.hypot(e.body.velocity.x, e.body.velocity.y);
      const quiet = this.quietFrames.get(e.id) ?? 0;
      if (speed > TURN.settleSpeed || quiet < TURN.settleFrames) return false;
    }
    return true;
  }

  // ---------------------------------------------------------------- actions

  /** Where a launch originates for the active unit, along the given direction. */
  muzzle(unit: Entity, dir: Vec2): Vec2 {
    return {
      x: unit.body.position.x + dir.x * SLING.muzzleOffsetPx,
      y: unit.body.position.y + dir.y * SLING.muzzleOffsetPx,
    };
  }

  /**
   * Resolve a drag into a preview. `drag` is anchor -> pointer, in world space.
   * Used for the aim line, and by the AI in a later stage.
   */
  previewSling(mode: 'move' | 'throw', drag: Vec2): {
    solution: ReturnType<typeof solveSling>;
    trajectory: Trajectory;
    origin: Vec2;
  } | null {
    const unit = this.activeUnit;
    if (!unit) return null;

    const profile = mode === 'move' ? SLING.move : SLING.throw;
    const solution = solveSling(drag, profile, {
      deadZonePx: SLING.deadZonePx,
      maxDragPx: SLING.maxDragPx,
      powerCurve: SLING.powerCurve,
      invertDrag: SLING.invertDrag,
    });

    const dir = { x: Math.cos(solution.angleRad), y: Math.sin(solution.angleRad) };
    const weapon = WEAPONS.cherryBomb;
    const origin =
      mode === 'move'
        ? { x: unit.body.position.x, y: unit.body.position.y }
        : this.muzzle(unit, dir);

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
      terrain: this.terrainRects,
      waterLine: this.arena.waterLine,
      stopAtImpact: AIM.stopAtImpact,
    });

    return { solution, trajectory, origin };
  }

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

  /** Throw the active unit's weapon. Throws if the turn rules forbid it. */
  performThrow(drag: Vec2, weaponId: WeaponId = 'cherryBomb'): void {
    const unit = this.activeUnit;
    if (!unit) throw new Error('No active unit');
    const preview = this.previewSling('throw', drag);
    if (!preview) throw new Error('No active unit');
    if (preview.solution.inDeadZone) return;

    this.turn.beginAction();

    const weapon = WEAPONS[weaponId];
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
      dead: false,
      weapon: weaponId,
      ownerId: unit.id,
      fuse: weapon.fuseFrames,
    });

    this.M.Body.setVelocity(body, preview.solution.velocity);
    this.resetQuiet(projectile.id);
    this.events.push({
      type: 'launch',
      entityId: projectile.id,
      kind: 'throw',
      power: preview.solution.power,
    });
  }

  endTurnEarly(): void {
    this.turn.endTurnEarly();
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
    this.updateFuses();
    this.updateQuietFrames();
    this.cullDrowned();

    const changed = this.turn.tick(FIXED_DT_MS);
    if (changed) {
      this.events.push({ type: 'phase', phase: this.turn.phase });
      if (this.turn.phase === 'gameOver') {
        this.events.push({
          type: 'gameOver',
          winner: this.turn.winner,
          draw: this.turn.isDraw,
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

  private updateFuses(): void {
    for (const e of this.entities.values()) {
      if (e.kind !== 'projectile' || e.dead || e.fuse === undefined) continue;
      e.fuse--;
      if (e.fuse <= 0 && !this.pendingDetonations.some((pending) => pending.projectile.id === e.id)) {
        this.pendingDetonations.push({ projectile: e });
      }
    }
  }

  private onContact(a: MatterBody, b: MatterBody): void {
    for (const [self, other] of [
      [a, b],
      [b, a],
    ] as const) {
      const entity = this.bodyToEntity.get(self.id);
      if (!entity || entity.kind !== 'projectile' || entity.dead) continue;

      const weapon = WEAPONS[entity.weapon ?? 'cherryBomb'];
      if (!weapon.detonateOnImpact) continue;

      // Don't detonate on the thrower while the bomb is still clearing his body.
      const otherEntity = this.bodyToEntity.get(other.id);
      const framesSinceLaunch = weapon.fuseFrames - (entity.fuse ?? 0);
      if (
        otherEntity &&
        otherEntity.id === entity.ownerId &&
        framesSinceLaunch < weapon.ownerGraceFrames
      ) {
        continue;
      }

      const queued = this.pendingDetonations.find((pending) => pending.projectile.id === entity.id);
      if (queued) {
        if (queued.directHitEntityId === undefined && otherEntity && otherEntity.id !== entity.ownerId) {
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
      const weapon = WEAPONS[projectile.weapon ?? 'cherryBomb'];
      const origin = { x: projectile.body.position.x, y: projectile.body.position.y };
      this.removeEntity(projectile);
      this.explode(
        origin,
        weapon.blast,
        projectile.weapon ?? 'cherryBomb',
        weapon.radius,
        directHitEntityId
      );
    }
  }

  /** Public so later weapons (and barrel chain reactions) can reuse it. */
  explode(
    origin: Vec2,
    blast: BlastSpec,
    weapon: WeaponId,
    originRadius = 0,
    directHitEntityId?: number
  ): void {
    this.events.push({
      type: 'explosion',
      x: origin.x,
      y: origin.y,
      radius: blast.radius,
      weapon,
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

      // Friendly fire is fully on, exactly as in the original.
      const damagePoint = this.damagePoint(origin, e, originRadius);
      const dmg =
        directHitEntityId === e.id ? blast.maxDamage : blastDamage(origin, damagePoint, blast);
      if (dmg <= 0) continue;
      const result = applyDamage(e.hp, dmg);
      e.hp = result.hp;
      this.events.push({
        type: 'damage',
        entityId: e.id,
        amount: result.applied,
        x: pos.x,
        y: pos.y,
        team: e.team,
      });
      if (result.died) this.kill(e, 'blast');
    }
  }

  private damagePoint(origin: Vec2, entity: Entity, originRadius: number): Vec2 {
    const circleRadius =
      entity.body.circleRadius ??
      (entity.kind === 'barrel' ? MATERIALS.barrel.radius : undefined);
    if (circleRadius !== undefined) {
      const dx = origin.x - entity.body.position.x;
      const dy = origin.y - entity.body.position.y;
      const dist = Math.hypot(dx, dy);
      const surface = Math.max(0, dist - (circleRadius + originRadius));
      if (surface === 0 || dist === 0) return origin;
      const scale = surface / dist;
      return {
        x: origin.x - dx * scale,
        y: origin.y - dy * scale,
      };
    }

    const minX = entity.body.bounds.min.x;
    const maxX = entity.body.bounds.max.x;
    const minY = entity.body.bounds.min.y;
    const maxY = entity.body.bounds.max.y;
    const nearestX = Math.max(minX, Math.min(origin.x, maxX));
    const nearestY = Math.max(minY, Math.min(origin.y, maxY));
    const dx = origin.x - nearestX;
    const dy = origin.y - nearestY;
    const dist = Math.hypot(dx, dy);
    const surface = Math.max(0, dist - originRadius);
    if (surface === 0 || dist === 0) return origin;
    const scale = surface / dist;
    return {
      x: origin.x - dx * scale,
      y: origin.y - dy * scale,
    };
  }

  private cullDrowned(): void {
    for (const e of this.liveEntities) {
      if (e.body.isStatic) continue;
      if (e.body.position.y < this.arena.waterLine) continue;
      // Water is instant death, and bottomless. Culling also guards the original game's
      // "anchor falls forever so the turn never ends" bug.
      this.kill(e, 'water');
    }
  }

  /**
   * Last-resort settlement, used only when a resolve phase hits its timeout.
   *
   * Anything past the cull line is unrecoverable and is drowned; anything else still
   * moving is stopped. This exists so the game-over check never runs against a world with
   * bodies still in flight — otherwise a team could be declared the winner while its last
   * pirate is still falling towards the water.
   */
  forceSettle(): void {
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

  private kill(e: Entity, cause: 'blast' | 'water'): void {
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
