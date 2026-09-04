/**
 * SETTINGS STORAGE.
 *
 * One tiny key/value seam, and two implementations behind it:
 *
 *   `MemoryStore`   never persists. The fallback.
 *   `WebStore`      wraps a real `Storage` (localStorage), for bundled builds and for
 *                   whatever a native wrapper eventually gives its webview.
 *
 * WHY THIS IS NOT JUST `localStorage`. The supported desktop release is a single HTML file
 * opened from `file://`, where the page origin is `null`. Browsers do not agree on what
 * that means: some throw `SecurityError` on the very first *access* to
 * `window.localStorage`, some hand back a store that throws on `setItem`, and some — a
 * current Chromium among them — hand back a perfectly working store that happens to share
 * one bucket with every other `file://` page on the machine.
 *
 * So the implementation is chosen by PROBING, never by sniffing `location.protocol`. That
 * distinction is the whole point of this module and it is easy to get backwards: the
 * protocol tells you nothing about the policy, and a `file://` page with working storage
 * would be penalised by a protocol check for no reason — as would a native webview, which
 * may well serve `file://` and still persist. A round-trip write/read/remove asks the
 * question we actually care about.
 *
 * **Which store you get is therefore a property of the BROWSER, not of the URL.** A
 * `file://` page may resolve to either; a blocked or private-mode page resolves to memory
 * on any scheme. Both outcomes are correct and both are exercised in the browser suites.
 *
 * NO CLOUD, NO NETWORK, NO IDENTIFIERS. This writes one key, locally, and reads it back.
 */

/** The seam. Deliberately smaller than the `Storage` interface. */
export interface SettingsStore {
  /**
   * A stable name for the implementation, so a test can assert WHICH one it got.
   *
   * Decided by the startup probe in `createSettingsStore`, not by the URL scheme: usable
   * storage gives `web` on any origin including `file://`, and blocked storage gives
   * `memory` on any origin including `https://`.
   */
  readonly kind: 'memory' | 'web';
  /** True when a value written here is expected to survive a reload. */
  readonly persistent: boolean;
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

export class MemoryStore implements SettingsStore {
  readonly kind = 'memory' as const;
  readonly persistent = false;
  private readonly map = new Map<string, string>();

  get(key: string): string | null {
    const value = this.map.get(key);
    return value === undefined ? null : value;
  }
  set(key: string, value: string): void {
    this.map.set(key, value);
  }
  remove(key: string): void {
    this.map.delete(key);
  }
}

/**
 * A real `Storage`, wrapped so that a quota error or a mid-session permission change
 * degrades to "the setting did not stick" rather than to an exception in a click handler.
 *
 * Safari in private mode is the classic case: `localStorage` exists, reads work, and
 * `setItem` throws `QuotaExceededError` on every write.
 */
export class WebStore implements SettingsStore {
  readonly kind = 'web' as const;
  readonly persistent = true;
  constructor(private readonly backing: Storage) {}

  get(key: string): string | null {
    try {
      return this.backing.getItem(key);
    } catch {
      return null;
    }
  }
  set(key: string, value: string): void {
    try {
      this.backing.setItem(key, value);
    } catch {
      /* full, blocked, or private mode — the game does not care */
    }
  }
  remove(key: string): void {
    try {
      this.backing.removeItem(key);
    } catch {
      /* as above */
    }
  }
}

/**
 * Is this `Storage` actually usable?
 *
 * A full write/read/remove round trip under one `try`. Every step matters: merely
 * *reading* `window.localStorage` throws under some `file://` policies, `setItem` throws in
 * private mode, and a store that accepts a write but hands back something else on read is
 * not a store. Exported so a test can drive it with a deliberately broken double.
 */
export function isStorageUsable(storage: Storage | null | undefined): storage is Storage {
  if (!storage) return false;
  const probe = '__michys_probe__';
  try {
    storage.setItem(probe, 'ok');
    const read = storage.getItem(probe);
    storage.removeItem(probe);
    return read === 'ok';
  } catch {
    return false;
  }
}

/**
 * Pick a store for this environment.
 *
 * `getStorage` is injectable so both branches can be exercised headlessly — there is no
 * `window` in the unit suite at all, and the whole point of this module is the branch that
 * only happens on a platform the test runner is not.
 */
export function createSettingsStore(
  getStorage: () => Storage | null = defaultStorage
): SettingsStore {
  let raw: Storage | null = null;
  try {
    raw = getStorage();
  } catch {
    // Accessing the property itself can throw. That IS the `file://` case.
    raw = null;
  }
  return isStorageUsable(raw) ? new WebStore(raw) : new MemoryStore();
}

function defaultStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  return window.localStorage ?? null;
}