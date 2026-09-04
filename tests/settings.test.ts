/**
 * THE SETTINGS STORAGE ABSTRACTION — DF-10.
 *
 * The project had no persistence of any kind, deliberately, because the supported desktop
 * release is a single HTML file opened from `file://` where `localStorage` is variously
 * absent, throwing, or shared with every other local page. The mobile gate needs settings
 * to survive in a bundled build without breaking that release, so the decision moved from
 * "never persist" to "ask the platform, and degrade".
 *
 * What these tests can and cannot show. They can show that the PROBE makes the right
 * decision against each of the ways a `Storage` misbehaves, that the factory actually
 * consults it, and that a mis-decision is survivable rather than fatal — which is most of
 * the risk, and all of it that is reachable without a browser.
 *
 * They cannot show which branch a real platform takes, and neither can any single browser
 * check. **The store is chosen by the probe, never by the URL scheme**: a current Chromium
 * gives `file://` pages working storage, so the single-file release resolves to `web`
 * there, while blocked or private-mode storage resolves to `memory` on any scheme. So
 * `tools/verify-touch.mjs` accepts whichever store the probe returns on the ordinary
 * `file://` page and separately loads the same artifact in a context where `localStorage`
 * throws, requiring the memory fallback there; `tools/verify-web-build.mjs` requires
 * persistence over HTTP. No one of those three would catch a probe that always answered the
 * same way.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import {
  createSettingsStore,
  isStorageUsable,
  MemoryStore,
  WebStore,
} from '../src/platform/storage';
import {
  defaultSettings,
  parseSettings,
  Settings,
  SETTINGS_KEY,
} from '../src/config/settings';
import { AUDIO } from '../src/config/tuning';

/** A working `Storage`, which is not available in the node test environment. */
function fakeStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => map.delete(k),
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  } as Storage;
}

describe('the usability probe', () => {
  it('accepts a store that round-trips', () => {
    expect(isStorageUsable(fakeStorage())).toBe(true);
  });

  it('rejects nothing at all', () => {
    expect(isStorageUsable(null)).toBe(false);
    expect(isStorageUsable(undefined)).toBe(false);
  });

  it('rejects a store that throws on write — Safari private mode', () => {
    const store = fakeStorage();
    store.setItem = () => {
      throw new DOMException('QuotaExceededError');
    };
    expect(isStorageUsable(store)).toBe(false);
  });

  it('rejects a store that throws on read — some file:// policies', () => {
    const store = fakeStorage();
    store.getItem = () => {
      throw new DOMException('SecurityError');
    };
    expect(isStorageUsable(store)).toBe(false);
  });

  it('rejects a store that accepts a write and returns something else', () => {
    // A silently lying store is worse than one that throws, because every other check
    // here would pass it. This is the one a `typeof localStorage !== "undefined"` test
    // would ship.
    const store = fakeStorage();
    store.getItem = () => 'not what you wrote';
    expect(isStorageUsable(store)).toBe(false);
  });

  it('rejects a store whose very ACCESS throws', () => {
    // `window.localStorage` itself can throw under a `null` origin, before any method is
    // called. The factory has to survive that, not just a failing method.
    const store = createSettingsStore(() => {
      throw new DOMException('SecurityError');
    });
    expect(store.kind).toBe('memory');
    expect(store.persistent).toBe(false);
  });
});

describe('choosing a store', () => {
  it('takes the real one when it works', () => {
    const store = createSettingsStore(() => fakeStorage());
    expect(store.kind).toBe('web');
    expect(store.persistent).toBe(true);
  });

  it('falls back to memory when there is none — the file:// case', () => {
    const store = createSettingsStore(() => null);
    expect(store.kind).toBe('memory');
    expect(store.persistent).toBe(false);
    // Still USABLE, just not durable. A settings screen must work either way.
    store.set('k', 'v');
    expect(store.get('k')).toBe('v');
  });

  it('actually CONSULTS the probe, not just the existence of an object', () => {
    // The gap this closes: every probe test above calls `isStorageUsable` directly, so a
    // factory that ignored it entirely — `return raw ? new WebStore(raw) : new MemoryStore()`,
    // which is what `typeof localStorage !== "undefined"` amounts to — passed all of them.
    // Caught by `tools/falsify-mobile.mjs`, which mutated exactly that line and watched the
    // suite stay green.
    const throwsOnWrite = fakeStorage();
    throwsOnWrite.setItem = () => {
      throw new DOMException('QuotaExceededError');
    };
    expect(createSettingsStore(() => throwsOnWrite).kind).toBe('memory');

    const lies = fakeStorage();
    lies.getItem = () => 'not what you wrote';
    expect(createSettingsStore(() => lies).kind).toBe('memory');

    const throwsOnRead = fakeStorage();
    throwsOnRead.getItem = () => {
      throw new DOMException('SecurityError');
    };
    expect(createSettingsStore(() => throwsOnRead).kind).toBe('memory');

    // And the positive control: a working store must still be taken.
    expect(createSettingsStore(() => fakeStorage()).kind).toBe('web');
  });

  it('a write that fails at runtime does not throw at the call site', () => {
    // The store passed the probe and then broke — a tab that filled up, or permission
    // revoked mid-session. A settings button must not throw inside a click handler.
    const backing = fakeStorage();
    const store = new WebStore(backing);
    backing.setItem = () => {
      throw new DOMException('QuotaExceededError');
    };
    expect(() => store.set('k', 'v')).not.toThrow();
    backing.getItem = () => {
      throw new DOMException('SecurityError');
    };
    expect(store.get('k')).toBeNull();
    expect(() => store.remove('k')).not.toThrow();
  });

  it('memory and web behave identically for a missing key', () => {
    expect(new MemoryStore().get('nope')).toBeNull();
    expect(new WebStore(fakeStorage()).get('nope')).toBeNull();
  });
});

