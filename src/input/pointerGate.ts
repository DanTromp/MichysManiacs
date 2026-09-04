/**
 * ONE POINTER AT A TIME.
 *
 * The rule this enforces: **the first pointer to start something owns the interface until
 * it lets go.** A second finger is ignored — not queued, not swapped to, not allowed to
 * release the first one's gesture.
 *
 * WHY IT IS A MODULE AND NOT A DEFAULT (DF-05). Until now the game tracked exactly one
 * touch pointer, because that is Phaser's default (`input.activePointers` is 1, and
 * `InputManager` allocates index 0 for the mouse and index 1 for the single touch). A
 * second finger was therefore never dispatched at all. That was adequate and it was also
 * unstated, untested and untestable: an interruption that the browser never delivers
 * cannot be shown to be handled, so "multi-touch is rejected" was a claim about a library
 * default rather than about this game. Raise `activePointers` and the safety vanished
 * silently, because `bindInput` never compared the pointer that pressed with the pointer
 * that released.
 *
 * So the game now asks Phaser for TWO touch pointers (`src/main.ts`) and rejects the second
 * one here, deliberately and visibly. The second finger really does arrive, the rejection
 * really is this code, and `tools/verify-touch.mjs` dispatches two simultaneous touch
 * points and watches the first drag survive. Remove the guard and that check fails, which
 * is the only reason to trust it.
 *
 * A note on why "ignore" and not "cancel". Cancelling the live drag when a second finger
 * lands would make a resting thumb — the single most common thing a hand does while
 * holding a phone in landscape — throw away the shot the player was aiming. Ignoring costs
 * the stray finger nothing and costs the real gesture nothing.
 */

export class PointerGate {
  private ownerId: number | null = null;

  /** The pointer currently holding the interface, if any. */
  get owner(): number | null {
    return this.ownerId;
  }

  /**
   * Take ownership. True if this pointer may act — because nothing owns the gate, or
   * because it already does.
   */
  claim(pointerId: number): boolean {
    if (this.ownerId === null) {
      this.ownerId = pointerId;
      return true;
    }
    return this.ownerId === pointerId;
  }

  /** True when another pointer owns the gate and this one must be ignored. */
  isForeign(pointerId: number): boolean {
    return this.ownerId !== null && this.ownerId !== pointerId;
  }

  /** Give it up. A non-owner releasing is a no-op, which is the point. */
  release(pointerId: number): void {
    if (this.ownerId === pointerId) this.ownerId = null;
  }

  /**
   * Drop ownership unconditionally.
   *
   * Called on scene shutdown and on every whole-input interruption (focus loss, tab hide,
   * page hide). A gate left held by a pointer whose `pointerup` was eaten by the app going
   * to the background would refuse every subsequent touch, and the game would look frozen
   * while running perfectly — the worst possible failure for this module, so it gets an
   * explicit escape hatch rather than relying on a release arriving.
   */
  reset(): void {
    this.ownerId = null;
  }
}

/** One gate for the whole game: there is only one screen and one pair of hands. */
export const pointerGate = new PointerGate();
