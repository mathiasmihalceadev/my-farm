import type { BiomeDef, Content, RegionDef } from '../../../content';
import { fbm, hash3, rand3, wave } from '../../core/noise';
import type { MapSource } from '../map/map';
import { OldForestLayout } from './oldForest';
import { VillageLayout } from './village';

export { VillageLayout, type VillageLot, type VillagePiece, type TileRect } from './village';
export { OldForestLayout, type OldForestLot } from './oldForest';

/**
 * World generator: builds a region's map (Tiled JSON in memory, read by the same map parser as drawn
 * maps) from the world seed and its biome in regions.json. Every tile and every chunk is a pure function of
 * (seed, region, coordinates), so chunks can be generated in any order, in a worker or in a test, and a
 * loaded game rebuilds exactly the map it was saved on before applying its diff.
 *
 * Bump GENERATOR_VERSION when the output for the same seed changes (saves record it).
 */
export const GENERATOR_VERSION = 9;
/**
 * The generator version the noise is seeded with. Generator 8 (the village) and 9 (the old Codru, v0.4 stage 6)
 * kept generator 7's seeding, so a world's forest, stream and places stay where they were; only the north changed.
 */
const NOISE_VERSION = 7;
export const CHUNK = 32;
/** Object IDs: chunk index × this + a counter within the chunk (stable per chunk). */
const IDS_PER_CHUNK = 4096;
/** Zone IDs live above every object ID. */
const ZONE_ID_BASE = 1 << 28;

/** The parts of a Tiled tileset JSON the generator reads: tile types. */
export interface TilesetJson {
  name: string;
  tiles?: { id: number; type?: string; class?: string }[];
  [key: string]: unknown;
}

type Base = 'grass' | 'water' | 'path' | 'shore' | 'swamp';

/** What a grass tile is like: decides which trees, plants and finds it gets. */
export type Zone = 'waterside' | 'rocky' | 'thicket' | 'deep' | 'forest' | 'clearing' | 'swamp' | 'village' | 'cemetery' | 'old';

interface TiledObject {
  id: number;
  name: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  point?: boolean;
  rotation: number;
  visible: boolean;
}

/** Same string, same number: mixes the region ID into the seed so two regions never look alike. */
function stringHash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Picks by weight with a number in [0, 1). */
function pick<T>(items: readonly (readonly [T, number])[], r: number): T {
  const total = items.reduce((n, [, w]) => n + w, 0);
  let x = r * total;
  for (const [item, w] of items) {
    if (x < w) return item;
    x -= w;
  }
  return items[items.length - 1]![0];
}

/** The geometry of one region: pure functions of tile coordinates. */
export class RegionShape {
  readonly width: number;
  readonly height: number;
  readonly seed: number;
  private readonly trailCache = new Map<number, number>();
  private readonly streamCache = new Map<number, { x: number; w: number }>();
  readonly lake: { cx: number; cy: number; r: number } | null;
  /** Where the trail meets the entry edge (tile x on a north/south edge, tile y on east/west). */
  readonly entryAt: number;
  /** The abandoned village where the trail ends (v0.4 stage 4), if the biome has one. */
  readonly village: VillageLayout | null;
  /** The old Codru in the north-west, ringed by mist (v0.4 stage 6), if the biome has one. */
  readonly oldForest: OldForestLayout | null;

