import { describe, expect, it } from 'vitest';
import { countOf, objectAt, soilAt } from '../../src/sim';
import { hold, interact, noRegrowth, simOn, standOn, swing } from './helpers';

const ROWS = ['##########', '#S.......#', '#........#', '#........#', '#........#', '#........#', '#........#', '##########'];
const M = 'map.test';

describe('copper and iron tools', () => {
  it('a copper hoe tills three tiles in a row for less energy', () => {
    const sim = noRegrowth(simOn(ROWS));
    standOn(sim, 2, 2, 'down');
    hold(sim, 'tool.hoe-copper');
    const before = sim.state.energy.current;
    swing(sim, { x: 2, y: 3 });
    expect([3, 4, 5].map((y) => !!soilAt(sim, M, { x: 2, y }))).toEqual([true, true, true]);
    expect(soilAt(sim, M, { x: 2, y: 6 })).toBeUndefined();
    expect(sim.state.energy.current).toBe(before - 1.5);
  });

  it('an iron watering can holds more and waters five tiles', () => {
    const sim = noRegrowth(simOn(ROWS));
    standOn(sim, 1, 1, 'right');
    hold(sim, 'tool.hoe-iron');
    swing(sim, { x: 2, y: 1 });
    sim.state.inventory.slots[0] = { item: 'tool.watering-can-iron', count: 1, data: { water: 90 } };
    swing(sim, { x: 2, y: 1 });
    expect([2, 3, 4, 5, 6].map((x) => soilAt(sim, M, { x, y: 1 })?.wet)).toEqual([true, true, true, true, true]);
    expect(sim.state.inventory.slots[0]!.data!.water).toBe(85);
  });

  it('a copper axe deals two hits a swing and still counts as an axe', () => {
    const rows = ROWS.map((r, y) => (y === 3 ? '#...T....#' : r));
    const a = noRegrowth(simOn(rows));
    const b = noRegrowth(simOn(rows));
    const swingsToFell = (sim: ReturnType<typeof simOn>, tool: string) => {
      standOn(sim, 4, 4, 'up');
      hold(sim, tool);
      let n = 0;
      while (objectAt(sim, M, { x: 4, y: 3 })?.type === 'object.tree-oak' && n < 30) {
        swing(sim, { x: 4, y: 3 });
        n++;
      }
      return n;
    };
    const basic = swingsToFell(a, 'tool.axe');
    const copper = swingsToFell(b, 'tool.axe-copper');
    expect(copper).toBe(Math.ceil(basic / 2));
  });

  it('tools are upgraded in the crafting tab with bars, and bars come from the furnace', () => {
    const sim = noRegrowth(simOn(ROWS));
    sim.state.inventory.slots[0] = { item: 'tool.pickaxe', count: 1 };
    sim.state.inventory.slots[1] = { item: 'item.bar-copper', count: 4 };
    expect(sim.dispatch({ type: 'craft', recipe: 'recipe.pickaxe-copper' }).ok).toBe(false);
    sim.state.inventory.slots[2] = { item: 'item.ore-copper', count: 5 };
    sim.state.inventory.slots[3] = { item: 'item.coal', count: 1 };
    sim.state.inventory.slots[4] = { item: 'item.stone', count: 25 };
    sim.state.inventory.slots[5] = { item: 'item.clay', count: 10 };
    expect(sim.dispatch({ type: 'craft', recipe: 'recipe.furnace' }).ok).toBe(true);
    standOn(sim, 4, 4, 'up');
    sim.state.inventory.selected = sim.state.inventory.slots.findIndex((s) => s?.item === 'place.furnace');
    expect(sim.dispatch({ type: 'useItem', tile: { x: 4, y: 3 } }).ok).toBe(true);
    expect(interact(sim, { x: 4, y: 3 }).ok).toBe(true);
    expect(sim.state.cooking.open?.station).toBe('station.furnace');
    expect(sim.dispatch({ type: 'cook', recipe: 'recipe.bar-copper' }).ok).toBe(true);
    sim.dispatch({ type: 'closeStation' });
    expect(sim.dispatch({ type: 'craft', recipe: 'recipe.pickaxe-copper' }).ok).toBe(true);
    expect(countOf(sim.state.inventory.slots, 'tool.pickaxe')).toBe(0);
    expect(countOf(sim.state.inventory.slots, 'tool.pickaxe-copper')).toBe(1);
  });
});
