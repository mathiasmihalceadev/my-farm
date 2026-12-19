import { describe, expect, it } from 'vitest';
import { loadContent } from '../../src/content';
import { countOf, createSimulation, generateRegion, objectsOf, type Simulation, type TilesetJson } from '../../src/sim';
import { honeyAt } from '../../src/sim/systems/bees';
import { addObject, objectAt } from '../../src/sim/systems/world';
import { caveSource, farmSource, hold, interact, nextDay, noRegrowth, readAsset, record, simOn, standOn } from './helpers';

const ROWS = ['............', '............', '.....S......', '............', '............', '............', '............', '............'];

function hive(sim: Simulation, x = 5, y = 4) {
  const o = addObject(sim, 'map.test', 'object.hive', { x, y })!;
  standOn(sim, x, y + 1, 'up');
  return o;
}

describe('bees', () => {
  it('a colony moves into an empty hive, which fills every 3 days and gives honey and sometimes wax', () => {
    const sim = noRegrowth(simOn(ROWS));
    const o = hive(sim);
    hold(sim, 'item.bee-colony');
    const colonized = record(sim, 'hiveColonized');
    sim.dispatch({ type: 'useItem', tile: { x: 5, y: 4 } });
    sim.step();
    expect(colonized).toHaveLength(1);
    expect(objectAt(sim, 'map.test', { x: 5, y: 4 })!.type).toBe('object.hive-bees');
    expect(countOf(sim.state.inventory.slots, 'item.bee-colony')).toBe(0);
    nextDay(sim, 2);
    expect(objectAt(sim, 'map.test', { x: 5, y: 4 })!.type).toBe('object.hive-bees');
    nextDay(sim);
    expect(objectAt(sim, 'map.test', { x: 5, y: 4 })!.type).toBe('object.hive-full');
    standOn(sim, 5, 5, 'up');
    const got = record(sim, 'honeyHarvested');
    interact(sim, { x: 5, y: 4 });
    expect(got[0]!.honey).toBe('honey.wildflower');
    expect(countOf(sim.state.inventory.slots, 'honey.wildflower')).toBe(1);
    expect(objectAt(sim, 'map.test', { x: 5, y: 4 })!.type).toBe('object.hive-bees');
    expect(o.id).toBe(objectAt(sim, 'map.test', { x: 5, y: 4 })!.id);
  });

  it('the honey takes after what grows within reach: acacia first, then sunflowers, then wildflowers', () => {
    const sim = noRegrowth(simOn(ROWS));
    const o = hive(sim, 2, 2);
    expect(honeyAt(sim, 'map.test', o)).toBe('honey.wildflower');
    sim.state.farming.maps['map.test'] ??= { soil: {} } as never;
    const soil = sim.state.farming.maps['map.test']!.soil;
    soil['6,3'] = { x: 6, y: 3, watered: false, crop: { id: 'crop.sunflower', stage: 0, days: 0 } } as never;
    expect(honeyAt(sim, 'map.test', o)).toBe('honey.sunflower');
    addObject(sim, 'map.test', 'object.tree-acacia', { x: 7, y: 6 });
    expect(honeyAt(sim, 'map.test', o)).toBe('honey.acacia');
  });

  it('a wild hive gives honeycomb once a day (the bees sting), or with a swarm box its colony', () => {
    const sim = noRegrowth(simOn(ROWS));
    addObject(sim, 'map.test', 'object.wild-hive', { x: 5, y: 4 });
    standOn(sim, 5, 5, 'up');
    const energy = sim.state.energy.current;
    const robbed = record(sim, 'wildHiveRobbed');
    interact(sim, { x: 5, y: 4 });
    interact(sim, { x: 5, y: 4 });
    expect(robbed.map((r) => r.empty)).toEqual([false, true]);
    expect(countOf(sim.state.inventory.slots, 'item.honeycomb')).toBe(2);
    expect(sim.state.energy.current).toBeLessThan(energy);
    hold(sim, 'item.swarm-box', 1, 3);
    const caught = record(sim, 'swarmCaught');
    interact(sim, { x: 5, y: 4 });
    expect(caught).toHaveLength(1);
    expect(countOf(sim.state.inventory.slots, 'item.bee-colony')).toBe(1);
    expect(countOf(sim.state.inventory.slots, 'item.swarm-box')).toBe(0);
    expect(objectsOf(sim, 'map.test').some((x) => x.type === 'object.wild-hive')).toBe(false);
  });

  it('honey is food, wax makes candles and honey pie is baked with any honey', () => {
    const c = loadContent();
    expect(c.items.get('honey.acacia')!.energy).toBeGreaterThan(c.items.get('honey.wildflower')!.energy!);
    expect(c.recipes.get('recipe.candle')!.inputs).toContainEqual({ item: 'item.beeswax', count: 2 });
    expect(c.recipes.get('recipe.honey-pie')!.inputs).toContainEqual({ tag: 'honey', count: 1 });
    expect(c.shops.get('shop.merchant')!.stock).toEqual(expect.arrayContaining(['sapling.acacia', 'item.swarm-box']));
  });
});

