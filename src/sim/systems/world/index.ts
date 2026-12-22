import type { SimContext, System } from '../../core/system';
import type { TilePos } from '../../core/types';
import { anchorForTile, footprintTiles, inBounds, isPath, isWater, occupantAt, zonesAt, type GameMap } from '../map/map';

/** A live object on a map: trees, stumps, debris, saplings, later fences and chests. */
export interface WorldObject {
  /** Unique across all maps; never reused. */
  id: number;
  /** Content ID from objects.json. */
  type: string;
  /** Anchor (bottom-centre of the sprite) in px. */
  x: number;
  y: number;
  /**
   * ID of the authored map object this object comes from (Tiled object ID), absent for
   * objects added in play. The save stores only the differences from the authored map.
   */
  ref?: number;
  /** Damage taken so far (obstacles). */
  hits?: number;
  /** Days spent in the current growth stage (trees). */
  age?: number;
}

export interface WorldState {
  /** Live objects per map ID. */
  maps: Record<string, { objects: WorldObject[] }>;
  nextObjectId: number;
  /** Bumped on every change, so renderers can skip unchanged frames. */
  rev: number;
}

declare module '../../core/types' {
  interface GameState {
    world: WorldState;
  }
  interface EventMap {
    objectAdded: { mapId: string; object: WorldObject };
    objectRemoved: { mapId: string; object: WorldObject };
    objectChanged: { mapId: string; object: WorldObject };
  }
}

/** Zones where nothing may be placed or grow (they must stay reachable). */
const KEEP_CLEAR_ZONES = new Set(['door', 'spawn', 'shop', 'water']);

/** True if the tile is in a zone that must stay clear (door, spawn, shop, water). */
export function inKeepClearZone(map: GameMap, tile: TilePos): boolean {
  return zonesAt(map, tile).some((z) => KEEP_CLEAR_ZONES.has(z.type));
}

// ------------------------------------------------------------------ public interface

export function objectsOf(ctx: SimContext, mapId: string): WorldObject[] {
  return ctx.state.world.maps[mapId]?.objects ?? [];
}

export function objectById(ctx: SimContext, mapId: string, id: number): WorldObject | undefined {
  return objectsOf(ctx, mapId).find((o) => o.id === id);
}

/** The object whose footprint covers the tile. */
export function objectAt(ctx: SimContext, mapId: string, tile: TilePos): WorldObject | undefined {
  const id = occupantAt(ctx.maps.get(mapId), tile.x, tile.y);
  return id ? objectById(ctx, mapId, id) : undefined;
}

/** Tile of the top-left of an object's footprint. */
export function objectTile(ctx: SimContext, mapId: string, object: WorldObject): TilePos {
  const map = ctx.maps.get(mapId);
  const def = ctx.content.objects.get(object.type);
  const first = def ? footprintTiles(map.width, map.height, map.tileSize, object, def)[0] : undefined;
  if (first === undefined) return { x: Math.floor(object.x / map.tileSize), y: Math.floor((object.y - 1) / map.tileSize) };
  return { x: first % map.width, y: Math.floor(first / map.width) };
}

/**
 * True if the tile is open natural ground: inside the map, walkable ground (not
 * water, path or collision), no object or ground cover (tilled soil) on it and not
 * in a zone that must stay clear.
 * Placement, planting and regrowth all start from this rule.
 */
export function isFreeGround(ctx: SimContext, mapId: string, tile: TilePos): boolean {
  const map = ctx.maps.get(mapId);
  const { x, y } = tile;
  if (!inBounds(map, x, y)) return false;
  const i = y * map.width + x;
  if (map.baseBlocked[i] || map.blocked[i] || map.occupant[i] || map.cover[i]) return false;
  if (isWater(map, x, y) || isPath(map, x, y)) return false;
  return !inKeepClearZone(map, tile);
}

