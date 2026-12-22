// Builds the deep cave below the cave of the Codru (public/assets/maps/cave-deep.json, Tiled format), drawn by
// hand as chambers and tunnels like tools/build-cave-map.mjs: the way in under the rope ladder, an old mine
// gallery with its supports, the hub, the spider tunnels in the west (webs on the floor and across the way),
// the bat roost in the east with its crystals and columns, a chasm crossed on planks, the miners' cart, and
// the underground lake with Vâlva Băilor's shore.
// Usage: node tools/build-deep-cave-map.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'assets');
const tileset = JSON.parse(readFileSync(join(root, 'tilesets', 'deep-cave.json'), 'utf8'));
const gid = (type) => {
  const t = tileset.tiles.find((x) => x.type === type);
  if (!t) throw new Error(`no tile ${type}`);
  return t.id + 1;
};

const W = 64;
const H = 64;
const T = 16;
let seed = 29;
const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296;

// 0 rock, 1 floor, 2 water, 3 chasm, 4 bridge
const cell = new Uint8Array(W * H);
const get = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : cell[y * W + x]);
const set = (x, y, v) => {
  if (x > 1 && y > 1 && x < W - 2 && y < H - 2) cell[y * W + x] = v;
};
const dig = (x, y) => get(x, y) === 0 && set(x, y, 1);
const isFloor = (x, y) => get(x, y) === 1 || get(x, y) === 4;

function chamber(cx, cy, rx, ry) {
  for (let y = cy - ry - 1; y <= cy + ry + 1; y++)
    for (let x = cx - rx - 1; x <= cx + rx + 1; x++) {
      const d = ((x - cx) / (rx + 0.5)) ** 2 + ((y - cy) / (ry + 0.5)) ** 2;
      if (d < 1 - rnd() * 0.16) dig(x, y);
    }
}

/** A tunnel two tiles wide through a list of points (first along x, then along y between each pair). */
function tunnel(...pts) {
  for (let i = 0; i + 1 < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    const sx = Math.sign(x1 - x0);
    for (let x = x0; x !== x1; x += sx) {
      dig(x, y0);
      dig(x, y0 + 1);
    }
    const sy = Math.sign(y1 - y0) || 1;
    for (let y = y0; y !== y1 + sy; y += sy) {
      dig(x1, y);
      dig(x1 + 1, y);
    }
  }
}

const rooms = {
  entry: [14, 8, 6, 3],
  hub: [16, 27, 7, 4],
  spiders: [7, 44, 4, 3],
  roost: [44, 20, 8, 6],
  miners: [49, 42, 5, 3],
  lake: [32, 53, 17, 7],
};
for (const r of Object.values(rooms)) chamber(...r);
tunnel([14, 11], [14, 23]); // the old gallery down from the way in
tunnel([10, 28], [4, 28], [4, 33], [8, 33], [8, 40]); // the spider tunnels west of the hub
tunnel([17, 31], [17, 45], [22, 45], [22, 48]); // the main way south: webs and a web across it
tunnel([23, 25], [33, 25], [33, 22], [36, 22]); // hub -> bat roost
tunnel([46, 26], [46, 39]); // roost -> the miners' chamber (the chasm on the way)
tunnel([44, 43], [40, 43], [40, 47]); // the miners' chamber -> the lake cavern

// the lake: water in the cavern's east, its shore all round it
for (let y = 44; y < H - 2; y++)
  for (let x = 20; x < W - 2; x++) {
    const d = ((x - 40.5) / 10.5) ** 2 + ((y - 55.5) / 5.2) ** 2;
    if (d < 1 - rnd() * 0.05 && get(x, y) === 1) set(x, y, 2);
  }
// the chasm across the roost's gallery, crossed on planks: the gallery widens round it
chamber(46, 33, 3, 2);
for (let y = 32; y <= 34; y++)
  for (let x = 41; x <= 52; x++) if (get(x, y) === 1) set(x, y, x === 46 || x === 47 ? 4 : 3);

const objects = [];
let nextId = 1;
const taken = new Set();
function place(type, x, y, w = 1, h = 1) {
  for (let k = 0; k < w; k++) for (let j = 0; j < h; j++) taken.add(`${x + k},${y - j}`);
  objects.push({ id: nextId++, name: '', type, x: x * T + (w * T) / 2, y: (y + 1) * T, width: 0, height: 0, point: true, rotation: 0, visible: true });
}
const free = (x, y) => get(x, y) === 1 && !taken.has(`${x},${y}`);

