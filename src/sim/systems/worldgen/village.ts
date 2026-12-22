import type { BiomeDef, VILLAGE_LOTS } from '../../../content';
import { rand3, wave } from '../../core/noise';

type VillageDef = NonNullable<BiomeDef['village']>;
export type VillageLot = (typeof VILLAGE_LOTS)[number];
export type VillageZone = 'village' | 'cemetery';

/** A rectangle of tiles: left column, top row, width and height. */
export interface TileRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** An object the generator puts in the village: its type and the top-left tile of its footprint. */
export interface VillagePiece {
  type: string;
  x: number;
  y: number;
}

/** Ground under the village (0: plain grass): the street (path tiles), the darker grass of the cemetery. */
const STREET = 1;
const DARK = 2;

/** Rows from the gate to the house rows, between the house rows, and of the church above the square. */
const FIRST_ROW = 4;
const ROW_PITCH = 9;
const HOUSE_ROWS = 4;
const STREET_WIDTH = 4;
/** The church's bottom row is this far below the north fence; the square in front of it is this deep. */
const CHURCH_ROW = 11;
const SQUARE_DEPTH = 8;

const inRect = (r: TileRect, x: number, y: number) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;

/**
 * The abandoned village (v0.4 stage 4): a pure function of the seed and where the trail ends, like the rest
 * of the region. A ring of wattle fence `size` tiles big stands just north of the trail's last row, with the
 * gate right where the trail arrives. A street four tiles wide climbs from the gate, bending a little, to a
 * square before the church; the houses stand on both sides of it in four rows, each with its yard and a path
 * to its door; the mayor's house looks onto the square; the cemetery lies east of the church behind its own
 * fence. The houses, the church and the gate are places (`lots`), set up by the places system; the rest
 * (fences, lamps, the well, graves, weeds) are `pieces` the generator puts itself.
 *
 * Coordinates are tiles of the region. The geometry needs no content; the pieces need the objects' sizes.
 */
export class VillageLayout {
  /** The fence ring: its outermost columns and rows (inclusive). */
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  /** The gate's tiles in the south fence (its lot). */
  readonly gate: TileRect;
  /** The cemetery inside its fence (the fence itself not included). */
  readonly cemetery: TileRect;
  readonly lots = new Map<VillageLot, TileRect>();
  /** The church's bottom row and the column left of its middle line. */
  readonly church: { x: number; y: number };
  private readonly ground: Uint8Array;
  private readonly streetLeft = new Map<number, number>();
  private piecesCache: VillagePiece[] | null = null;
  private byChunk: Map<number, VillagePiece[]> | null = null;

