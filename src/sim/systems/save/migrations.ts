import { SAVE_VERSION } from '../../core/simulation';

/** Marker of a My Farm save file (rejects random JSON on import). */
export const SAVE_FORMAT = 'my-farm-save';

export class SaveError extends Error {
  constructor(
    readonly code: 'notJson' | 'notASave' | 'newerVersion' | 'noMigration' | 'invalid',
    message: string,
  ) {
    super(message);
  }
}

export type RawSave = Record<string, unknown> & { version: number };
/** Upgrades a save of version n to version n + 1. Pure: returns a new object. */
export type Migration = (save: RawSave) => RawSave;

/**
 * The migration chain: `MIGRATIONS[n]` turns a version-n save into version n + 1.
 * When the save shape changes: bump SAVE_VERSION, add the step here, add a fixture
 * of the old version under tests/fixtures and a test that loads it.
 */
export const MIGRATIONS: Readonly<Record<number, Migration>> = {};

/** Runs every migration from the save's version up to `target`. Throws SaveError. */
export function migrateSave(raw: unknown, target = SAVE_VERSION, chain: Readonly<Record<number, Migration>> = MIGRATIONS): RawSave {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new SaveError('notASave', 'save is not an object');
  const obj = raw as Record<string, unknown>;
  if (obj.format !== SAVE_FORMAT) throw new SaveError('notASave', 'not a My Farm save');
  const version = obj.version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) throw new SaveError('notASave', 'save has no valid version');
  if (version > target) throw new SaveError('newerVersion', `save version ${version} is newer than this game (${target})`);
  let save = structuredClone(obj) as RawSave;
  for (let v = version; v < target; v++) {
    const step = chain[v];
    if (!step) throw new SaveError('noMigration', `no migration from save version ${v}`);
    save = step(save);
    save.version = v + 1;
  }
  return save;
}
