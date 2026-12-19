// Builds public/assets/maps/farm.json (Tiled JSON, 64x48 tiles of 16 px).
// Layers: ground, objects, collision, zones. Deterministic (fixed seeds).
// Objects are Tiled point objects placed at the sprite anchor (bottom-centre);
// their "type" is the content ID from src/content/objects.json.
//
// The v0.1 farm (32x18) is generated first, unchanged, and placed at (OX, OY): its object IDs stay the
// same, so saves made in v0.1 still point at the right objects (save migration 1 -> 2 shifts their
// coordinates by the same offset). Its old border ring is dropped and the wider world is built around it.
//
// Usage: node tools/build-farm-map.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const T = 16;
/** World size in tiles. */
const WW = 64;
const WH = 48;
/** Where the v0.1 farm sits in the world (tiles). Must match FARM_V1_OFFSET in src/sim/systems/save/migrations.ts. */
const OX = 16;
const OY = 12;
const objectDefs = new Map(
  JSON.parse(readFileSync(join(root, 'src/content/objects.json'), 'utf8')).objects.map((o) => [o.id, o]),
);
const tileset = JSON.parse(readFileSync(join(root, 'public/assets/tilesets/ground.json'), 'utf8'));
const gidOf = (name) => {
  const t = tileset.tiles.find((x) => x.type === name);
  if (!t) throw new Error(`tile ${name} missing in ground.json`);
  return t.id + 1;
};

