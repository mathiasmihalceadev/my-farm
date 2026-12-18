// Generates PLACEHOLDER art that follows docs/ASSETS.md (sizes, names, sibling JSON).
// Every placeholder image carries a 1 px magenta marker in its top-left corner and is
// listed in public/assets/placeholders.json. Real art replaces these files 1:1.
//
// Usage: node tools/gen-placeholders.mjs
import { PNG } from 'pngjs';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const assets = join(root, 'public', 'assets');
const palette = JSON.parse(readFileSync(join(assets, 'palette.json'), 'utf8'));
const R = palette.ramps;
const OUTLINE = palette.outline;
const generated = [];

// Deterministic RNG so regenerating gives identical files.
let seed = 1234567;
function rnd() {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function hex(c) {
  const n = parseInt(c.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

class Img {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.png = new PNG({ width: w, height: h });
    this.png.data.fill(0);
  }
  px(x, y, color, alpha = 255) {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const [r, g, b] = hex(color);
    const i = (y * this.w + x) * 4;
    this.png.data[i] = r;
    this.png.data[i + 1] = g;
    this.png.data[i + 2] = b;
    this.png.data[i + 3] = alpha;
  }
  get(x, y) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return 0;
    return this.png.data[(y * this.w + x) * 4 + 3];
  }
  rect(x, y, w, h, color) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.px(x + i, y + j, color);
  }
  ellipse(cx, cy, rx, ry, color) {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const dx = (x + 0.5 - cx) / rx;
        const dy = (y + 0.5 - cy) / ry;
        if (dx * dx + dy * dy <= 1) this.px(x, y, color);
      }
  }
  // Shaded blob: light from top-left using a 6-tone ramp.
  blob(cx, cy, rx, ry, ramp) {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const dx = (x + 0.5 - cx) / rx;
        const dy = (y + 0.5 - cy) / ry;
        const d = dx * dx + dy * dy;
        if (d > 1) continue;
        const light = -(dx + dy) * 0.5 + (1 - d) * 0.6 + (rnd() - 0.5) * 0.35;
        const idx = Math.max(1, Math.min(5, Math.round(2.4 + light * 2.4)));
        this.px(x, y, ramp[idx]);
      }
  }
  // Selective outline: dark on bottom/right, softer on top/left.
  outline() {
    const solid = [];
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) solid.push(this.get(x, y) > 0);
    const isSolid = (x, y) => x >= 0 && y >= 0 && x < this.w && y < this.h && solid[y * this.w + x];
    for (let y = 0; y < this.h; y++)
      for (let x = 0; x < this.w; x++) {
        if (isSolid(x, y)) continue;
        if (isSolid(x - 1, y) || isSolid(x, y - 1)) this.px(x, y, OUTLINE);
        else if (isSolid(x + 1, y) || isSolid(x, y + 1)) this.px(x, y, OUTLINE, 150);
      }
  }
  marker() {
    this.px(0, 0, palette.marker);
  }
  save(rel, { mark = true } = {}) {
    if (mark) this.marker();
    const file = join(assets, rel);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, PNG.sync.write(this.png, { colorType: 6 }));
    generated.push(rel);
  }
}

function noiseTile(img, ox, oy, ramp, base, spread) {
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 16; x++) {
      const v = base + Math.round((rnd() - 0.5) * spread);
      img.px(ox + x, oy + y, ramp[Math.max(0, Math.min(5, v))]);
    }
}

