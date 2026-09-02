/**
 * Structural types for the Matter namespace, plus the helpers that every part of the
 * game uses to talk to it.
 *
 * The Matter namespace is *injected* rather than imported, for two reasons:
 *  - in the browser it comes from `Phaser.Physics.Matter.Matter` (Phaser's vendored copy);
 *  - in Node tests it is loaded from Phaser's package by filesystem path.
 * Importing `phaser` directly would drag in the DOM and make the simulation untestable.
 */

export interface Vec2 {
  x: number;
  y: number;
}

export interface MatterBody {
  id: number;
  label: string;
  circleRadius?: number;
  position: Vec2;
  positionPrev: Vec2;
  velocity: Vec2;
  angle: number;
  angularVelocity: number;
  speed: number;
  mass: number;
  isStatic: boolean;
  isSleeping: boolean;
  isSensor: boolean;
  bounds: { min: Vec2; max: Vec2 };
  restitution: number;
  friction: number;
  frictionAir: number;
  collisionFilter: { category: number; mask: number; group: number };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  plugin: any;
}

export interface MatterEngineLike {
  world: unknown;
  gravity: { x: number; y: number; scale: number };
  positionIterations: number;
  velocityIterations: number;
  constraintIterations: number;
  enableSleeping: boolean;
}

export interface MatterNamespace {
  Engine: {
    create(opts?: Record<string, unknown>): MatterEngineLike;
    update(engine: MatterEngineLike, delta?: number): void;
  };
  Composite: {
    add(world: unknown, body: unknown): unknown;
    remove(world: unknown, body: unknown, deep?: boolean): unknown;
    allBodies(world: unknown): MatterBody[];
    clear(world: unknown, keepStatic: boolean, deep?: boolean): unknown;
  };
  Body: {
    setVelocity(body: MatterBody, velocity: Vec2): void;
    setPosition(body: MatterBody, position: Vec2): void;
    setAngle(body: MatterBody, angle: number): void;
    setAngularVelocity(body: MatterBody, v: number): void;
    setStatic(body: MatterBody, isStatic: boolean): void;
    applyForce(body: MatterBody, position: Vec2, force: Vec2): void;
    set(body: MatterBody, key: string, value: unknown): void;
  };
  Bodies: {
    rectangle(x: number, y: number, w: number, h: number, opts?: Record<string, unknown>): MatterBody;
    circle(x: number, y: number, r: number, opts?: Record<string, unknown>, maxSides?: number): MatterBody;
  };
  Sleeping: {
    set(body: MatterBody, isSleeping: boolean): void;
  };
  Events: {
    on(target: unknown, name: string, cb: (event: unknown) => void): void;
    off(target: unknown, name: string, cb: (event: unknown) => void): void;
  };
  Vector: {
    sub(a: Vec2, b: Vec2): Vec2;
    add(a: Vec2, b: Vec2): Vec2;
    magnitude(v: Vec2): number;
    normalise(v: Vec2): Vec2;
    mult(v: Vec2, s: number): Vec2;
  };
  Detector?: unknown;
}

/** Collision categories, so weapons can be made to ignore their thrower, etc. */
export const CATEGORY = {
  terrain: 0x0001,
  unit: 0x0002,
  prop: 0x0004,
  projectile: 0x0008,
} as const;

export function len(v: Vec2): number {
  return Math.hypot(v.x, v.y);
}

export function clampVec(v: Vec2, max: number): Vec2 {
  const l = Math.hypot(v.x, v.y);
  if (l <= max || l === 0) return v;
  const s = max / l;
  return { x: v.x * s, y: v.y * s };
}

/**
 * Matter's `applyForce` produces `accel = F/m * dt^2`, which is impossible to author by
 * hand. Every impulse in this game is expressed as a desired velocity delta in px/frame
 * and converted here. (The Stage 0 spike's first draft skipped this and launched a crate
 * stack 21,000 px.)
 */
export function applyVelocityImpulse(
  M: MatterNamespace,
  body: MatterBody,
  dv: Vec2,
  dtMs: number
): void {
  if (body.isStatic) return;
  M.Sleeping.set(body, false);
  const k = body.mass / (dtMs * dtMs);
  M.Body.applyForce(body, body.position, { x: dv.x * k, y: dv.y * k });
}
