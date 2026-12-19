import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadContent, type Content } from '../../src/content';
import { createSimulation, type EventMap, type MapSource, type Simulation } from '../../src/sim';

const assets = fileURLToPath(new URL('../../public/assets', import.meta.url));

export function readAsset(rel: string): unknown {
  return JSON.parse(readFileSync(join(assets, rel), 'utf8'));
}

export function caveSource(): MapSource {
  return { id: 'map.cave', map: readAsset('maps/cave.json'), tilesets: { '../tilesets/ground.json': readAsset('tilesets/ground.json') } };
}

export function farmSource(): MapSource {
  return { id: 'map.farm', map: readAsset('maps/farm.json'), tilesets: { '../tilesets/ground.json': readAsset('tilesets/ground.json') } };
}

const T = 16;

type FarmZone = { type: string; x: number; y: number; width?: number; height?: number };
/**
 * Landmarks of the farm map read from its zones, so tests do not hard-code where things are
 * (the farm grows between versions). Tiles: `cart` is the cart tile the shop zone faces, `atCart` the
 * path tile below it; `door` the door zone, `atDoor` the spawn tile in front of it; `field` the field zone.
 */
export function farmPlaces() {
  const map = readAsset('maps/farm.json') as { layers: { name: string; objects?: FarmZone[] }[] };
  const zones = map.layers.find((l) => l.name === 'zones')!.objects!;
  const z = (type: string) => zones.find((o) => o.type === type)!;
  const shop = z('shop');
  const door = z('door');
  const field = z('field');
  const cart = { x: shop.x / T + 1, y: shop.y / T };
  return {
    cart,
    atCart: { x: cart.x, y: cart.y + 1 },
    door: { x: door.x / T, y: door.y / T },
    atDoor: { x: door.x / T, y: door.y / T + 1 },
    field: { x: field.x / T, y: field.y / T, w: field.width! / T, h: field.height! / T },
  };
}

/** One-tile objects in ASCII maps, by character. */
const OBJECT_CHARS: Record<string, string> = {
  T: 'object.tree-oak',
  w: 'object.weed',
  t: 'object.twig',
  o: 'object.stone',
  g: 'object.grass-tall',
  u: 'object.stump',
  A: 'object.tree-apple',
  B: 'object.bush-blackberry',
};
/**
 * Builds a small Tiled map from ASCII rows:
 * `.` grass, `=` path, `~` water, `#` collision, `D` door zone (blocked), `S` spawn point,
 * and one-tile objects: `T` oak tree, `u` stump, `w` weed, `t` twig, `o` stone, `g` tall grass,
 * `A` apple tree, `B` blackberry bush.
 */
export function asciiMap(rows: string[], id = 'map.test'): MapSource {
  const height = rows.length;
  const width = rows[0]!.length;
  const ground: number[] = [];
  const collision: number[] = [];
  const zones: object[] = [];
  const objects: object[] = [];
  let nextId = 1;
  rows.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      ground.push(ch === '=' ? 2 : ch === '~' ? 4 : 1);
      const type = OBJECT_CHARS[ch];
      if (type) objects.push({ id: nextId++, name: '', type, x: x * T + 8, y: y * T + 16, point: true });
      collision.push(ch === '#' || ch === 'D' ? 3 : 0);
      if (ch === 'D') zones.push({ id: nextId++, name: 'door', type: 'door', x: x * T, y: y * T, width: T, height: T });
      if (ch === 'S') zones.push({ id: nextId++, name: 'spawn', type: 'spawn', x: x * T + 8, y: y * T + 12, point: true });
    }),
  );
  const map = {
    orientation: 'orthogonal',
    infinite: false,
    width,
    height,
    tilewidth: T,
    tileheight: T,
    tilesets: [
      {
        firstgid: 1,
        name: 'test',
        image: 'test.png',
        tilewidth: T,
        tileheight: T,
        tilecount: 4,
        columns: 4,
        tiles: [
          { id: 1, properties: [{ name: 'path', type: 'bool', value: true }] },
          { id: 2, properties: [{ name: 'collision', type: 'bool', value: true }] },
          { id: 3, properties: [{ name: 'water', type: 'bool', value: true }, { name: 'collision', type: 'bool', value: true }] },
        ],
      },
    ],
    layers: [
      { type: 'tilelayer', name: 'ground', width, height, data: ground },
      { type: 'objectgroup', name: 'objects', objects },
      { type: 'tilelayer', name: 'collision', width, height, data: collision },
      { type: 'objectgroup', name: 'zones', objects: zones },
    ],
  };
  return { id, map };
}

export function testContent(mapId = 'map.test'): Content {
  const content = loadContent();
  return { ...content, world: { maps: [{ id: mapId, file: 'x.json' }], startMap: mapId, homeMap: mapId, links: [] } };
}

export function simOn(rows: string[], seed = 1): Simulation {
  return createSimulation(testContent(), [asciiMap(rows)], seed);
}

export function farmSim(seed = 1): Simulation {
  return createSimulation(loadContent(), [farmSource()], seed);
}

/** Places the player's feet at the centre-bottom area of a tile. */
export function standOn(sim: Simulation, x: number, y: number, facing: 'down' | 'up' | 'left' | 'right' = 'down'): void {
  Object.assign(sim.state.player, { x: x * T + 8, y: y * T + 12, facing });
}

/** Puts an item in the given slot and selects it if it is on the hotbar. */
export function hold(sim: Simulation, item: string, count = 1, slot = 0): void {
  sim.state.inventory.slots[slot] = { item, count };
  if (slot < sim.content.balance.inventory.hotbarSlots) sim.state.inventory.selected = slot;
}

/** Swings the selected tool at a tile and runs the swing to the end. */
export function swing(sim: Simulation, tile: { x: number; y: number }): ReturnType<Simulation['dispatch']> {
  const r = sim.dispatch({ type: 'useItem', tile });
  runSeconds(sim, sim.content.balance.tools.swingSeconds + 0.05);
  return r;
}

/** Runs whole fixed steps for the given number of simulated seconds. */
export function runSeconds(sim: Simulation, seconds: number): void {
  const steps = Math.round(seconds * 60);
  for (let i = 0; i < steps; i++) sim.step();
}

/** Right click on a tile. */
export function interact(sim: Simulation, tile: { x: number; y: number }): ReturnType<Simulation['dispatch']> {
  return sim.dispatch({ type: 'interact', tile });
}

export function nextDay(sim: Simulation, n = 1): void {
  for (let i = 0; i < n; i++) sim.dispatch({ type: 'debugNextDay' });
}

/** Turns nightly regrowth off so test maps only change by what the test does. */
export function noRegrowth(sim: Simulation): Simulation {
  sim.content.balance.regrowth.spawnsPerNight = { min: 0, max: 0 };
  return sim;
}

/** Collects the payloads of an event. */
export function record<K extends keyof EventMap>(sim: Simulation, type: K): EventMap[K][] {
  const out: EventMap[K][] = [];
  sim.events.on(type, (e) => out.push(e));
  return out;
}