// ---------------------------------------------------------------- tileset
const TILES = [
  { name: 'grass' },
  { name: 'grass-2' },
  { name: 'grass-flowers' },
  { name: 'grass-dark' },
  { name: 'path-dirt', props: { path: true } },
  { name: 'water', props: { water: true } },
  { name: 'shore' },
  { name: 'collision', props: { collision: true } },
  { name: 'soil-tilled' },
  { name: 'grass-field' },
];
const COLS = 8;
const ROWS = 2;
const ground = new Img(COLS * 16, ROWS * 16);
TILES.forEach((t, id) => {
  const ox = (id % COLS) * 16;
  const oy = Math.floor(id / COLS) * 16;
  switch (t.name) {
    case 'grass':
      noiseTile(ground, ox, oy, R.grass, 3, 1.6);
      break;
    case 'grass-2':
      noiseTile(ground, ox, oy, R.grass, 3, 1.6);
      for (let k = 0; k < 6; k++) {
        const x = ox + Math.floor(rnd() * 15);
        const y = oy + 1 + Math.floor(rnd() * 14);
        ground.px(x, y, R.grass[5]);
        ground.px(x, y + 1, R.grass[1]);
      }
      break;
    case 'grass-flowers':
      noiseTile(ground, ox, oy, R.grass, 3, 1.6);
      for (let k = 0; k < 4; k++) {
        const x = ox + 2 + Math.floor(rnd() * 12);
        const y = oy + 2 + Math.floor(rnd() * 12);
        ground.px(x, y, k % 2 ? R.leaves[5] : R.whitewash[5]);
      }
      break;
    case 'grass-dark':
      noiseTile(ground, ox, oy, R.grass, 1, 1.6);
      break;
    case 'path-dirt':
      noiseTile(ground, ox, oy, R.soil, 4, 1.4);
      break;
    case 'water':
      noiseTile(ground, ox, oy, R.water, 2, 0.8);
      for (let k = 0; k < 3; k++) {
        const x = ox + 2 + Math.floor(rnd() * 10);
        const y = oy + 2 + Math.floor(rnd() * 12);
        ground.rect(x, y, 3, 1, R.water[4]);
      }
      break;
    case 'shore':
      noiseTile(ground, ox, oy, R.soil, 3, 1.2);
      break;
    case 'collision':
      for (let i = 0; i < 16; i++) {
        ground.px(ox + i, oy + i, R.red[4]);
        ground.px(ox + 15 - i, oy + i, R.red[4]);
      }
      break;
    case 'soil-tilled':
      noiseTile(ground, ox, oy, R.soil, 2, 1);
      for (let y = 3; y < 16; y += 4) ground.rect(ox + 1, oy + y, 14, 1, R.soil[1]);
      break;
    case 'grass-field':
      noiseTile(ground, ox, oy, R.grass, 4, 1.4);
      break;
  }
});
ground.save('tilesets/ground.png');
const tileset = {
  type: 'tileset',
  version: '1.10',
  tiledversion: '1.11.0',
  name: 'ground',
  image: 'ground.png',
  imagewidth: COLS * 16,
  imageheight: ROWS * 16,
  tilewidth: 16,
  tileheight: 16,
  margin: 0,
  spacing: 0,
  columns: COLS,
  tilecount: COLS * ROWS,
  tiles: TILES.map((t, id) => ({
    id,
    type: t.name,
    properties: Object.entries(t.props ?? {}).map(([name, value]) => ({ name, type: 'bool', value })),
  })),
};
writeFileSync(join(assets, 'tilesets', 'ground.json'), JSON.stringify(tileset, null, 2) + '\n');
generated.push('tilesets/ground.json');

