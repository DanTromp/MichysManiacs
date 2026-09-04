/**
 * DF-13 — the console error a real device produces on every interrupted touch.
 *
 * Phaser's `TouchManager` installs four DOM handlers, and three of them guard their
 * `preventDefault()`. From `phaser@4.2.1`, inside `TouchManager.startListeners`:
 *
 *     onTouchStart  : if (_this.capture && event.cancelable && event.target === canvas) …
 *     onTouchMove   : if (_this.capture && event.cancelable) …
 *     onTouchEnd    : if (_this.capture && event.cancelable && event.target === canvas) …
 *     onTouchCancel : if (_this.capture)                        <-- no `cancelable` guard
 *
 * `touchcancel` is dispatched with `cancelable: false` by definition — the browser has
 * already taken the gesture away and there is nothing left to prevent. So Chromium logs
 * `Ignored attempt to cancel a touchcancel event with cancelable=false` every single time a
 * touch is interrupted, and on a phone that is every time a system gesture, a notification
 * or an incoming call steals a drag.
 *
 * Harmless in itself. Not harmless in a project whose browser suites assert the console is
 * clean: the only way to keep them green was a substring allow-list in
 * `tools/verify-touch.mjs`, and an allow-list is a hole that a genuinely new problem in the
 * same message would fall through. With this installed the message must not appear at all,
 * and the suite fails if it does.
 *
 * WHY IT RE-REGISTERS THE LISTENER RATHER THAN WRAPPING THE METHOD. `onTouchCancel` is not
 * a prototype method — it is a closure ASSIGNED inside `startListeners()` and handed
 * straight to `addEventListener`. Reassigning the property afterwards changes nothing,
 * because the DOM is holding the original function object; reassigning it beforehand is
 * overwritten the moment `startListeners` runs. So the original listener is removed and a
 * wrapper is registered in its place, with the same options it was registered with, and
 * `manager.onTouchCancel` is repointed at the wrapper so Phaser's own `stopListeners()`
 * still removes the right thing on teardown.
 *
 * The wrapper is deliberately narrow: it always calls the original, so Phaser's bookkeeping
 * is untouched and a cancelled touch still reaches `processUpEvents` with `wasCanceled`
 * set — which is what `ArenaScene` reads to refuse the shot. The only thing it changes is
 * that `preventDefault()` becomes a no-op on an event that says it cannot be cancelled.
 */

import Phaser from 'phaser';

interface TouchManagerLike {
  target?: EventTarget;
  onTouchCancel?: (event: TouchEvent) => void;
  __cancelGuard?: boolean;
}

const NOOP = (): void => {
  /* `touchcancel` is not cancelable; calling preventDefault on it only logs an error */
};

/**
 * Hand the handler an event whose `preventDefault` does nothing.
 *
 * A Proxy rather than a clone, because Phaser reads `changedTouches`, `timeStamp` and
 * `target` off it, and a synthetic copy would have to keep pace with whatever it reads
 * next. Methods are bound to the real event so they do not throw on an illegal invocation.
 */
function inert(event: TouchEvent): TouchEvent {
  return new Proxy(event, {
    get(target, prop) {
      if (prop === 'preventDefault') return NOOP;
      // Two-argument `Reflect.get`, so the RECEIVER is the real event and not the proxy.
      // Passing the proxy makes every native accessor on `TouchEvent.prototype` —
      // `changedTouches`, `touches`, `timeStamp`, `target` — throw `Illegal invocation`,
      // because a native getter refuses a `this` that is not a real TouchEvent. That is
      // not theoretical: the first version of this file did exactly that and the browser
      // suite caught it as a `pageerror` on every viewport.
      const value = Reflect.get(target, prop);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  }) as TouchEvent;
}

/** Patch the live TouchManager. Returns true if the guard is in place. */
function patch(game: Phaser.Game): boolean {
  const manager = (game.input as unknown as { touch?: TouchManagerLike } | undefined)?.touch;
  if (!manager) return false;
  if (manager.__cancelGuard) return true;
  const original = manager.onTouchCancel;
  const target = manager.target;
  if (typeof original !== 'function' || !target) return false;

  const guarded = function (this: unknown, event: TouchEvent): void {
    if (event && event.cancelable === false) {
      original.call(this, inert(event));
      return;
    }
    original.call(this, event);
  };

  // Only the `capture` flag participates in listener matching, and it is false on both the
  // original registration and this removal.
  target.removeEventListener('touchcancel', original as EventListener, { capture: false });
  target.addEventListener('touchcancel', guarded as EventListener, { passive: false });
  manager.onTouchCancel = guarded;
  manager.__cancelGuard = true;
  return true;
}

/**
 * Install the guard once the input manager exists.
 *
 * `new Phaser.Game()` boots asynchronously, so `game.input.touch` is not there yet when
 * this is called from the entry point — patching immediately silently does nothing, which
 * is how a fix ends up shipped and inert. `READY` fires after `InputManager.boot()`, which
 * is what builds the TouchManager and runs `startListeners()`.
 */
export function installTouchCancelGuard(game: Phaser.Game): void {
  if (patch(game)) return;
  game.events.once(Phaser.Core.Events.READY, () => patch(game));
}
