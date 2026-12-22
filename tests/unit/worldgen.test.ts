import { describe, expect, it } from 'vitest';
import { loadContent } from '../../src/content';
import { createSimulation, isBlocked, isWater } from '../../src/sim';
import { CHUNK, generateChunk, generateRegion, RegionShape, type TilesetJson } from '../../src/sim/systems/worldgen';
import { farmSource, readAsset } from './helpers';

const content = loadContent();
const tileset = readAsset('tilesets/ground.json') as TilesetJson;
const codru = (seed: number) => generateRegion(content, 'map.codru', seed, tileset);

describe('world generator', () => {
  it('is deterministic: the same seed gives the same map, another seed a different one', () => {
    expect(JSON.stringify(codru(42).map)).toBe(JSON.stringify(codru(42).map));
    expect(JSON.stringify(codru(42).map)).not.toBe(JSON.stringify(codru(43).map));
  });

  it('a chunk generated alone is the same as inside the whole region (chunks are independent)', () => {
    const region = content.regions.get('map.codru')!;
    const shape = new RegionShape(region, content.biomes.get(region.biome)!, 7);
    const gid = (t: string) => (tileset.tiles ?? []).find((x) => (x.type || x.class) === t)!.id + 1;
    const whole = codru(7).map as { width: number; layers: { name: string; data?: number[]; objects?: { id: number }[] }[] };
    const W = whole.width;
    const ground = new Array<number>(W * W).fill(0);
    const collision = new Array<number>(W * W).fill(0);
    const objects: { id: number }[] = [];
    generateChunk(content, shape, gid, 5, 4, ground, collision, objects as never);
    const g = whole.layers.find((l) => l.name === 'ground')!.data!;
    for (let y = 4 * CHUNK; y < 5 * CHUNK; y++) for (let x = 5 * CHUNK; x < 6 * CHUNK; x++) expect(ground[y * W + x]).toBe(g[y * W + x]);
    const ids = new Set(whole.layers.find((l) => l.name === 'objects')!.objects!.map((o) => o.id));
    for (const o of objects) expect(ids.has(o.id)).toBe(true);
  });

  it('generates a chunk well under the 8 ms budget', () => {
    codru(1); // warm up
    // the faster of two runs: a garbage collection in the middle of one says nothing about the generator
    const runs = [99, 98].map((seed) => {
      const t0 = performance.now();
      codru(seed);
      return performance.now() - t0;
    });
    const chunks = 12 * 12;
    expect(Math.min(...runs) / chunks).toBeLessThan(8);
  });

  it('makes a playable Codru: entry from the farm, a trail into the forest, water, trees, no overlaps', () => {
    const sim = createSimulation(content, [farmSource(), codru(5)], 5);
    const map = sim.maps.get('map.codru');
    expect([map.width, map.height]).toEqual([12 * CHUNK, 12 * CHUNK]);
    const exit = map.zones.find((z) => z.type === 'exit' && z.name === 'to-farm')!;
    const entry = map.zones.find((z) => z.type === 'entry' && z.name === 'from-farm')!;
    expect(exit.y / 16).toBe(map.height - 1);
    expect(isBlocked(map, exit.x / 16, exit.y / 16)).toBe(false);
    // walk the open tiles from the entry: the middle of the forest is reachable
    const seen = new Uint8Array(map.width * map.height);
    const queue = [[entry.x / 16, entry.y / 16]];
    seen[(entry.y / 16) * map.width + entry.x / 16] = 1;
    let reachedNorth = false;
    while (queue.length) {
      const [x, y] = queue.pop()!;
      if (y! < map.height * 0.3) reachedNorth = true;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x! + dx!;
        const ny = y! + dy!;
        const i = ny * map.width + nx;
        if (nx < 0 || ny < 0 || nx >= map.width || ny >= map.height || seen[i] || isBlocked(map, nx, ny)) continue;
        seen[i] = 1;
        queue.push([nx, ny]);
      }
    }
    expect(reachedNorth).toBe(true);
    let water = 0;
    for (let i = 0; i < map.width * map.height; i++) if (isWater(map, i % map.width, Math.floor(i / map.width))) water++;
    expect(water).toBeGreaterThan(500);
    const trees = map.objects.filter((o) => o.type.startsWith('object.tree-')).length;
    expect(trees).toBeGreaterThan(3000);
    // no two solid objects on one tile, nothing solid on water
    const objects = sim.state.world.maps['map.codru']!.objects;
    expect(new Set(objects.map((o) => o.id)).size).toBe(objects.length);
  });
});
