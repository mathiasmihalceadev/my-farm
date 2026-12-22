import type { BiomeDef, OLD_FOREST_LOTS } from '../../../content';
import { fbm, hash3, rand3 } from '../../core/noise';
import type { TileRect, VillagePiece } from './village';

type OldForestDef = NonNullable<BiomeDef['oldForest']>;
export type OldForestLot = (typeof OLD_FOREST_LOTS)[number];

/** Ground of the old Codru (0: moss): the leafy path and the glades. */
const PATH = 1;
const GLADE = 2;
/** Tiles kept between the forest's own things and the inner edge of the mist. */
const EDGE = 1;

/**
 * The old Codru (v0.4 stage 6): an oval of ancient forest in the north-west of the region, west of the village,
 * ringed by a band of mist `band` tiles thick. Like the village it is a pure function of the seed (and of where
 * the village stands). A leafy path climbs from the carved idol just outside the mist (south) through it to a
 * fork; from there to the iele's clearing (east), Muma Pădurii's hut with its cauldron (west) and the glade
 * before the ring of standing stones (north), her arena. Giant trees, old trees, roots, fallen trunks, ferns
 * and glowing mushrooms fill the rest, never on the path or the glades.
 *
 * Coordinates are tiles of the region. The geometry needs no content; the pieces need the objects' sizes.
 */
export class OldForestLayout {
  /** Middle of the oval and its half-widths (inside the mist). */
  readonly cx: number;
  readonly cy: number;
  readonly rx: number;
  readonly ry: number;
  readonly band: number;
  readonly lots = new Map<OldForestLot, TileRect>();
  /** The glade before the stones (her arena): middle and radius in tiles. */
  readonly arena: { x: number; y: number; r: number };
  /** The iele's clearing: middle and radius. */
  readonly clearing: { x: number; y: number; r: number };
  private readonly x0: number;
  private readonly y0: number;
  private readonly w: number;
  private readonly h: number;
  private readonly ground: Uint8Array;
  private readonly wobble = new Map<number, number>();
  private piecesCache: VillagePiece[] | null = null;
  private byChunk: Map<number, VillagePiece[]> | null = null;

  constructor(
    readonly def: OldForestDef,
    private readonly seed: number,
    /** The village's west fence column (the forest keeps `gap` tiles west of it), or null. */
    villageWest: number | null,
    regionWidth: number,
  ) {
    const [rx, ry] = def.radius;
    this.rx = rx;
    this.ry = ry;
    this.band = def.band;
    const outer = (r: number) => Math.ceil(r * 1.06) + def.band;
    const west = 3 + outer(rx);
    this.cx = Math.max(west, villageWest !== null ? villageWest - def.gap - outer(rx) : Math.round(regionWidth * 0.2));
    this.cy = 3 + outer(ry);
    this.x0 = this.cx - outer(rx) - 1;
    this.y0 = this.cy - outer(ry) - 1;
    this.w = 2 * outer(rx) + 3;
    this.h = 2 * outer(ry) + 3;
    this.ground = new Uint8Array(this.w * this.h);
    const { cx, cy } = this;

    // the standing stones near the north edge, their glade (the arena) below them
    const stones = { x: cx - 2, y: cy - ry + 6, w: 4, h: 2 };
    this.lots.set('stones', stones);
    this.arena = { x: cx, y: stones.y + 2 + Math.floor(def.arena / 2), r: def.arena };
    // the hut in the south-west, the iele's ring in the south-east
    const hut = { x: cx - 18, y: cy + 5, w: 5, h: 2 };
    this.lots.set('hut', hut);
    const iele = { x: cx + 13, y: cy + 4, w: 3, h: 2 };
    this.lots.set('iele', iele);
    this.clearing = { x: iele.x + 1, y: iele.y + 1, r: def.clearing };
    // the idol just south of the mist, beside the path's way in
    let iy = cy;
    while (iy < cy + 3 * ry && (this.inside(cx + 4, iy) || this.inMist(cx + 4, iy) || this.inMist(cx + 2, iy) || this.inMist(cx + 3, iy))) iy++;
    const idol = { x: cx + 4, y: iy + 1, w: 1, h: 1 };
    this.lots.set('idol', idol);

    // glades: the arena, the clearing, the yard before the hut
    this.disc(this.arena.x, this.arena.y, this.arena.r, GLADE);
    this.disc(this.clearing.x, this.clearing.y, this.clearing.r, GLADE);
    this.disc(hut.x + 2, hut.y + 3, 4, GLADE);
    // the path: up from the idol through the mist to a fork, then to each of the three
    const fork = { x: cx + 2, y: cy + 9 };
    this.line(cx + 2, iy + 2, fork.x, fork.y, false);
    this.line(fork.x, fork.y, this.clearing.x, this.clearing.y + 2);
    this.line(fork.x, fork.y, hut.x + 2, hut.y + 3);
    this.line(fork.x, fork.y, this.arena.x, this.arena.y + this.arena.r - 2);
  }