  constructor(
    readonly def: VillageDef,
    private readonly seed: number,
    /** The trail's last row and its left column there. */
    trailTop: number,
    trailLeft: number,
  ) {
    const [w, h] = def.size;
    const gx = trailLeft - 1;
    this.y1 = trailTop - 1;
    this.y0 = this.y1 - h + 1;
    this.x0 = gx + 2 - Math.floor(w / 2);
    this.x1 = this.x0 + w - 1;
    this.gate = { x: gx, y: this.y1, w: STREET_WIDTH, h: 1 };
    this.lots.set('gate', this.gate);
    this.ground = new Uint8Array(w * h);
    const mid = gx + 2; // the street's and the church's middle line runs between mid - 1 and mid
    const yc = this.y0 + CHURCH_ROW;
    this.church = { x: mid - 1, y: yc };
    this.lots.set('church', { x: mid - 3, y: yc - 2, w: 6, h: 3 });

    // the street: from the gate up to the square, bending away from the straight line in its middle part
    const streetTop = yc + SQUARE_DEPTH + 1;
    const len = this.y1 - streetTop;
    for (let y = streetTop; y <= this.y1; y++) {
      const t = this.y1 - y;
      const ramp = Math.max(0, Math.min(1, t / 6, (len - t) / 6));
      const left = gx + Math.max(-def.bend, Math.min(def.bend, Math.round(def.bend * 1.8 * wave(seed + 61, t / 12) * ramp)));
      this.streetLeft.set(y, left);
      for (let x = left; x < left + STREET_WIDTH; x++) this.setGround(x, y, STREET);
    }
    // the square before the church: rounded at its corners
    for (let r = 0; r < SQUARE_DEPTH; r++) {
      const y = yc + 1 + r;
      const half = r === 0 || r === SQUARE_DEPTH - 1 ? 5 : 6;
      for (let x = mid - half; x < mid + half; x++) this.setGround(x, y, STREET);
    }

    // houses in rows on both sides of the street (left lot, right lot), the well in place of one of them
    let house = 1;
    for (let k = 0; k < HOUSE_ROWS; k++) {
      const yr = this.y1 - FIRST_ROW - ROW_PITCH * k;
      const s = this.streetAt(yr);
      for (const side of [-1, 1] as const) {
        const lot = side < 0 ? { x: s - 6, y: yr - 1, w: 4, h: 2 } : { x: s + STREET_WIDTH + 2, y: yr - 1, w: 4, h: 2 };
        if (k === 1 && side > 0) {
          this.wellLot = lot;
          continue;
        }
        this.lots.set(`house-${house++}` as VillageLot, lot);
        // a path from its door: down through the yard, then along to the street
        const door = lot.x + 1;
        this.setGround(door, yr + 1, STREET);
        const [a, b] = side < 0 ? [door, s - 1] : [s + STREET_WIDTH, door];
        for (let x = a; x <= b; x++) this.setGround(x, yr + 2, STREET);
      }
    }
    // the mayor's house, west of the square, with its path to it
    const mayor = { x: mid - 15, y: yc, w: 6, h: 2 };
    this.lots.set('mayor', mayor);
    for (let x = mayor.x + 2; x < mid - 5; x++) this.setGround(x, yc + 2, STREET);
    this.setGround(mayor.x + 2, yc + 2, STREET);

    // the cemetery east of the church, between the north fence and the square
    this.cemetery = { x: mid + 6, y: this.y0 + 1, w: 11, h: yc - 2 - this.y0 };
    for (let y = this.cemetery.y; y < this.cemetery.y + this.cemetery.h; y++)
      for (let x = this.cemetery.x; x < this.cemetery.x + this.cemetery.w; x++) this.setGround(x, y, DARK);
  }

  private wellLot: TileRect = { x: 0, y: 0, w: 0, h: 0 };

  /** Left column of the street on row y (the gate's column outside its rows). */
  streetAt(y: number): number {
    return this.streetLeft.get(y) ?? this.gate.x;
  }

  private setGround(x: number, y: number, v: number): void {
    if (!this.inside(x, y)) return;
    this.ground[(y - this.y0) * this.def.size[0] + (x - this.x0)] = v;
  }

  /** Inside the fence ring, the fence included. */
  inside(x: number, y: number): boolean {
    return x >= this.x0 && x <= this.x1 && y >= this.y0 && y <= this.y1;
  }

  /** Within `m` tiles of the fence ring or inside it. */
  near(x: number, y: number, m: number): boolean {
    return x >= this.x0 - m && x <= this.x1 + m && y >= this.y0 - m && y <= this.y1 + m;
  }

  /** The street, the square and the paths to the doors. */
  isStreet(x: number, y: number): boolean {
    return this.inside(x, y) && this.ground[(y - this.y0) * this.def.size[0] + (x - this.x0)] === STREET;
  }

  /** Darker grass (the cemetery). */
  isDark(x: number, y: number): boolean {
    return this.inside(x, y) && this.ground[(y - this.y0) * this.def.size[0] + (x - this.x0)] === DARK;
  }

