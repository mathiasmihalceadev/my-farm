import { describe, expect, it } from 'vitest';
import { loadContent } from '../../src/content';
import {
  castTarget,
  countOf,
  createSimulation,
  fishTable,
  generateRegion,
  loadSavedGame,
  serializeGame,
  waterKindAt,
  type Simulation,
  type TilesetJson,
} from '../../src/sim';
import { RegionShape } from '../../src/sim/systems/worldgen';
import { asciiMap, farmSource, hold, readAsset, record, runSeconds, standOn, testContent } from './helpers';

const POND = ['#########', '#S......#', '#.......#', '#..~~~~.#', '#..~~~~.#', '#########'];

/** A test map with a pond the fish of the farm pond live in; the player stands above it with a rod. */
function pondSim(seed = 3, rod = 'tool.fishing-rod'): Simulation {
  const content = testContent();
  content.fishing.waters.unshift({ map: 'map.test', kind: 'pond' });
  const sim = createSimulation(content, [asciiMap(POND)], seed);
  standOn(sim, 4, 2, 'down');
  hold(sim, rod, 1, 0);
  return sim;
}

/** Casts and waits until something bites. */
function untilBite(sim: Simulation): void {
  expect(sim.dispatch({ type: 'fish' }).ok).toBe(true);
  for (let i = 0; i < 60 * 30 && sim.state.fishing.action?.phase !== 'bite'; i++) sim.step();
  expect(sim.state.fishing.action?.phase).toBe('bite');
}

describe('fishing: casting', () => {
  it('casts to the farthest water ahead within reach, costs energy and holds the player still', () => {
    const sim = pondSim();
    const casts = record(sim, 'lineCast');
    const landed = record(sim, 'bobberLanded');
    const before = sim.state.energy.current;
    expect(sim.dispatch({ type: 'fish' }).ok).toBe(true);
    expect(casts[0]).toMatchObject({ tile: { x: 4, y: 4 }, water: 'pond' });
    expect(sim.state.energy.current).toBe(before - sim.content.fishing.rules.castEnergy);
    sim.dispatch({ type: 'move', dir: { x: 1, y: 0 } });
    const x = sim.state.player.x;
    runSeconds(sim, sim.content.fishing.rules.castSeconds + 0.05);
    expect(sim.state.player.x).toBe(x);
    expect(landed).toHaveLength(1);
    expect(sim.state.fishing.action?.phase).toBe('waiting');
  });

  it('a clicked water tile within reach is where the bobber goes; elsewhere it follows the click direction', () => {
    const c = loadContent();
    const sim = pondSim();
    const map = sim.maps.get('map.test');
    expect(castTarget(c, map, { x: 4, y: 2 }, 'down', { x: 6, y: 3 })).toEqual({ x: 6, y: 3 });
    // far away to the south-east: the farthest water tile on the diagonal within 3 tiles
    expect(castTarget(c, map, { x: 2, y: 1 }, 'left', { x: 8, y: 7 })).toEqual({ x: 5, y: 4 });
    expect(castTarget(c, map, { x: 4, y: 2 }, 'up')).toBeNull();
    standOn(sim, 4, 2, 'up');
    expect(sim.dispatch({ type: 'fish' })).toEqual({ ok: false, reason: 'noWater' });
  });

  it('only with a rod and some energy; a rod is not swung like a tool', () => {
    const sim = pondSim();
    expect(sim.dispatch({ type: 'useItem', tile: { x: 4, y: 3 } })).toEqual({ ok: false, reason: 'useFishCommand' });
    sim.dispatch({ type: 'debugSetEnergy', value: 0 });
    expect(sim.dispatch({ type: 'fish' })).toEqual({ ok: false, reason: 'noEnergy' });
    hold(sim, 'tool.hoe', 1, 0);
    expect(sim.dispatch({ type: 'fish' })).toEqual({ ok: false, reason: 'noRod' });
  });

  it('water without fish (a map not listed in fishing.json) cannot be fished', () => {
    const sim = createSimulation(testContent(), [asciiMap(POND)], 1);
    standOn(sim, 4, 2, 'down');
    hold(sim, 'tool.fishing-rod', 1, 0);
    expect(sim.dispatch({ type: 'fish' })).toEqual({ ok: false, reason: 'noFish' });
  });

  it('pressing again while waiting reels the line in; switching items pulls it out too', () => {
    const sim = pondSim();
    sim.dispatch({ type: 'fish' });
    runSeconds(sim, 1);
    expect(sim.dispatch({ type: 'fish' }).ok).toBe(true);
    expect(sim.state.fishing.action).toBeNull();
    sim.dispatch({ type: 'fish' });
    runSeconds(sim, 1);
    sim.dispatch({ type: 'selectSlot', index: 3 });
    sim.step();
    expect(sim.state.fishing.action).toBeNull();
  });
});

