import { describe, expect, it } from 'vitest';
import { loadContent } from '../../src/content';
import {
  countOf,
  createSimulation,
  fogGrid,
  forageFits,
  generateRegion,
  isExplored,
  loadSavedGame,
  objectAt,
  objectsOf,
  objectTile,
  serializeGame,
  type Simulation,
  type TilesetJson,
} from '../../src/sim';
import { RegionShape } from '../../src/sim/systems/worldgen';
import { nextDay, readAsset, record, farmSource, runSeconds, standOn } from './helpers';

const content = loadContent();
const tileset = readAsset('tilesets/ground.json') as TilesetJson;
const C = 'map.codru';
const region = content.regions.get(C)!;
const biome = content.biomes.get(region.biome)!;
const forage = biome.forage!;
const forageTypes = new Set(forage.entries.map((e) => e.object));
const sources = new Map<number, ReturnType<typeof generateRegion>>();
const world = (seed: number) => {
  if (!sources.has(seed)) sources.set(seed, generateRegion(content, C, seed, tileset));
  return [farmSource(), sources.get(seed)!];
};
const game = (seed = 5) => {
  const sim = createSimulation(content, world(seed), seed);
  sim.step();
  return sim;
};
const finds = (sim: Simulation) => objectsOf(sim, C).filter((o) => forageTypes.has(o.type));

/** Puts the player in the Codru, standing just below a tile, facing it. */
function standBelow(sim: Simulation, tile: { x: number; y: number }): void {
  sim.state.player.mapId = C;
  standOn(sim, tile.x, tile.y + 1, 'up');
}

describe('Codru zones', () => {
  it('trees and plants grow in their zones: willows by the water, nettles and brambles in thickets, boulders on rocky ground, old beeches in deep forest', () => {
    const sim = game(5);
    const shape = new RegionShape(region, biome, 5);
    const zonesOf = (type: string) => new Set(objectsOf(sim, C).filter((o) => o.type === type).map((o) => shape.zone(objectTile(sim, C, o).x, objectTile(sim, C, o).y)));
    expect([...zonesOf('object.tree-willow')].every((z) => z === 'waterside' || z === 'swamp' || z === null)).toBe(true);
    expect(zonesOf('object.bramble')).toEqual(new Set(['thicket']));
    // (the abandoned village's yards grow their own nettles)
    expect(zonesOf('object.nettle')).toEqual(new Set(['thicket', 'village']));
    expect(zonesOf('object.boulder-mossy').has('rocky')).toBe(true);
    expect(zonesOf('object.tree-beech-old-1').has('deep')).toBe(true);
    expect(zonesOf('object.clay-patch')).toEqual(new Set(['waterside']));
  });
});