/** The v0.1 farm exactly as v0.1 generated it (same random sequence, same object IDs). */
function buildCore() {
  const W = 32;
  const H = 18;
  let borderFrom;
  let borderTo;
  let seed = 20261218;
  function rnd() {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  const idx = (x, y) => y * W + x;
  const ground = new Array(W * H).fill(0);
  const collision = new Array(W * H).fill(0);
  const occupied = new Array(W * H).fill(false); // tiles covered by an object footprint
  const reserved = new Array(W * H).fill(false); // tiles that must stay clear
  const objects = [];
  const zones = [];
  let nextId = 1;

  function reserve(x0, y0, x1, y1) {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (x >= 0 && y >= 0 && x < W && y < H) reserved[idx(x, y)] = true;
  }

  // Place an object so that the top-left tile of its collision footprint is (tx, ty).
  function place(type, tx, ty) {
    const def = objectDefs.get(type);
    if (!def) throw new Error(`unknown object ${type}`);
    const c = def.collision;
    const ax = tx * T - c.x;
    const ay = ty * T - c.y;
    const fw = Math.round(c.w / T);
    const fh = Math.round(c.h / T);
    for (let y = ty; y < ty + fh; y++)
      for (let x = tx; x < tx + fw; x++) if (x >= 0 && y >= 0 && x < W && y < H) occupied[idx(x, y)] = true;
    objects.push({ id: nextId++, name: '', type, x: ax, y: ay, width: 0, height: 0, point: true, rotation: 0, visible: true });
  }

  function free(tx, ty, fw = 1, fh = 1) {
    for (let y = ty; y < ty + fh; y++)
      for (let x = tx; x < tx + fw; x++) {
        if (x < 1 || y < 1 || x >= W - 1 || y >= H - 1) return false;
        if (occupied[idx(x, y)] || reserved[idx(x, y)] || collision[idx(x, y)]) return false;
      }
    return true;
  }

  function zone(type, name, x, y, w, h) {
    zones.push({ id: nextId++, name, type, x, y, width: w, height: h, rotation: 0, visible: true });
  }

  // ---- base ground
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const edge = Math.min(x, y, W - 1 - x, H - 1 - y);
      const r = rnd();
      ground[idx(x, y)] = edge === 0 ? gidOf('grass-dark') : r < 0.12 ? gidOf('grass-flowers') : r < 0.45 ? gidOf('grass-2') : gidOf('grass');
    }

  // ---- border: dense forest and rocks (always blocked)
  for (let x = 0; x < W; x++) {
    collision[idx(x, 0)] = gidOf('collision');
    collision[idx(x, H - 1)] = gidOf('collision');
  }
  for (let y = 0; y < H; y++) {
    collision[idx(0, y)] = gidOf('collision');
    collision[idx(W - 1, y)] = gidOf('collision');
  }

  // ---- lake (bottom-right)
  const lake = { cx: 26.5, cy: 14.2, rx: 4.6, ry: 3.3 };
  for (let y = 9; y < H - 1; y++)
    for (let x = 20; x < W - 1; x++) {
      const dx = (x + 0.5 - lake.cx) / lake.rx;
      const dy = (y + 0.5 - lake.cy) / lake.ry;
      const d = dx * dx + dy * dy;
      if (d <= 1) {
        ground[idx(x, y)] = gidOf('water');
        collision[idx(x, y)] = gidOf('collision');
      } else if (d <= 1.45) {
        ground[idx(x, y)] = gidOf('shore');
        reserved[idx(x, y)] = true;
      }
    }
  zone('water', 'lake', 21 * T, 10 * T, 10 * T, 7 * T);

  // ---- house (top-left), door at tile (4,5), spawn in front of it
  place('object.house', 2, 3);
  reserve(1, 1, 9, 10);
  zone('door', 'house-door', 4 * T, 5 * T, T, T);
  zones.push({ id: nextId++, name: 'home', type: 'spawn', x: 4 * T + 8, y: 6 * T + 12, width: 0, height: 0, point: true, rotation: 0, visible: true });

  // ---- cart (top-right), shop zone in front of it
  place('object.cart', 22, 3);
  reserve(21, 1, 26, 6);
  zone('shop', 'cart', 22 * T, 4 * T, 4 * T, T);

  // ---- path from the door to the cart
  const path = [];
  for (let y = 6; y <= 7; y++) path.push([4, y]);
  for (let x = 5; x <= 23; x++) path.push([x, 7]);
  for (let y = 5; y <= 6; y++) path.push([23, y]);
  for (const [x, y] of path) {
    ground[idx(x, y)] = gidOf('path-dirt');
    reserve(x, y - 1, x, y + 1);
  }

  // ---- field (middle), clear grass
  for (let y = 8; y <= 13; y++) for (let x = 9; x <= 21; x++) ground[idx(x, y)] = gidOf('grass-field');
  reserve(8, 8, 22, 14);
  zone('field', 'field', 9 * T, 8 * T, 13 * T, 6 * T);

  // ---- fruit trees and bushes from the start
  place('object.tree-apple', 11, 4);
  place('object.tree-apple', 15, 4);
  place('object.bush-blackberry', 19, 5);
  place('object.bush-blackberry', 21, 5);
  reserve(10, 3, 22, 6);

  // ---- border decoration: trees and big rocks on the edge ring (dropped when the core is placed in the world)
  borderFrom = objects.length;
  for (let x = 1; x < W - 1; x += 3) place('object.tree-oak', x, 0);
  for (let x = 2; x < W - 1; x += 3) if (x < 20) place('object.tree-oak', x, H - 1);
  for (let y = 3; y < H - 1; y += 3) {
    place(y % 2 ? 'object.rock-big' : 'object.tree-oak', 0, y);
    if (y < 9) place('object.tree-oak', W - 1, y);
  }

  borderTo = objects.length;

  // ---- wild areas: trees, stones, twigs, weeds, tall grass over most free tiles
  const wild = [
    ['object.tree-oak', 0.13],
    ['object.stone', 0.1],
    ['object.twig', 0.08],
    ['object.weed', 0.15],
    ['object.grass-tall', 0.14],
  ];
  for (let y = 1; y < H - 1; y++)
    for (let x = 1; x < W - 1; x++) {
      if (!free(x, y)) continue;
      let r = rnd();
      for (const [type, p] of wild) {
        if (r < p) {
          // keep tree trunks apart so canopies stay readable
          if (type === 'object.tree-oak' && objects.some((o) => o.type === 'object.tree-oak' && Math.abs(o.x - (x * T + 8)) < 2 * T && Math.abs(o.y - (y + 1) * T) < 2 * T)) break;
          place(type, x, y);
          break;
        }
        r -= p;
      }
    }

  return { W, H, ground, collision, reserved, objects, zones, nextId, border: new Set(objects.slice(borderFrom, borderTo)), lake };
}

