/**
 * Blast maths. Pure functions, no engine dependency, fully testable.
 */

import { BLAST } from '../config/tuning';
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