  constructor(
    readonly region: RegionDef,
    readonly biome: BiomeDef,
    worldSeed: number,
  ) {
    this.width = region.chunks[0] * CHUNK;
    this.height = region.chunks[1] * CHUNK;
    this.seed = hash3(worldSeed, stringHash(region.id), NOISE_VERSION);
    const top = Math.floor(this.height * 0.2);
    this.village = biome.village ? new VillageLayout(biome.village, this.seed, top, Math.min(this.trailX(top), this.trailX(top + 1))) : null;
    const lake = biome.lake;
    if (lake) {
      const r = lake.radius[0] + Math.floor(rand3(this.seed, 7, 1) * (lake.radius[1] - lake.radius[0] + 1));
      let cy = Math.round(this.height * (0.2 + rand3(this.seed, 7, 3) * 0.2));
      const cx = Math.round(this.width * (0.22 + rand3(this.seed, 7, 2) * 0.16));
      // the lake keeps clear of the village: it moves south of its fence if they would meet
      const v = this.village;
      if (v && cx + r * 1.2 >= v.x0 - 4 && cx - r * 1.2 <= v.x1 + 4 && cy - r <= v.y1 + 4) cy = Math.max(cy, v.y1 + 6 + r);
      this.lake = { cx, cy, r };
    } else this.lake = null;
    this.entryAt = this.trailX(this.height - 1);
    this.oldForest = biome.oldForest ? new OldForestLayout(biome.oldForest, this.seed, this.village?.x0 ?? null, this.width) : null;
  }

  /** Trail column for row y: winds from the south edge towards the middle of the region. */
  trailX(y: number): number {
    let v = this.trailCache.get(y);
    if (v === undefined) {
      v = Math.round(this.width / 2 + wave(this.seed + 2, y / 28) * this.width * 0.16);
      this.trailCache.set(y, v);
    }
    return v;
  }

  /** The trail runs from the entry up to a fifth of the region, then fades into a clearing. */
  isTrail(x: number, y: number): boolean {
    if (y < Math.floor(this.height * 0.2) || y >= this.height) return false;
    const a = this.trailX(y);
    const b = this.trailX(Math.min(this.height - 1, y + 1));
    return x >= Math.min(a, b) && x <= Math.max(a, b) + 1;
  }

  /**
   * The stream's middle and width on row y. It runs the whole height of the region, always east of the
   * trail (so the trail never fords it), and bends slowly enough that one row always touches the next.
   */
  private stream(y: number): { x: number; w: number } | null {
    const s = this.biome.stream;
    if (!s) return null;
    let v = this.streamCache.get(y);
    if (!v) {
      let x = this.width * 0.64 + wave(this.seed + 1, y / 70) * this.width * s.wander;
      if (y >= Math.floor(this.height * 0.2) - 6) x = Math.max(x, this.trailX(Math.max(y, Math.floor(this.height * 0.2))) + 12);
      // east of the village, bending back towards its usual course south of it
      if (this.village) x = Math.max(x, this.village.x1 + 8 - Math.max(0, y - this.village.y1 - 4) * 0.6);
      x = Math.min(this.width - 10, Math.max(10, x));
      const w = s.width[0] + Math.floor(((wave(this.seed + 5, y / 17) + 1) / 2) * (s.width[1] - s.width[0] + 0.999));
      v = { x, w };
      this.streamCache.set(y, v);
    }
    return v;
  }

  isWater(x: number, y: number): boolean {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return false;
    return this.isStream(x, y) || this.isLake(x, y);
  }

  /** In the stream: each row spans from its own middle to the row above's, so the water never breaks. */
  isStream(x: number, y: number): boolean {
    const s = this.stream(y);
    if (!s) return false;
    const up = y > 0 ? this.stream(y - 1)! : s;
    const half = s.w / 2;
    const cx = x + 0.5;
    return cx > Math.min(s.x, up.x) - half && cx < Math.max(s.x, up.x) + half;
  }

  /** Inside the lake (calm water, where lily pads float). */
  isLake(x: number, y: number): boolean {
    const l = this.lake;
    if (!l) return false;
    const dx = x + 0.5 - l.cx;
    const dy = (y + 0.5 - l.cy) * 1.25;
    const wobble = 0.82 + fbm(this.seed + 9, x / 5, y / 5, 2) * 0.36;
    return Math.hypot(dx, dy) < l.r * wobble;
  }

  /** East of the stream on row y, a tile clear of its bank. */
  eastOfStream(x: number, y: number): boolean {
    const s = this.stream(y);
    if (!s) return false;
    const up = y > 0 ? this.stream(y - 1)! : s;
    return x + 0.5 > Math.max(s.x, up.x) + s.w / 2 + 1;
  }