// ---------------------------------------------------------------- farmer
// 16x32 frames, rows: walk-down, walk-up, walk-right (left = mirrored right), 4 frames each.
const FW = 16;
const FH = 32;
const farmerRows = ['walk-down', 'walk-up', 'walk-right'];
const farmer = new Img(FW * 4, FH * farmerRows.length);
function drawFarmer(ox, oy, dir, frame) {
  const bob = frame % 2 === 1 ? -1 : 0;
  const step = [0, 1, 0, -1][frame];
  const y0 = oy + bob;
  // legs / boots
  if (dir === 'right') {
    farmer.rect(ox + 6 + step, oy + 25, 3, 5, R.wood[1]);
    farmer.rect(ox + 7 - step, oy + 25, 3, 5, R.wood[2]);
    farmer.rect(ox + 6 + step, oy + 29, 4, 2, OUTLINE);
    farmer.rect(ox + 7 - step, oy + 29, 4, 2, R.wood[0]);
  } else {
    farmer.rect(ox + 5, oy + 25 - Math.max(0, step), 3, 5 + Math.max(0, step), R.wood[2]);
    farmer.rect(ox + 8, oy + 25 - Math.max(0, -step), 3, 5 + Math.max(0, -step), R.wood[2]);
    farmer.rect(ox + 5, oy + 29, 3, 2, R.wood[0]);
    farmer.rect(ox + 8, oy + 29, 3, 2, R.wood[0]);
  }
  // shirt (white ie) with red embroidery, dark vest
  farmer.rect(ox + 4, y0 + 15, 8, 10, R.whitewash[4]);
  farmer.rect(ox + 4, y0 + 15, 1, 10, R.whitewash[5]);
  farmer.rect(ox + 11, y0 + 15, 1, 10, R.whitewash[2]);
  if (dir !== 'up') {
    farmer.rect(ox + 7, y0 + 16, 2, 6, R.red[3]);
    farmer.rect(ox + 4, y0 + 17, 2, 7, R.wood[1]);
    farmer.rect(ox + 10, y0 + 17, 2, 7, R.wood[1]);
  } else {
    farmer.rect(ox + 4, y0 + 16, 8, 8, R.wood[1]);
  }
  farmer.rect(ox + 4, y0 + 23, 8, 2, R.wood[0]); // belt
  // arms swing
  const arm = dir === 'right' ? 0 : step;
  farmer.rect(ox + 3, y0 + 16 + arm, 1, 6, R.whitewash[3]);
  farmer.rect(ox + 12, y0 + 16 - arm, 1, 6, R.whitewash[3]);
  farmer.px(ox + 3, y0 + 22 + arm, R.skin[3]);
  farmer.px(ox + 12, y0 + 22 - arm, R.skin[3]);
  // head
  farmer.rect(ox + 5, y0 + 8, 6, 7, R.skin[3]);
  farmer.rect(ox + 5, y0 + 8, 1, 7, R.skin[4]);
  farmer.rect(ox + 10, y0 + 8, 1, 7, R.skin[2]);
  if (dir === 'down') {
    farmer.px(ox + 6, y0 + 11, OUTLINE);
    farmer.px(ox + 9, y0 + 11, OUTLINE);
    farmer.rect(ox + 7, y0 + 13, 2, 1, R.skin[1]);
  } else if (dir === 'right') {
    farmer.px(ox + 9, y0 + 11, OUTLINE);
    farmer.rect(ox + 5, y0 + 9, 2, 5, R.soil[1]);
  } else {
    farmer.rect(ox + 5, y0 + 9, 6, 5, R.soil[1]);
  }
  // straw hat
  farmer.rect(ox + 2, y0 + 7, 12, 2, R.leaves[4]);
  farmer.rect(ox + 2, y0 + 8, 12, 1, R.leaves[2]);
  farmer.rect(ox + 5, y0 + 3, 6, 4, R.leaves[4]);
  farmer.rect(ox + 5, y0 + 3, 6, 1, R.leaves[5]);
  farmer.rect(ox + 5, y0 + 6, 6, 1, R.red[2]);
}
farmerRows.forEach((row, r) => {
  const dir = row.split('-')[1];
  for (let f = 0; f < 4; f++) drawFarmer(f * FW, r * FH, dir, f);
});
farmer.outline();
farmer.save('sprites/farmer.png');
writeFileSync(
  join(assets, 'sprites', 'farmer.json'),
  JSON.stringify({ frame: [FW, FH], fps: { walk: 8, tool: 12 }, mirrorLeft: true, rows: farmerRows }, null, 2) + '\n',
);
generated.push('sprites/farmer.json');

// ---------------------------------------------------------------- house 96x88 + light
{
  const w = 96;
  const h = 88;
  const img = new Img(w, h);
  const light = new Img(w, h);
  // walls
  img.rect(4, 40, 88, 46, R.whitewash[4]);
  img.rect(4, 40, 2, 46, R.whitewash[5]);
  img.rect(88, 40, 4, 46, R.whitewash[2]);
  img.rect(4, 80, 88, 6, R.stone[3]); // plinth
  img.rect(4, 84, 88, 2, R.stone[1]);
  // porch posts
  for (const x of [8, 56, 84]) img.rect(x, 46, 3, 36, R.wood[3]);
  // roof: wooden shingles
  for (let y = 0; y < 44; y++) {
    const inset = Math.max(0, 22 - Math.floor(y / 2));
    for (let x = inset; x < w - inset; x++) {
      const row = Math.floor(y / 4);
      const shingle = Math.floor((x + (row % 2) * 3) / 6);
      let tone = 3 + ((row + shingle) % 2);
      if (y % 4 === 3) tone = 1;
      if (x < w / 2) tone = Math.min(5, tone + 1);
      img.px(x, y, R.roof[tone]);
    }
  }
  img.rect(0, 40, 96, 3, R.roof[1]);
  // door (tile column 2 of the house = x 32..48)
  img.rect(34, 60, 12, 22, R.wood[2]);
  img.rect(34, 60, 12, 1, R.wood[4]);
  img.rect(39, 60, 1, 22, R.wood[1]);
  img.px(43, 71, R.leaves[4]);
  // windows
  for (const x of [16, 64]) {
    img.rect(x, 54, 14, 14, R.wood[1]);
    img.rect(x + 2, 56, 10, 10, R.water[1]);
    img.rect(x + 6, 56, 1, 10, R.wood[1]);
    img.rect(x + 2, 60, 10, 1, R.wood[1]);
    img.rect(x - 1, 54, 1, 14, R.red[2]);
    img.rect(x + 14, 54, 1, 14, R.red[2]);
    for (let yy = 56; yy < 66; yy++)
      for (let xx = x + 2; xx < x + 12; xx++) if (xx !== x + 6 && yy !== 60) light.px(xx, yy, R.light[4], 230);
  }
  img.outline();
  img.save('sprites/house.png');
  light.save('sprites/house.light.png', { mark: false });
}