// ======================================================================== world
let seed2 = 20261219;
function rnd2() {
  seed2 = (seed2 + 0x6d2b79f5) | 0;
  let t = Math.imul(seed2 ^ (seed2 >>> 15), 1 | seed2);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const core = buildCore();
const W = WW;
const H = WH;
const idx = (x, y) => y * W + x;
const inWorld = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
const ground = new Array(W * H).fill(0);
const collision = new Array(W * H).fill(0);
const reserved = new Array(W * H).fill(false);
const owner = new Array(W * H).fill(null); // object whose collision footprint covers the tile
let objects = [];
const zones = [];
let nextId = core.nextId;
const BLOCK = gidOf('collision');

function footprint(o) {
  const c = objectDefs.get(o.type).collision;
  const tx = Math.round((o.x + c.x) / T);
  const ty = Math.round((o.y + c.y) / T);
  return { tx, ty, fw: Math.round(c.w / T), fh: Math.round(c.h / T) };
}
function addObject(o) {
  const f = footprint(o);
  for (let y = f.ty; y < f.ty + f.fh; y++) for (let x = f.tx; x < f.tx + f.fw; x++) if (inWorld(x, y)) owner[idx(x, y)] = o;
  objects.push(o);
}
function removeObject(o) {
  const f = footprint(o);
  for (let y = f.ty; y < f.ty + f.fh; y++) for (let x = f.tx; x < f.tx + f.fw; x++) if (inWorld(x, y) && owner[idx(x, y)] === o) owner[idx(x, y)] = null;
  objects = objects.filter((x) => x !== o);
}
/** Places a new object so that the top-left tile of its collision footprint is (tx, ty). */
function place(type, tx, ty) {
  const c = objectDefs.get(type)?.collision;
  if (!c) throw new Error(`unknown object ${type}`);
  addObject({ id: nextId++, name: '', type, x: tx * T - c.x, y: ty * T - c.y, width: 0, height: 0, point: true, rotation: 0, visible: true });
}
function reserve(x0, y0, x1, y1) {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (inWorld(x, y)) reserved[idx(x, y)] = true;
}
function free(tx, ty, fw = 1, fh = 1) {
  for (let y = ty; y < ty + fh; y++)
    for (let x = tx; x < tx + fw; x++) {
      if (x < 1 || y < 1 || x >= W - 1 || y >= H - 1) return false;
      if (owner[idx(x, y)] || reserved[idx(x, y)] || collision[idx(x, y)]) return false;
    }
  return true;
}
const zone = (type, name, x, y, w, h) => zones.push({ id: nextId++, name, type, x: x * T, y: y * T, width: w * T, height: h * T, rotation: 0, visible: true });

// ---- base ground: the three grass variants (dark grass has no edge tiles, so it stays under the edge forest)
for (let y = 0; y < H; y++)
  for (let x = 0; x < W; x++) {
    const r = rnd2();
    const edge = Math.min(x, y, W - 1 - x, H - 1 - y) === 0;
    ground[idx(x, y)] = edge ? gidOf('grass-dark') : r < 0.08 ? gidOf('grass-flowers') : r < 0.42 ? gidOf('grass-2') : gidOf('grass');
  }

// ---- the v0.1 farm, without its border ring
const interior = (cx, cy) => cx >= 1 && cy >= 1 && cx < core.W - 1 && cy < core.H - 1;
for (let cy = 0; cy < core.H; cy++)
  for (let cx = 0; cx < core.W; cx++) {
    if (!interior(cx, cy)) continue;
    const ci = cy * core.W + cx;
    const wi = idx(cx + OX, cy + OY);
    ground[wi] = core.ground[ci];
    collision[wi] = core.collision[ci];
    reserved[wi] = core.reserved[ci];
  }
for (const o of core.objects) if (!core.border.has(o)) addObject({ ...o, x: o.x + OX * T, y: o.y + OY * T });
for (const z of core.zones) zones.push({ ...z, x: z.x + OX * T, y: z.y + OY * T });

// ---- the pond, whole now that the old border no longer cuts it
{
  const { cx, cy, rx, ry } = core.lake;
  for (let y = OY + 8; y < OY + core.H + 2; y++)
    for (let x = OX + 19; x < OX + core.W + 2; x++) {
      if (interior(x - OX, y - OY)) continue;
      const dx = (x + 0.5 - (cx + OX)) / rx;
      const dy = (y + 0.5 - (cy + OY)) / ry;
      const d = dx * dx + dy * dy;
      if (d <= 1) {
        ground[idx(x, y)] = gidOf('water');
        collision[idx(x, y)] = BLOCK;
      } else if (d <= 1.45) {
        ground[idx(x, y)] = gidOf('shore');
        reserved[idx(x, y)] = true;
      }
    }
  const lz = zones.find((z) => z.type === 'water');
  Object.assign(lz, { x: (OX + 20) * T, y: (OY + 9) * T, width: 13 * T, height: 10 * T });
}

// ---- lanes: dirt paths from the farmyard to the pasture (south) and to the two trails out of the farm
//      (east road, north trail), which lead to the wider world in v0.3. Objects in their way are cleared.
function lane(points) {
  for (let i = 0; i + 1 < points.length; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    for (let k = 0; k <= n; k++) {
      const x = x0 + Math.sign(x1 - x0) * k;
      const y = y0 + Math.sign(y1 - y0) * k;
      ground[idx(x, y)] = gidOf('path-dirt');
      collision[idx(x, y)] = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          if (!inWorld(x + dx, y + dy)) continue;
          const o = owner[idx(x + dx, y + dy)];
          if (o && (dx === 0 && dy === 0 || objectDefs.get(o.type).collision.w <= T)) removeObject(o);
          reserved[idx(x + dx, y + dy)] = true;
        }
    }
  }
}
const yard = OY + 7; // the v0.1 path row
lane([[OX + 24, yard], [W - 1, yard]]); // east road
lane([[OX + 7, yard + 1], [OX + 7, OY + 20]]); // south lane to the pasture
lane([[OX + 17, yard - 1], [OX + 17, 0]]); // north trail
zone('exit', 'road-east', (W - 1), yard, 1, 1);
zone('exit', 'trail-north', OX + 17, 0, 1, 1);

