/**
 * Stage 0 physics spike harness.
 *
 * Every criterion is measured numerically. Nothing is eyeballed. The same harness
 * backs `npm run spike` (prints a report) and the vitest gate in
 * tests/stage0-physics-gate.test.ts.
 *
 * Integration note: Matter uses position-Verlet. Per fixed step at base delta,
 *   v = vPrev * (1 - frictionAir) + (force / mass) * dt^2
 * and gravity contributes force.y = mass * gravity.y * gravity.scale, so the
 * per-frame gravitational acceleration is gravity.y * gravity.scale * dt^2.
 */
import { Engine, Composite, Body, Bodies, Vector, Sleeping } from './matter.mjs';
import { MATERIALS, UNIT } from '../../src/config/tuning.ts';

export const FIXED_DT_MS = 1000 / 60;

/** Candidate world settings; these become the real game's tuning if the gate passes. */
export const WORLD = {
  gravityY: 1,
  gravityScale: 0.001,
  positionIterations: 8,
  velocityIterations: 6,
  constraintIterations: 3,
  enableSleeping: true,
  sleepThreshold: 60,
  crateWidth: MATERIALS.crate.width,
  crateHeight: MATERIALS.crate.height,
  crateFriction: 0.6,
  crateFrictionStatic: 0.9,
  crateRestitution: 0.02,
  crateDensity: 0.0016,
  groundFriction: 0.9,
};

/** Per-frame gravity acceleration in px/frame^2 for the given world config. */
export function gravityPerFrame(cfg = WORLD, dtMs = FIXED_DT_MS) {
  return cfg.gravityY * cfg.gravityScale * dtMs * dtMs;
}

/**
 * Matter forces are awkward to reason about (accel = F/m * dt^2). We always express
 * impulses as a desired velocity delta in px/frame and convert, so every tuning
 * number in the game is a speed a human can picture.
 */
export function applyVelocityImpulse(body, dv, dtMs = FIXED_DT_MS) {
  const k = body.mass / (dtMs * dtMs);
  Body.applyForce(body, body.position, { x: dv.x * k, y: dv.y * k });
}

function makeEngine(overrides = {}) {
  const cfg = { ...WORLD, ...overrides };
  const engine = Engine.create({
    enableSleeping: cfg.enableSleeping,
    positionIterations: cfg.positionIterations,
    velocityIterations: cfg.velocityIterations,
    constraintIterations: cfg.constraintIterations,
  });
  engine.gravity.y = cfg.gravityY;
  engine.gravity.scale = cfg.gravityScale;
  return { engine, cfg };
}

function crate(x, y, cfg) {
  return Bodies.rectangle(x, y, cfg.crateWidth, cfg.crateHeight, {
    friction: cfg.crateFriction,
    frictionStatic: cfg.crateFrictionStatic,
    restitution: cfg.crateRestitution,
    density: cfg.crateDensity,
    sleepThreshold: cfg.sleepThreshold,
    slop: 0.05,
    label: 'crate',
  });
}

function unitBody(x, y, cfg, extra = {}) {
  return Bodies.rectangle(x, y, UNIT.width, UNIT.height, {
    inertia: Infinity, // locked rotation, per the spec
    friction: UNIT.friction,
    frictionStatic: UNIT.frictionStatic,
    restitution: 0,
    density: UNIT.density,
    sleepThreshold: cfg.sleepThreshold,
    label: 'unit',
    ...extra,
  });
}

/**
 * 6 stacked crates on static ground plus a unit-sized body standing beside them.
 * Crates spawn exactly touching (no overlap, no gap), the worst case for a
 * sequential-impulse solver.
 */
export function buildStackScene(overrides = {}) {
  const { engine, cfg } = makeEngine(overrides);
  const groundY = 500;
  const ground = Bodies.rectangle(400, groundY + 25, 1200, 50, {
    isStatic: true,
    friction: cfg.groundFriction,
    label: 'ground',
  });

  const crates = [];
  for (let i = 0; i < 6; i++) {
    crates.push(crate(400, groundY - cfg.crateHeight / 2 - i * cfg.crateHeight, cfg));
  }

  const unit = unitBody(300, groundY - UNIT.height / 2, cfg);

  Composite.add(engine.world, [ground, ...crates, unit]);
  return { engine, cfg, ground, crates, unit };
}

/** Advance the solver by exactly `steps` fixed 1/60 ticks. */
export function step(engine, steps) {
  for (let i = 0; i < steps; i++) Engine.update(engine, FIXED_DT_MS);
}

const snapshot = (bodies) => bodies.map((b) => ({ x: b.position.x, y: b.position.y, a: b.angle }));

function maxDrift(a, b) {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.hypot(a[i].x - b[i].x, a[i].y - b[i].y));
  return m;
}

