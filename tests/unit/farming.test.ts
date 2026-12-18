import { describe, expect, it } from 'vitest';
import { loadContent } from '../../src/content';
import { canRegrowAt } from '../../src/sim/systems/clearing';
import { countOf, createSimulation, cropStage, isFreeGround, objectAt, soilAt, toolCharge, type Simulation } from '../../src/sim';
import { asciiMap, hold, simOn, standOn, swing, testContent } from './helpers';

const M = 'map.test';
const FIELD = ['S......', '.......', '.......', '...=...', '......~'];
const count = (sim: Simulation, item: string) => countOf(sim.state.inventory.slots, item);

function nextDay(sim: Simulation): void {
  sim.dispatch({ type: 'debugNextDay' });
}

/** Tills a tile with the hoe in slot 0 (player must stand next to it). */
function till(sim: Simulation, tile: { x: number; y: number }) {
  hold(sim, 'tool.hoe', 1, 0);
  return swing(sim, tile);
}

function plant(sim: Simulation, seed: string, tile: { x: number; y: number }) {
  hold(sim, seed, 5, 4);
  return sim.dispatch({ type: 'useItem', tile });
}

function water(sim: Simulation, tile: { x: number; y: number }) {
  sim.state.inventory.selected = 2; // the starting watering can
  return swing(sim, tile);
}

/** Sunny every day unless a test asks for rain. */
function sim(rows = FIELD, rainChance = 0, soilRevertDays?: number): Simulation {
  const content = testContent();
  const balance = {
    ...content.balance,
    weather: { ...content.balance.weather, rainChance },
    farming: { soilRevertDays: soilRevertDays ?? content.balance.farming.soilRevertDays },
  };
  return createSimulation({ ...content, balance }, [asciiMap(rows)], 1);
}

describe('tilling', () => {
  it('the hoe tills free grass, costs energy and makes the tile occupied', () => {
    const s = sim();
    standOn(s, 2, 1);
    const tile = { x: 3, y: 1 };
    expect(isFreeGround(s, M, tile)).toBe(true);
    till(s, tile);
    expect(soilAt(s, M, tile)).toMatchObject({ wet: false, crop: null });
    expect(isFreeGround(s, M, tile)).toBe(false);
    expect(s.state.energy.current).toBe(150 - 2);
  });

  it('does not till paths, water, obstacles, other soil or outside the map', () => {
    const s = simOn(['S.w', '.=.', '..~']);
    standOn(s, 1, 1);
    hold(s, 'tool.hoe');
    swing(s, { x: 2, y: 2 }); // water
    expect(soilAt(s, M, { x: 2, y: 2 })).toBeUndefined();
    swing(s, { x: 2, y: 0 }); // weed: the hoe clears it, does not till under it
    expect(objectAt(s, M, { x: 2, y: 0 })).toBeUndefined();
    expect(soilAt(s, M, { x: 2, y: 0 })).toBeUndefined();
    standOn(s, 0, 1);
    swing(s, { x: 1, y: 1 }); // path
    expect(soilAt(s, M, { x: 1, y: 1 })).toBeUndefined();
    swing(s, { x: -1, y: 1 }); // outside the map
    expect(soilAt(s, M, { x: -1, y: 1 })).toBeUndefined();
    expect(Object.keys(s.state.farming.maps[M]!.soil)).toEqual([]);
  });

  it('untouched tilled soil goes back to grass after a few nights; soil with a crop stays', () => {
    const s = sim();
    const days = s.content.balance.farming.soilRevertDays;
    standOn(s, 2, 1);
    till(s, { x: 3, y: 1 });
    till(s, { x: 1, y: 1 });
    plant(s, 'seed.radish', { x: 1, y: 1 });
    for (let d = 0; d < days - 1; d++) nextDay(s);
    expect(soilAt(s, M, { x: 3, y: 1 })).toBeDefined();
    nextDay(s);
    expect(soilAt(s, M, { x: 3, y: 1 })).toBeUndefined();
    expect(isFreeGround(s, M, { x: 3, y: 1 })).toBe(true);
    for (let d = 0; d < 10; d++) nextDay(s);
    expect(soilAt(s, M, { x: 1, y: 1 })?.crop?.id).toBe('crop.radish');
  });

  it('weeds, stones and twigs never appear on tilled soil', () => {
    const rows = ['S....', '.....', '.....'];
    const s = sim(rows, 0, 999);
    // Till every free tile except the spawn corner.
    const tilled: { x: number; y: number }[] = [];
    for (let y = 0; y < 3; y++)
      for (let x = 0; x < 5; x++) {
        if (x <= 1 && y <= 1) continue;
        standOn(s, Math.max(0, x - 1), y);
        if (x === 0) standOn(s, 1, y);
        till(s, { x, y });
        tilled.push({ x, y });
      }
    for (const t of tilled) {
      expect(soilAt(s, M, t)).toBeDefined();
      expect(canRegrowAt(s, M, t)).toBe(false);
    }
    for (let d = 0; d < 30; d++) nextDay(s);
    for (const t of tilled) expect(objectAt(s, M, t)).toBeUndefined();
  });
});

