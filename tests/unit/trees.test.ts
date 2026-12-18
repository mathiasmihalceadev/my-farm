import { describe, expect, it } from 'vitest';
import { objectAt } from '../../src/sim';
import { hold, simOn, standOn, swing } from './helpers';

const nextDay = (sim: ReturnType<typeof simOn>, n = 1) => {
  for (let i = 0; i < n; i++) sim.dispatch({ type: 'debugNextDay' });
};

/** Regrowth off, so the test map only changes by the tree. */
function treeSim(rows: string[]) {
  const sim = simOn(rows);
  sim.content.balance.regrowth.spawnsPerNight = { min: 0, max: 0 };
  return sim;
}

describe('trees from seeds', () => {
  it('a tree seed planted on free ground grows through 4 stages in 12 days', () => {
    const sim = treeSim(['S.....', '......', '......']);
    standOn(sim, 1, 1);
    hold(sim, 'item.tree-seed', 2);
    const tile = { x: 3, y: 2 };
    standOn(sim, 2, 1);
    expect(sim.dispatch({ type: 'useItem', tile }).ok).toBe(true);
    expect(sim.state.inventory.slots[0]!.count).toBe(1);
    const type = () => objectAt(sim, 'map.test', tile)?.type;
    expect(type()).toBe('object.tree-oak-stage-0');
    const seen: string[] = [];
    for (let d = 1; d <= 12; d++) {
      nextDay(sim);
      seen.push(type()!);
    }
    expect(seen[2]).toBe('object.tree-oak-stage-1');
    expect(seen[5]).toBe('object.tree-oak-stage-2');
    expect(seen[10]).toBe('object.tree-oak-stage-2');
    expect(seen[11]).toBe('object.tree-oak');
    nextDay(sim, 5);
    expect(type()).toBe('object.tree-oak');
  });

  it('seeds cannot be planted on paths, water, objects or out of reach', () => {
    const sim = treeSim(['S=~.', '.wT.', '....']);
    standOn(sim, 1, 1);
    hold(sim, 'item.tree-seed', 5);
    for (const tile of [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 1 }, { x: 3, y: 2 }]) {
      expect(sim.dispatch({ type: 'useItem', tile }).ok).toBe(false);
    }
    expect(sim.state.inventory.slots[0]!.count).toBe(5);
  });

  it('a seedling does not block walking; a young tree does', () => {
    const sim = treeSim(['S.....', '......', '......']);
    standOn(sim, 2, 1);
    hold(sim, 'item.tree-seed');
    sim.dispatch({ type: 'useItem', tile: { x: 3, y: 1 } });
    const map = sim.maps.get('map.test');
    const i = 1 * map.width + 3;
    expect(map.blocked[i]).toBe(0);
    nextDay(sim, 6);
    expect(objectAt(sim, 'map.test', { x: 3, y: 1 })?.type).toBe('object.tree-oak-stage-2');
    expect(map.blocked[i]).toBe(1);
  });

  it('any tool removes a seedling and gives the seed back', () => {
    const sim = treeSim(['S.....', '......']);
    standOn(sim, 2, 1);
    hold(sim, 'item.tree-seed');
    sim.dispatch({ type: 'useItem', tile: { x: 3, y: 1 } });
    hold(sim, 'tool.hoe', 1, 1);
    swing(sim, { x: 3, y: 1 });
    expect(objectAt(sim, 'map.test', { x: 3, y: 1 })).toBeUndefined();
    expect(sim.state.inventory.slots[0]).toEqual({ item: 'item.tree-seed', count: 1 });
  });

  it('a grown tree from a seed can be chopped like any tree', () => {
    const sim = treeSim(['S.....', '......']);
    standOn(sim, 2, 1);
    hold(sim, 'item.tree-seed');
    sim.dispatch({ type: 'useItem', tile: { x: 3, y: 1 } });
    nextDay(sim, 12);
    standOn(sim, 2, 1);
    hold(sim, 'tool.axe', 1, 1);
    for (let i = 0; i < 10; i++) swing(sim, { x: 3, y: 1 });
    expect(objectAt(sim, 'map.test', { x: 3, y: 1 })?.type).toBe('object.stump');
  });
});