/**
 * A — resting drift. Settle the stack, then measure how far it wanders over 30
 * simulated seconds with no external force, plus the worst single-frame
 * positional delta (the numeric stand-in for "visible jitter").
 */
export function measureRestingDrift(opts = {}) {
  const settleSeconds = opts.settleSeconds ?? 5;
  const holdSeconds = opts.holdSeconds ?? 30;
  const { engine, crates } = buildStackScene(opts.world);

  step(engine, Math.round(settleSeconds * 60));
  const start = snapshot(crates);

  let worstFrameDelta = 0;
  let prev = start;
  for (let i = 0; i < Math.round(holdSeconds * 60); i++) {
    step(engine, 1);
    const now = snapshot(crates);
    worstFrameDelta = Math.max(worstFrameDelta, maxDrift(prev, now));
    prev = now;
  }

  const end = snapshot(crates);
  return {
    driftPx: maxDrift(start, end),
    worstFrameDeltaPx: worstFrameDelta,
    maxAngleDriftRad: Math.max(...crates.map((c, i) => Math.abs(c.angle - start[i].a))),
    allAsleep: crates.every((c) => c.isSleeping),
    settleSeconds,
    holdSeconds,
  };
}

/**
 * B — sleep reporting, which is what drives turn handover. Wakes the stack with
 * an impulse and records the frame at which every body reports isSleeping again.
 */
export function measureSleepHandover(opts = {}) {
  const { engine, crates, unit } = buildStackScene(opts.world);
  step(engine, 300);

  const sleptBeforePoke = crates.every((c) => c.isSleeping) && unit.isSleeping;

  const all = [...crates, unit];
  all.forEach((b) => Sleeping.set(b, false));
  applyVelocityImpulse(crates[0], { x: 6, y: -3 });

  let sleepFrame = -1;
  for (let f = 1; f <= 60 * 10; f++) {
    step(engine, 1);
    if (all.every((b) => b.isSleeping)) {
      sleepFrame = f;
      break;
    }
  }
  return {
    sleptBeforePoke,
    sleepFrame,
    sleepSeconds: sleepFrame < 0 ? Infinity : sleepFrame / 60,
    reported: sleepFrame >= 0,
  };
}

/**
 * C — explosion response and re-settle. Applies a radial impulse exactly as the
 * real blast code will (falloff = clamp(1 - dist/radius, 0, 1)), then measures
 * displacement and how long the world takes to come back to rest.
 */
export function measureExplosion(opts = {}) {
  const radius = opts.radius ?? 140;
  const peakDv = opts.peakDv ?? 12; // px/frame at ground zero
  const { engine, crates, unit } = buildStackScene(opts.world);
  step(engine, 300);

  const before = snapshot(crates);
  const origin = { x: 360, y: 480 };

  const all = [...crates, unit];
  for (const body of all) {
    const d = Vector.sub(body.position, origin);
    const dist = Vector.magnitude(d);
    if (dist > radius) continue;
    Sleeping.set(body, false);
    const falloff = Math.max(0, Math.min(1, 1 - dist / radius));
    const dir = dist < 0.001 ? { x: 0, y: -1 } : Vector.div(d, dist);
    const dv = peakDv * falloff;
    applyVelocityImpulse(body, { x: dir.x * dv, y: dir.y * dv });
  }

  let settleFrame = -1;
  for (let f = 1; f <= 60 * 10; f++) {
    step(engine, 1);
    if (f > 6 && all.every((b) => b.isSleeping)) {
      settleFrame = f;
      break;
    }
  }

  const after = snapshot(crates);
  return {
    movedPx: maxDrift(before, after),
    anyMoved: maxDrift(before, after) > 2,
    resettleFrame: settleFrame,
    resettleSeconds: settleFrame < 0 ? Infinity : settleFrame / 60,
    stillOnGround: crates.every((c) => c.position.y < 520 && c.position.y > 150),
  };
}

/**
 * D — tunnelling. A rotation-locked unit body launched at maximum speed at a thin
 * platform, across a fan of angles. Any shot that ends up below the slab while
 * still horizontally inside it counts as a tunnel.
 */
