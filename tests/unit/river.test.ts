import { describe, expect, it } from 'vitest';
import { loadContent } from '../../src/content';
import { createSimulation, generateRegion, objectsOf, type Simulation, type TilesetJson } from '../../src/sim';
import { reachableTiles } from '../../src/sim/systems/npcs';
import { RegionShape } from '../../src/sim/systems/worldgen';
import { caveSource, farmSource, readAsset } from './helpers';

const content = loadContent();
const tileset = readAsset('tilesets/ground.json') as TilesetJson;
const C = 'map.codru';
const region = content.regions.get(C)!;
const biome = content.biomes.get(region.biome)!;
const SEEDS = [1, 5, 7, 9, 777];

function game(seed: number): Simulation {
  const sim = createSimulation(loadContent(), [farmSource(), generateRegion(content, C, seed, tileset), caveSource()], seed);
  sim.step();
  return sim;
}

describe('the Codru stream', () => {
  it('runs unbroken from the north edge to the south edge: every row has water touching the row above', () => {
    for (const seed of SEEDS) {
      const shape = new RegionShape(region, biome, seed);
      let prev: number[] = [];
      for (let y = 0; y < shape.height; y++) {
        const row: number[] = [];
        for (let x = 0; x < shape.width; x++) if (shape.isStream(x, y)) row.push(x);
        expect(row.length, `seed ${seed} row ${y}`).toBeGreaterThan(0);
        if (y > 0) expect(row.some((x) => prev.includes(x)), `seed ${seed} row ${y} touches row ${y - 1}`).toBe(true);
        prev = row;
      }
    }
  });

  it('is never forded by the trail', () => {
    for (const seed of SEEDS) {
      const shape = new RegionShape(region, biome, seed);
      for (let y = 0; y < shape.height; y++) for (let x = 0; x < shape.width; x++) if (shape.isTrail(x, y)) expect(shape.isStream(x, y), `seed ${seed} ${x},${y}`).toBe(false);
    }
  });

  it('can be crossed only on the bridge, once it is repaired', { timeout: 20_000 }, () => {
    for (const seed of [5, 777]) {
      const sim = game(seed);
      const shape = new RegionShape(region, biome, seed);
      const map = sim.maps.get(C);
      const at = sim.state.places.at['site.bridge'];
      expect(at, `seed ${seed}: the bridge has a spot`).toBeTruthy();
      // the far bank, level with the bridge
      const bridge = objectsOf(sim, C).find((o) => o.id === at!.objectId)!;
      const by = Math.floor((bridge.y - 24) / 16);
      let east = Math.floor(bridge.x / 16) + 4;
      while (map.blocked[by * map.width + east] && east < map.width - 1) east++;
      const before = reachableTiles(map);
      expect(before[by * map.width + east], `seed ${seed}: far bank before the repair`).toBe(0);
      // nowhere east of the stream is reachable
      for (let y = 0; y < map.height; y += 7)
        for (let x = 0; x < map.width; x += 7) {
          let water = false;
          for (let k = x - 1; k >= 0 && !water; k--) water = shape.isStream(k, y);
          if (water && before[y * map.width + x]) throw new Error(`seed ${seed}: ${x},${y} beyond the stream is reachable`);
        }
      Object.assign(sim.state.player, { mapId: C, x: bridge.x - 40, y: bridge.y - 12 });
      sim.state.inventory.slots[0] = { item: 'item.plank-beech', count: 12 };
      sim.state.inventory.slots[1] = { item: 'item.fiber', count: 6 };
      expect(sim.dispatch({ type: 'repairPlace', place: 'site.bridge' }).ok).toBe(true);
      expect(reachableTiles(sim.maps.get(C))[by * map.width + east], `seed ${seed}: far bank after the repair`).toBe(1);
    }
  });
});
