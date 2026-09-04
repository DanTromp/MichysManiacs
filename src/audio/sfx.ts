/**
 * Sound.
 *
 * Every effect is SYNTHESISED at runtime from oscillators and noise buffers. That is not
 * a stylistic choice: the release artifact is a single self-contained HTML file opened
 * from `file://`, where `fetch` and `decodeAudioData` on a local asset both fail and the
 * page origin is `null`. Procedural audio has nothing to fetch and nothing to inline.
 *
 * Browsers also refuse to start an AudioContext without a user gesture, so nothing here
 * makes a sound until `unlock()` is called — which the menu's Play button does. A context
 * that the browser SUSPENDS when the app is backgrounded is a different problem, and it is
 * `resume()`'s (DF-09).
 */

import { settings } from '../config/settings';

export type SfxName =
  | 'throw'
  | 'place'
  | 'explosion'
  | 'splash'
  | 'hit'
  | 'death'
  | 'shove'
  | 'settle'
  | 'wave'
  | 'turn'
  | 'click'
  | 'treasure'
  | 'collect'
  | 'win';

interface AudioContextCtor {
  new (): AudioContext;
}

export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;

  /**
   * Volume and mute live in `settings`, not here, so they survive a reload wherever
   * storage works and fall back to memory on `file://` (DF-10). This class keeps no copy:
   * two sources of truth for "is the sound off" is how a mute button ends up disagreeing
   * with the mute state.
   */
  get volume(): number {
    return settings.volume;
  }
  get muted(): boolean {
    return settings.muted;
  }
  /** True once a user gesture has let the AudioContext start. */
  get ready(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }
  /** For diagnostics and for the browser suite: `null` until the context exists. */
  get contextState(): AudioContextState | null {
    return this.ctx ? this.ctx.state : null;
  }

  /** Must be called from inside a user-gesture handler. Safe to call repeatedly. */
  unlock(): void {
    if (this.ctx === null) {
      const Ctor =
        (window as unknown as { AudioContext?: AudioContextCtor }).AudioContext ??
        (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
      if (!Ctor) return;
      try {
        this.ctx = new Ctor();
      } catch {
        return;
      }
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
      this.noise = this.makeNoise(this.ctx);
    }
    void this.ctx.resume?.();
    this.applyGain();
  }

  /**
   * Bring the context back after the tab or the app was in the background — DF-09.
   *
   * The browser suspends an AudioContext when the page is hidden and does NOT resume it
   * when the page comes back; that is the platform's job to start and the application's
   * job to finish. Until now the only `resume()` in the codebase was inside `unlock()`,
   * which only the MENU's buttons call — so a player who backgrounded the app mid-match
   * and came back got a silent game with no error anywhere, and the only cure was to quit
   * to the menu and press something. On a phone, backgrounding mid-match is not an edge
   * case; it is what a phone is.
   *
   * Unlike `unlock()` this never CREATES a context. Construction still requires a user
   * gesture, and calling it from a `visibilitychange` handler would either be refused or
   * produce a permanently suspended context that then looks ready.
   *
   * ASYNCHRONOUS, and awaited by its caller where the answer matters. `resume()` reports
   * failure through its returned PROMISE, so the first version of this — `void
   * this.ctx.resume?.()` inside a `try` — could not catch the normal rejection path at
   * all: it produced an unhandled rejection and returned `true` before the context was
   * running. The state is re-read after the await, so the boolean means "audio is running
   * now" rather than "nothing threw synchronously".
   */
  async resume(): Promise<boolean> {
    const ctx = this.ctx;
    if (!ctx) return false;
    if (ctx.state === 'running') return true;
    try {
      await ctx.resume?.();
    } catch {
      return false;
    }
    // Read through a widened alias. The compiler narrowed `state` to "not running" at the
    // early return above and carries that narrowing across the `await`, which is exactly
    // the assumption this line exists to disprove — the whole point is that the state may
    // have changed while we were suspended in it.
    const state = (ctx as { state: AudioContextState }).state;
    if (state !== 'running') return false;
    this.applyGain();
    return true;
  }

  setVolume(v: number): void {
    settings.update({ volume: Math.min(1, Math.max(0, v)) });
    this.applyGain();
  }

  toggleMute(): boolean {
    const muted = !settings.muted;
    settings.update({ muted });
    this.applyGain();
    return muted;
  }

  private applyGain(): void {
    if (!this.master || !this.ctx) return;
    this.master.gain.setTargetAtTime(
      settings.muted ? 0 : settings.volume,
      this.ctx.currentTime,
      0.01
    );
  }

  /** One second of white noise, reused by every percussive effect. */
  private makeNoise(ctx: AudioContext): AudioBuffer {
    const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    // Math.random is fine here: this is presentation, never gameplay, and it never
    // touches the simulation's seeded stream.
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  private env(gain: GainNode, at: number, peak: number, attack: number, decay: number): void {
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), at + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
  }

  private tone(
    type: OscillatorType,
    from: number,
    to: number,
    peak: number,
    attack: number,
    decay: number,
    delay = 0
  ): void {
    if (!this.ctx || !this.master) return;
    const at = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, at);
    if (to !== from) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, to), at + attack + decay);
    }
    this.env(gain, at, peak, attack, decay);
    osc.connect(gain).connect(this.master);
    osc.start(at);
    osc.stop(at + attack + decay + 0.05);
  }

  private burst(
    peak: number,
    decay: number,
    filterFrom: number,
    filterTo: number,
    delay = 0,
    q = 0.7
  ): void {
    if (!this.ctx || !this.master || !this.noise) return;
    const at = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = q;
    filter.frequency.setValueAtTime(filterFrom, at);
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, filterTo), at + decay);
    const gain = this.ctx.createGain();
    this.env(gain, at, peak, 0.005, decay);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(at);
    src.stop(at + decay + 0.05);
  }

  /**
   * `intensity` scales the effect where it makes sense — an explosion's blast radius maps
   * onto it, so a barrel chain sounds bigger than a cherry bomb without a second asset.
   */
  play(name: SfxName, intensity = 1): void {
    if (!this.ctx || settings.muted) return;
    // A suspended context has a FROZEN `currentTime`, so every oscillator scheduled
    // against it is queued at the same instant and fires as one blare when the context
    // resumes. Dropping the effect is the correct behaviour for a game that was not on
    // screen when it happened, and it is what stops a backgrounded match coming back as
    // a wall of noise.
    if (this.ctx.state !== 'running') return;
    const i = Math.min(2, Math.max(0.25, intensity));

    switch (name) {
      case 'throw':
        this.burst(0.09, 0.16, 2400, 500);
        break;

      case 'place':
        this.tone('square', 210, 120, 0.1, 0.004, 0.09);
        this.burst(0.06, 0.07, 1800, 400);
        break;

      case 'explosion':
        // Crack, then body, then a low thump that carries the size.
        this.burst(0.34 * i, 0.09, 6000, 900);
        this.burst(0.3 * i, 0.42 * i, 1400, 90, 0.01);
        this.tone('sine', 150 / i, 34, 0.32 * i, 0.01, 0.34 * i, 0.01);
        break;

      case 'splash':
        this.burst(0.2, 0.34, 4200, 700, 0, 1.4);
        this.tone('sine', 520, 180, 0.07, 0.01, 0.22);
        break;

      case 'hit':
        this.tone('triangle', 420, 190, 0.1, 0.004, 0.1);
        break;

      case 'shove':
        this.tone('square', 280, 140, 0.12, 0.005, 0.18);
        break;

      case 'settle':
        this.tone('sine', 260, 100, 0.07, 0.003, 0.12);
        break;

      case 'death':
        this.tone('sawtooth', 300, 60, 0.14, 0.02, 0.55);
        this.burst(0.1, 0.3, 900, 120, 0.03);
        break;

      case 'wave':
        // A long, rising, filtered roar. This is the one that has to feel like a threat.
        this.burst(0.34, 1.5, 300, 2600, 0, 2.2);
        this.burst(0.24, 1.7, 5200, 500, 0.15, 1.1);
        this.tone('sine', 44, 90, 0.24, 0.5, 1.2);
        break;

      case 'turn':
        this.tone('sine', 520, 520, 0.09, 0.01, 0.16);
        this.tone('sine', 784, 784, 0.07, 0.01, 0.2, 0.09);
        break;

      case 'click':
        this.tone('square', 900, 620, 0.05, 0.002, 0.045);
        break;

      case 'win':
        // A little fanfare.
        [392, 523, 659, 784].forEach((f, n) =>
          this.tone('triangle', f, f, 0.12, 0.02, 0.36, n * 0.13)
        );
        break;

      case 'treasure':
        // The DROP. A short rising three-note flourish plus a shimmer, deliberately
        // distinct from 'win' (which descends from the same root and is twice as long) so
        // a chest landing is never mistaken for the match ending.
        [523, 659, 880].forEach((f, n) =>
          this.tone('triangle', f, f, 0.1, 0.015, 0.18, n * 0.075)
        );
        this.tone('sine', 1318, 1760, 0.05, 0.02, 0.3, 0.18);
        break;

      case 'collect':
        // The PICKUP. Two quick bright notes — an answer to the drop, not a repeat of it.
        this.tone('triangle', 880, 880, 0.11, 0.008, 0.12);
        this.tone('triangle', 1318, 1318, 0.09, 0.008, 0.2, 0.08);
        this.burst(0.05, 0.12, 6000, 2000, 0.02);
        break;
    }
  }
}

/** One instance for the whole game, shared across scenes. */
export const sfx = new Sfx();
