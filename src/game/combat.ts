/**
 * Blast maths. Pure functions, no engine dependency, fully testable.
 */

import { BLAST, type ShoveTuning, type WavePushMode } from '../config/tuning';
import type { Vec2 } from '../core/matter';

export interface BlastSpec {
  radius: number;
  maxDamage: number;
  knockbackPeak: number;
}

/** Normalised distance from ground zero, clamped to 0..1. */
export function blastT(origin: Vec2, target: Vec2, radius: number): number {
  const d = Math.hypot(target.x - origin.x, target.y - origin.y);
  return Math.min(1, d / radius);
}

/**
 * damage = maxDamage * (1 - t)^falloffExponent
 *
 * With the shipped exponent of 1.6 a cherry bomb at ground zero deals its full 11.2 (three
 * hits to kill a 28 HP unit, matching the original), while a hit at half its blast radius
 * deals ~3.7 — enough to matter, not enough to make aiming pointless.
 */
export function blastDamage(origin: Vec2, target: Vec2, spec: BlastSpec): number {
  const t = blastT(origin, target, spec.radius);
  if (t >= 1) return 0;
  return spec.maxDamage * Math.pow(1 - t, BLAST.falloffExponent);
}

/**
 * Radial knockback as a velocity delta in px/frame, with a small upward bias so blasts
 * pop things off the ground instead of grinding them sideways.
 */
export function blastKnockback(origin: Vec2, target: Vec2, spec: BlastSpec): Vec2 {
  const t = blastT(origin, target, spec.radius);
  if (t >= 1) return { x: 0, y: 0 };

  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const d = Math.hypot(dx, dy);
  const nx = d < BLAST.minDistancePx ? 0 : dx / d;
  const ny = d < BLAST.minDistancePx ? -1 : dy / d;

  const magnitude = spec.knockbackPeak * Math.pow(1 - t, BLAST.knockbackFalloffExponent);
  return {
    x: nx * magnitude,
    y: ny * magnitude - magnitude * BLAST.upwardBias,
  };
}

/**
 * Which way the tidal wave shoves what it catches.
 *
 * Not cosmetic. In the shipped arena the low ground is two beaches separated by open
 * water, so a horizontal shove either pushes a pirate up his own beach (harmless) or out
 * into the gap (fatal). Getting this wrong turns a weapon whose whole design is *shared*
 * risk (23 own / 24 enemy) into a self-punishing trap — see
 * docs/decisions/0004-weapon-identity.md for the measurements.
 *
 *  - `sweep`   push along the direction the front is travelling. Physically the obvious
 *              choice, and what this shipped first.
 *  - `outward` push away from the middle of the map: a wave rolling in off the sea drives
 *              what it catches UP the beach, not out into deep water.
 */
export function wavePush(
  victimX: number,
  waveDir: 1 | -1,
  arenaWidth: number,
  spec: { pushX: number; pushY: number },
  mode: WavePushMode
): Vec2 {
  const sign: 1 | -1 = mode === 'sweep' ? waveDir : victimX < arenaWidth / 2 ? -1 : 1;
  return { x: spec.pushX * sign, y: spec.pushY };
}

/** Axis-aligned bounds in Matter's shape. */
export interface Bounds {
  min: Vec2;
  max: Vec2;
}

/**
 * The point on a victim that a blast is measured to.
 *
 * Damage falls off from the blast centre, but not to the victim's *centre* — to the
 * nearest point on its surface, with the exploding body's own radius discounted. A crate
 * is 34px across; measuring to its middle under-damages it by most of a blast radius at
 * close range.
 *
 * This lives here, shared, because two things need it and they must not disagree: the
 * simulation, which applies the damage, and the Stage 4 AI, which decides whether a shot
 * is worth taking. An AI scoring blasts with its own geometry would systematically
 * mis-price exactly the shots that matter most — the close ones, including the ones that
 * land on its own crew. `tests/ai.test.ts` pins predicted damage against applied damage.
 */
export function blastDamagePoint(
  origin: Vec2,
  target: { position: Vec2; bounds: Bounds; circleRadius?: number },
  originRadius: number
): Vec2 {
  // Matter's `Bodies.rectangle` sets `circleRadius` to 0, NOT undefined, so a `??` here
  // silently sends every box body down the circle branch with radius 0 — which collapses
  // to plain centre-distance falloff and makes the AABB branch below dead code. Units and
  // crates were consequently under-damaged at range (~18% at mid radius horizontally,
  // more vertically, where the half-extent is 15 and not 10) while barrels, being genuine
  // circles, quietly got the intended surface-distance model.
  const circleRadius = target.circleRadius;

  let dx: number;
  let dy: number;
  let dist: number;
  let surface: number;

  if (circleRadius !== undefined && circleRadius > 0) {
    dx = origin.x - target.position.x;
    dy = origin.y - target.position.y;
    dist = Math.hypot(dx, dy);
    surface = Math.max(0, dist - (circleRadius + originRadius));
  } else {
    const b = target.bounds;
    const nearestX = Math.max(b.min.x, Math.min(origin.x, b.max.x));
    const nearestY = Math.max(b.min.y, Math.min(origin.y, b.max.y));
    dx = origin.x - nearestX;
    dy = origin.y - nearestY;
    dist = Math.hypot(dx, dy);
    surface = Math.max(0, dist - originRadius);
  }

  if (surface === 0 || dist === 0) return origin;
  const scale = surface / dist;
  return { x: origin.x - dx * scale, y: origin.y - dy * scale };
}

export interface DamageResult {
  hp: number;
  died: boolean;
  applied: number;
}

export function applyDamage(currentHp: number, amount: number): DamageResult {
  const applied = Math.min(currentHp, Math.max(0, amount));
  const hp = Math.max(0, currentHp - applied);
  return { hp, died: hp <= 0 && currentHp > 0, applied };
}

/**
 * The boulder's damage model, and the reason it is not just a slow cherry bomb: what
 * hurts is not being *near* it, it is being *moved* by it.
 *
 * `distance` is measured from where the victim stood when the boulder first touched it to
 * where it finally came to rest. A glancing nudge costs nothing; being bowled along a
 * beach costs a lot; being bowled off the beach costs everything, because the water does
 * that part.
 */
export function shoveDamage(distancePx: number, spec: ShoveTuning): number {
  const effective = distancePx - spec.deadZonePx;
  if (effective <= 0) return 0;
  return Math.min(spec.maxDamage, effective * spec.damagePerPx);
}

/**
 * Contact impulse for the boulder. Radial like a blast, but with a much smaller upward
 * component — a boulder bowls things over, it does not launch them — and scaled down when
 * the boulder is barely moving, so a stone that has almost stopped cannot still flatten
 * somebody who walks into it.
 */
export function shoveImpulse(
  from: Vec2,
  to: Vec2,
  boulderSpeed: number,
  spec: ShoveTuning
): Vec2 {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const d = Math.hypot(dx, dy);
  const nx = d < BLAST.minDistancePx ? 0 : dx / d;
  const ny = d < BLAST.minDistancePx ? -1 : dy / d;

  const scale = Math.min(1, Math.max(0, boulderSpeed / spec.fullImpulseSpeed));
  const magnitude = spec.impulse * scale;
  return {
    x: nx * magnitude,
    y: ny * magnitude - magnitude * spec.upwardBias,
  };
}
