/**
 * PLAYER SETTINGS.
 *
 * Three values, one storage key, and a change notification. Everything here is
 * presentation or accessibility; nothing here is read by the simulation, and nothing here
 * touches a gameplay RNG stream. That is structural rather than a convention — this module
 * imports neither `Simulation` nor Phaser.
 *
 * `reducedMotion` is the one that is not a preference so much as an accessibility need
 * (DF-08). Camera shake fires unconditionally today, on wave start and on every explosion,
 * and there was no way to turn it down. On a phone held at arm's length a shaking camera
 * is the difference between "punchy" and "unplayable", and vestibular sensitivity is not
 * rare. It scales shake intensity and duration to zero rather than branching around the
 * call sites, so an effect that forgets to ask still ends up still.
 */

import { AUDIO } from './tuning';
import { createSettingsStore, type SettingsStore } from '../platform/storage';

export interface SettingsState {
  muted: boolean;
  /** 0..1. */
  volume: number;
  /** True suppresses camera shake entirely. */
  reducedMotion: boolean;
}

export const SETTINGS_KEY = 'michys.settings.v1';

export function defaultSettings(): SettingsState {
  return {
    muted: AUDIO.startMuted,
    volume: AUDIO.defaultVolume,
    reducedMotion: false,
  };
}

/**
 * Parse whatever came out of storage.
 *
 * Anything unrecognised falls back to the default for THAT FIELD rather than throwing the
 * whole record away — a settings file written by a newer build, or corrupted by a browser
 * extension, should cost the player one preference at worst and never a boot failure.
 */
export function parseSettings(raw: string | null): SettingsState {
  const out = defaultSettings();
  if (!raw) return out;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return out;
  }
  if (typeof parsed !== 'object' || parsed === null) return out;
  const rec = parsed as Record<string, unknown>;
  if (typeof rec.muted === 'boolean') out.muted = rec.muted;
  if (typeof rec.reducedMotion === 'boolean') out.reducedMotion = rec.reducedMotion;
  if (typeof rec.volume === 'number' && Number.isFinite(rec.volume)) {
    out.volume = Math.min(1, Math.max(0, rec.volume));
  }
  return out;
}

export type SettingsListener = (state: Readonly<SettingsState>) => void;

/**
 * The live settings, loaded once and written through on every change.
 *
 * Writes are unconditional and immediate. There is no debounce: the whole record is a few
 * dozen bytes, changes happen at human speed, and a deferred write is exactly the thing
 * that gets lost when an app is swiped away — which is the case this whole session exists
 * to handle.
 */
export class Settings {
  private state: SettingsState;
  private readonly listeners = new Set<SettingsListener>();

  constructor(private readonly store: SettingsStore) {
    this.state = parseSettings(store.get(SETTINGS_KEY));
  }

  /**
   * Which implementation backed this.
   *
   * Decided by the startup probe in `createSettingsStore`, **not** by the URL scheme:
   * usable storage gives `web` on any origin — including `file://`, which a current
   * Chromium permits — and blocked or private-mode storage gives `memory` on any origin,
   * including `https://`.
   */
  get storageKind(): SettingsStore['kind'] {
    return this.store.kind;
  }
  /** True when a write here is expected to survive a reload. Same probe, same caveat. */
  get persistent(): boolean {
    return this.store.persistent;
  }

  get muted(): boolean {
    return this.state.muted;
  }
  get volume(): number {
    return this.state.volume;
  }
  get reducedMotion(): boolean {
    return this.state.reducedMotion;
  }
  snapshot(): Readonly<SettingsState> {
    return { ...this.state };
  }

  /** Merge a partial change, persist it, and notify. Returns the new state. */
  update(patch: Partial<SettingsState>): Readonly<SettingsState> {
    const next: SettingsState = { ...this.state };
    if (typeof patch.muted === 'boolean') next.muted = patch.muted;
    if (typeof patch.reducedMotion === 'boolean') next.reducedMotion = patch.reducedMotion;
    if (typeof patch.volume === 'number' && Number.isFinite(patch.volume)) {
      next.volume = Math.min(1, Math.max(0, patch.volume));
      // Dragging the volume above zero is an implicit unmute; leaving it at zero is not
      // an implicit mute, because "silent but not muted" is a state the sound icon would
      // then have to lie about.
      if (next.volume > 0 && patch.muted === undefined) next.muted = false;
    }
    const changed =
      next.muted !== this.state.muted ||
      next.volume !== this.state.volume ||
      next.reducedMotion !== this.state.reducedMotion;
    this.state = next;
    if (changed) {
      this.store.set(SETTINGS_KEY, JSON.stringify(this.state));
      for (const listener of this.listeners) listener(this.snapshot());
    }
    return this.snapshot();
  }

  onChange(listener: SettingsListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

/** One instance for the whole game, like `sfx`. */
export const settings = new Settings(createSettingsStore());
