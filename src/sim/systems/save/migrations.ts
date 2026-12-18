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
export const MIGRATIONS: Readonly<Record<number, Migration>> = {
  1: farmGrew,
};

/**
 * Where the v0.1 farm (32×18 tiles) sits inside the v0.2 farm map (tiles). The map builder places the old
 * farm unchanged at this offset, keeping its object IDs, so moving everything saved on `map.farm` by the
 * same amount keeps a v0.1 game where it was. Must match OX/OY in tools/build-farm-map.mjs.
 */
export const FARM_V1_OFFSET = { x: 16, y: 12 } as const;
const FARM_MAP = 'map.farm';
const T = 16;
const CHUNK = 32;

type XY = { x: number; y: number };
const rec = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const xy = (v: unknown): v is Record<string, unknown> & XY => rec(v) && typeof v.x === 'number' && typeof v.y === 'number';
const key = (tile: XY) => `${Math.floor(tile.x / CHUNK)},${Math.floor(tile.y / CHUNK)}`;

/** 1 -> 2: the farm map grew to 64×44; shift the player and every per-tile entry of `map.farm`, re-chunked. */
function farmGrew(save: RawSave): RawSave {
  const dx = FARM_V1_OFFSET.x;
  const dy = FARM_V1_OFFSET.y;
  const out = structuredClone(save);
  const global = rec(out.global) ? out.global : {};
  const player = global.player;
  if (xy(player) && (player.mapId === undefined || player.mapId === FARM_MAP)) {
    player.x += dx * T;
    player.y += dy * T;
  }
  const world = rec(out.world) ? out.world : {};
  const farm = world[FARM_MAP];
  if (!rec(farm) || !rec(farm.chunks)) return out;
  const chunks: Record<string, Record<string, unknown[]>> = {};
  const put = (tile: XY, layer: string, entry: unknown) => ((chunks[key(tile)] ??= {})[layer] ??= []).push(entry);
  for (const chunk of Object.values(farm.chunks)) {
    if (!rec(chunk)) continue;
    for (const [layer, entries] of Object.entries(chunk)) {
      if (!Array.isArray(entries)) continue;
      for (const e of entries) {
        if (layer === 'removed') put({ x: dx, y: dy }, layer, e); // object IDs: any chunk of the map will do
        else if (!xy(e)) continue;
        else if (layer === 'objects' || layer === 'ground') {
          // pixel positions (objects: bottom-centre anchor, which picks the chunk)
          e.x += dx * T;
          e.y += dy * T;
          put({ x: Math.floor(e.x / T), y: Math.floor(((e.y as number) - (layer === 'objects' ? 1 : 0)) / T) }, layer, e);
        } else {
          // tile positions (soil, paths, and any other per-tile layer)
          e.x += dx;
          e.y += dy;
          put(e, layer, e);
        }
      }
    }
  }
  farm.chunks = chunks;
  return out;
}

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