describe('planting, watering and growth', () => {
  it('full radish lifecycle: till, plant, water each day, harvest with right click', () => {
    const s = sim();
    const tile = { x: 3, y: 1 };
    standOn(s, 2, 1);
    till(s, tile);
    expect(plant(s, 'seed.radish', tile).ok).toBe(true);
    expect(count(s, 'seed.radish')).toBe(4);
    expect(soilAt(s, M, tile)?.crop).toEqual({ id: 'crop.radish', age: 0, harvests: 0 });
    // Not ready: right click does nothing.
    expect(s.dispatch({ type: 'interact', tile }).ok).toBe(false);
    const def = s.content.crops.get('crop.radish')!;
    const stages: number[] = [];
    for (let d = 0; d < def.days; d++) {
      standOn(s, 2, 1);
      water(s, tile);
      expect(soilAt(s, M, tile)?.wet).toBe(true);
      nextDay(s);
      expect(soilAt(s, M, tile)?.wet).toBe(false);
      stages.push(cropStage(def, soilAt(s, M, tile)!.crop!.age));
    }
    expect(stages).toEqual([1, 2, 3, def.stageStarts.length]);
    standOn(s, 2, 1);
    expect(s.dispatch({ type: 'interact', tile }).ok).toBe(true);
    expect(count(s, 'crop.radish')).toBe(1);
    expect(soilAt(s, M, tile)).toMatchObject({ crop: null });
  });

  it('a seed needs tilled soil without a crop', () => {
    const s = sim();
    standOn(s, 2, 1);
    expect(plant(s, 'seed.wheat', { x: 3, y: 1 }).ok).toBe(false);
    till(s, { x: 3, y: 1 });
    expect(plant(s, 'seed.wheat', { x: 3, y: 1 }).ok).toBe(true);
    expect(plant(s, 'seed.potato', { x: 3, y: 1 }).ok).toBe(false);
    expect(soilAt(s, M, { x: 3, y: 1 })?.crop?.id).toBe('crop.wheat');
  });

  it('unwatered crops pause and never die', () => {
    const s = sim();
    const tile = { x: 3, y: 1 };
    standOn(s, 2, 1);
    till(s, tile);
    plant(s, 'seed.potato', tile);
    for (let d = 0; d < 20; d++) nextDay(s);
    expect(soilAt(s, M, tile)?.crop).toMatchObject({ id: 'crop.potato', age: 0 });
    standOn(s, 2, 1);
    water(s, tile);
    nextDay(s);
    expect(soilAt(s, M, tile)?.crop?.age).toBe(1);
  });

  it('wheat gives wheat and 1 hay', () => {
    const s = sim();
    const tile = { x: 3, y: 1 };
    standOn(s, 2, 1);
    till(s, tile);
    plant(s, 'seed.wheat', tile);
    for (let d = 0; d < 4; d++) s.dispatch({ type: 'debugGrowCrops' });
    expect(s.dispatch({ type: 'interact', tile }).ok).toBe(true);
    expect(count(s, 'crop.wheat')).toBe(1);
    expect(count(s, 'item.hay')).toBe(1);
  });

  it('tomato regrows: back to the stage before ready, then 4 watered days to fruit again', () => {
    const s = sim();
    const tile = { x: 3, y: 1 };
    const def = s.content.crops.get('crop.tomato')!;
    standOn(s, 2, 1);
    till(s, tile);
    plant(s, 'seed.tomato', tile);
    for (let d = 0; d < def.days; d++) {
      standOn(s, 2, 1);
      water(s, tile);
      nextDay(s);
    }
    standOn(s, 2, 1);
    expect(s.dispatch({ type: 'interact', tile }).ok).toBe(true);
    expect(count(s, 'crop.tomato')).toBe(1);
    const crop = soilAt(s, M, tile)!.crop!;
    expect(crop).toMatchObject({ id: 'crop.tomato', age: def.days - 4, harvests: 1 });
    expect(cropStage(def, crop.age)).toBe(def.stageStarts.length - 1);
    for (let d = 0; d < 3; d++) {
      standOn(s, 2, 1);
      water(s, tile);
      nextDay(s);
    }
    standOn(s, 2, 1);
    expect(s.dispatch({ type: 'interact', tile }).ok).toBe(false);
    water(s, tile);
    nextDay(s);
    standOn(s, 2, 1);
    expect(s.dispatch({ type: 'interact', tile }).ok).toBe(true);
    expect(count(s, 'crop.tomato')).toBe(2);
    expect(soilAt(s, M, tile)?.crop?.harvests).toBe(2);
  });

  it('harvested radish can be eaten; wheat cannot', () => {
    const s = sim();
    s.state.energy.current = 100;
    hold(s, 'crop.radish', 2, 5);
    expect(s.dispatch({ type: 'eat' }).ok).toBe(true);
    expect(s.state.energy.current).toBe(115);
    hold(s, 'crop.wheat', 2, 6);
    expect(s.dispatch({ type: 'eat' }).ok).toBe(false);
  });

  it('debug: grow all crops one day, watered or not', () => {
    const s = sim();
    standOn(s, 2, 1);
    till(s, { x: 3, y: 1 });
    plant(s, 'seed.radish', { x: 3, y: 1 });
    s.dispatch({ type: 'debugGrowCrops' });
    expect(soilAt(s, M, { x: 3, y: 1 })?.crop?.age).toBe(1);
  });
});

