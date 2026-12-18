import type { Content } from '../../../content';
import type { GameState, TilePos } from '../../core/types';
import type { MapRegistry } from '../map/map';
import type { SoilTile } from '../farming';
import type { GroundItem } from '../inventory';
import type { Animal } from '../animals';

/** What the save code may read and write. */
export interface SaveContext {
  readonly state: GameState;
  readonly maps: MapRegistry;
  readonly content: Content;
}

/**
 * Per-map state stored in the save's chunks next to the object diff. Each entry belongs to
 * one tile, which picks its chunk. A system with per-map state (animals in v0.2) adds a
 * layer to MAP_LAYERS; global state needs nothing (every state slice is saved by default).
 */
export interface MapLayer {
  /** Key of the layer's entries inside a chunk. Never rename: saves use it. */
  readonly id: string;
  collect(ctx: SaveContext, mapId: string): { tile: TilePos; entry: unknown }[];
  /** Puts back the entries of one map (all chunks together). Unknown content is dropped with a warning. */
  restore(ctx: SaveContext, mapId: string, entries: unknown[], warn: (message: string) => void): void;
}

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/** Tilled soil and crops (farming). */
const soilLayer: MapLayer = {
  id: 'soil',
  collect(ctx, mapId) {
    return Object.values(ctx.state.farming.maps[mapId]?.soil ?? {}).map((s) => ({ tile: { x: s.x, y: s.y }, entry: structuredClone(s) }));
  },
  restore(ctx, mapId, entries, warn) {
    const soil: Record<string, SoilTile> = {};
    for (const e of entries) {
      if (!isRecord(e) || !isInt(e.x) || !isInt(e.y)) continue;
      const s = e as unknown as SoilTile;
      if (s.crop && !ctx.content.crops.has(s.crop.id)) {
        warn(`unknown crop ${s.crop.id} removed`);
        s.crop = null;
      }
      soil[`${s.x},${s.y}`] = { x: s.x, y: s.y, wet: !!s.wet, idleDays: isInt(s.idleDays) ? s.idleDays : 0, crop: s.crop ?? null };
    }
    ctx.state.farming.maps[mapId] = { soil };
  },
};

/** Paths placed by the player (building). */
const pathsLayer: MapLayer = {
  id: 'paths',
  collect(ctx, mapId) {
    return Object.entries(ctx.state.building.maps[mapId]?.paths ?? {}).map(([key, path]) => {
      const [x, y] = key.split(',').map(Number) as [number, number];
      return { tile: { x, y }, entry: { x, y, path } };
    });
  },
  restore(ctx, mapId, entries, warn) {
    const known = new Set(ctx.content.building.paths.map((p) => p.id));
    const paths: Record<string, string> = {};
    for (const e of entries) {
      if (!isRecord(e) || !isInt(e.x) || !isInt(e.y) || typeof e.path !== 'string') continue;
      if (!known.has(e.path)) {
        warn(`unknown path ${e.path} removed`);
        continue;
      }
      paths[`${e.x},${e.y}`] = e.path;
    }
    ctx.state.building.maps[mapId] = { paths };
  },
};

/** Items lying on the ground (inventory). */
const groundLayer: MapLayer = {
  id: 'ground',
  collect(ctx, mapId) {
    const ts = ctx.maps.get(mapId).tileSize;
    return ctx.state.inventory.ground
      .filter((g) => g.mapId === mapId)
      .map(({ mapId: _m, ...g }) => ({ tile: { x: Math.floor(g.x / ts), y: Math.floor(g.y / ts) }, entry: structuredClone(g) }));
  },
  restore(ctx, mapId, entries, warn) {
    const inv = ctx.state.inventory;
    inv.ground = inv.ground.filter((g) => g.mapId !== mapId);
    for (const e of entries) {
      if (!isRecord(e) || !isInt(e.id) || typeof e.item !== 'string' || !isInt(e.count) || e.count <= 0) continue;
      if (!ctx.content.items.has(e.item)) {
        warn(`unknown item ${e.item} on the ground removed`);
        continue;
      }
      const g = { ...(e as unknown as Omit<GroundItem, 'mapId'>), mapId };
      inv.ground.push(g);
    }
    inv.ground.sort((a, b) => a.id - b.id);
  },
};

/** Per-map layers in restore order. */
/** Animals (each in the chunk of its feet). */
const animalsLayer: MapLayer = {
  id: 'animals',
  collect(ctx, mapId) {
    const ts = ctx.maps.get(mapId).tileSize;
    return (ctx.state.animals?.maps[mapId]?.animals ?? []).map((a) => ({
      tile: { x: Math.floor(a.x / ts), y: Math.floor((a.y - 1) / ts) },
      entry: structuredClone(a),
    }));
  },
  restore(ctx, mapId, entries, warn) {
    const animals: Animal[] = [];
    for (const e of entries) {
      if (!isRecord(e) || !isInt(e.id) || typeof e.type !== 'string' || typeof e.x !== 'number' || typeof e.y !== 'number') continue;
      const def = ctx.content.animals.get(e.type);
      if (!def) {
        warn(`unknown animal ${e.type} removed`);
        continue;
      }
      const a = e as unknown as Animal;
      if (!def.variants[a.variant]) a.variant = 0;
      animals.push(a);
    }
    animals.sort((a, b) => a.id - b.id);
    (ctx.state.animals.maps[mapId] ??= { animals: [] }).animals = animals;
  },
};

export const MAP_LAYERS: readonly MapLayer[] = [soilLayer, pathsLayer, groundLayer, animalsLayer];