  /** The swamp's strip across the east bank on column x: its top and bottom rows. */
  swampBand(x: number): { top: number; bottom: number } | null {
    const sw = this.biome.swamp;
    if (!sw) return null;
    const top = Math.round(this.height * sw.band[0] + wave(this.seed + 41, x / 19) * sw.wobble);
    const bottom = Math.round(this.height * sw.band[1] + wave(this.seed + 43, x / 23) * sw.wobble);
    return { top, bottom };
  }

  /** Swamp per tile, worked out once (0 unknown, 1 no, 2 yes): base(), mud and autotiles ask often. */
  private swampMemo: Uint8Array | null = null;

  /** Shallow swamp water (wading needs swamp boots): the unbroken strip, and patches north of it. */
  isSwamp(x: number, y: number): boolean {
    if (!this.biome.swamp || x < 1 || y < 1 || x >= this.width - 1 || y >= this.height - 1) return false;
    const memo = (this.swampMemo ??= new Uint8Array(this.width * this.height));
    const i = y * this.width + x;
    if (memo[i] === 0) memo[i] = this.swampAt(x, y) ? 2 : 1;
    return memo[i] === 2;
  }

  private swampAt(x: number, y: number): boolean {
    const sw = this.biome.swamp!;
    if (!this.eastOfStream(x, y)) return false;
    const band = this.swampBand(x)!;
    if (y >= band.top && y <= band.bottom) return true;
    if (y > band.top || y < this.height * sw.north) return false;
    // patches thin out towards the stream, so none ends in a straight line along its bank
    let near = 0;
    while (near < 8 && this.eastOfStream(x - near - 1, y)) near++;
    return fbm(this.seed + 47, x * sw.scale, y * sw.scale, 3) >= sw.threshold + (8 - near) * 0.04;
  }

  /** North of the swamp's strip, on the east bank: the swamp district (the bear's den, the drowned tower). */
  beyondSwamp(x: number, y: number): boolean {
    const band = this.swampBand(x);
    return !!band && y < band.top && this.eastOfStream(x, y);
  }

