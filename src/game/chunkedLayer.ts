import type Phaser from 'phaser';

/** A tileset of a map: its Tiled JSON (name, image, tile size) and first global tile ID. */
export interface MapTileset {
  firstgid: number;
  name: string;
  tilewidth?: number;
  tileheight?: number;
  margin?: number;
  spacing?: number;
  tiles?: { id: number; type?: string; class?: string }[];
}

/** Chunk key for chunk coordinates. */
export const chunkKey = (cx: number, cy: number): string => `${cx},${cy}`;

/**
 * One tile layer split into chunks of `size`×`size` tiles, each its own small Phaser layer.
 * - A *streamed* layer (ground) is built from a source of tile IDs for the chunks near the camera and
 *   dropped when far away, so a map of any size costs only what is on screen.
 * - A *sparse* layer (tilled soil, placed paths) creates a chunk the first time a tile is put in it.
 */
export class ChunkedTileLayer {
  private readonly chunks = new Map<string, Phaser.Tilemaps.TilemapLayer>();
  /** Animated tiles per chunk (water): each tile with its frames, cycled by animate(). */
  private readonly animated = new Map<string, { tile: Phaser.Tilemaps.Tile; frames: number[] }[]>();
  private frame = 0;
  private serial = 0;
  /** Frames for animated tile IDs: tile ID → [frame 0 (itself), frame 1, ...]. */
  animations: ReadonlyMap<number, number[]> = new Map();

  constructor(
    private readonly tilemap: Phaser.Tilemaps.Tilemap,
    private readonly tilesets: Phaser.Tilemaps.Tileset[],
    private readonly name: string,
    private readonly depth: number,
    private readonly mapWidth: number,
    private readonly mapHeight: number,
    private readonly size: number,
    /** Tile ID at (x, y) for streamed layers (0 = empty). */
    private readonly source?: (x: number, y: number) => number,
  ) {}

  get chunkCount(): number {
    return this.chunks.size;
  }

  private create(cx: number, cy: number): Phaser.Tilemaps.TilemapLayer | null {
    const ts = this.tilemap.tileWidth;
    const w = Math.min(this.size, this.mapWidth - cx * this.size);
    const h = Math.min(this.size, this.mapHeight - cy * this.size);
    if (w <= 0 || h <= 0) return null;
    const layer = this.tilemap.createBlankLayer(`${this.name}:${cx},${cy}:${this.serial++}`, this.tilesets, cx * this.size * ts, cy * this.size * ts, w, h);
    if (!layer) return null;
    layer.setDepth(this.depth);
    const src = this.source;
    const moving: { tile: Phaser.Tilemaps.Tile; frames: number[] }[] = [];
    if (src)
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const gid = src(cx * this.size + x, cy * this.size + y);
          if (gid <= 0) continue;
          const frames = this.animations.get(gid);
          const tile = layer.putTileAt(frames ? frames[this.frame % frames.length]! : gid, x, y, false);
          if (frames && tile) moving.push({ tile, frames });
        }
    this.chunks.set(chunkKey(cx, cy), layer);
    if (moving.length) this.animated.set(chunkKey(cx, cy), moving);
    return layer;
  }

  /** Shows animation frame `frame` on every animated tile of the built chunks. */
  animate(frame: number): void {
    this.frame = frame;
    for (const list of this.animated.values()) for (const a of list) a.tile.index = a.frames[frame % a.frames.length]!;
  }

  /** Streamed layers: builds the chunks in `wanted` that are missing and drops those not in `keep`. */
  stream(wanted: Iterable<[number, number]>, keep: Set<string>): void {
    for (const [cx, cy] of wanted) if (!this.chunks.has(chunkKey(cx, cy))) this.create(cx, cy);
    for (const [key, layer] of this.chunks) {
      if (keep.has(key)) continue;
      layer.destroy(true);
      this.chunks.delete(key);
      this.animated.delete(key);
    }
  }

  /** Rebuilds a chunk from the source (after the ground under it changed). */
  refresh(cx: number, cy: number): void {
    const key = chunkKey(cx, cy);
    const old = this.chunks.get(key);
    if (!old) return;
    old.destroy(true);
    this.chunks.delete(key);
    this.animated.delete(key);
    this.create(cx, cy);
  }

  putTileAt(gid: number, x: number, y: number): Phaser.Tilemaps.Tile | null {
    const cx = Math.floor(x / this.size);
    const cy = Math.floor(y / this.size);
    const layer = this.chunks.get(chunkKey(cx, cy)) ?? this.create(cx, cy);
    return layer ? layer.putTileAt(gid, x - cx * this.size, y - cy * this.size) : null;
  }

  removeTileAt(x: number, y: number): void {
    const cx = Math.floor(x / this.size);
    const cy = Math.floor(y / this.size);
    this.chunks.get(chunkKey(cx, cy))?.removeTileAt(x - cx * this.size, y - cy * this.size);
  }

  destroy(): void {
    for (const layer of this.chunks.values()) layer.destroy(true);
    this.chunks.clear();
    this.animated.clear();
  }
}