// ---- pasture: open grass south of the farmyard, kept clear for animal buildings and fences
const pasture = { x0: OX + 1, y0: OY + 20, x1: OX + 27, y1: H - 5 };
for (let y = pasture.y0; y <= pasture.y1; y++)
  for (let x = pasture.x0; x <= pasture.x1; x++) {
    if (collision[idx(x, y)] || ground[idx(x, y)] === gidOf('path-dirt')) continue;
    const g = ground[idx(x, y)];
    if (g !== gidOf('shore') && g !== gidOf('water')) ground[idx(x, y)] = rnd2() < 0.5 ? gidOf('grass-field') : gidOf('grass');
  }
reserve(pasture.x0, pasture.y0, pasture.x1, pasture.y1);
zone('pasture', 'pasture', pasture.x0, pasture.y0, pasture.x1 - pasture.x0 + 1, pasture.y1 - pasture.y0 + 1);

// ---- world edge: a blocked ring, and a band of dense forest inside it
for (let x = 0; x < W; x++) {
  collision[idx(x, 0)] = BLOCK;
  collision[idx(x, H - 1)] = BLOCK;
}
for (let y = 0; y < H; y++) {
  collision[idx(0, y)] = BLOCK;
  collision[idx(W - 1, y)] = BLOCK;
}
const TREES = ['object.tree-oak', 'object.tree-oak', 'object.tree-pine', 'object.tree-beech', 'object.tree-birch'];
const isTree = (o) => o && o.type.startsWith('object.tree-');
function treeRoom(x, y, gap) {
  for (let dy = -gap; dy <= gap; dy++) for (let dx = -gap; dx <= gap; dx++) if (inWorld(x + dx, y + dy) && isTree(owner[idx(x + dx, y + dy)])) return false;
  return true;
}
const edgeDist = (x, y) => Math.min(x, y, W - 1 - x, H - 1 - y);
for (let y = 1; y < H - 1; y++)
  for (let x = 1; x < W - 1; x++) {
    if (edgeDist(x, y) > 3 || !free(x, y) || !treeRoom(x, y, 1)) continue;
    if (rnd2() < 0.62) place(TREES[Math.floor(rnd2() * TREES.length)], x, y);
  }