  /** Dry ground next to the swamp (8 neighbours). */
  isMud(x: number, y: number): boolean {
    if (!this.biome.swamp || this.isSwamp(x, y)) return false;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && this.isSwamp(x + dx, y + dy)) return true;
    return false;
  }

  /** What a tile is underneath everything: the trail wins over water (a ford), shore borders water. */
  base(x: number, y: number): Base {
    if (this.isTrail(x, y) || this.village?.isStreet(x, y)) return 'path';
    if (this.isWater(x, y)) return 'water';
    if (this.isSwamp(x, y)) return 'swamp';
    for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]] as const) if (this.isWater(x + dx, y + dy)) return 'shore';
    return 'grass';
  }

  private forestNoise(x: number, y: number): number {
    return fbm(this.seed + 3, x * this.biome.forest.scale, y * this.biome.forest.scale, 3);
  }

  isForest(x: number, y: number): boolean {
    return this.forestNoise(x, y) >= this.biome.forest.threshold;
  }

  /** Grass within two tiles of water. */
  isWaterside(x: number, y: number): boolean {
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (this.isWater(x + dx, y + dy)) return true;
    return false;
  }

  /**
   * The zone of a grass tile (null for water, trail and shore). Order of precedence: by the water,
   * rocky ground, thicket (only in or at the edge of forest), deep forest, forest, clearing.
   */
  zone(x: number, y: number): Zone | null {
    if (this.oldForest && (this.oldForest.inside(x, y) || this.oldForest.inMist(x, y))) return 'old';
    const v = this.village?.zoneAt(x, y);
    if (v) return v;
    const base = this.base(x, y);
    if (base === 'swamp') return 'swamp';
    if (base !== 'grass') return null;
    if (this.isWaterside(x, y)) return 'waterside';
    const b = this.biome;
    if (b.rocky && fbm(this.seed + 31, x * b.rocky.scale, y * b.rocky.scale, 3) >= b.rocky.threshold) return 'rocky';
    const f = this.forestNoise(x, y);
    if (b.thicket && f >= b.forest.threshold - 0.05 && fbm(this.seed + 37, x * b.thicket.scale, y * b.thicket.scale, 2) >= b.thicket.threshold) return 'thicket';
    if (b.deepForest !== undefined && f >= b.deepForest) return 'deep';
    return f >= b.forest.threshold ? 'forest' : 'clearing';
  }

  /** Near the way in: kept clear so the player arrives in an open spot. */
  nearEntry(x: number, y: number): boolean {
    return Math.abs(x - this.entryAt) <= 4 && y >= this.height - 7;
  }

  /** Inside the village or within its margin of the fence (the forest keeps off; places and spots too). */
  nearVillage(x: number, y: number, extra = 0): boolean {
    return !!this.village && this.village.near(x, y, this.village.def.margin + extra);
  }

  /** Inside the old Codru, in its mist or within `extra` tiles + 1 of it (the region's own things keep off). */
  nearOldForest(x: number, y: number, extra = 0): boolean {
    return !!this.oldForest && this.oldForest.within(x, y, 1 + extra);
  }

  /** Within `d` tiles of the trail (trees keep off it, bushes may lean in). */
  nearTrail(x: number, y: number, d: number): boolean {
    for (let dy = -d; dy <= d; dy++) for (let dx = -d; dx <= d; dx++) if (this.isTrail(x + dx, y + dy)) return true;
    return false;
  }

  /** The tree that grows in the cell containing (x, y), if any: one candidate per cell, so trees space themselves. */
  treeAt(x: number, y: number): string | null {
    const c = this.biome.trees.cell;
    const cx = Math.floor(x / c);
    const cy = Math.floor(y / c);
    const h = hash3(this.seed + 11, cx, cy);
    const tx = cx * c + (h % c);
    const ty = cy * c + ((h >>> 8) % c);
    if (tx !== x || ty !== y) return null;
    return this.treeCandidate(tx, ty, h);
  }

  private treeCandidate(x: number, y: number, h: number): string | null {
    if (x < 1 || y < 1 || x >= this.width - 1 || y >= this.height - 1) return null;
    const base = this.base(x, y);
    if ((base !== 'grass' && base !== 'swamp') || this.nearTrail(x, y, 1) || this.nearEntry(x, y)) return null;
    if (this.nearVillage(x, y) || this.nearOldForest(x, y)) return null;
    const edge = Math.min(x, y, this.width - 1 - x, this.height - 1 - y) <= 3;
    const zone = this.zone(x, y);
    const special = zone && zone !== 'forest' && zone !== 'clearing' && zone !== 'village' && zone !== 'cemetery' && zone !== 'old' ? this.biome.trees.zones[zone] : undefined;
    const keep = edge ? 0.95 : (special?.keep ?? (this.isForest(x, y) ? this.biome.trees.inForest : this.biome.trees.inClearing));
    if (((h >>> 16) & 0xffff) / 65536 >= keep) return null;
    return pick(special && !edge ? special.types : this.biome.trees.types, rand3(this.seed + 12, x, y));
  }
}