  /** What a tile of the village counts as for enemies: the cemetery inside its fence, else the village. */
  zoneAt(x: number, y: number): VillageZone | null {
    if (!this.inside(x, y)) return null;
    return inRect(this.cemetery, x, y) ? 'cemetery' : 'village';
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

  /** Everything the generator puts in the village, worked out once. */
  pieces(size: (type: string) => [number, number]): VillagePiece[] {
    if (this.piecesCache) return this.piecesCache;
    const o = this.def.objects;
    const [W, H] = this.def.size;
    const used = new Uint8Array(W * H);
    const out: VillagePiece[] = [];
    const idx = (x: number, y: number) => (y - this.y0) * W + (x - this.x0);
    const free = (x: number, y: number, w = 1, h = 1) => {
      for (let yy = y; yy < y + h; yy++)
        for (let xx = x; xx < x + w; xx++) if (xx <= this.x0 || yy <= this.y0 || xx >= this.x1 || yy >= this.y1 || used[idx(xx, yy)] || this.isStreet(xx, yy)) return false;
      return true;
    };
    const reserve = (r: TileRect) => {
      for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) if (this.inside(x, y)) used[idx(x, y)] = 1;
    };
    /** Puts a piece if its whole footprint is free (the fence ring may stand on the ring itself). */
    const put = (type: string, x: number, y: number, ring = false): boolean => {
      const [fw, fh] = size(type);
      if (!ring && !free(x, y, fw, fh)) return false;
      out.push({ type, x, y });
      reserve({ x, y, w: fw, h: fh });
      return true;
    };
    const pick = (list: readonly (readonly [string, number])[], r: number) => {
      const total = list.reduce((n, [, w]) => n + w, 0);
      let v = r * total;
      for (const [t, w] of list) if ((v -= w) < 0) return t;
      return list[list.length - 1]![0];
    };
    const r = (k: number, x: number, y: number) => rand3(this.seed + 900 + k, x, y);

    // kept clear: the lots with the pictures above them and their yards, the square and the church's ground
    for (const [name, lot] of this.lots) {
      if (name === 'gate') continue;
      const above = name === 'church' ? 6 : name === 'mayor' ? 4 : 3;
      reserve({ x: lot.x - 1, y: lot.y - above, w: lot.w + 2, h: lot.h + above + 2 });
    }
    reserve({ x: this.wellLot.x - 1, y: this.wellLot.y - 3, w: this.wellLot.w + 3, h: this.wellLot.h + 5 });
    const mid = this.church.x + 1;
    // the glade a boss fights in: wider than deep, before the church
    reserve({ x: mid - 9, y: this.church.y, w: 18, h: SQUARE_DEPTH + 2 });
    reserve({ x: this.gate.x - 1, y: this.y1 - 2, w: this.gate.w + 2, h: 2 });

    // the fence ring, open at the gate
    for (let x = this.x0; x <= this.x1; x++)
      for (const y of [this.y0, this.y1]) if (!(y === this.y1 && x >= this.gate.x && x < this.gate.x + this.gate.w)) put(o.fence, x, y, true);
    for (let y = this.y0 + 1; y < this.y1; y++) for (const x of [this.x0, this.x1]) put(o.fence, x, y, true);

    // the cemetery: its fence (the village fence is its north side), a gate facing the square, graves in rows
    const c = this.cemetery;
    const fenceRow = c.y + c.h;
    const gateX = c.x + 2;
    for (let y = c.y; y <= fenceRow; y++) {
      put(o.cemeteryFence, c.x - 1, y, true);
      put(o.cemeteryFence, c.x + c.w, y, true);
    }
    for (let x = c.x; x < c.x + c.w; x++) if (x !== gateX && x !== gateX + 1) put(o.cemeteryFence, x, fenceRow, true);
    put(o.cemeteryGate, gateX, fenceRow, true);
    // the walk from its gate stays open; graves on both sides of it, a cross at the head, the mound below
    reserve({ x: gateX, y: c.y, w: 2, h: c.h });
    for (let gy = c.y + 1; gy + 1 < c.y + c.h; gy += 3)
      for (let gx = c.x; gx < c.x + c.w; gx += 2) {
        if (gx === gateX || gx === gateX + 1 || gx + 1 === gateX) continue;
        if (r(1, gx, gy) < 0.15) continue;
        if (put(pick(o.crosses, r(2, gx, gy)), gx, gy)) put(pick(o.graves, r(3, gx, gy)), gx, gy + 1);
      }
    // nothing else grows inside it
    reserve({ x: c.x - 1, y: c.y, w: c.w + 2, h: c.h + 1 });

    // the well with its sweep, and beside it the table laid for a meal nobody ate, with its benches
    const wl = this.wellLot;
    out.push({ type: o.well, x: wl.x, y: wl.y + 1 });
    out.push({ type: o.bench, x: wl.x + 3, y: wl.y });
    out.push({ type: o.table, x: wl.x + 3, y: wl.y + 1 });
    out.push({ type: o.bench, x: wl.x + 3, y: wl.y + 2 });

    // street lamps (unlit): two inside the gate, then along the verges, two at the square's lower corners
    const lamps: [number, number][] = [
      [this.gate.x - 1, this.y1 - 1],
      [this.gate.x + this.gate.w, this.y1 - 1],
    ];
    for (let k = 0; k < HOUSE_ROWS - 1; k++) {
      const y = this.y1 - FIRST_ROW - ROW_PITCH * k - 5;
      const s = this.streetAt(y);
      lamps.push(k % 2 === 0 ? [s - 1, y] : [s + STREET_WIDTH, y]);
    }
    lamps.push([mid - 9, this.church.y + SQUARE_DEPTH + 1], [mid + 8, this.church.y + SQUARE_DEPTH + 1]);
    for (const [x, y] of lamps) {
      used[idx(x, y)] = 0;
      put(o.lamp, x, y);
    }

    // wattle fences round the houses' gardens: one side and the back, with a gap and broken bits
    for (const [name, lot] of this.lots) {
      if (!name.startsWith('house-')) continue;
      const left = lot.x + lot.w / 2 < mid;
      const side = left ? lot.x - 2 : lot.x + lot.w + 1;
      const back = lot.y - 4;
      const tiles: [number, number][] = [];
      for (let y = back; y <= lot.y + lot.h + 1; y++) tiles.push([side, y]);
      for (let x = Math.min(side, lot.x - 1) + 1; x <= Math.max(side, lot.x + lot.w) - 1; x++) tiles.push([x, back]);
      const gap = Math.floor(r(4, lot.x, lot.y) * tiles.length);
      tiles.forEach(([x, y], i) => {
        if (i === gap || i === gap + 1) return;
        put(r(5, x, y) < 0.15 ? o.brokenFence : o.fence, x, y);
      });
    }

    // the yards and gardens: a few old trees, haystacks, a hay cart, the empty dog house, a bundle someone dropped
    const area = (k: number, cands: [number, number][], type: string) => {
      for (let t = 0; t < cands.length; t++) {
        const [x, y] = cands[(t + Math.floor(r(k, 0, 0) * cands.length)) % cands.length]!;
        if (put(type, x, y)) return true;
      }
      return false;
    };
    const everywhere: [number, number][] = [];
    for (let y = this.y0 + 2; y < this.y1 - 1; y++) for (let x = this.x0 + 2; x < this.x1 - 1; x++) everywhere.push([x, y]);
    const outer = everywhere.filter(([x]) => Math.abs(x + 0.5 - mid) > 12);
    for (let t = 0; t < 11; t++) area(10 + t, outer, pick(o.trees, r(20 + t, t, 1)));
    area(30, outer, o.haystack);
    area(31, outer, o.haystack);
    area(32, outer, o.hayCart);
    const h3 = this.lots.get('house-3')!;
    area(33, [[h3.x - 1, h3.y + h3.h + 2], [h3.x + h3.w, h3.y + h3.h + 2], ...outer], o.kennel);
    const h5 = this.lots.get('house-5')!;
    area(34, [[h5.x + h5.w + 1, h5.y + h5.h + 2], ...outer], o.bundle);
    // weeds where nothing else is
    for (const [x, y] of everywhere) if (r(40, x, y) < o.weedDensity && free(x, y) && !inRect(c, x, y)) put(pick(o.weeds, r(41, x, y)), x, y);

    this.piecesCache = out;
    return out;
  }
}
