import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadContent, type Content } from '../../src/content';
import { createSimulation, type MapSource, type Simulation } from '../../src/sim';

const assets = fileURLToPath(new URL('../../public/assets', import.meta.url));

export function readAsset(rel: string): unknown {
  return JSON.parse(readFileSync(join(assets, rel), 'utf8'));
}

export function farmSource(): MapSource {
  return { id: 'map.farm', map: readAsset('maps/farm.json'), tilesets: { '../tilesets/ground.json': readAsset('tilesets/ground.json') } };
}

const T = 16;
/**
 * Builds a small Tiled map from ASCII rows:
 * `.` grass, `=` path, `#` collision, `D` door zone (blocked), `S` spawn point.
 */
export function asciiMap(rows: string[], id = 'map.test'): MapSource {
  const height = rows.length;
  const width = rows[0]!.length;
  const ground: number[] = [];
  const collision: number[] = [];
  const zones: object[] = [];
  let nextId = 1;
  rows.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      ground.push(ch === '=' ? 2 : 1);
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
        tilecount: 3,
        columns: 3,
        tiles: [
          { id: 1, properties: [{ name: 'path', type: 'bool', value: true }] },
          { id: 2, properties: [{ name: 'collision', type: 'bool', value: true }] },
        ],
      },
    ],
    layers: [
      { type: 'tilelayer', name: 'ground', width, height, data: ground },
      { type: 'objectgroup', name: 'objects', objects: [] },
      { type: 'tilelayer', name: 'collision', width, height, data: collision },
      { type: 'objectgroup', name: 'zones', objects: zones },
    ],
  };
  return { id, map };
}

export function testContent(mapId = 'map.test'): Content {
  const content = loadContent();
  return { ...content, world: { maps: [{ id: mapId, file: 'x.json' }], startMap: mapId, homeMap: mapId } };
}

export function simOn(rows: string[], seed = 1): Simulation {
  return createSimulation(testContent(), [asciiMap(rows)], seed);
}

export function farmSim(seed = 1): Simulation {
  return createSimulation(loadContent(), [farmSource()], seed);
}

/** Runs whole fixed steps for the given number of simulated seconds. */
export function runSeconds(sim: Simulation, seconds: number): void {
  const steps = Math.round(seconds * 60);
  for (let i = 0; i < steps; i++) sim.step();
}