/** Ground tile type for a tile, with the 4-bit edge mask for water and trail (N=1, E=2, S=4, W=8 not the same). */
function groundType(shape: RegionShape, x: number, y: number): string {
  const b = shape.base(x, y);
  if (b === 'water' || b === 'path') {
    const same = (nx: number, ny: number) => nx < 0 || ny < 0 || nx >= shape.width || ny >= shape.height || shape.base(nx, ny) === b;
    const m = (same(x, y - 1) ? 0 : 1) | (same(x + 1, y) ? 0 : 2) | (same(x, y + 1) ? 0 : 4) | (same(x - 1, y) ? 0 : 8);
    return `${b === 'water' ? 'water' : 'path-dirt'}-${m}`;
  }
  if (b === 'swamp') {
    const same = (nx: number, ny: number) => nx < 0 || ny < 0 || nx >= shape.width || ny >= shape.height || shape.base(nx, ny) === 'swamp' || shape.base(nx, ny) === 'water';
    const m = (same(x, y - 1) ? 0 : 1) | (same(x + 1, y) ? 0 : 2) | (same(x, y + 1) ? 0 : 4) | (same(x - 1, y) ? 0 : 8);
    return `swamp-${m}`;
  }
  if (b === 'shore') return 'shore';
  if (shape.village?.isDark(x, y)) return 'grass-dark';
  const of = shape.oldForest;
  if (of && (of.inside(x, y) || of.inMist(x, y))) return of.isOpen(x, y) ? of.def.ground.path : pick(of.def.ground.moss, rand3(shape.seed + 23, x, y));
  if (shape.isMud(x, y)) return rand3(shape.seed + 22, x, y) < 0.5 ? 'mud' : 'mud-2';
  const g = shape.biome.ground;
  if (!shape.isForest(x, y) && rand3(shape.seed + 21, x, y) < g.flowersInClearings) return g.flowers;
  return pick(g.tiles, rand3(shape.seed + 20, x, y));
}

/**
 * Fills one chunk: ground and collision into the region arrays, objects appended (IDs stable per chunk).
 * Exported for tests and timing; generateRegion calls it for every chunk.
 */
const NEIGHBOURS: readonly (readonly [number, number])[] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

/** Lake water with water on all four sides. */
function calmAt(shape: RegionShape, x: number, y: number): boolean {
  return shape.isLake(x, y) && NEIGHBOURS.every(([dx, dy]) => shape.isWater(x + dx, y + dy));
}

