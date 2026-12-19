import { describe, expect, it } from 'vitest';
import { countOf, objectAt, resolveInputs, type Simulation } from '../../src/sim';
import { hold, interact, nextDay, noRegrowth, record, simOn, standOn, swing } from './helpers';

const ROWS = ['#########', '#S......#', '#.......#', '#.......#', '#########'];
const M = 'map.test';

/** A campfire at (4,2), the player below it with nothing in hand. */
function campSim(): Simulation {
  const sim = noRegrowth(simOn(ROWS));
  standOn(sim, 4, 3, 'up');
  hold(sim, 'place.campfire', 1, 0);
  expect(sim.dispatch({ type: 'useItem', tile: { x: 4, y: 2 } }).ok).toBe(true);
  sim.state.inventory.slots[0] = null;
  return sim;
}

describe('cooking', () => {
  it('right click lights the campfire, pauses time and opens its recipes; the fire goes out overnight', () => {
    const sim = campSim();
    const lit = record(sim, 'fireLit');
    const opened = record(sim, 'stationOpened');
    expect(interact(sim, { x: 4, y: 2 }).ok).toBe(true);
    expect(objectAt(sim, M, { x: 4, y: 2 })?.type).toBe('object.campfire-lit');
    expect(lit).toHaveLength(1);
    expect(opened[0]).toMatchObject({ station: 'station.campfire' });
    expect(sim.paused).toBe(true);
    expect(sim.dispatch({ type: 'closeStation' }).ok).toBe(true);
    expect(sim.paused).toBe(false);
    // a lit fire opens again without being lit twice
    interact(sim, { x: 4, y: 2 });
    expect(lit).toHaveLength(1);
    sim.dispatch({ type: 'closeStation' });
    nextDay(sim);
    expect(objectAt(sim, M, { x: 4, y: 2 })?.type).toBe('object.campfire');
  });

  it('cooks "any fish" recipes from the cheapest fish first', () => {
    const sim = campSim();
    sim.state.inventory.slots[3] = { item: 'fish.pike', count: 1 };
    sim.state.inventory.slots[4] = { item: 'fish.crucian-carp', count: 1 };
    interact(sim, { x: 4, y: 2 });
    const cooked = record(sim, 'dishCooked');
    expect(sim.dispatch({ type: 'cook', recipe: 'recipe.grilled-fish' }).ok).toBe(true);
    expect(cooked[0]).toMatchObject({ item: 'dish.grilled-fish', station: 'station.campfire' });
    expect(countOf(sim.state.inventory.slots, 'fish.crucian-carp')).toBe(0);
    expect(countOf(sim.state.inventory.slots, 'fish.pike')).toBe(1);
    expect(countOf(sim.state.inventory.slots, 'dish.grilled-fish')).toBe(1);
  });

  it('station recipes need their station: not in the crafting tab, not at the wrong fire', () => {
    const sim = campSim();
    sim.state.inventory.slots[3] = { item: 'food.blueberry', count: 6 };
    sim.state.inventory.slots[4] = { item: 'fish.carp', count: 1 };
    expect(sim.dispatch({ type: 'craft', recipe: 'recipe.grilled-fish' })).toEqual({ ok: false, reason: 'needsStation' });
    expect(sim.dispatch({ type: 'cook', recipe: 'recipe.grilled-fish' })).toEqual({ ok: false, reason: 'stationNotOpen' });
    interact(sim, { x: 4, y: 2 });
    expect(sim.dispatch({ type: 'cook', recipe: 'recipe.blueberry-jam' })).toEqual({ ok: false, reason: 'wrongStation' });
    expect(sim.dispatch({ type: 'cook', recipe: 'recipe.mushroom-stew' })).toEqual({ ok: false, reason: 'missingInputs' });
  });

  it('exact inputs are set aside before tag inputs take the cheapest items', () => {
    const sim = campSim();
    const recipe = sim.content.recipes.get('recipe.fish-soup')!;
    const slots = [
      { item: 'fish.crucian-carp', count: 1 },
      { item: 'fish.chub', count: 2 },
      { item: 'crop.potato', count: 1 },
      { item: 'crop.onion', count: 1 },
    ];
    expect(resolveInputs(sim.content, slots, recipe)?.sort((a, b) => (a.item < b.item ? -1 : 1))).toEqual([
      { item: 'crop.onion', count: 1 },
      { item: 'crop.potato', count: 1 },
      { item: 'fish.chub', count: 1 },
      { item: 'fish.crucian-carp', count: 1 },
    ]);
    expect(resolveInputs(sim.content, slots.slice(0, 1), recipe)).toBeNull();
  });

  it('a lit campfire picks up as a campfire', () => {
    const sim = campSim();
    interact(sim, { x: 4, y: 2 });
    sim.dispatch({ type: 'closeStation' });
    hold(sim, 'tool.pickaxe', 1, 1);
    swing(sim, { x: 4, y: 2 });
    expect(objectAt(sim, M, { x: 4, y: 2 })).toBeUndefined();
    expect(countOf(sim.state.inventory.slots, 'place.campfire')).toBe(1);
  });

  it('the oven is crafted from clay and stones and cooks its own recipes', () => {
    const sim = noRegrowth(simOn(ROWS));
    sim.state.inventory.slots[3] = { item: 'item.clay', count: 15 };
    sim.state.inventory.slots[4] = { item: 'item.stone', count: 20 };
    sim.state.inventory.slots[5] = { item: 'item.river-stone', count: 5 };
    expect(sim.dispatch({ type: 'craft', recipe: 'recipe.oven' }).ok).toBe(true);
    standOn(sim, 4, 3, 'up');
    sim.state.inventory.selected = sim.state.inventory.slots.findIndex((s) => s?.item === 'place.oven');
    expect(sim.state.inventory.selected).toBeLessThan(sim.content.balance.inventory.hotbarSlots);
    expect(sim.dispatch({ type: 'useItem', tile: { x: 4, y: 2 } }).ok).toBe(true);
    sim.state.inventory.slots[6] = { item: 'crop.corn', count: 2 };
    expect(interact(sim, { x: 4, y: 2 }).ok).toBe(true);
    expect(sim.state.cooking.open?.station).toBe('station.oven');
    expect(sim.dispatch({ type: 'cook', recipe: 'recipe.polenta' }).ok).toBe(true);
    expect(countOf(sim.state.inventory.slots, 'dish.polenta')).toBe(1);
  });
});