describe('fishing: bite and mini-game', () => {
  it('a bite not struck in time gets away', () => {
    const sim = pondSim();
    const escaped = record(sim, 'fishEscaped');
    untilBite(sim);
    runSeconds(sim, sim.content.fishing.rules.biteWindowSeconds + 0.1);
    expect(escaped).toEqual([expect.objectContaining({ reason: 'missed' })]);
    expect(sim.state.fishing.action).toBeNull();
  });

  it('keeping the fish in the bar catches it, gives the fish and remembers the biggest', () => {
    const sim = pondSim();
    sim.content.fishing.rules.junkChance = 0;
    sim.content.fishing.rods[0]!.bar = 0.99; // the bar covers the whole meter
    const caught = record(sim, 'fishCaught');
    untilBite(sim);
    expect(sim.dispatch({ type: 'fish' }).ok).toBe(true);
    expect(sim.state.fishing.action?.phase).toBe('reeling');
    runSeconds(sim, 4);
    expect(caught).toHaveLength(1);
    const { item, size, first, record: isRecord } = caught[0]!;
    expect(item).toMatch(/^fish\./);
    const def = sim.content.fish.get(item)!;
    expect(size).toBeGreaterThanOrEqual(def.size[0]);
    expect(size).toBeLessThanOrEqual(def.size[1]);
    expect([first, isRecord]).toEqual([true, true]);
    expect(countOf(sim.state.inventory.slots, item)).toBe(1);
    expect(sim.state.fishing.records[item]).toEqual({ caught: 1, biggest: size });
  });

  it('a fish that stays out of the bar escapes', () => {
    const sim = pondSim();
    sim.content.fishing.rules.junkChance = 0;
    sim.content.fishing.rods[0]!.bar = 0.01;
    const escaped = record(sim, 'fishEscaped');
    untilBite(sim);
    sim.dispatch({ type: 'fish' });
    runSeconds(sim, 6);
    expect(escaped).toEqual([expect.objectContaining({ reason: 'lost' })]);
  });

  it('holding lifts the bar, letting go drops it back', () => {
    const sim = pondSim();
    sim.content.fishing.rules.junkChance = 0;
    untilBite(sim);
    sim.dispatch({ type: 'fish' });
    sim.dispatch({ type: 'reel', hold: true });
    runSeconds(sim, 0.4);
    const up = sim.state.fishing.action?.reel?.bar ?? 0;
    expect(up).toBeGreaterThan(0.1);
    sim.dispatch({ type: 'reel', hold: false });
    runSeconds(sim, 1.5);
    expect(sim.state.fishing.action?.reel?.bar ?? 0).toBeLessThan(up);
  });

  it('junk comes up at once on the strike and is not a record', () => {
    const sim = pondSim();
    sim.content.fishing.rules.junkChance = 1;
    const caught = record(sim, 'fishCaught');
    untilBite(sim);
    sim.dispatch({ type: 'fish' });
    expect(caught[0]).toMatchObject({ junk: true });
    expect(caught[0]!.item).toMatch(/^junk\./);
    expect(sim.state.fishing.records).toEqual({});
  });

  it('bait makes bites come sooner and one is used per hooked fish', () => {
    const sim = pondSim();
    sim.content.fishing.rules.junkChance = 0;
    sim.state.inventory.slots[5] = { item: 'item.bait', count: 3 };
    sim.dispatch({ type: 'fish' });
    runSeconds(sim, sim.content.fishing.rules.castSeconds + 0.05);
    const r = sim.content.fishing.rules;
    expect(sim.state.fishing.action!.waitFor).toBeLessThanOrEqual(r.biteSeconds[1] * r.baitMultiplier);
    for (let i = 0; i < 60 * 30 && sim.state.fishing.action?.phase !== 'bite'; i++) sim.step();
    sim.dispatch({ type: 'fish' });
    expect(countOf(sim.state.inventory.slots, 'item.bait')).toBe(2);
  });

  it('is deterministic: the same seed and inputs catch the same fish', () => {
    const run = () => {
      const sim = pondSim(11);
      sim.content.fishing.rods[0]!.bar = 0.99;
      const caught = record(sim, 'fishCaught');
      for (let n = 0; n < 3; n++) {
        untilBite(sim);
        sim.dispatch({ type: 'fish' });
        runSeconds(sim, 4);
      }
      return caught.map((c) => `${c.item}:${c.size}`);
    };
    expect(run()).toEqual(run());
  });

  it('records are saved, the line in the water is not', () => {
    const sim = pondSim();
    sim.state.fishing.records['fish.carp'] = { caught: 2, biggest: 61 };
    sim.dispatch({ type: 'fish' });
    const save = serializeGame(sim);
    const loaded = loadSavedGame(sim.content, [asciiMap(POND)], save).sim;
    expect(loaded.state.fishing.records).toEqual({ 'fish.carp': { caught: 2, biggest: 61 } });
    expect(loaded.state.fishing.action).toBeNull();
  });
});