export function generateChunk(
  content: Content,
  shape: RegionShape,
  gid: (type: string) => number,
  cx: number,
  cy: number,
  ground: number[],
  collision: number[],
  objects: TiledObject[],
): void {
  const W = shape.width;
  const H = shape.height;
  const x0 = cx * CHUNK;
  const y0 = cy * CHUNK;
  const block = gid('collision');
  const exitX = shape.entryAt;
  let nextId = 1 + (cy * shape.region.chunks[0] + cx) * IDS_PER_CHUNK;
  const taken = new Set<number>();
  const put = (type: string, tx: number, ty: number) => {
    const def = content.objects.get(type);
    if (!def) return;
    objects.push({ id: nextId++, name: '', type, x: tx * 16 - def.collision.x, y: ty * 16 - def.collision.y, width: 0, height: 0, point: true, rotation: 0, visible: true });
    const fw = Math.max(1, Math.round(def.collision.w / 16));
    const fh = Math.max(1, Math.round(def.collision.h / 16));
    for (let y = ty; y < ty + fh; y++) for (let x = tx; x < tx + fw; x++) taken.add(y * W + x);
  };

  for (let y = y0; y < Math.min(H, y0 + CHUNK); y++)
    for (let x = x0; x < Math.min(W, x0 + CHUNK); x++) {
      const i = y * W + x;
      const b = shape.base(x, y);
      ground[i] = gid(groundType(shape, x, y));
      const edge = x === 0 || y === 0 || x === W - 1 || y === H - 1;
      const isExit = y === H - 1 && (x === exitX || x === exitX + 1);
      collision[i] = (edge && !isExit) || b === 'water' ? block : 0;
    }

  // The village's own things first (they keep their spots), then trees (one per cell), then small things per tile.
  if (shape.village) {
    const size = (type: string): [number, number] => {
      const def = content.objects.get(type);
      return def ? [Math.max(1, Math.round(def.collision.w / 16)), Math.max(1, Math.round(def.collision.h / 16))] : [1, 1];
    };
    for (const p of shape.village.piecesInChunk(cx, cy, CHUNK, size)) put(p.type, p.x, p.y);
  }
  if (shape.oldForest) {
    const size = (type: string): [number, number] => {
      const def = content.objects.get(type);
      return def ? [Math.max(1, Math.round(def.collision.w / 16)), Math.max(1, Math.round(def.collision.h / 16))] : [1, 1];
    };
    for (const p of shape.oldForest.piecesInChunk(cx, cy, CHUNK, size)) put(p.type, p.x, p.y);
  }
  for (let y = y0; y < Math.min(H, y0 + CHUNK); y++)
    for (let x = x0; x < Math.min(W, x0 + CHUNK); x++) {
      const tree = shape.treeAt(x, y);
      if (tree) put(tree, x, y);
    }
  const scatter = shape.biome.scatter;
  for (let y = Math.max(1, y0); y < Math.min(H - 1, y0 + CHUNK); y++)
    for (let x = Math.max(1, x0); x < Math.min(W - 1, x0 + CHUNK); x++) {
      if (taken.has(y * W + x) || shape.nearEntry(x, y) || shape.nearVillage(x, y) || shape.nearOldForest(x, y)) continue;
      const b = shape.base(x, y);
      if (b === 'path') continue;
      const forest = shape.isForest(x, y);
      const zone = b === 'grass' ? shape.zone(x, y) : null;
      // lily pads keep a tile of open water from the bank; reeds and rocks stand in the water along it
      const calm = b === 'water' && calmAt(shape, x, y);
      const bank = b === 'water' && !calm && NEIGHBOURS.some(([dx, dy]) => !shape.isWater(x + dx, y + dy));
      for (let k = 0; k < scatter.length; k++) {
        const s = scatter[k]!;
        const ok =
          s.where === 'swamp'
            ? b === 'swamp'
            : s.where === 'mud'
              ? b === 'grass' && shape.isMud(x, y)
              : s.where === 'deep' || s.where === 'waterside' || s.where === 'rocky' || s.where === 'thicket'
            ? zone === s.where
            : s.where === 'lake'
              ? calm
              : s.where === 'bank'
                ? bank
                : s.where === 'any' ? b === 'grass' : s.where === 'shore' ? b === 'shore' : b === 'grass' && (s.where === 'forest') === forest;
        if (!ok || rand3(shape.seed + 100 + k, x, y) >= s.density) continue;
        const def = content.objects.get(s.object);
        const fw = def ? Math.max(1, Math.round(def.collision.w / 16)) : 1;
        const fh = def ? Math.max(1, Math.round(def.collision.h / 16)) : 1;
        if (fw > 1 || fh > 1) {
          // a big object stays inside its chunk, on free grass (or calm water, for the lake), off the trail
          if (x + fw > Math.min(W - 1, x0 + CHUNK) || y + fh > Math.min(H - 1, y0 + CHUNK)) break;
          let free = true;
          for (let yy = y; yy < y + fh && free; yy++)
            for (let xx = x; xx < x + fw && free; xx++)
              free = !taken.has(yy * W + xx) && (s.where === 'lake' ? calmAt(shape, xx, yy) : shape.base(xx, yy) === 'grass' && !shape.treeAt(xx, yy) && !shape.nearTrail(xx, yy, 0));
          if (!free) break;
        } else if (shape.nearTrail(x, y, 0)) break;
        put(s.object, x, y);
        break;
      }
    }
}