describe('foraging', () => {
  it('each morning finds appear in the zones they grow in, and yesterday’s go', () => {
    const sim = game(5);
    const shape = new RegionShape(region, biome, 5);
    const today = finds(sim);
    expect(today.length).toBeGreaterThanOrEqual(Math.min(forage.perDay[0], forage.maxOnMap) * 0.8);
    for (const o of today) {
      const entry = forage.entries.find((e) => e.object === o.type)!;
      const t = objectTile(sim, C, o);
      expect(forageFits(entry.where, shape.zone(t.x, t.y)), `${o.type} at ${t.x},${t.y}`).toBe(true);
    }
    const ids = new Set(today.map((o) => o.id));
    nextDay(sim);
    const tomorrow = finds(sim);
    expect(tomorrow.length).toBeGreaterThan(0);
    expect(tomorrow.some((o) => ids.has(o.id))).toBe(false);
  });

  it('the same seed gives the same finds', () => {
    const place = (sim: Simulation) => finds(sim).map((o) => `${o.type}@${o.x},${o.y}`).join('|');
    expect(place(game(9))).toBe(place(game(9)));
  });

  it('a right click picks a find up into the inventory', () => {
    const sim = game(5);
    const find = finds(sim).find((o) => o.type === 'object.forage-chanterelle') ?? finds(sim)[0]!;
    const entry = forage.entries.find((e) => e.object === find.type)!;
    const tile = objectTile(sim, C, find);
    standBelow(sim, tile);
    const got = record(sim, 'foraged');
    expect(sim.dispatch({ type: 'interact', tile }).ok).toBe(true);
    expect(objectAt(sim, C, tile)).toBeUndefined();
    expect(got[0]).toMatchObject({ mapId: C, item: entry.item });
    expect(countOf(sim.state.inventory.slots, entry.item)).toBe(got[0]!.count);
  });

  it('morning finds are gone by noon', () => {
    const sim = game(5);
    const morning = new Set(forage.entries.filter((e) => e.untilMinute !== undefined).map((e) => e.object));
    expect(finds(sim).some((o) => morning.has(o.type))).toBe(true);
    sim.dispatch({ type: 'debugAdvanceTime', minutes: 12 * 60 + 10 - sim.state.time.minute });
    expect(finds(sim).some((o) => morning.has(o.type))).toBe(false);
  });

  it('the death cap is poisonous: eating it takes energy', () => {
    const sim = game(5);
    sim.state.energy.current = 100;
    sim.state.inventory.slots[5] = { item: 'food.deathcap', count: 1 };
    expect(sim.dispatch({ type: 'eat', slot: 5 }).ok).toBe(true);
    expect(sim.state.energy.current).toBe(60);
  });
});

describe('nettles', () => {
  it('walking into nettles stings once per step onto them', () => {
    const sim = game(5);
    const nettle = objectsOf(sim, C).find((o) => o.type === 'object.nettle')!;
    const tile = objectTile(sim, C, nettle);
    sim.state.player.mapId = C;
    sim.state.energy.current = 100;
    const stung = record(sim, 'playerStung');
    standOn(sim, tile.x, tile.y);
    sim.step();
    sim.step();
    expect(sim.state.energy.current).toBe(98);
    expect(stung).toHaveLength(1);
    standOn(sim, tile.x, tile.y - 3);
    sim.step();
    standOn(sim, tile.x, tile.y);
    sim.step();
    expect(stung).toHaveLength(2);
  });
});

describe('map fog', () => {
  it('the Codru starts fogged and clears around the player; the farm has no fog; it survives saving', () => {
    const sim = game(5);
    expect(fogGrid(sim, 'map.farm')).toBeNull();
    expect(isExplored(sim, 'map.farm', 3, 3)).toBe(true);
    const z = sim.maps.get(C).zones.find((q) => q.name === 'from-farm')!;
    const at = { x: z.x / 16, y: z.y / 16 };
    expect(isExplored(sim, C, at.x, at.y)).toBe(false);
    const explored = record(sim, 'mapExplored');
    sim.state.player.mapId = C;
    standOn(sim, at.x, at.y);
    runSeconds(sim, 0.1);
    expect(explored.length).toBe(1);
    expect(isExplored(sim, C, at.x, at.y)).toBe(true);
    expect(isExplored(sim, C, at.x + 8, at.y - 5)).toBe(true);
    expect(isExplored(sim, C, at.x, at.y - 40)).toBe(false);
    const { sim: back } = loadSavedGame(content, world(5), serializeGame(sim));
    expect(isExplored(back, C, at.x, at.y)).toBe(true);
    expect(isExplored(back, C, at.x, at.y - 40)).toBe(false);
  });
});

describe('wild fruit bushes', () => {
  it('blueberry bushes in the Codru fruit after a few days and are picked with a right click', () => {
    const sim = game(5);
    const bush = objectsOf(sim, C).find((o) => o.type === 'object.bush-blueberry')!;
    for (let d = 0; d < 6; d++) nextDay(sim);
    expect(bush.fruit).toBeGreaterThan(0);
    const tile = objectTile(sim, C, bush);
    standBelow(sim, tile);
    const fruit = bush.fruit!;
    expect(sim.dispatch({ type: 'interact', tile }).ok).toBe(true);
    expect(countOf(sim.state.inventory.slots, 'food.blueberry')).toBe(fruit);
  });
});