// ---- wild land around the farm: each side has its own character
const REGION = {
  west: [['object.tree-oak', 0.1], ['object.tree-pine', 0.08], ['object.tree-beech', 0.03], ['object.rock-big', 0.025], ['object.stone', 0.08], ['object.twig', 0.06], ['object.weed', 0.08], ['object.grass-tall', 0.1], ['object.flower-chamomile', 0.02]],
  north: [['object.tree-birch', 0.04], ['object.tree-beech', 0.03], ['object.bush-round', 0.03], ['object.stone', 0.04], ['object.weed', 0.06], ['object.grass-tall', 0.12], ['object.flower-poppy', 0.05], ['object.flower-cornflower', 0.05], ['object.flower-chamomile', 0.04]],
  east: [['object.tree-birch', 0.05], ['object.tree-oak', 0.04], ['object.bush-round', 0.03], ['object.stone', 0.05], ['object.twig', 0.04], ['object.weed', 0.08], ['object.grass-tall', 0.1], ['object.flower-buttercup', 0.05], ['object.flower-poppy', 0.03]],
  south: [['object.tree-oak', 0.07], ['object.tree-beech', 0.04], ['object.bush-round', 0.03], ['object.stone', 0.05], ['object.twig', 0.05], ['object.weed', 0.08], ['object.grass-tall', 0.1], ['object.flower-buttercup', 0.03]],
};
const inCore = (x, y) => x >= OX && y >= OY && x < OX + core.W && y < OY + core.H;
const regionOf = (x, y) => (x < OX ? 'west' : y < OY ? 'north' : x >= OX + core.W ? 'east' : 'south');
for (let y = 1; y < H - 1; y++)
  for (let x = 1; x < W - 1; x++) {
    if (inCore(x, y) && !(x === OX + core.W - 1 || y === OY + core.H - 1 || x === OX || y === OY)) continue;
    if (!free(x, y)) continue;
    let r = rnd2();
    for (const [type, p] of REGION[regionOf(x, y)]) {
      if (r < p) {
        if (type.startsWith('object.tree-') && !treeRoom(x, y, 2)) break;
        if (type === 'object.rock-big' && !free(x, y, 2, 2)) break;
        place(type, x, y);
        break;
      }
      r -= p;
    }
  }