describe('watering can', () => {
  it('holds 40 uses, spends one per watered soil tile, and refills on lake water', () => {
    const s = sim();
    const can = () => toolCharge(s.content, s.state.inventory.slots[2]);
    expect(can()).toEqual({ left: 40, capacity: 40 });
    standOn(s, 2, 1);
    water(s, { x: 3, y: 1 }); // grass: no water spent
    expect(can()?.left).toBe(40);
    till(s, { x: 3, y: 1 });
    for (let i = 0; i < 40; i++) water(s, { x: 3, y: 1 });
    expect(can()?.left).toBe(0);
    const empty: number[] = [];
    s.events.on('wateringCanEmpty', (e) => empty.push(e.slot));
    nextDay(s);
    standOn(s, 2, 1);
    water(s, { x: 3, y: 1 });
    expect(empty).toEqual([2]);
    expect(soilAt(s, M, { x: 3, y: 1 })?.wet).toBe(false);
    // Lake at (6,4): stand next to it.
    standOn(s, 5, 4);
    water(s, { x: 6, y: 4 });
    expect(can()?.left).toBe(40);
  });

  it('the water level moves with the can between slots', () => {
    const s = sim();
    s.state.inventory.slots[2]!.data = { water: 7 };
    expect(s.dispatch({ type: 'moveItem', from: 2, to: 8 }).ok).toBe(true);
    expect(toolCharge(s.content, s.state.inventory.slots[8])?.left).toBe(7);
    expect(s.dispatch({ type: 'quickMove', slot: 8 }).ok).toBe(true);
    const moved = s.state.inventory.slots.find((x) => x?.item === 'tool.watering-can');
    expect(toolCharge(s.content, moved)?.left).toBe(7);
  });
});

describe('rain', () => {
  it('rain waters every tilled tile, so crops grow without the can', () => {
    const s = sim(FIELD, 1);
    const tile = { x: 3, y: 1 };
    standOn(s, 2, 1);
    till(s, tile);
    plant(s, 'seed.radish', tile);
    expect(s.state.weather.today).toBe('sunny'); // day 1 is always sunny
    for (let d = 0; d < 4; d++) {
      nextDay(s);
      expect(s.state.weather.today).toBe('rain');
      expect(soilAt(s, M, tile)?.wet).toBe(true);
    }
    // Day 1 was dry: 3 rainy days grown so far.
    expect(soilAt(s, M, tile)?.crop?.age).toBe(3);
  });

  it('debug can force rain (waters at once) and sun', () => {
    const s = sim();
    standOn(s, 2, 1);
    till(s, { x: 3, y: 1 });
    expect(s.dispatch({ type: 'debugSetWeather', weather: 'rain' }).ok).toBe(true);
    expect(s.state.weather.today).toBe('rain');
    expect(soilAt(s, M, { x: 3, y: 1 })?.wet).toBe(true);
    expect(s.dispatch({ type: 'debugSetWeather', weather: 'sunny' }).ok).toBe(true);
    expect(s.state.weather.today).toBe('sunny');
  });

  it('rains on about 20% of days, decided by the seeded RNG', () => {
    const roll = (seed: number) => {
      const s = createSimulation(testContent(), [asciiMap(FIELD)], seed);
      const days: string[] = [];
      for (let d = 0; d < 400; d++) {
        nextDay(s);
        days.push(s.state.weather.today);
      }
      return days;
    };
    const a = roll(5);
    expect(roll(5)).toEqual(a);
    const rainy = a.filter((w) => w === 'rain').length / a.length;
    expect(rainy).toBeGreaterThan(0.12);
    expect(rainy).toBeLessThan(0.28);
  });
});

describe('crop content', () => {
  it('matches the GDD crop table', () => {
    const c = loadContent();
    const row = (id: string) => {
      const crop = c.crops.get(`crop.${id}`)!;
      const item = c.items.get(`crop.${id}`)!;
      return [crop.days, crop.regrowDays ?? null, c.items.get(crop.seed)!.buyPrice, item.sellPrice, item.energy ?? null];
    };
    expect(row('radish')).toEqual([4, null, 20, 35, 15]);
    expect(row('wheat')).toEqual([4, null, 10, 25, null]);
    expect(row('potato')).toEqual([6, null, 50, 80, 20]);
    expect(row('tomato')).toEqual([11, 4, 50, 60, 15]);
    expect(c.crops.get('crop.wheat')!.harvest).toContainEqual({ item: 'item.hay', count: 1 });
    expect(c.items.get('tool.watering-can')!.tool!.capacity).toBe(40);
    expect(c.balance.weather.rainChance).toBe(0.2);
  });
});
