/** Where the save slot lives. One slot in v0.1; the key leaves room for more slots later. */
export type SaveBackendKind = 'indexedDB' | 'localStorage' | 'memory';

export interface SaveBackend {
  readonly kind: SaveBackendKind;
  read(slot: string): Promise<string | null>;
  write(slot: string, text: string): Promise<void>;
  clear(slot: string): Promise<void>;
}

export const DEFAULT_SLOT = 'slot1';
const DB_NAME = 'my-farm';
const DB_STORE = 'saves';
const LS_PREFIX = 'my-farm.save.';

export function memoryBackend(): SaveBackend {
  const data = new Map<string, string>();
  return {
    kind: 'memory',
    read: async (slot) => data.get(slot) ?? null,
    write: async (slot, text) => void data.set(slot, text),
    clear: async (slot) => void data.delete(slot),
  };
}

export function localStorageBackend(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>): SaveBackend {
  return {
    kind: 'localStorage',
    read: async (slot) => storage.getItem(LS_PREFIX + slot),
    write: async (slot, text) => storage.setItem(LS_PREFIX + slot, text),
    clear: async (slot) => storage.removeItem(LS_PREFIX + slot),
  };
}

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('IndexedDB request failed'));
  });
}

export function indexedDbBackend(factory: IDBFactory, timeoutMs = 3000): SaveBackend {
  let db: Promise<IDBDatabase> | null = null;
  const open = (): Promise<IDBDatabase> =>
    (db ??= new Promise<IDBDatabase>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('IndexedDB open timed out')), timeoutMs);
      const r = factory.open(DB_NAME, 1);
      r.onupgradeneeded = () => {
        if (!r.result.objectStoreNames.contains(DB_STORE)) r.result.createObjectStore(DB_STORE);
      };
      r.onsuccess = () => {
        clearTimeout(timer);
        resolve(r.result);
      };
      r.onerror = () => {
        clearTimeout(timer);
        reject(r.error ?? new Error('IndexedDB open failed'));
      };
      r.onblocked = () => {
        clearTimeout(timer);
        reject(new Error('IndexedDB blocked'));
      };
    }).catch((e: unknown) => {
      db = null;
      throw e;
    }));
  const store = async (mode: IDBTransactionMode) => (await open()).transaction(DB_STORE, mode).objectStore(DB_STORE);
  return {
    kind: 'indexedDB',
    read: async (slot) => ((await request((await store('readonly')).get(slot))) as string | undefined) ?? null,
    write: async (slot, text) => void (await request((await store('readwrite')).put(text, slot))),
    clear: async (slot) => void (await request((await store('readwrite')).delete(slot))),
  };
}

/**
 * The save slot: IndexedDB, falling back to localStorage, then to memory (the game still
 * runs, but the save is lost with the tab). A backend that throws is dropped for the session.
 */
export class SaveStore {
  private index = 0;

  constructor(private readonly backends: readonly SaveBackend[]) {
    if (backends.length === 0) throw new Error('SaveStore needs a backend');
  }

  get kind(): SaveBackendKind {
    return this.backends[this.index]!.kind;
  }

  private async run<T>(op: (b: SaveBackend) => Promise<T>): Promise<T> {
    for (;;) {
      const backend = this.backends[this.index]!;
      try {
        return await op(backend);
      } catch (e) {
        if (this.index >= this.backends.length - 1) throw e;
        console.warn(`[my-farm] save storage ${backend.kind} failed, falling back`, e);
        this.index++;
      }
    }
  }

  /** The saved game as text, or null. Also finds a save left in a fallback backend by an earlier session. */
  async read(slot = DEFAULT_SLOT): Promise<string | null> {
    const found = await this.run((b) => b.read(slot));
    if (found !== null) return found;
    for (const b of this.backends.slice(this.index + 1)) {
      try {
        const text = await b.read(slot);
        if (text !== null) return text;
      } catch {
        // ignore: fallback backends are best effort when reading
      }
    }
    return null;
  }

  async write(text: string, slot = DEFAULT_SLOT): Promise<void> {
    await this.run((b) => b.write(slot, text));
  }

  async clear(slot = DEFAULT_SLOT): Promise<void> {
    for (const b of this.backends) {
      try {
        await b.clear(slot);
      } catch {
        // a broken backend holds nothing we can clear
      }
    }
  }

  async exists(slot = DEFAULT_SLOT): Promise<boolean> {
    return (await this.read(slot)) !== null;
  }
}

/** The browser's best storage, with fallbacks. */
export function createBrowserSaveStore(): SaveStore {
  const backends: SaveBackend[] = [];
  try {
    if (typeof indexedDB !== 'undefined' && indexedDB) backends.push(indexedDbBackend(indexedDB));
  } catch {
    // IndexedDB access can throw in some private modes
  }
  try {
    if (typeof localStorage !== 'undefined' && localStorage) backends.push(localStorageBackend(localStorage));
  } catch {
    // localStorage access can throw when cookies are blocked
  }
  backends.push(memoryBackend());
  return new SaveStore(backends);
}