describe('fishing: which fish bite', () => {
  const c = loadContent();
  const items = (water: string, minute: number, weather = 'sunny', baited = false, records = {}) =>
    fishTable(c, water, minute, weather, baited, records)
      .map((f) => f.item)
      .sort();

  it('the pond has carp-like fish; pike come with rain', () => {
    expect(items('pond', 480)).toEqual(['fish.bream', 'fish.carp', 'fish.crucian-carp', 'fish.perch']);
    expect(items('pond', 480, 'rain')).toContain('fish.pike');
  });

  it('the stream has its own fish, grayling only on sunny mornings, barbel in the evening', () => {
    expect(items('stream', 480)).toEqual(['fish.chub', 'fish.grayling', 'fish.trout']);
    expect(items('stream', 480, 'rain')).not.toContain('fish.grayling');
    expect(items('stream', 1200)).toEqual(['fish.barbel', 'fish.chub']);
  });

  it('catfish bite in the lake at night; the old catfish needs rain, bait and is caught once', () => {
    expect(items('lake', 1260)).toContain('fish.catfish');
    expect(items('lake', 900)).not.toContain('fish.catfish');
    expect(items('lake', 1380, 'rain')).not.toContain('fish.catfish-legendary');
    expect(items('lake', 1380, 'rain', true)).toContain('fish.catfish-legendary');
    expect(items('lake', 1380, 'rain', true, { 'fish.catfish-legendary': { caught: 1, biggest: 250 } })).not.toContain('fish.catfish-legendary');
  });

  it('the farm pond is a pond; the Codru lake is a lake and the stream a stream', () => {
    const farm = createSimulation(c, [farmSource()], 1);
    const fm = farm.maps.get('map.farm');
    let pond = null as { x: number; y: number } | null;
    for (let y = 0; y < fm.height && !pond; y++) for (let x = 0; x < fm.width && !pond; x++) if (fm.water[y * fm.width + x]) pond = { x, y };
    expect(waterKindAt(c, fm, pond!)).toBe('pond');

    const tileset = readAsset('tilesets/ground.json') as TilesetJson;
    const seed = 5;
    const sim = createSimulation(c, [farmSource(), generateRegion(c, 'map.codru', seed, tileset)], seed);
    const map = sim.maps.get('map.codru');
    const region = c.regions.get('map.codru')!;
    const shape = new RegionShape(region, c.biomes.get(region.biome)!, seed);
    const kinds = new Set<string>();
    for (let y = 0; y < map.height; y += 2)
      for (let x = 0; x < map.width; x += 2) {
        if (!map.water[y * map.width + x]) continue;
        const kind = waterKindAt(c, map, { x, y });
        if (shape.isLake(x, y)) expect(kind).toBe('lake');
        kinds.add(kind!);
      }
    expect([...kinds].sort()).toEqual(['lake', 'stream']);
  });
});
