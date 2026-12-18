import { describe, expect, it } from 'vitest';
import { countOf, objectAt } from '../../src/sim';
import { hold, interact, nextDay, noRegrowth, record, simOn, standOn, swing } from './helpers';

const M = 'map.test';
const chestSim = () => {
  const sim = noRegrowth(simOn(['S.......', '........', '........', '........']));
  standOn(sim, 2, 2);
  hold(sim, 'place.chest', 1, 5);
  sim.dispatch({ type: 'useItem', tile: { x: 3, y: 2 } });
  return sim;
};
const chest = (sim: ReturnType<typeof chestSim>) => objectAt(sim, M, { x: 3, y: 2 })!;

describe('chest', () => {
  it('opens with right click with 36 empty slots; time pauses until it is closed', () => {
    const sim = chestSim();
    const opened = record(sim, 'chestOpened');
    expect(interact(sim, { x: 3, y: 2 }).ok).toBe(true);
    expect(opened).toHaveLength(1);
    expect(sim.paused).toBe(true);
    expect(chest(sim).items).toHaveLength(36);
    expect(chest(sim).items!.every((s) => s === null)).toBe(true);
    expect(sim.dispatch({ type: 'closeChest' }).ok).toBe(true);
    expect(sim.paused).toBe(false);
  });

  it('shift-click moves stacks in and out, merging with stacks of the same item', () => {
    const sim = chestSim();
    const inv = sim.state.inventory.slots;
    inv[6] = { item: 'item.wood', count: 30 };
    inv[7] = { item: 'item.wood', count: 20 };
    interact(sim, { x: 3, y: 2 });
    expect(sim.dispatch({ type: 'chestQuickMove', from: { in: 'inventory', slot: 6 } }).ok).toBe(true);
    expect(sim.dispatch({ type: 'chestQuickMove', from: { in: 'inventory', slot: 7 } }).ok).toBe(true);
    expect(chest(sim).items![0]).toEqual({ item: 'item.wood', count: 50 });
    expect(countOf(inv, 'item.wood')).toBe(0);
    expect(sim.dispatch({ type: 'chestQuickMove', from: { in: 'chest', slot: 0 } }).ok).toBe(true);
    expect(countOf(inv, 'item.wood')).toBe(50);
    expect(sim.dispatch({ type: 'chestQuickMove', from: { in: 'chest', slot: 0 } }).ok).toBe(false);
  });

  it('drag and drop between inventory and chest swaps or merges', () => {
    const sim = chestSim();
    const inv = sim.state.inventory.slots;
    inv[6] = { item: 'item.stone', count: 5 };
    interact(sim, { x: 3, y: 2 });
    expect(sim.dispatch({ type: 'chestMove', from: { in: 'inventory', slot: 6 }, to: { in: 'chest', slot: 10 } }).ok).toBe(true);
    expect(chest(sim).items![10]).toEqual({ item: 'item.stone', count: 5 });
    expect(inv[6]).toBeNull();
    // Swap with the axe in slot 1.
    expect(sim.dispatch({ type: 'chestMove', from: { in: 'chest', slot: 10 }, to: { in: 'inventory', slot: 1 } }).ok).toBe(true);
    expect(inv[1]).toEqual({ item: 'item.stone', count: 5 });
    expect(chest(sim).items![10]).toEqual({ item: 'tool.axe', count: 1 });
    // Within the chest.
    expect(sim.dispatch({ type: 'chestMove', from: { in: 'chest', slot: 10 }, to: { in: 'chest', slot: 0 } }).ok).toBe(true);
    expect(chest(sim).items![0]?.item).toBe('tool.axe');
    expect(sim.dispatch({ type: 'chestMove', from: { in: 'chest', slot: 99 }, to: { in: 'chest', slot: 0 } }).ok).toBe(false);
  });

  it('chest commands need an open chest', () => {
    const sim = chestSim();
    expect(sim.dispatch({ type: 'chestQuickMove', from: { in: 'inventory', slot: 0 } })).toEqual({ ok: false, reason: 'chestNotOpen' });
    expect(sim.dispatch({ type: 'closeChest' }).ok).toBe(false);
  });

  it('is picked up only when empty', () => {
    const sim = chestSim();
    sim.state.inventory.slots[6] = { item: 'item.stone', count: 5 };
    interact(sim, { x: 3, y: 2 });
    sim.dispatch({ type: 'chestQuickMove', from: { in: 'inventory', slot: 6 } });
    sim.dispatch({ type: 'closeChest' });
    const refused = record(sim, 'chestNotEmpty');
    hold(sim, 'tool.pickaxe', 1, 0);
    swing(sim, { x: 3, y: 2 });
    expect(refused).toHaveLength(1);
    expect(chest(sim)).toBeDefined();

    interact(sim, { x: 3, y: 2 });
    sim.dispatch({ type: 'chestQuickMove', from: { in: 'chest', slot: 0 } });
    sim.dispatch({ type: 'closeChest' });
    swing(sim, { x: 3, y: 2 });
    expect(objectAt(sim, M, { x: 3, y: 2 })).toBeUndefined();
    expect(countOf(sim.state.inventory.slots, 'place.chest')).toBe(1);
  });

  it('keeps its contents overnight and is closed by a new day', () => {
    const sim = chestSim();
    sim.state.inventory.slots[6] = { item: 'item.stone', count: 5 };
    interact(sim, { x: 3, y: 2 });
    sim.dispatch({ type: 'chestQuickMove', from: { in: 'inventory', slot: 6 } });
    nextDay(sim);
    expect(sim.state.storage.open).toBeNull();
    expect(sim.paused).toBe(false);
    expect(chest(sim).items![0]).toEqual({ item: 'item.stone', count: 5 });
  });
});
