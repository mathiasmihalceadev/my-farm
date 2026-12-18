// Builds public/assets/maps/farm.json (Tiled JSON, 32x18 tiles of 16 px).
// Layers: ground, objects, collision, zones. Deterministic (fixed seed).
// Objects are Tiled point objects placed at the sprite anchor (bottom-centre);
// their "type" is the content ID from src/content/objects.json.
//
// Usage: node tools/build-farm-map.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const T = 16;
const W = 32;
const H = 18;
const objectDefs = new Map(
  JSON.parse(readFileSync(join(root, 'src/content/objects.json'), 'utf8')).objects.map((o) => [o.id, o]),
);
const tileset = JSON.parse(readFileSync(join(root, 'public/assets/tilesets/ground.json'), 'utf8'));
const gidOf = (name) => {
  const t = tileset.tiles.find((x) => x.type === name);
  if (!t) throw new Error(`tile ${name} missing in ground.json`);
  return t.id + 1;
};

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

// ---- border decoration: trees and big rocks on the edge ring
for (let x = 1; x < W - 1; x += 3) place('object.tree-oak', x, 0);
for (let x = 2; x < W - 1; x += 3) if (x < 20) place('object.tree-oak', x, H - 1);
for (let y = 3; y < H - 1; y += 3) {
  place(y % 2 ? 'object.rock-big' : 'object.tree-oak', 0, y);
  if (y < 9) place('object.tree-oak', W - 1, y);
}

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
console.log(`farm.json: ${objects.length} objects, ${zones.length} zones`);
