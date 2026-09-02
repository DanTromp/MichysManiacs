#!/usr/bin/env node
/**
 * Prints the slingshot response curve: for a range of drag lengths, how far and for how
 * long the pirate actually flies. Used to tune SLING in src/config/tuning.ts against
 * numbers instead of vibes. `npm run feel`
 */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIB = path.join(repoRoot, 'node_modules', 'phaser', 'src', 'physics', 'matter-js', 'lib');
const Engine = require(path.join(LIB, 'core/Engine.js'));
const Bodies = require(path.join(LIB, 'factory/Bodies.js'));
const Body = require(path.join(LIB, 'body/Body.js'));
const Composite = require(path.join(LIB, 'body/Composite.js'));
const Sleeping = require(path.join(LIB, 'core/Sleeping.js'));

const DT = 1000 / 60;

// Mirrors src/config/tuning.ts. Kept as literals so this tool has no build step.
const SLING = { deadZonePx: 10, maxDragPx: 165, powerCurve: 1.35 };
const MOVE = { minSpeed: 4.0, maxSpeed: 15.5 };
const UNIT = { width: 20, height: 30, frictionAir: 0.012, friction: 0.85, density: 0.002 };

function fling(dragLen, angleDeg) {
  const usable = Math.max(0, dragLen - SLING.deadZonePx);
  const raw = Math.min(1, usable / (SLING.maxDragPx - SLING.deadZonePx));
  const power = Math.pow(raw, SLING.powerCurve);
  const speed = MOVE.minSpeed + (MOVE.maxSpeed - MOVE.minSpeed) * power;

  const engine = Engine.create({
    enableSleeping: true,
    positionIterations: 8,
    velocityIterations: 6,
    constraintIterations: 3,
  });
  engine.gravity.y = 1;
  engine.gravity.scale = 0.001;

  const groundTop = 500;
  const ground = Bodies.rectangle(2000, groundTop + 40, 6000, 80, { isStatic: true, friction: 0.9 });
  const unit = Bodies.rectangle(100, groundTop - UNIT.height / 2, UNIT.width, UNIT.height, {
    inertia: Infinity,
    friction: UNIT.friction,
    frictionStatic: 1,
    restitution: 0,
    density: UNIT.density,
    frictionAir: UNIT.frictionAir,
    sleepThreshold: 60,
  });
  Composite.add(engine.world, [ground, unit]);
  for (let i = 0; i < 60; i++) Engine.update(engine, DT);

  const start = unit.position.x;
  const a = (angleDeg * Math.PI) / 180;
  Sleeping.set(unit, false);
  Body.setVelocity(unit, { x: Math.cos(a) * speed, y: Math.sin(a) * speed });

  let airborneFrames = 0;
  let apex = unit.position.y;
  let frames = 0;
  for (; frames < 60 * 15; frames++) {
    Engine.update(engine, DT);
    apex = Math.min(apex, unit.position.y);
    if (unit.position.y < groundTop - UNIT.height / 2 - 1) airborneFrames = frames;
    if (frames > 4 && unit.isSleeping) break;
  }

  return {
    dragLen,
    power: Number(power.toFixed(3)),
    speed: Number(speed.toFixed(2)),
    rangePx: Math.round(unit.position.x - start),
    hangTimeS: Number((airborneFrames / 60).toFixed(2)),
    settleS: Number((frames / 60).toFixed(2)),
    apexPx: Math.round(groundTop - UNIT.height / 2 - apex),
  };
}

console.log('Slingshot response at 45 degrees\n');
console.log(' drag  power  speed   range   apex   hang   settle');
for (const drag of [15, 30, 50, 70, 90, 110, 130, 150, 165]) {
  const r = fling(drag, -45);
  console.log(
    `${String(r.dragLen).padStart(5)}  ${String(r.power).padStart(5)}  ${String(r.speed).padStart(5)}  ` +
      `${String(r.rangePx).padStart(5)}  ${String(r.apexPx).padStart(5)}  ${String(r.hangTimeS).padStart(5)}s  ${String(r.settleS).padStart(5)}s`
  );
}

console.log('\nFull power at different angles\n');
console.log(' angle   range   apex   hang');
for (const angle of [-15, -30, -45, -60, -75]) {
  const r = fling(SLING.maxDragPx, angle);
  console.log(
    `${String(angle).padStart(5)}  ${String(r.rangePx).padStart(6)}  ${String(r.apexPx).padStart(5)}  ${String(r.hangTimeS).padStart(5)}s`
  );
}
