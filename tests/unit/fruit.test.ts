import { describe, expect, it } from 'vitest';
import { countOf, objectAt, plantingProblem } from '../../src/sim';
import { hold, interact, nextDay, noRegrowth, record, simOn, standOn, swing } from './helpers';

const M = 'map.test';
const at = (sim: ReturnType<typeof simOn>, x: number, y: number) => objectAt(sim, M, { x, y });
const count = (sim: ReturnType<typeof simOn>, item: string) => countOf(sim.state.inventory.slots, item);

describe('fruit trees and bushes', () => {
  it('a grown apple tree makes one apple every 3 days, up to 3', () => {
    const sim = noRegrowth(simOn(['S.....', '..A...', '......']));
    const fruit = () => at(sim, 2, 1)?.fruit ?? 0;
    nextDay(sim, 2);
    expect(fruit()).toBe(0);
    nextDay(sim);
    expect(fruit()).toBe(1);
    nextDay(sim, 6);
    expect(fruit()).toBe(3);
    nextDay(sim, 6);
    expect(fruit()).toBe(3);
  });

  it('a blackberry bush makes one fruit every 2 days', () => {
    const sim = noRegrowth(simOn(['S.....', '..B...', '......']));
    nextDay(sim, 2);
    expect(at(sim, 2, 1)?.fruit).toBe(1);
    nextDay(sim, 2);
    expect(at(sim, 2, 1)?.fruit).toBe(2);
  });

  it('right click picks all the fruit', () => {
    const sim = noRegrowth(simOn(['S.....', '..A...', '......']));
    nextDay(sim, 9);
    standOn(sim, 1, 1);
    const picked = record(sim, 'fruitPicked');
    expect(interact(sim, { x: 2, y: 1 }).ok).toBe(true);
    expect(count(sim, 'food.apple')).toBe(3);
    expect(at(sim, 2, 1)?.fruit).toBe(0);
    expect(picked[0]).toMatchObject({ item: 'food.apple', count: 3, tile: { x: 2, y: 1 } });
    // Nothing left to pick.
    expect(interact(sim, { x: 2, y: 1 }).ok).toBe(false);
  });

  it('the axe cuts a grown fruit tree in 10 hits for wood (and its fruit); no stump is left', () => {
    const sim = noRegrowth(simOn(['S.....', '..A...', '......']));
    nextDay(sim, 3);
    standOn(sim, 1, 1);
    hold(sim, 'tool.axe');
    for (let i = 0; i < 9; i++) swing(sim, { x: 2, y: 1 });
    expect(at(sim, 2, 1)?.type).toBe('object.tree-apple');
    swing(sim, { x: 2, y: 1 });
    expect(at(sim, 2, 1)).toBeUndefined();
    expect(count(sim, 'item.wood')).toBe(10);
    expect(count(sim, 'food.apple')).toBe(1);
  });

  it('the axe cuts a bush in fewer hits', () => {
    const sim = noRegrowth(simOn(['S.....', '..B...', '......']));
    standOn(sim, 1, 1);
    hold(sim, 'tool.axe');
    for (let i = 0; i < 4; i++) swing(sim, { x: 2, y: 1 });
    expect(at(sim, 2, 1)).toBeUndefined();
    expect(count(sim, 'item.wood')).toBe(2);
  });

  it('an apple sapling needs its 8 surrounding tiles free; a bush does not', () => {
    const sim = noRegrowth(simOn(['S......', '.......', '...w...', '.......', '.......']));
    standOn(sim, 2, 2);
    expect(plantingProblem(sim, M, 'sapling.apple', { x: 2, y: 3 })).toBe('needsSpace');
    expect(plantingProblem(sim, M, 'sapling.apple', { x: 1, y: 3 })).toBeNull();
    // At the map edge a neighbour is outside the map.
    expect(plantingProblem(sim, M, 'sapling.apple', { x: 0, y: 3 })).toBe('needsSpace');
    expect(plantingProblem(sim, M, 'sapling.blackberry', { x: 2, y: 3 })).toBeNull();
    expect(plantingProblem(sim, M, 'sapling.apple', { x: 3, y: 2 })).toBe('notFree');

    const blocked = record(sim, 'treeNeedsSpace');
    hold(sim, 'sapling.apple', 2);
    expect(sim.dispatch({ type: 'useItem', tile: { x: 2, y: 3 } }).ok).toBe(false);
    expect(blocked).toHaveLength(1);
    expect(sim.state.inventory.slots[0]!.count).toBe(2);
    expect(sim.dispatch({ type: 'useItem', tile: { x: 1, y: 3 } }).ok).toBe(true);
    expect(at(sim, 1, 3)?.type).toBe('object.tree-apple-stage-0');
    hold(sim, 'sapling.blackberry', 1);
    expect(sim.dispatch({ type: 'useItem', tile: { x: 2, y: 3 } }).ok).toBe(true);
    expect(at(sim, 2, 3)?.type).toBe('object.bush-blackberry-stage-0');
  });

  it('an apple sapling grows into a fruiting tree in 14 days, without watering', () => {
    const sim = noRegrowth(simOn(['S......', '.......', '.......', '.......', '.......']));
    standOn(sim, 2, 1);
    hold(sim, 'sapling.apple');
    sim.dispatch({ type: 'useItem', tile: { x: 3, y: 2 } });
    standOn(sim, 0, 4);
    const type = () => at(sim, 3, 2)?.type;
    nextDay(sim, 4);
    expect(type()).toBe('object.tree-apple-stage-1');
    nextDay(sim, 4);
    expect(type()).toBe('object.tree-apple-stage-2');
    nextDay(sim, 5);
    expect(type()).toBe('object.tree-apple-stage-2');
    nextDay(sim);
    expect(type()).toBe('object.tree-apple');
    expect(at(sim, 3, 2)?.fruit).toBe(0);
    nextDay(sim, 3);
    expect(at(sim, 3, 2)?.fruit).toBe(1);
  });

  it('a blackberry cutting fruits after 7 days', () => {
    const sim = noRegrowth(simOn(['S......', '.......', '.......']));
    standOn(sim, 2, 1);
    hold(sim, 'sapling.blackberry');
    sim.dispatch({ type: 'useItem', tile: { x: 3, y: 1 } });
    standOn(sim, 0, 2);
    nextDay(sim, 7);
    expect(at(sim, 3, 1)?.type).toBe('object.bush-blackberry');
  });

  it('a freshly planted sapling can be dug up with any tool and comes back', () => {
    const sim = noRegrowth(simOn(['S......', '.......', '.......']));
    standOn(sim, 2, 1);
    hold(sim, 'sapling.blackberry');
    sim.dispatch({ type: 'useItem', tile: { x: 3, y: 1 } });
    hold(sim, 'tool.hoe', 1, 1);
    swing(sim, { x: 3, y: 1 });
    expect(at(sim, 3, 1)).toBeUndefined();
    expect(count(sim, 'sapling.blackberry')).toBe(1);
  });

  it('the developer command grows fruit plants one day', () => {
    const sim = noRegrowth(simOn(['S.....', '..B...', '......']));
    sim.dispatch({ type: 'debugGrowTrees' });
    sim.dispatch({ type: 'debugGrowTrees' });
    expect(at(sim, 2, 1)?.fruit).toBe(1);
    expect(sim.state.time.day).toBe(1);
  });
});