/** Builds a region's map from the world seed. `tilesetSource` is how the map refers to the ground tileset. */
export function generateRegion(content: Content, regionId: string, worldSeed: number, tileset: TilesetJson, tilesetSource = '../tilesets/ground.json'): MapSource {
  const region = content.regions.get(regionId);
  if (!region) throw new Error(`unknown region ${regionId}`);
  const biome = content.biomes.get(region.biome)!;
  if (region.entry.side !== 'south') throw new Error(`${regionId}: only south entries are generated so far`);
  const shape = new RegionShape(region, biome, worldSeed);
  const gids = new Map<string, number>();
  for (const t of tileset.tiles ?? []) {
    const name = t.type || t.class;
    if (name && !gids.has(name)) gids.set(name, t.id + 1);
  }
  const gid = (type: string) => {
    const g = gids.get(type);
    if (!g) throw new Error(`tileset has no tile "${type}"`);
    return g;
  };
  const W = shape.width;
  const H = shape.height;
  const ground = new Array<number>(W * H).fill(0);
  const collision = new Array<number>(W * H).fill(0);
  const objects: TiledObject[] = [];
  for (let cy = 0; cy < region.chunks[1]; cy++) for (let cx = 0; cx < region.chunks[0]; cx++) generateChunk(content, shape, gid, cx, cy, ground, collision, objects);
  objects.sort((a, b) => a.y - b.y || a.x - b.x);

  const zone = (id: number, type: string, name: string, x: number, y: number, w: number, h: number) => ({ id: ZONE_ID_BASE + id, name, type, x: x * 16, y: y * 16, width: w * 16, height: h * 16, rotation: 0, visible: true });
  const zones = [zone(1, 'exit', region.entry.exitZone, shape.entryAt, H - 1, 2, 1), zone(2, 'entry', region.entry.entryZone, shape.entryAt, H - 4, 1, 1)];
  if (shape.lake) {
    const { cx, cy, r } = shape.lake;
    zones.push(zone(3, 'water', 'lake', cx - r - 1, cy - r - 1, 2 * r + 2, 2 * r + 2));
  }
  const layer = (id: number, name: string, data: number[], visible = true) => ({ id, name, type: 'tilelayer', x: 0, y: 0, width: W, height: H, opacity: 1, visible, data });
  const map = {
    type: 'map',
    version: '1.10',
    orientation: 'orthogonal',
    renderorder: 'right-down',
    infinite: false,
    width: W,
    height: H,
    tilewidth: 16,
    tileheight: 16,
    nextlayerid: 5,
    nextobjectid: ZONE_ID_BASE + 100,
    properties: [
      { name: 'generator', type: 'int', value: GENERATOR_VERSION },
      { name: 'seed', type: 'int', value: worldSeed },
    ],
    tilesets: [{ firstgid: 1, source: tilesetSource }],
    layers: [
      layer(1, 'ground', ground),
      { id: 2, name: 'objects', type: 'objectgroup', draworder: 'topdown', x: 0, y: 0, opacity: 1, visible: true, objects },
      layer(3, 'collision', collision, false),
      { id: 4, name: 'zones', type: 'objectgroup', draworder: 'topdown', x: 0, y: 0, opacity: 1, visible: true, objects: zones },
    ],
  };
  return { id: regionId, map, tilesets: { [tilesetSource]: tileset } };
}

const shapes = new WeakMap<Content, Map<string, RegionShape>>();

/** The shape of a generated region for a world seed (made once per content, region and seed); null for drawn maps. */
export function regionShape(content: Content, mapId: string, worldSeed: number): RegionShape | null {
  const region = content.regions.get(mapId);
  const biome = region && content.biomes.get(region.biome);
  if (!region || !biome) return null;
  let m = shapes.get(content);
  if (!m) shapes.set(content, (m = new Map()));
  const key = `${mapId}:${worldSeed}`;
  let s = m.get(key);
  if (!s) m.set(key, (s = new RegionShape(region, biome, worldSeed)));
  return s;
}

/** The part of a map a tile lies in that has its own mood (music, ambience): the village, the old Codru, else null. */
export function areaAt(content: Content, mapId: string, worldSeed: number, tile: { x: number; y: number }): 'village' | 'oldForest' | null {
  const shape = regionShape(content, mapId, worldSeed);
  if (shape?.village?.inside(tile.x, tile.y)) return 'village';
  return shape?.oldForest?.inside(tile.x, tile.y) ? 'oldForest' : null;
}

/** Every region of the content, generated for a world seed (in content order). */
export function generateRegions(content: Content, worldSeed: number, tileset: TilesetJson, tilesetSource?: string): MapSource[] {
  return [...content.regions.keys()].map((id) => generateRegion(content, id, worldSeed, tileset, tilesetSource));
}
