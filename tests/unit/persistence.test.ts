import { describe, expect, it, vi } from 'vitest';
import { indexedDbBackend, localStorageBackend, memoryBackend, SaveStore, type SaveBackend } from '../../src/game/saveStore';
import { DEFAULT_SETTINGS, loadSettings, saveSettings, SETTINGS_KEY, SettingsStore } from '../../src/game/settings';

/** In-memory Storage double. */
function fakeStorage(opts: { failWrites?: boolean; failAll?: boolean } = {}) {
  const data = new Map<string, string>();
  const guard = () => {
    if (opts.failAll) throw new Error('SecurityError');
  };
  return {
    data,
    getItem: (k: string) => (guard(), data.get(k) ?? null),
    setItem: (k: string, v: string) => {
      guard();
      if (opts.failWrites) throw new Error('QuotaExceededError');
      data.set(k, v);
    },
    removeItem: (k: string) => (guard(), void data.delete(k)),
  };
}

const broken = (kind: SaveBackend['kind'] = 'indexedDB'): SaveBackend => ({
  kind,
  read: () => Promise.reject(new Error('broken')),
  write: () => Promise.reject(new Error('broken')),
  clear: () => Promise.reject(new Error('broken')),
});

describe('save storage', () => {
  it('writes, reads and clears the slot', async () => {
    const store = new SaveStore([memoryBackend()]);
    expect(await store.exists()).toBe(false);
    await store.write('{"a":1}');
    expect(await store.read()).toBe('{"a":1}');
    await store.clear();
    expect(await store.read()).toBeNull();
  });

  it('falls back from a failing IndexedDB to localStorage, then to memory', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ls = fakeStorage();
    const store = new SaveStore([broken(), localStorageBackend(ls), memoryBackend()]);
    await store.write('save-1');
    expect(store.kind).toBe('localStorage');
    expect(ls.data.get('my-farm.save.slot1')).toBe('save-1');

    const full = fakeStorage({ failWrites: true });
    const store2 = new SaveStore([broken(), localStorageBackend(full), memoryBackend()]);
    await store2.write('save-2');
    expect(store2.kind).toBe('memory');
    expect(await store2.read()).toBe('save-2');
  });

  it('an IndexedDB that cannot open is a failing backend', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const factory = {
      open: () => {
        throw new Error('blocked by the browser');
      },
    } as unknown as IDBFactory;
    const store = new SaveStore([indexedDbBackend(factory), memoryBackend()]);
    await store.write('x');
    expect(store.kind).toBe('memory');
  });

  it('finds a save left in a fallback backend by an earlier session', async () => {
    const ls = fakeStorage();
    ls.data.set('my-farm.save.slot1', 'old');
    const store = new SaveStore([memoryBackend(), localStorageBackend(ls)]);
    expect(await store.read()).toBe('old');
  });
});

describe('settings persistence', () => {
  it('defaults to Romanian with default volumes when nothing is stored, or storage is blocked', () => {
    expect(loadSettings(fakeStorage())).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings(fakeStorage({ failAll: true }))).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings(null).lang).toBe('ro');
  });

  it('stores changes and reads them back; broken values fall back field by field', () => {
    const ls = fakeStorage();
    const store = new SettingsStore(loadSettings(ls), ls);
    const seen: string[][] = [];
    store.onChange((_s, changed) => seen.push(changed));
    store.update({ lang: 'en', music: 0.3 });
    store.update({ sfx: 1.7 });
    store.update({ lang: 'en' }); // no change, no event
    expect(seen).toEqual([['music', 'lang'], ['sfx']]);
    expect(loadSettings(ls)).toEqual({ music: 0.3, sfx: 1, fullscreen: false, lang: 'en', tips: true, touch: 'auto' });

    ls.data.set(SETTINGS_KEY, JSON.stringify({ music: 'loud', sfx: 0.24, lang: 'de', fullscreen: true, tips: 'yes' }));
    expect(loadSettings(ls)).toEqual({ music: DEFAULT_SETTINGS.music, sfx: 0.2, fullscreen: true, lang: 'ro', tips: true, touch: 'auto' });
    // v0.4: tips turned off stay off
    ls.data.set(SETTINGS_KEY, JSON.stringify({ tips: false }));
    expect(loadSettings(ls).tips).toBe(false);
    ls.data.set(SETTINGS_KEY, '{not json');
    expect(loadSettings(ls)).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps the language chosen before settings existed', () => {
    const ls = fakeStorage();
    ls.data.set('my-farm.lang', 'en');
    expect(loadSettings(ls).lang).toBe('en');
  });

  it('a refused write does not break the game', () => {
    expect(saveSettings(fakeStorage({ failWrites: true }), { ...DEFAULT_SETTINGS })).toBe(false);
    expect(saveSettings(null, { ...DEFAULT_SETTINGS })).toBe(false);
  });
});