  /** How far the forest reaches from its middle towards (x, y): the oval, wobbling a little. */
  private edgeAt(dx: number, dy: number): number {
    const a = Math.atan2(dy, dx);
    const k = Math.round(((a + Math.PI) / (Math.PI * 2)) * 720) % 720;
    let w = this.wobble.get(k);
    if (w === undefined) {
      const b = (k / 720) * Math.PI * 2;
      w = 0.94 + fbm(this.seed + 71, 3 + Math.cos(b) * 1.6, 3 + Math.sin(b) * 1.6, 2) * 0.12;
      this.wobble.set(k, w);
    }
    const c = Math.cos(a);
    const s = Math.sin(a);
    return ((this.rx * this.ry) / Math.sqrt((this.ry * c) ** 2 + (this.rx * s) ** 2)) * w;
  }

  /** Tiles from the forest's edge: negative inside, 0..band in the mist. */
  private depth(x: number, y: number): number {
    const dx = x + 0.5 - this.cx;
    const dy = y + 0.5 - this.cy;
    return Math.hypot(dx, dy) - this.edgeAt(dx, dy);
  }

  /** Inside the old forest (within the mist). */
  inside(x: number, y: number): boolean {
    if (!this.near(x, y, 0)) return false;
    return this.depth(x, y) < 0;
  }

  /** In the band of mist round it. */
  inMist(x: number, y: number): boolean {
    if (!this.near(x, y, 0)) return false;
    const d = this.depth(x, y);
    return d >= 0 && d < this.band;
  }

  /** Within `m` tiles of its box (a cheap first test; the forest's own things keep off it). */
  near(x: number, y: number, m: number): boolean {
    return x >= this.x0 - m && x < this.x0 + this.w + m && y >= this.y0 - m && y < this.y0 + this.h + m;
  }

  /** Inside, in the mist, or within `m` tiles outside it; and the idol's spot and the path's way in below the mist. */
  within(x: number, y: number, m: number): boolean {
    if (!this.near(x, y, m + 4)) return false;
    const idol = this.lots.get('idol');
    if (idol && Math.abs(x - idol.x) <= 3 + m && y >= idol.y - 4 && y <= idol.y + 2 + m) return true;
    return this.depth(x, y) < this.band + m;
  }

  /** The way out of the forest from (x, y): a unit vector away from its middle. */
  outward(x: number, y: number): { x: number; y: number } {
    const dx = x + 0.5 - this.cx;
    const dy = y + 0.5 - this.cy;
    const l = Math.hypot(dx, dy) || 1;
    return { x: dx / l, y: dy / l };
  }

  isPath(x: number, y: number): boolean {
    return this.groundAt(x, y) === PATH;
  }

  /** The path or a glade: leaf litter, kept free of trees. */
  isOpen(x: number, y: number): boolean {
    return this.groundAt(x, y) !== 0;
  }

  private groundAt(x: number, y: number): number {
    const lx = x - this.x0;
    const ly = y - this.y0;
    if (lx < 0 || ly < 0 || lx >= this.w || ly >= this.h) return 0;
    return this.ground[ly * this.w + lx]!;
  }

  private set(x: number, y: number, v: number): void {
    const lx = x - this.x0;
    const ly = y - this.y0;
    if (lx < 0 || ly < 0 || lx >= this.w || ly >= this.h) return;
    if (v === PATH || this.ground[ly * this.w + lx] === 0) this.ground[ly * this.w + lx] = v;
  }

  private disc(x: number, y: number, r: number, v: number): void {
    for (let yy = y - r; yy <= y + r; yy++)
      for (let xx = x - r; xx <= x + r; xx++) if ((xx - x) ** 2 + ((yy - y) * 1.15) ** 2 <= r * r) this.set(xx, yy, v);
  }