describe('parsing what came out of storage', () => {
  it('an empty store gives the defaults', () => {
    expect(parseSettings(null)).toEqual(defaultSettings());
    expect(parseSettings('')).toEqual(defaultSettings());
  });

  it('garbage gives the defaults rather than an exception', () => {
    // A settings record corrupted by an extension, or written by a newer build, must cost
    // a preference and never a boot failure.
    for (const raw of ['{', 'null', '[]', '42', '"muted"', '{"muted":']) {
      expect(() => parseSettings(raw)).not.toThrow();
      expect(parseSettings(raw)).toEqual(defaultSettings());
    }
  });

  it('an unknown field is ignored and the known ones survive', () => {
    const parsed = parseSettings('{"muted":true,"volume":0.3,"reducedMotion":true,"tint":"red"}');
    expect(parsed).toEqual({ muted: true, volume: 0.3, reducedMotion: true });
  });

  it('a field of the wrong type falls back per FIELD, not per record', () => {
    const parsed = parseSettings('{"muted":"yes","volume":0.3,"reducedMotion":true}');
    expect(parsed.muted).toBe(defaultSettings().muted);
    expect(parsed.volume).toBe(0.3);
    expect(parsed.reducedMotion).toBe(true);
  });

  it('an out-of-range volume is clamped, not rejected', () => {
    expect(parseSettings('{"volume":9}').volume).toBe(1);
    expect(parseSettings('{"volume":-3}').volume).toBe(0);
    expect(parseSettings('{"volume":null}').volume).toBe(defaultSettings().volume);
    expect(parseSettings('{"volume":"loud"}').volume).toBe(defaultSettings().volume);
  });
});

describe('the live settings', () => {
  let store: ReturnType<typeof createSettingsStore>;
  let settings: Settings;

  beforeEach(() => {
    store = createSettingsStore(() => fakeStorage());
    settings = new Settings(store);
  });

  it('starts from the tuning defaults when the store is empty', () => {
    expect(settings.muted).toBe(AUDIO.startMuted);
    expect(settings.volume).toBe(AUDIO.defaultVolume);
    expect(settings.reducedMotion).toBe(false);
  });

  it('writes through on every change', () => {
    settings.update({ reducedMotion: true });
    const raw = store.get(SETTINGS_KEY);
    expect(raw).toContain('"reducedMotion":true');
  });

  it('reloads what it wrote', () => {
    settings.update({ muted: true, volume: 0.25, reducedMotion: true });
    const reloaded = new Settings(store);
    expect(reloaded.snapshot()).toEqual({ muted: true, volume: 0.25, reducedMotion: true });
  });

  it('does not write when nothing actually changed', () => {
    settings.update({ reducedMotion: true });
    let writes = 0;
    const counting = {
      ...store,
      kind: store.kind,
      persistent: store.persistent,
      get: (k: string) => store.get(k),
      remove: (k: string) => store.remove(k),
      set: (k: string, v: string) => {
        writes++;
        store.set(k, v);
      },
    };
    const s = new Settings(counting);
    s.update({ reducedMotion: true });
    expect(writes).toBe(0);
    s.update({ reducedMotion: false });
    expect(writes).toBe(1);
  });

  it('notifies listeners, and only on a real change', () => {
    const seen: boolean[] = [];
    const off = settings.onChange((s) => seen.push(s.reducedMotion));
    settings.update({ reducedMotion: true });
    settings.update({ reducedMotion: true });
    settings.update({ reducedMotion: false });
    off();
    settings.update({ reducedMotion: true });
    expect(seen).toEqual([true, false]);
  });

  it('raising the volume above zero unmutes; setting it to zero does not mute', () => {
    settings.update({ muted: true, volume: 0 });
    expect(settings.muted).toBe(true);
    settings.update({ volume: 0.4 });
    expect(settings.muted).toBe(false);
    // "silent but not muted" is a state the sound icon would have to lie about.
    settings.update({ volume: 0 });
    expect(settings.muted).toBe(false);
  });

  it('an explicit mute alongside a volume change is respected', () => {
    settings.update({ volume: 0.5, muted: true });
    expect(settings.muted).toBe(true);
    expect(settings.volume).toBe(0.5);
  });

  it('clamps volume at the boundaries', () => {
    settings.update({ volume: 5 });
    expect(settings.volume).toBe(1);
    settings.update({ volume: -5 });
    expect(settings.volume).toBe(0);
    settings.update({ volume: Number.NaN });
    expect(settings.volume).toBe(0);
  });

  it('reports which store it landed in', () => {
    expect(new Settings(createSettingsStore(() => fakeStorage())).storageKind).toBe('web');
    expect(new Settings(createSettingsStore(() => null)).storageKind).toBe('memory');
    expect(new Settings(createSettingsStore(() => null)).persistent).toBe(false);
  });

  it('the memory fallback still behaves like settings, it just forgets', () => {
    const memory = new Settings(createSettingsStore(() => null));
    memory.update({ reducedMotion: true, volume: 0.2 });
    expect(memory.reducedMotion).toBe(true);
    expect(memory.volume).toBe(0.2);
    // A "reload" against a fresh store is back to defaults, which is the documented
    // behaviour of the single-file release and not a bug.
    expect(new Settings(createSettingsStore(() => null)).reducedMotion).toBe(false);
  });
});
