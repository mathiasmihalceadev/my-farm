import type { ObjectDef } from '../../../content/schema';
import type { TilePos, Vec2 } from '../../core/types';
import { GID_MASK, TiledMapSchema, TiledTilesetSchema, type TiledMap, type TiledObject, type TiledTileset } from './tiled';

export const REQUIRED_LAYERS = ['ground', 'objects', 'collision', 'zones'] as const;

export interface MapObject {
  id: number;
  /** Content ID, e.g. object.tree-oak. */
  type: string;
  /** Anchor (bottom-centre of the sprite) in px. */
  x: number;
  y: number;
}

export interface Zone {
  id: number;
  /** Zone kind: door, spawn, shop, water, field, ... */
  type: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GameMap {
  id: string;
  width: number;
  height: number;
  tileSize: number;
  /** Ground gids (flip bits removed), row-major. */
  ground: Uint32Array;
  /** Tiles blocked by the map itself (ground properties and the collision layer). Never changes. */
  baseBlocked: Uint8Array;
  /**
   * Movement collision: baseBlocked plus the footprints of solid world objects.
   * Derived data, kept current by the world system whenever objects change.
   */
  blocked: Uint8Array;
  /** World object ID covering each tile (0 = none). Derived data, kept current by the world system. */
  occupant: Int32Array;
  /**
   * Tiles covered by a dynamic ground feature (tilled soil; later placed paths): not free
   * ground for placement, planting or regrowth. Derived data, kept by the system that owns
   * the feature; each system sets and clears only its own tiles.
   */
  cover: Uint8Array;
  /** Path tiles authored in the map (ground tiles with the `path` property). Never changes. */
  path: Uint8Array;
  /**
   * Paths placed by the player (1 = a placed path). Derived data, kept by the building
   * system from its state. `isPath` counts both, so speed bonus and "no weeds, no tilling"
   * apply to placed paths too.
   */
  floor: Uint8Array;
  water: Uint8Array;
  /** Shallow swamp water (v0.4): walkable only with swamp boots. */
  swamp: Uint8Array;
  /** Objects as authored in the map file. The live objects are in GameState (world system). */
  objects: MapObject[];
  zones: Zone[];
}

/** A map file plus the external tilesets it references (keyed by `source` as written in the map). */
export interface MapSource {
  id: string;
  map: unknown;
  tilesets?: Record<string, unknown>;
}

export class MapError extends Error {}

interface ResolvedTileset {
  firstgid: number;
  tileset: TiledTileset;
}

function typeOf(o: { type?: string | undefined; class?: string | undefined }): string {
  return o.type || o.class || '';
}

function boolProps(tileset: TiledTileset): Map<number, Set<string>> {
  const out = new Map<number, Set<string>>();
  for (const tile of tileset.tiles ?? []) {
    const names = new Set<string>();
    for (const p of tile.properties ?? []) if (p.value === true) names.add(p.name);
    out.set(tile.id, names);
  }
  return out;
}

/** Parses a Tiled JSON map into the simulation's map structure. Pure; throws MapError. */
export function parseTiledMap(source: MapSource, objectDefs: ReadonlyMap<string, ObjectDef>): GameMap {
  const parsed = TiledMapSchema.safeParse(source.map);
  if (!parsed.success) throw new MapError(`${source.id}: invalid Tiled map: ${parsed.error.issues[0]?.message ?? ''}`);
  const tiled: TiledMap = parsed.data;
  if (tiled.tilewidth !== tiled.tileheight) throw new MapError(`${source.id}: tiles must be square`);
  const { width, height } = tiled;
  const tileSize = tiled.tilewidth;
  const n = width * height;

  const tilesets: ResolvedTileset[] = tiled.tilesets
    .map((ref) => {
      if ('source' in ref && !('image' in ref)) {
        const ext = source.tilesets?.[ref.source];
        if (!ext) throw new MapError(`${source.id}: external tileset ${ref.source} was not provided`);
        const ts = TiledTilesetSchema.safeParse(ext);
        if (!ts.success) throw new MapError(`${source.id}: invalid tileset ${ref.source}`);
        return { firstgid: ref.firstgid, tileset: ts.data };
      }
      return { firstgid: ref.firstgid, tileset: TiledTilesetSchema.parse(ref) };
    })
    .sort((a, b) => b.firstgid - a.firstgid);
  const propsCache = new Map<TiledTileset, Map<number, Set<string>>>();
  const tileProps = (gid: number): Set<string> | undefined => {
    const ts = tilesets.find((t) => gid >= t.firstgid);
    if (!ts) return undefined;
    let props = propsCache.get(ts.tileset);
    if (!props) {
      props = boolProps(ts.tileset);
      propsCache.set(ts.tileset, props);
    }
    return props.get(gid - ts.firstgid);
  };

  const layer = (name: string) => tiled.layers.find((l) => l.name === name);
  for (const name of REQUIRED_LAYERS) if (!layer(name)) throw new MapError(`${source.id}: missing layer "${name}"`);
  const tileData = (name: string): number[] => {
    const l = layer(name);
    if (!l || !('data' in l)) throw new MapError(`${source.id}: layer "${name}" must be a tile layer`);
    if (l.data.length !== n) throw new MapError(`${source.id}: layer "${name}" has ${l.data.length} tiles, expected ${n}`);
    return l.data;
  };
  const objectData = (name: string): TiledObject[] => {
    const l = layer(name);
    if (!l || !('objects' in l)) throw new MapError(`${source.id}: layer "${name}" must be an object layer`);
    return l.objects;
  };

  const ground = new Uint32Array(n);
  const blocked = new Uint8Array(n);
  const path = new Uint8Array(n);
  const water = new Uint8Array(n);
  const swamp = new Uint8Array(n);
  tileData('ground').forEach((raw, i) => {
    const gid = raw & GID_MASK;
    ground[i] = gid;
    const props = gid ? tileProps(gid) : undefined;
    if (props?.has('path')) path[i] = 1;
    if (props?.has('water')) water[i] = 1;
    if (props?.has('swamp')) swamp[i] = 1;
    if (props?.has('collision')) blocked[i] = 1;
  });
  tileData('collision').forEach((gid, i) => {
    if (gid) blocked[i] = 1;
  });
  const baseBlocked = blocked.slice();
  const occupant = new Int32Array(n);

  const objects: MapObject[] = objectData('objects').map((o) => {
    const type = typeOf(o);
    const def = objectDefs.get(type);
    if (!def) throw new MapError(`${source.id}: object ${o.id} has unknown type "${type}"`);
    const obj = { id: o.id, type, x: o.x, y: o.y };
    if (def.solid) for (const i of footprintTiles(width, height, tileSize, obj, def)) blocked[i] = 1;
    return obj;
  });

  const zones: Zone[] = objectData('zones').map((o) => ({
    id: o.id,
    type: typeOf(o),
    name: o.name,
    x: o.x,
    y: o.y,
    width: o.width,
    height: o.height,
  }));

  const cover = new Uint8Array(n);
  const floor = new Uint8Array(n);
  return { id: source.id, width, height, tileSize, ground, baseBlocked, blocked, occupant, cover, path, floor, water, swamp, objects, zones };
}

/**
 * Tile indices of an object's footprint: every tile whose centre lies inside its
 * collision box. An empty box covers the tile containing the anchor.
 */
export function footprintTiles(width: number, height: number, ts: number, obj: Vec2, def: Pick<ObjectDef, 'collision'>): number[] {
  const out: number[] = [];
  const c = def.collision;
  if (c.w <= 0 || c.h <= 0) {
    const tx = Math.floor(obj.x / ts);
    const ty = Math.floor((obj.y - 0.001) / ts);
    if (tx >= 0 && ty >= 0 && tx < width && ty < height) out.push(ty * width + tx);
    return out;
  }
  const left = obj.x + c.x;
  const top = obj.y + c.y;
  const right = left + c.w;
  const bottom = top + c.h;
  const x0 = Math.max(0, Math.ceil(left / ts - 0.5));
  const y0 = Math.max(0, Math.ceil(top / ts - 0.5));
  for (let ty = y0; ty < height; ty++) {
    const cy = ty * ts + ts / 2;
    if (cy >= bottom) break;
    for (let tx = x0; tx < width; tx++) {
      const cx = tx * ts + ts / 2;
      if (cx >= right) break;
      out.push(ty * width + tx);
    }
  }
  return out;
}

/** Anchor (px) that puts the top-left tile of an object's footprint on `tile`. */
export function anchorForTile(tile: TilePos, ts: number, def: Pick<ObjectDef, 'collision'>): Vec2 {
  const c = def.collision;
  if (c.w <= 0 || c.h <= 0) return { x: tile.x * ts + ts / 2, y: (tile.y + 1) * ts };
  return { x: tile.x * ts - c.x, y: tile.y * ts - c.y };
}

export function isSwamp(map: GameMap, tx: number, ty: number): boolean {
  return inBounds(map, tx, ty) && map.swamp[ty * map.width + tx] === 1;
}

export function isWater(map: GameMap, tx: number, ty: number): boolean {
  return inBounds(map, tx, ty) && map.water[ty * map.width + tx] === 1;
}

/** World object ID on the tile, or 0. */
export function occupantAt(map: GameMap, tx: number, ty: number): number {
  return inBounds(map, tx, ty) ? (map.occupant[ty * map.width + tx] ?? 0) : 0;
}

export function inBounds(map: GameMap, tx: number, ty: number): boolean {
  return tx >= 0 && ty >= 0 && tx < map.width && ty < map.height;
}

/** Out-of-bounds tiles count as blocked. */
export function isBlocked(map: GameMap, tx: number, ty: number): boolean {
  return !inBounds(map, tx, ty) || map.blocked[ty * map.width + tx] === 1;
}

/** Authored or placed path. */
export function isPath(map: GameMap, tx: number, ty: number): boolean {
  if (!inBounds(map, tx, ty)) return false;
  const i = ty * map.width + tx;
  return map.path[i] === 1 || map.floor[i] === 1;
}

export function tileAt(map: GameMap, px: number, py: number): TilePos {
  return { x: Math.floor(px / map.tileSize), y: Math.floor(py / map.tileSize) };
}

/** Zones (rectangles) containing the centre of the tile; point zones never match. */
export function zonesAt(map: GameMap, tile: TilePos): Zone[] {
  const cx = tile.x * map.tileSize + map.tileSize / 2;
  const cy = tile.y * map.tileSize + map.tileSize / 2;
  return map.zones.filter((z) => z.width > 0 && z.height > 0 && cx >= z.x && cx < z.x + z.width && cy >= z.y && cy < z.y + z.height);
}

export function findZone(map: GameMap, type: string): Zone | undefined {
  return map.zones.find((z) => z.type === type);
}

/** All maps of the world, by ID. v0.1 has one, the registry supports any number. */
export class MapRegistry {
  private maps = new Map<string, GameMap>();

  constructor(sources: readonly MapSource[], objectDefs: ReadonlyMap<string, ObjectDef>) {
    for (const s of sources) this.add(parseTiledMap(s, objectDefs));
  }

  add(map: GameMap): void {
    if (this.maps.has(map.id)) throw new MapError(`duplicate map ${map.id}`);
    this.maps.set(map.id, map);
  }

  get(id: string): GameMap {
    const map = this.maps.get(id);
    if (!map) throw new MapError(`unknown map ${id}`);
    return map;
  }

  has(id: string): boolean {
    return this.maps.has(id);
  }

  ids(): string[] {
    return [...this.maps.keys()];
  }
}