  /** A path two tiles wide from one tile to another, wavering a little. */
  private line(ax: number, ay: number, bx: number, by: number, waver = true): void {
    const n = Math.max(Math.abs(bx - ax), Math.abs(by - ay), 1);
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const bend = waver ? Math.sin(t * Math.PI) * (rand3(this.seed + 77, ax + bx, ay + by) - 0.5) * 6 : 0;
      const x = Math.round(ax + (bx - ax) * t + (Math.abs(by - ay) > Math.abs(bx - ax) ? bend : 0));
      const y = Math.round(ay + (by - ay) * t + (Math.abs(by - ay) > Math.abs(bx - ax) ? 0 : bend));
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) this.set(x + dx, y + dy, PATH);
    }
  }

  /** The pieces whose footprint starts in a chunk (`size` gives an object's footprint in tiles). */
  piecesInChunk(cx: number, cy: number, chunk: number, size: (type: string) => [number, number]): VillagePiece[] {
    if (!this.byChunk) {
      this.byChunk = new Map();
      for (const p of this.pieces(size)) {
        const k = Math.floor(p.y / chunk) * 4096 + Math.floor(p.x / chunk);
        const list = this.byChunk.get(k);
        if (list) list.push(p);
        else this.byChunk.set(k, [p]);
      }
    }
    return this.byChunk.get(cy * 4096 + cx) ?? [];
  }

  /** Everything the generator puts in the old forest and its mist, worked out once. */
  pieces(size: (type: string) => [number, number]): VillagePiece[] {
    if (this.piecesCache) return this.piecesCache;
    const o = this.def.objects;
    const used = new Uint8Array(this.w * this.h);
    const out: VillagePiece[] = [];
    const idx = (x: number, y: number) => (y - this.y0) * this.w + (x - this.x0);
    /** Room for a piece: inside, a tile off the mist, off the path and glades and anything else. */
    const free = (x: number, y: number, w: number, h: number) => {
      for (let yy = y; yy < y + h; yy++)
        for (let xx = x; xx < x + w; xx++) {
          if (!this.near(xx, yy, 0) || used[idx(xx, yy)] || this.isOpen(xx, yy) || this.depth(xx, yy) > -EDGE - 0.5) return false;
        }
      return true;
    };
    const reserve = (r: TileRect) => {
      for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) if (this.near(x, y, 0)) used[idx(x, y)] = 1;
    };
    const put = (type: string, x: number, y: number): boolean => {
      const [fw, fh] = size(type);
      if (!free(x, y, fw, fh)) return false;
      out.push({ type, x, y });
      // a tile of room round each tree, so the forest never closes into a wall
      reserve({ x: x - 1, y: y - 1, w: fw + 2, h: fh + 2 });
      return true;
    };
    const pick = (list: readonly (readonly [string, number])[], r: number) => {
      const total = list.reduce((n, [, w]) => n + w, 0);
      let v = r * total;
      for (const [t, w] of list) if ((v -= w) < 0) return t;
      return list[list.length - 1]![0];
    };
    const r = (k: number, x: number, y: number) => rand3(this.seed + 1300 + k, x, y);

    // the lots, the pictures above them and a yard: kept clear
    for (const lot of this.lots.values()) reserve({ x: lot.x - 1, y: lot.y - 5, w: lot.w + 2, h: lot.h + 7 });
    // the cauldron on its fire beside the hut
    const hut = this.lots.get('hut')!;
    const cauldron = { x: hut.x + hut.w + 1, y: hut.y + hut.h };
    out.push({ type: o.cauldron, x: cauldron.x, y: cauldron.y });
    reserve({ x: cauldron.x - 1, y: cauldron.y - 2, w: 3, h: 4 });

    // the mist: a bank every other tile of the band
    for (let y = this.y0; y < this.y0 + this.h; y++)
      for (let x = this.x0; x < this.x0 + this.w; x++) if ((x + y) % 2 === 0 && y % 2 === 0 && this.inMist(x, y)) out.push({ type: o.mist, x, y });

    // giant trees, one candidate per cell of twice the usual size; then the old trees between them
    const big = o.cell * 2;
    for (let gy = this.y0; gy < this.y0 + this.h; gy += big)
      for (let gx = this.x0; gx < this.x0 + this.w; gx += big) {
        const h = hash3(this.seed + 1310, gx, gy);
        if (((h >>> 16) & 0xffff) / 65536 >= 0.7) continue;
        put(pick(o.giants, r(1, gx, gy)), gx + (h % big), gy + ((h >>> 8) % big));
      }
    for (let gy = this.y0; gy < this.y0 + this.h; gy += o.cell)
      for (let gx = this.x0; gx < this.x0 + this.w; gx += o.cell) {
        const h = hash3(this.seed + 1320, gx, gy);
        if (((h >>> 16) & 0xffff) / 65536 >= o.keep) continue;
        put(pick(o.trees, r(2, gx, gy)), gx + (h % o.cell), gy + ((h >>> 8) % o.cell));
      }
    // the forest floor
    for (let y = this.y0; y < this.y0 + this.h; y++)
      for (let x = this.x0; x < this.x0 + this.w; x++)
        for (let k = 0; k < o.scatter.length; k++) {
          const s = o.scatter[k]!;
          if (r(10 + k, x, y) >= s.density) continue;
          const [fw, fh] = size(s.object);
          if (!free(x, y, fw, fh)) break;
          out.push({ type: s.object, x, y });
          // small things leave the tile round them free; a trunk keeps a gap at each end
          reserve({ x: x - (fw > 1 ? 1 : 0), y, w: fw + (fw > 1 ? 2 : 0), h: fh });
          break;
        }

    this.piecesCache = out;
    return out;
  }
}
