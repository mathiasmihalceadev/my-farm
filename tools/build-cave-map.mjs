// Builds the cave under the Codru (public/assets/maps/cave.json, Tiled format), drawn by hand as a list of
// chambers and tunnels: the way in with its rope ladder, a furnace nook, halls of copper, coal and iron, a
// crystal chamber and a hidden room behind a crack in the rock with an old chest.
// Usage: node tools/build-cave-map.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'assets');
const tileset = JSON.parse(readFileSync(join(root, 'tilesets', 'ground.json'), 'utf8'));
const gid = (type) => {
  const t = tileset.tiles.find((x) => x.type === type);
  if (!t) throw new Error(`no tile ${type}`);
  return t.id + 1;
};

const W = 46;
const H = 32;
const T = 16;
// a small seeded random, so the cave is the same every time it is built
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);

const floor = new Uint8Array(W * H);
const at = (x, y) => floor[y * W + x] === 1;
const dig = (x, y) => {
  if (x > 1 && y > 1 && x < W - 2 && y < H - 2) floor[y * W + x] = 1;
};

/** A chamber: an ellipse with a slightly ragged edge. */
function chamber(cx, cy, rx, ry) {
  for (let y = cy - ry - 1; y <= cy + ry + 1; y++)
    for (let x = cx - rx - 1; x <= cx + rx + 1; x++) {
      const d = ((x - cx) / (rx + 0.5)) ** 2 + ((y - cy) / (ry + 0.5)) ** 2;
      if (d < 1 - rnd() * 0.18) dig(x, y);
    }
}

/** A tunnel two tiles wide, first along x then along y. */
function tunnel(x0, y0, x1, y1) {
  const sx = Math.sign(x1 - x0);
  for (let x = x0; x !== x1; x += sx) {
    dig(x, y0);
    dig(x, y0 + 1);
  }
  const sy = Math.sign(y1 - y0);
  for (let y = y0; y !== y1 + sy; y += sy) {
    dig(x1, y);
    dig(x1 + 1, y);
  }
}

const rooms = {
  entry: [22, 26, 7, 3],
  furnace: [23, 14, 4, 2],
  west: [9, 16, 6, 5],
  northwest: [11, 5, 7, 2],
  east: [36, 16, 5, 5],
  crystals: [32, 5, 6, 2],
  hidden: [41, 27, 2, 2],
};
for (const r of Object.values(rooms)) chamber(...r);
tunnel(16, 25, 9, 20); // entry -> west hall
tunnel(22, 22, 22, 16); // entry -> furnace nook
tunnel(26, 14, 32, 14); // furnace nook -> east hall
tunnel(9, 11, 10, 7); // west hall -> north-west chamber
tunnel(36, 11, 34, 7); // east hall -> crystal chamber
// east hall -> hidden room: the last two tiles of this tunnel are the crack
tunnel(38, 21, 40, 25);

const objects = [];
let nextId = 1;
const taken = new Set();
function place(type, x, y, w = 1) {
  for (let k = 0; k < w; k++) taken.add(`${x + k},${y}`);
  // anchor: bottom-centre of the footprint
  objects.push({ id: nextId++, name: '', type, x: x * T + (w * T) / 2, y: (y + 1) * T, width: 0, height: 0, point: true, rotation: 0, visible: true });
}
const free = (x, y) => at(x, y) && !taken.has(`${x},${y}`);
const isWall = (x, y) => !at(x, y);

// the crack in the rock: two tiles across the tunnel to the hidden room
place('object.wall-crack', 40, 24, 2);
place('object.chest-old', 41, 26);
place('object.glow-mushrooms', 40, 28);
place('object.glow-mushrooms', 43, 27);
// the way in: rope ladder up to the Codru, the arrival spot just below it
place('object.rope-ladder', 22, 25);
place('object.furnace', 23, 13, 2);
place('object.minecart', 7, 19);
place('object.mine-beam', 16, 23, 2);
place('object.mine-beam', 27, 13, 2);