describe('daily surprises', () => {
  const content = loadContent();
  const tileset = readAsset('tilesets/ground.json') as TilesetJson;
  const codru = generateRegion(content, 'map.codru', 7, tileset);
  const game = () => createSimulation(loadContent(), [farmSource(), codru, caveSource()], 7);
  const active = (sim: Simulation, id: string) => sim.state.surprises.active.filter((a) => a.id === id);

  it('a storm brings a tree down across the trail; it stays a few days, then is cleared', () => {
    const sim = game();
    sim.content.surprises.get('surprise.wild-hive')!.chance = 0;
    sim.state.weather.today = 'rain';
    sim.content.surprises.get('surprise.fallen-tree')!.afterRain = 1;
    const seen = record(sim, 'surpriseAppeared');
    nextDay(sim);
    const tree = active(sim, 'surprise.fallen-tree');
    expect(tree).toHaveLength(1);
    const o = objectsOf(sim, 'map.codru').find((x) => x.id === tree[0]!.objectId)!;
    expect(o.type).toBe('object.tree-fallen');
    expect(seen[0]!.mapId).toBe('map.codru');
    sim.content.surprises.get('surprise.fallen-tree')!.afterRain = 0;
    sim.content.surprises.get('surprise.fallen-tree')!.chance = 0;
    nextDay(sim, 3);
    expect(active(sim, 'surprise.fallen-tree')).toHaveLength(0);
    expect(objectsOf(sim, 'map.codru').some((x) => x.id === o.id)).toBe(false);
  });

  it('a sunny day after rain hides the rainbow treasure for one day; a right click takes it', () => {
    const sim = game();
    for (const s of sim.content.surprises.values()) if (s.id !== 'surprise.rainbow') s.chance = s.afterRain = 0;
    sim.content.balance.weather.rainChance = 0;
    sim.state.weather.today = 'rain';
    nextDay(sim);
    const [r] = active(sim, 'surprise.rainbow');
    expect(r).toBeTruthy();
    const o = objectsOf(sim, 'map.codru').find((x) => x.id === r!.objectId)!;
    sim.dispatch({ type: 'debugTravel', mapId: 'map.codru' });
    sim.step();
    standOn(sim, Math.floor(o.x / 16), Math.floor(o.y / 16), 'up');
    const money = sim.state.economy.money;
    const found = record(sim, 'surpriseFound');
    interact(sim, { x: Math.floor(o.x / 16), y: Math.floor((o.y - 1) / 16) });
    expect(found).toHaveLength(1);
    expect(sim.state.economy.money).toBe(money + 300);
    expect(active(sim, 'surprise.rainbow')).toHaveLength(0);
  });
});