// ---- v0.3: the north trail leads into the Codru (world.json links). Added last, so every ID above stays.
collision[idx(OX + 17, 0)] = 0;
zone('entry', 'from-codru', OX + 17, 2, 1, 1);
// The pond: lily pads on calm water (a tile from the bank), a floating log, cattails and rocks
// in the water along the bank, reeds on the shore. Appended last, so earlier object IDs stay.
{
  // (runs before the edge pass below, so the pond is still plain `water` here)
  const W_ = gidOf('water');
  const isW = (x, y) => inWorld(x, y) && ground[idx(x, y)] === W_;
  const calm = (x, y) => isW(x, y) && isW(x + 1, y) && isW(x - 1, y) && isW(x, y + 1) && isW(x, y - 1);
  const used = new Set();
  const lilies = ['object.lily', 'object.lily-pink', 'object.lily-white', 'object.lily-cluster'];
  let logPlaced = false;
  for (let y = 1; y < H - 1; y++)
    for (let x = 1; x < W - 1; x++) {
      const r = rnd2();
      const k = rnd2();
      if (used.has(idx(x, y))) continue;
      if (calm(x, y)) {
        if (!logPlaced && calm(x + 1, y) && r < 0.12) {
          // the log's footprint is two tiles: its anchor sits between them
          addObject({ id: nextId++, name: '', type: 'object.log-floating', x: (x + 1) * T, y: (y + 1) * T, width: 0, height: 0, point: true, rotation: 0, visible: true });
          used.add(idx(x + 1, y));
          logPlaced = true;
        } else if (r < 0.3) place(lilies[Math.floor(k * lilies.length)], x, y);
      } else if (isW(x, y)) {
        if (r < 0.22) place(k < 0.3 ? 'object.cattail-big' : 'object.cattail', x, y);
        else if (r < 0.3) place(k < 0.5 ? 'object.water-rock' : 'object.water-rock-small', x, y);
      } else if (ground[idx(x, y)] === gidOf('shore') && !owner[idx(x, y)] && !collision[idx(x, y)] && r < 0.3) place('object.reeds', x, y);
    }
}

// Sort objects by anchor y so tools reading the file see draw order.
objects.sort((a, b) => a.y - b.y || a.x - b.x);

const tileLayer = (id, name, data, visible = true) => ({ id, name, type: 'tilelayer', x: 0, y: 0, width: W, height: H, opacity: 1, visible, data });
// ---- autotile water and path edges: 4-bit mask of neighbours that are NOT the same terrain (N=1, E=2, S=4, W=8)
{
  const waterGid = gidOf('water');
  const pathGid = gidOf('path-dirt');
  const base = ground.slice();
  const same = (x, y, gid) => x < 0 || y < 0 || x >= W || y >= H || base[idx(x, y)] === gid;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const g = base[idx(x, y)];
      if (g !== waterGid && g !== pathGid) continue;
      const m = (same(x, y - 1, g) ? 0 : 1) | (same(x + 1, y, g) ? 0 : 2) | (same(x, y + 1, g) ? 0 : 4) | (same(x - 1, y, g) ? 0 : 8);
      ground[idx(x, y)] = gidOf(`${g === waterGid ? 'water' : 'path-dirt'}-${m}`);
    }
}

const map = {
  type: 'map',
  version: '1.10',
  tiledversion: '1.11.0',
  orientation: 'orthogonal',
  renderorder: 'right-down',
  infinite: false,
  width: W,
  height: H,
  tilewidth: T,
  tileheight: T,
  nextlayerid: 5,
  nextobjectid: nextId,
  properties: [{ name: 'farmV1Offset', type: 'string', value: `${OX},${OY}` }],
  tilesets: [{ firstgid: 1, source: '../tilesets/ground.json' }],
  layers: [
    tileLayer(1, 'ground', ground),
    { id: 2, name: 'objects', type: 'objectgroup', draworder: 'topdown', x: 0, y: 0, opacity: 1, visible: true, objects },
    tileLayer(3, 'collision', collision, false),
    { id: 4, name: 'zones', type: 'objectgroup', draworder: 'topdown', x: 0, y: 0, opacity: 1, visible: true, objects: zones },
  ],
};
const out = join(root, 'public/assets/maps/farm.json');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(map) + '\n');
console.log(`farm.json: ${W}x${H}, ${objects.length} objects, ${zones.length} zones`);