// ---------------------------------------------------------------- cart 64x56
{
  const img = new Img(64, 56);
  // awning stripes
  for (let x = 4; x < 60; x++) {
    const stripe = Math.floor((x - 4) / 7) % 2;
    img.rect(x, 4, 1, 10, stripe ? R.red[3] : R.whitewash[4]);
  }
  img.rect(4, 13, 56, 2, R.red[1]);
  img.rect(8, 15, 2, 20, R.wood[2]);
  img.rect(54, 15, 2, 20, R.wood[2]);
  // body
  img.rect(4, 32, 56, 14, R.wood[3]);
  for (let y = 32; y < 46; y += 4) img.rect(4, y, 56, 1, R.wood[1]);
  img.rect(4, 32, 56, 1, R.wood[5]);
  // goods
  img.blob(18, 30, 6, 4, R.leaves);
  img.blob(32, 30, 6, 4, R.red);
  img.blob(46, 30, 6, 4, R.grass);
  // wheels
  for (const cx of [14, 50]) {
    img.ellipse(cx, 48, 7, 7, R.wood[1]);
    img.ellipse(cx, 48, 5, 5, R.wood[3]);
    img.ellipse(cx, 48, 1.5, 1.5, R.wood[0]);
  }
  img.outline();
  img.save('sprites/cart.png');
}

// ---------------------------------------------------------------- trees 48x64
function tree(file, canopy, fruit) {
  const img = new Img(48, 64);
  img.rect(20, 40, 8, 22, R.wood[2]);
  img.rect(20, 40, 2, 22, R.wood[4]);
  img.rect(26, 40, 2, 22, R.wood[1]);
  img.rect(18, 60, 12, 3, R.wood[1]);
  img.blob(24, 26, 21, 18, canopy);
  img.blob(15, 20, 10, 9, canopy);
  img.blob(32, 18, 10, 10, canopy);
  if (fruit) for (let k = 0; k < 7; k++) img.rect(8 + Math.floor(rnd() * 30), 12 + Math.floor(rnd() * 26), 2, 2, fruit);
  img.outline();
  img.save(`sprites/${file}.png`);
}
tree('tree-oak', R.leaves);
tree('tree-apple', R.grass, R.red[3]);

// ---------------------------------------------------------------- small things
{
  const img = new Img(32, 32);
  img.blob(16, 20, 14, 11, R.grass);
  for (let k = 0; k < 10; k++) img.px(4 + Math.floor(rnd() * 24), 11 + Math.floor(rnd() * 16), R.night[1]);
  img.outline();
  img.save('sprites/bush-blackberry.png');
}
{
  const img = new Img(16, 16);
  img.blob(8, 10, 6, 5, R.stone);
  img.outline();
  img.save('sprites/rock-small.png');
}
{
  const img = new Img(32, 32);
  img.blob(16, 18, 14, 12, R.stone);
  img.blob(11, 12, 7, 6, R.stone);
  img.outline();
  img.save('sprites/rock-big.png');
}
{
  const img = new Img(16, 16);
  for (let i = 0; i < 11; i++) img.px(3 + i, 12 - Math.floor(i / 2), R.wood[2]);
  img.px(8, 8, R.wood[3]);
  img.px(8, 7, R.wood[3]);
  img.outline();
  img.save('sprites/twig.png');
}
{
  const img = new Img(16, 16);
  for (let k = 0; k < 5; k++) {
    const x = 3 + k * 2.5;
    for (let y = 0; y < 6 + (k % 2) * 3; y++) img.px(x + (y % 3 === 0 ? 1 : 0), 15 - y, R.grass[k % 2 ? 2 : 4]);
  }
  img.outline();
  img.save('sprites/weed.png');
}
{
  const img = new Img(16, 16);
  for (let k = 0; k < 7; k++) {
    const x = 1 + k * 2;
    for (let y = 0; y < 9 + (k % 3) * 2; y++) img.px(x + (y > 6 ? 1 : 0), 15 - y, R.leaves[k % 2 ? 3 : 4]);
  }
  img.outline();
  img.save('sprites/grass-tall.png');
}

writeFileSync(
  join(assets, 'placeholders.json'),
  JSON.stringify({ note: 'Generated placeholder art (tools/gen-placeholders.mjs). Replace freely; see docs/ASSETS.md.', files: generated }, null, 2) + '\n',
);
console.log(`generated ${generated.length} placeholder files`);