export function measureTunnelling(opts = {}) {
  const speed = opts.speed ?? 26; // px/frame == 1560 px/s, above any launch we allow
  const platformThickness = opts.platformThickness ?? 8;
  const shots = opts.shots ?? 24;

  let tunnels = 0;
  const failures = [];

  for (let s = 0; s < shots; s++) {
    const { engine, cfg } = makeEngine(opts.world);
    const platformY = 400;
    const halfLen = 450;
    const platform = Bodies.rectangle(500, platformY, halfLen * 2, platformThickness, {
      isStatic: true,
      friction: cfg.groundFriction,
      label: 'platform',
    });
    const floor = Bodies.rectangle(500, 900, 2000, 40, { isStatic: true, label: 'floor' });

    // Fan from steeply-down through to shallow-up.
    const angle = -Math.PI * 0.45 + (s / (shots - 1)) * (Math.PI * 0.75);
    const unit = unitBody(120, 120, cfg, opts.unit);
    Composite.add(engine.world, [platform, floor, unit]);
    Body.setVelocity(unit, { x: Math.cos(angle) * speed, y: Math.sin(angle) * speed });

    let tunnelled = false;
    for (let f = 0; f < 60 * 8; f++) {
      step(engine, 1);
      const belowSlab = unit.position.y > platformY + platformThickness / 2 + 20;
      const withinSlab = Math.abs(unit.position.x - 500) < halfLen - 14;
      if (belowSlab && withinSlab) {
        tunnelled = true;
        break;
      }
      if (unit.isSleeping) break;
    }
    if (tunnelled) {
      tunnels++;
      failures.push({ angleDeg: (angle * 180) / Math.PI, x: unit.position.x, y: unit.position.y });
    }
  }

  return { shots, tunnels, tunnelRate: tunnels / shots, speed, platformThickness, failures };
}

/**
 * D2 — tunnelling threshold, measured against *impact* speed rather than launch
 * speed. Matter has no CCD, so the only protection is "per-frame displacement is
 * smaller than the body". Gravity means impact speed is much higher than launch
 * speed, so this is measured directly: gravity off, body fired straight at a slab
 * at a known constant speed.
 */
export function measureTunnelThreshold(opts = {}) {
  const bodies = opts.bodies ?? [
    { label: `unit ${UNIT.width}x${UNIT.height}`, min: Math.min(UNIT.width, UNIT.height), make: (c) => unitBody(0, 0, c) },
    { label: 'cherry bomb r7 (14px)', min: 14, make: () => Bodies.circle(0, 0, 7, { density: 0.001 }) },
    { label: 'cherry bomb r9 (18px)', min: 18, make: () => Bodies.circle(0, 0, 9, { density: 0.001 }) },
  ];
  const thicknesses = opts.thicknesses ?? [8, 16, 24];
  const results = [];

  for (const spec of bodies) {
    for (const thickness of thicknesses) {
      let firstTunnelSpeed = null;
      for (let speed = 2; speed <= 80; speed += 1) {
        if (slabTrial(spec, speed, thickness, opts.world)) {
          firstTunnelSpeed = speed;
          break;
        }
      }
      results.push({
        body: spec.label,
        minDimension: spec.min,
        thickness,
        firstTunnelSpeed,
        safeImpactSpeed: (firstTunnelSpeed ?? 81) - 1,
      });
    }
  }
  return { results };
}

/** Gravity-free straight shot at a horizontal slab. Returns true if it passed through. */
function slabTrial(spec, speed, thickness, world) {
  const { engine, cfg } = makeEngine({ ...world, enableSleeping: false });
  engine.gravity.y = 0;
  engine.gravity.scale = 0;

  const slabY = 400;
  const slab = Bodies.rectangle(400, slabY, 1600, thickness, { isStatic: true, label: 'slab' });
  const body = spec.make(cfg);
  Body.setPosition(body, { x: 400, y: 200 });
  Body.set(body, 'frictionAir', 0);
  Composite.add(engine.world, [slab, body]);
  Body.setVelocity(body, { x: 0, y: speed });

  for (let f = 0; f < 400; f++) {
    step(engine, 1);
    if (body.position.y > slabY + thickness / 2 + spec.min) return true;
    if (body.position.y > 190 && Math.abs(body.velocity.y) < 0.001) return false;
  }
  return body.position.y > slabY;
}

/**
 * D3 — mitigated tunnelling test.
 * Applies the two shipping mitigations (a per-frame speed clamp, and a minimum
 * authored terrain thickness) and fires a large fan of long-falling projectiles
 * and unit throws at a thin-but-legal platform. Must be zero.
 */