// the way in: the rope ladder up to the cave; Vâlva's lantern on the lake's north-west shore; the miners' cart
place('object.rope-ladder', 14, 6);
place('object.valva-lantern', 25, 50);
place('object.deep-minecart', 50, 41, 2);
// mine supports along the old gallery and the way to the roost (they span the two-wide tunnel)
for (const y of [13, 18, 22]) place('object.mine-support', 14, y, 2);
place('object.mine-support', 46, 29, 2);
place('object.mine-support', 46, 38, 2);
// webs: on the floor of the spider tunnels and the main way, one across the way south, one before the den
for (const [x, y] of [[4, 31], [8, 37], [17, 34], [17, 41], [20, 45]]) place('object.web-floor', x, y, 2, 2);
place('object.web-tunnel', 17, 38, 2);
place('object.web-tunnel', 8, 40, 2);
// cocoons in the spiders' den
for (const [x, y] of [[5, 43], [9, 42], [10, 45]]) place('object.cocoon', x, y);
// crystals: light in the roost, the hub and the lake cavern (the shore arena keeps a dark side)
for (const [t, x, y] of [
  ['object.deep-crystal-big', 39, 17],
  ['object.deep-crystal-big', 50, 23],
  ['object.deep-crystal-small', 42, 25],
  ['object.deep-crystal-small', 20, 24],
  ['object.deep-crystal-big', 47, 47],
  ['object.deep-crystal-small', 19, 55],
  ['object.deep-crystal-small', 37, 49],
  ['object.deep-crystal-small', 31, 59],
  ['object.deep-crystal-small', 49, 44],
  ['object.deep-crystal-small', 11, 7],
])
  if (free(x, y)) place(t, x, y, t.endsWith('big') ? 2 : 1);

// scattered: columns and stalactites by chamber
const scatter = [
  ['roost', 'object.cave-column', 4],
  ['roost', 'object.stalactites', 5],
  ['lake', 'object.cave-column', 3],
  ['lake', 'object.stalactites', 4],
  ['hub', 'object.stalactites', 2],
  ['entry', 'object.stalactites', 2],
  ['miners', 'object.cave-column', 1],
];
const nearArena = (x, y) => Math.hypot(x - 25.5, y - 54) < 9;
for (const [room, type, count] of scatter) {
  const [cx, cy, rx, ry] = rooms[room];
  let n = count;
  for (let attempt = 0; n > 0 && attempt < 400; attempt++) {
    const x = cx - rx + Math.floor(rnd() * (rx * 2 + 1));
    const y = cy - ry + Math.floor(rnd() * (ry * 2 + 1));
    if (!free(x, y) || nearArena(x, y)) continue;
    // stalactites hang under a wall; columns stand with floor all round
    const wallAbove = get(x, y - 1) === 0;
    if (type === 'object.stalactites' && !wallAbove) continue;
    if (type === 'object.cave-column' && [-1, 0, 1].some((d) => !isFloor(x + d, y + 1) || !isFloor(x + d, y - 1))) continue;
    place(type, x, y);
    n--;
  }
}

// ground: floors (wet near the lake), shores, water in two frames' tiles, chasm, bridge, walls and faces
const ground = [];
for (let y = 0; y < H; y++)
  for (let x = 0; x < W; x++) {
    const c = get(x, y);
    if (c === 2) ground.push(gid('deep-water'));
    else if (c === 3) ground.push(gid('deep-chasm'));
    else if (c === 4) ground.push(gid('deep-bridge-v'));
    else if (c === 1) {
      const water = (dx, dy) => get(x + dx, y + dy) === 2;
      if (water(1, 0)) ground.push(gid('deep-shore-e'));
      else if (water(-1, 0)) ground.push(gid('deep-shore-w'));
      else if (water(0, 1)) ground.push(gid('deep-shore-s'));
      else if (water(0, -1)) ground.push(gid('deep-shore-n'));
      else {
        const nearLake = [-2, -1, 0, 1, 2].some((dy) => [-2, -1, 0, 1, 2].some((dx) => water(dx, dy)));
        const r = rnd();
        ground.push(gid(nearLake && r < 0.35 ? 'deep-floor-wet' : r < 0.6 ? 'deep-floor' : r < 0.94 ? 'deep-floor-2' : 'deep-floor-wet'));
      }
    } else ground.push(gid(isFloor(x, y + 1) ? (rnd() < 0.3 ? 'deep-wall-drip' : 'deep-wall-face') : 'deep-wall'));
  }

const zone = (type, name, x, y, w, h) => ({ id: nextId++, name, type, x: x * T, y: y * T, width: w * T, height: h * T, rotation: 0, visible: true });
const zones = [
  zone('entry', 'entry', 14, 8, 1, 1),
  // where the creatures live: they come out when the farmer comes near (enemies.json `lairs`)
  zone('lair', 'roost', 40, 15, 9, 4),
  zone('lair', 'spider-den', 4, 42, 7, 4),
  zone('lair', 'spider-way', 16, 33, 3, 9),
];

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
  tilesets: [{ firstgid: 1, source: '../tilesets/deep-cave.json' }],
  layers: [
    { id: 1, name: 'ground', type: 'tilelayer', width: W, height: H, x: 0, y: 0, opacity: 1, visible: true, data: ground },
    { id: 2, name: 'objects', type: 'objectgroup', draworder: 'topdown', x: 0, y: 0, opacity: 1, visible: true, objects },
    { id: 3, name: 'collision', type: 'tilelayer', width: W, height: H, x: 0, y: 0, opacity: 1, visible: true, data: new Array(W * H).fill(0) },
    { id: 4, name: 'zones', type: 'objectgroup', draworder: 'topdown', x: 0, y: 0, opacity: 1, visible: true, objects: zones },
  ],
};
writeFileSync(join(root, 'maps', 'cave-deep.json'), JSON.stringify(map));
console.log(`cave-deep.json: ${W}x${H}, ${objects.length} objects`);