// scattered by kind of chamber: [room, type, count]
const scatter = [
  ['west', 'object.ore-copper-1', 4],
  ['west', 'object.ore-copper-2', 3],
  ['west', 'object.ore-coal-1', 3],
  ['west', 'object.cave-rock', 3],
  ['northwest', 'object.ore-coal-2', 3],
  ['northwest', 'object.ore-copper-1', 2],
  ['northwest', 'object.cave-rock-small', 3],
  ['east', 'object.ore-iron-1', 4],
  ['east', 'object.ore-iron-2', 2],
  ['east', 'object.ore-coal-1', 2],
  ['east', 'object.cave-rock', 2],
  ['crystals', 'object.crystal-1', 3],
  ['crystals', 'object.crystal-2', 2],
  ['crystals', 'object.ore-iron-2', 2],
  ['entry', 'object.cave-rock-small', 3],
  ['west', 'object.stalagmite', 2],
  ['east', 'object.stalagmite', 2],
  ['entry', 'object.stalagmites', 2],
  ['furnace', 'object.stalagmites', 1],
  ['east', 'object.glow-mushrooms', 3],
  ['crystals', 'object.glow-mushrooms', 2],
  ['west', 'object.glow-mushrooms', 2],
];
for (const [room, type, count] of scatter) {
  const [cx, cy, rx, ry] = rooms[room];
  let n = count;
  for (let attempt = 0; n > 0 && attempt < 300; attempt++) {
    const x = cx - rx + Math.floor(rnd() * (rx * 2 + 1));
    const y = cy - ry + Math.floor(rnd() * (ry * 2 + 1));
    // keep tunnels and the ladder clear: only tiles with floor all around
    if (!free(x, y) || [-1, 0, 1].some((d) => isWall(x + d, y + 1) || isWall(x + d, y - 1))) continue;
    if (Math.abs(x - 22) <= 2 && y >= 24) continue;
    place(type, x, y);
    n--;
  }
}

// v0.4 stage 5: from the west hall a tunnel goes down to a nook with a hole into the deep cave; a rock fall
// chokes the tunnel (the iron pickaxe breaks it) and a miner's bundle lies before it. Added after everything
// above, so the objects drawn before keep their ids (saves refer to them).
tunnel(6, 21, 6, 27);
chamber(6, 28, 2, 1);
place('object.bundle', 7, 22);
place('object.rock-fall', 6, 24, 2);
place('object.deep-hole', 6, 28);

// ground: floor variants; rock with a face where floor lies below it
const ground = [];
for (let y = 0; y < H; y++)
  for (let x = 0; x < W; x++) {
    if (at(x, y)) ground.push(gid(rnd() < 0.6 ? 'cave-floor' : rnd() < 0.5 ? 'cave-floor-2' : 'cave-floor-3'));
    else ground.push(gid(y + 1 < H && at(x, y + 1) ? 'cave-wall-face' : 'cave-wall'));
  }

// zones: the arrival spot, and where rocks and ores come back each night
const zones = [{ id: nextId++, name: 'entry', type: 'entry', x: 22 * T, y: 26 * T, width: T, height: T, rotation: 0, visible: true }];
for (const room of ['west', 'northwest', 'east', 'crystals']) {
  const [cx, cy, rx, ry] = rooms[room];
  zones.push({ id: nextId++, name: `ore-${room}`, type: 'ore', x: (cx - rx + 1) * T, y: (cy - ry + 1) * T, width: (rx * 2 - 1) * T, height: (ry * 2 - 1) * T, rotation: 0, visible: true });
}
// v0.4 stage 5: a flock of bats hangs in the crystal chamber (enemies.json `lairs`)
zones.push({ id: nextId++, name: 'bats', type: 'lair', x: 27 * T, y: 3 * T, width: 11 * T, height: 4 * T, rotation: 0, visible: true });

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
    { id: 1, name: 'ground', type: 'tilelayer', width: W, height: H, x: 0, y: 0, opacity: 1, visible: true, data: ground },
    { id: 2, name: 'objects', type: 'objectgroup', draworder: 'topdown', x: 0, y: 0, opacity: 1, visible: true, objects },
    { id: 3, name: 'collision', type: 'tilelayer', width: W, height: H, x: 0, y: 0, opacity: 1, visible: true, data: new Array(W * H).fill(0) },
    { id: 4, name: 'zones', type: 'objectgroup', draworder: 'topdown', x: 0, y: 0, opacity: 1, visible: true, objects: zones },
  ],
};
writeFileSync(join(root, 'maps', 'cave.json'), JSON.stringify(map));
console.log(`cave.json: ${W}x${H}, ${objects.length} objects`);