export function measureMitigatedTunnelling(opts = {}) {
  const speedClamp = opts.speedClamp ?? 18;
  const platformThickness = opts.platformThickness ?? 24;
  const shots = opts.shots ?? 40;
  const launchSpeed = opts.launchSpeed ?? 22;
  const projRadius = opts.projRadius ?? 9;

  let tunnels = 0;
  let maxObservedSpeed = 0;

  for (let s = 0; s < shots; s++) {
    const { engine, cfg } = makeEngine(opts.world);
    const platformY = 600;
    const halfLen = 900;
    const platform = Bodies.rectangle(600, platformY, halfLen * 2, platformThickness, {
      isStatic: true,
      friction: cfg.groundFriction,
      label: 'platform',
    });
    const isUnit = s % 2 === 0;
    const body = isUnit
      ? unitBody(120, 60, cfg)
      : Bodies.circle(120, 60, projRadius, { density: 0.001, restitution: 0.15, label: 'proj' });
    Composite.add(engine.world, [platform, body]);

    const angle = -Math.PI * 0.5 + (s / (shots - 1)) * Math.PI * 0.95;
    Body.setVelocity(body, { x: Math.cos(angle) * launchSpeed, y: Math.sin(angle) * launchSpeed });

    for (let f = 0; f < 60 * 10; f++) {
      // The shipping clamp: applied every frame before the solver runs.
      const sp = Math.hypot(body.velocity.x, body.velocity.y);
      maxObservedSpeed = Math.max(maxObservedSpeed, Math.min(sp, speedClamp));
      if (sp > speedClamp) {
        Body.setVelocity(body, {
          x: (body.velocity.x / sp) * speedClamp,
          y: (body.velocity.y / sp) * speedClamp,
        });
      }
      step(engine, 1);
      const belowSlab = body.position.y > platformY + platformThickness / 2 + 24;
      const withinSlab = Math.abs(body.position.x - 600) < halfLen - 40;
      if (belowSlab && withinSlab) {
        tunnels++;
        break;
      }
      if (body.isSleeping) break;
    }
  }
  return { shots, tunnels, speedClamp, platformThickness, launchSpeed, maxObservedSpeed };
}

/**
 * E — determinism. The same scene stepped twice must produce bit-identical
 * positions, otherwise seeded/replayable tests are impossible.
 */
export function measureDeterminism() {
  const run = () => {
    const { engine, crates } = buildStackScene();
    step(engine, 240);
    Sleeping.set(crates[0], false);
    applyVelocityImpulse(crates[0], { x: 4, y: -2 });
    step(engine, 240);
    return snapshot(crates);
  };
  const a = run();
  const b = run();
  return { identical: JSON.stringify(a) === JSON.stringify(b), maxDeltaPx: maxDrift(a, b) };
}
/**
 * F — predictable landing. A rotation-locked thrown body must land where a pure
 * ballistic predictor says it will; that predictor is what draws the aim line and
 * what the Stage 4 AI will score against. Reports px error at first ground contact.
 */
export function measureLandingPredictability(opts = {}) {
  const speeds = opts.speeds ?? [8, 12, 16, 20];
  const frictionAir = opts.frictionAir ?? 0.01;
  const results = [];

  for (const speed of speeds) {
    const { engine, cfg } = makeEngine(opts.world);
    const groundTop = 500;
    const ground = Bodies.rectangle(600, groundTop + 25, 2400, 50, {
      isStatic: true,
      friction: cfg.groundFriction,
      label: 'ground',
    });
    const halfH = UNIT.height / 2;
    const start = { x: 100, y: 180 };
    const unit = unitBody(start.x, start.y, cfg, { frictionAir });
    Composite.add(engine.world, [ground, unit]);

    const angle = -Math.PI / 4;
    const v = { x: Math.cos(angle) * speed, y: Math.sin(angle) * speed };
    Body.setVelocity(unit, v);

    const g = gravityPerFrame(cfg);
    const fa = 1 - frictionAir;
    let px = start.x;
    let py = start.y;
    let vx = v.x;
    let vy = v.y;
    let predictedX = null;
    for (let f = 0; f < 60 * 12; f++) {
      vx = vx * fa;
      vy = vy * fa + g;
      px += vx;
      py += vy;
      if (py + halfH >= groundTop) {
        predictedX = px;
        break;
      }
    }

    let actualX = null;
    for (let f = 0; f < 60 * 12; f++) {
      step(engine, 1);
      if (unit.position.y + halfH >= groundTop - 0.6) {
        actualX = unit.position.x;
        break;
      }
    }
    results.push({
      speed,
      predictedX,
      actualX,
      errorPx:
        predictedX === null || actualX === null ? Infinity : Math.abs(predictedX - actualX),
    });
  }

  return { results, worstErrorPx: Math.max(...results.map((r) => r.errorPx)) };
}

export function runAll() {
  return {
    fixedDtMs: FIXED_DT_MS,
    world: WORLD,
    restingDrift: measureRestingDrift(),
    // Honest solver test: sleeping disabled, so the integrator has to hold the
    // stack up on its own rather than the bodies being frozen.
    restingDriftAwake: measureRestingDrift({ world: { enableSleeping: false } }),
    sleepHandover: measureSleepHandover(),
    explosion: measureExplosion(),
    tunnelling: measureTunnelling(),
    tunnelThreshold: measureTunnelThreshold(),
    mitigatedTunnelling: measureMitigatedTunnelling(),
    determinism: measureDeterminism(),
    landing: measureLandingPredictability(),
  };
}
