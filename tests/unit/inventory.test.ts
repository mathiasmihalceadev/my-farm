import { describe, expect, it } from 'vitest';
import { loadContent } from '../../src/content';
import { addToSlots, giveItems, moveBetween, moveIntoRange, spaceFor, type ItemStack } from '../../src/sim/systems/inventory';
import { runSeconds, simOn } from './helpers';

const content = loadContent();
const empty = (n = 36): (ItemStack | null)[] => new Array<ItemStack | null>(n).fill(null);

describe('inventory rules', () => {
  it('starts with 36 slots and the starting tools on the hotbar', () => {
    const sim = simOn(['S..']);
    const inv = sim.state.inventory;
    expect(inv.slots).toHaveLength(36);
    expect(inv.slots.slice(0, 3).map((s) => s?.item)).toEqual(['tool.hoe', 'tool.axe', 'tool.watering-can']);
    expect(inv.selected).toBe(0);
  });

  it('stacks up to 99, then fills the next empty slot', () => {
    const slots = empty();
    expect(addToSlots(content, slots, 'item.wood', 150)).toBe(0);
    expect(slots[0]).toEqual({ item: 'item.wood', count: 99 });
    expect(slots[1]).toEqual({ item: 'item.wood', count: 51 });
    addToSlots(content, slots, 'item.wood', 60);
    expect(slots[1]!.count).toBe(99);
    expect(slots[2]).toEqual({ item: 'item.wood', count: 12 });
  });

  it('tops up existing stacks before using empty slots', () => {
    const slots = empty();
    slots[5] = { item: 'item.stone', count: 10 };
    addToSlots(content, slots, 'item.stone', 5);
    expect(slots[5]!.count).toBe(15);
    expect(slots[0]).toBeNull();
  });

  it('tools do not stack', () => {
    const slots = empty(3);
    expect(addToSlots(content, slots, 'tool.scythe', 2)).toBe(0);
    expect(slots.map((s) => s?.count)).toEqual([1, 1, undefined]);
    expect(addToSlots(content, slots, 'tool.scythe', 2)).toBe(1);
  });

  it('reports the space left and returns what does not fit', () => {
    const slots = empty(2);
    slots[0] = { item: 'item.wood', count: 98 };
    expect(spaceFor(content, slots, 'item.wood', 500)).toBe(100);
    expect(spaceFor(content, slots, 'item.wood', 50)).toBe(50);
    expect(addToSlots(content, slots, 'item.wood', 150)).toBe(50);
  });

  it('drag and drop merges same items and swaps different ones', () => {
    const slots = empty(4);
    slots[0] = { item: 'item.wood', count: 90 };
    slots[1] = { item: 'item.wood', count: 20 };
    slots[2] = { item: 'tool.axe', count: 1 };
    expect(moveBetween(content, slots, 1, 0)).toBe(true);
    expect(slots[0]!.count).toBe(99);
    expect(slots[1]!.count).toBe(11);
    expect(moveBetween(content, slots, 2, 1)).toBe(true);
    expect(slots[1]!.item).toBe('tool.axe');
    expect(slots[2]).toEqual({ item: 'item.wood', count: 11 });
    expect(moveBetween(content, slots, 3, 0)).toBe(false);
    expect(moveBetween(content, slots, 1, 3)).toBe(true);
    expect(slots[1]).toBeNull();
  });

  it('shift-click moves between hotbar and backpack', () => {
    const sim = simOn(['S..']);
    const inv = sim.state.inventory;
    inv.slots[13] = { item: 'item.fiber', count: 4 };
    expect(sim.dispatch({ type: 'quickMove', slot: 1 }).ok).toBe(true);
    expect(inv.slots[1]).toBeNull();
    expect(inv.slots[12]?.item).toBe('tool.axe');
    expect(sim.dispatch({ type: 'quickMove', slot: 13 }).ok).toBe(true);
    expect(inv.slots[1]).toEqual({ item: 'item.fiber', count: 4 });
  });

  it('moveIntoRange merges into existing stacks first', () => {
    const slots = empty(6);
    slots[0] = { item: 'item.wood', count: 30 };
    slots[4] = { item: 'item.wood', count: 90 };
    expect(moveIntoRange(content, slots, 0, 3, 6)).toBe(true);
    expect(slots[4]!.count).toBe(99);
    expect(slots[3]).toEqual({ item: 'item.wood', count: 21 });
    expect(slots[0]).toBeNull();
  });

  it('trash deletes the stack', () => {
    const sim = simOn(['S..']);
    expect(sim.dispatch({ type: 'trashItem', slot: 2 }).ok).toBe(true);
    expect(sim.state.inventory.slots[2]).toBeNull();
    expect(sim.dispatch({ type: 'trashItem', slot: 2 })).toEqual({ ok: false, reason: 'emptySlot' });
  });

  it('selects hotbar slots only', () => {
    const sim = simOn(['S..']);
    expect(sim.dispatch({ type: 'selectSlot', index: 11 }).ok).toBe(true);
    expect(sim.state.inventory.selected).toBe(11);
    expect(sim.dispatch({ type: 'selectSlot', index: 12 }).ok).toBe(false);
    expect(sim.dispatch({ type: 'selectSlot', index: -1 }).ok).toBe(false);
  });

  it('full inventory drops items on the ground; they are picked up when there is room', () => {
    const sim = simOn(['S....', '.....']);
    const inv = sim.state.inventory;
    for (let i = 0; i < inv.slots.length; i++) inv.slots[i] = { item: 'item.stone', count: 99 };
    const dropped: number[] = [];
    sim.events.on('itemDropped', (e) => dropped.push(e.count));
    expect(giveItems(sim, [{ item: 'item.wood', count: 3 }])).toBe(3);
    expect(dropped).toEqual([3]);
    expect(inv.ground).toHaveLength(1);
    runSeconds(sim, 0.2);
    expect(inv.ground).toHaveLength(1); // still full
    sim.dispatch({ type: 'trashItem', slot: 7 });
    runSeconds(sim, 0.1);
    expect(inv.ground).toHaveLength(0);
    expect(inv.slots[7]).toEqual({ item: 'item.wood', count: 3 });
  });

  it('a dropped watering can keeps its water when picked up again (item data survives the ground)', () => {
    const sim = simOn(['S....', '.....']);
    const inv = sim.state.inventory;
    for (let i = 0; i < inv.slots.length; i++) inv.slots[i] = { item: 'item.stone', count: 99 };
    giveItems(sim, [{ item: 'tool.watering-can', count: 1, data: { water: 5 } }]);
    expect(inv.ground[0]).toMatchObject({ item: 'tool.watering-can', data: { water: 5 } });
    sim.dispatch({ type: 'trashItem', slot: 4 });
    runSeconds(sim, 0.1);
    expect(inv.ground).toHaveLength(0);
    expect(inv.slots[4]).toEqual({ item: 'tool.watering-can', count: 1, data: { water: 5 } });
    // Stacks with data never merge with plain stacks.
    const slots = empty(2);
    addToSlots(content, slots, 'item.wood', 3, { charge: 1 });
    addToSlots(content, slots, 'item.wood', 2);
    expect(slots).toEqual([
      { item: 'item.wood', count: 3, data: { charge: 1 } },
      { item: 'item.wood', count: 2 },
    ]);
  });

  it('ground items far from the player stay on the ground', () => {
    const sim = simOn(['S....', '.....']);
    sim.state.inventory.ground.push({ id: 99, mapId: 'map.test', item: 'item.wood', count: 1, x: 70, y: 28 });
    runSeconds(sim, 0.1);
    expect(sim.state.inventory.ground).toHaveLength(1);
  });

  it('debug kit gives the pickaxe, scythe and food', () => {
    const sim = simOn(['S..']);
    expect(sim.dispatch({ type: 'debugGiveItems' }).ok).toBe(true);
    const items = sim.state.inventory.slots.filter(Boolean).map((s) => s!.item);
    expect(items).toEqual(expect.arrayContaining(['tool.pickaxe', 'tool.scythe', 'food.apple', 'food.blackberry']));
    expect(sim.dispatch({ type: 'debugGiveItems', items: [{ item: 'item.nothing', count: 1 }] }).ok).toBe(false);
  });
});