/** Adds an object with its footprint's top-left on `tile`. Returns it, or null if the tiles are taken. */
export function addObject(ctx: SimContext, mapId: string, type: string, tile: TilePos, opts: { overWater?: boolean } = {}): WorldObject | null {
  const map = ctx.maps.get(mapId);
  const def = ctx.content.objects.get(type);
  if (!def) throw new Error(`unknown object ${type}`);
  const at = anchorForTile(tile, map.tileSize, def);
  const tiles = footprintTiles(map.width, map.height, map.tileSize, at, def);
  // a bridge stands over water (blocked ground) where nothing else may
  if (tiles.length === 0 || tiles.some((i) => map.occupant[i] || (map.baseBlocked[i] && !(opts.overWater && map.water[i])))) return null;
  const object: WorldObject = { id: ctx.state.world.nextObjectId++, type, x: at.x, y: at.y };
  slot(ctx, mapId).objects.push(object);
  // its tiles were free, so marking them is all a rebuild would do (and costs nothing on a big map)
  for (const i of tiles) {
    map.occupant[i] = object.id;
    if (def.solid) map.blocked[i] = 1;
  }
  if (def.walkable) for (const i of tiles) map.blocked[i] = 0;
  ctx.state.world.rev++;
  ctx.events.emit('objectAdded', { mapId, object });
  return object;
}

export function removeObject(ctx: SimContext, mapId: string, id: number): WorldObject | null {
  const list = slot(ctx, mapId).objects;
  const i = list.findIndex((o) => o.id === id);
  if (i < 0) return null;
  const [object] = list.splice(i, 1);
  changed(ctx, mapId);
  ctx.events.emit('objectRemoved', { mapId, object: object! });
  return object!;
}

/** Removes many objects at once (one rebuild of the map instead of one per object). */
export function removeObjects(ctx: SimContext, mapId: string, ids: ReadonlySet<number>): number {
  if (!ids.size) return 0;
  const s = slot(ctx, mapId);
  const gone = s.objects.filter((o) => ids.has(o.id));
  s.objects = s.objects.filter((o) => !ids.has(o.id));
  changed(ctx, mapId);
  for (const object of gone) ctx.events.emit('objectRemoved', { mapId, object });
  return gone.length;
}

/** Turns an object into another type in place (tree -> stump, sapling -> young tree). Resets its counters. */
export function replaceObject(ctx: SimContext, mapId: string, id: number, type: string): WorldObject | null {
  const object = objectById(ctx, mapId, id);
  if (!object) return null;
  if (!ctx.content.objects.has(type)) throw new Error(`unknown object ${type}`);
  object.type = type;
  delete object.hits;
  delete object.age;
  changed(ctx, mapId);
  ctx.events.emit('objectChanged', { mapId, object });
  return object;
}

/** Signals that an object's own fields (hits, age) changed. */
export function touchObject(ctx: SimContext, mapId: string, object: WorldObject): void {
  ctx.state.world.rev++;
  ctx.events.emit('objectChanged', { mapId, object });
}

/** Recomputes a map's derived collision and occupancy from the live objects (also after loading a save). */
export function rebuildMap(ctx: SimContext, mapId: string): void {
  const map: GameMap = ctx.maps.get(mapId);
  map.blocked.set(map.baseBlocked);
  map.occupant.fill(0);
  const walkable: number[] = [];
  for (const o of objectsOf(ctx, mapId)) {
    const def = ctx.content.objects.get(o.type);
    if (!def) continue;
    for (const i of footprintTiles(map.width, map.height, map.tileSize, o, def)) {
      map.occupant[i] = o.id;
      if (def.solid) map.blocked[i] = 1;
      if (def.walkable) walkable.push(i);
    }
  }
  // a bridge makes the water under it walkable
  for (const i of walkable) map.blocked[i] = 0;
}

// ------------------------------------------------------------------ internals

function slot(ctx: SimContext, mapId: string): { objects: WorldObject[] } {
  const maps = ctx.state.world.maps;
  return (maps[mapId] ??= { objects: [] });
}

function changed(ctx: SimContext, mapId: string): void {
  ctx.state.world.rev++;
  rebuildMap(ctx, mapId);
}

/** Live objects of every map. Starts from the objects authored in the map files. */
export function createWorldSystem(): System {
  return {
    id: 'world',
    init(ctx) {
      const world: WorldState = { maps: {}, nextObjectId: 1, rev: 0 };
      ctx.state.world = world;
      for (const mapId of ctx.maps.ids()) {
        const map = ctx.maps.get(mapId);
        world.maps[mapId] = { objects: map.objects.map((o) => ({ id: world.nextObjectId++, type: o.type, x: o.x, y: o.y, ref: o.id })) };
        rebuildMap(ctx, mapId);
      }
      ctx.events.on('stateLoaded', () => {
        for (const mapId of ctx.maps.ids()) rebuildMap(ctx, mapId);
        ctx.state.world.rev++;
      });
    },
  };
}
