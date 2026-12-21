import { describe, expect, it } from 'vitest';
import { loadContent } from '../../src/content';
import { countOf } from '../../src/sim';
import { record, simOn } from './helpers';

const sim0 = () => simOn(['S...', '....']);

describe('crafting', () => {
  it('recipes match the GDD', () => {
    const r = loadContent().recipes;
    const inputs = (id: string) => Object.fromEntries(r.get(id)!.inputs.map((i) => ['item' in i ? i.item : i.tag, i.count]));
    expect(inputs('recipe.fence-wattle')).toEqual({ 'item.wood': 2, 'item.fiber': 1 });
    expect(inputs('recipe.gate')).toEqual({ 'item.wood': 5, 'item.fiber': 2 });
    expect(inputs('recipe.path-straw')).toEqual({ 'item.hay': 1 });
    expect(inputs('recipe.path-wood')).toEqual({ 'item.wood': 1 });
    expect(inputs('recipe.path-stone')).toEqual({ 'item.stone': 1 });
    expect(inputs('recipe.chest')).toEqual({ 'item.wood': 50 });
    expect(r.get('recipe.chest')!.output).toEqual({ item: 'place.chest', count: 1 });
  });

  it('crafting uses the inputs and gives the output', () => {
    const sim = sim0();
    const inv = sim.state.inventory.slots;
    inv[4] = { item: 'item.wood', count: 5 };
    inv[5] = { item: 'item.fiber', count: 1 };
    const crafted = record(sim, 'itemCrafted');
    expect(sim.dispatch({ type: 'craft', recipe: 'recipe.fence-wattle' }).ok).toBe(true);
    expect(countOf(inv, 'item.wood')).toBe(3);
    expect(countOf(inv, 'item.fiber')).toBe(0);
    expect(countOf(inv, 'place.fence-wattle')).toBe(1);
    expect(crafted).toEqual([{ recipe: 'recipe.fence-wattle', item: 'place.fence-wattle', count: 1 }]);
    expect(sim.dispatch({ type: 'craft', recipe: 'recipe.fence-wattle' })).toEqual({ ok: false, reason: 'missingInputs' });
    expect(countOf(inv, 'item.wood')).toBe(3);
    expect(sim.dispatch({ type: 'craft', recipe: 'recipe.nope' }).ok).toBe(false);
  });

  it('needs room for the output, counting the slots the inputs free', () => {
    const sim = sim0();
    const inv = sim.state.inventory.slots;
    for (let i = 0; i < inv.length; i++) if (!inv[i]) inv[i] = { item: 'item.stone', count: 99 };
    inv[10] = { item: 'item.wood', count: 60 };
    expect(sim.dispatch({ type: 'craft', recipe: 'recipe.chest' })).toEqual({ ok: false, reason: 'noRoom' });
    inv[10] = { item: 'item.wood', count: 50 };
    expect(sim.dispatch({ type: 'craft', recipe: 'recipe.chest' }).ok).toBe(true);
    expect(inv[10]).toEqual({ item: 'place.chest', count: 1 });
  });
});
