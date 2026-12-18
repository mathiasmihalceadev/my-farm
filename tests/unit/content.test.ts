import { describe, expect, it } from 'vitest';
import { bundledContent, ContentError, loadContent } from '../../src/content';

describe('content', () => {
  it('bundled content validates', () => {
    const c = loadContent();
    expect(c.balance.time.secondsPerTick).toBe(7);
    expect(c.objects.get('object.house')?.size).toEqual([96, 88]);
  });

  it('rejects invalid balance values', () => {
    const balance = structuredClone(bundledContent.balance) as { time: { minutesPerTick: number } };
    balance.time.minutesPerTick = -1;
    expect(() => loadContent({ ...bundledContent, balance })).toThrow(ContentError);
  });

  it('rejects bad IDs and dangling map references', () => {
    expect(() => loadContent({ ...bundledContent, objects: { objects: [{ id: 'House', sprite: 'house', size: [1, 1], collision: { x: 0, y: 0, w: 0, h: 0 } }] } })).toThrow(
      ContentError,
    );
    expect(() => loadContent({ ...bundledContent, world: { maps: [{ id: 'map.farm', file: 'a' }], startMap: 'map.town', homeMap: 'map.farm' } })).toThrow(
      /startMap/,
    );
  });

  it('matches the GDD values for tools, items and obstacles', () => {
    const c = loadContent();
    expect(c.balance.tools.energyCost).toMatchObject({ 'tool.hoe': 2, 'tool.axe': 2, 'tool.watering-can': 2, 'tool.pickaxe': 2, 'tool.scythe': 0 });
    expect(c.items.get('food.apple')?.energy).toBe(30);
    expect(c.items.get('food.blackberry')?.energy).toBe(15);
    expect(c.obstacles.get('object.tree-oak')).toMatchObject({ hits: 10, leaves: 'object.stump' });
    expect(c.obstacles.get('object.stump')?.hits).toBe(5);
    const tree = c.trees.get('tree.oak')!;
    expect(tree.stages).toHaveLength(4);
    expect(tree.stages.reduce((n, s) => n + (s.days ?? 0), 0)).toBe(12);
  });

  it('rejects dangling item and object references', () => {
    const obstacles = { obstacles: [{ object: 'object.tree-oak', tools: ['tool.axe'], hits: 1, drops: [{ item: 'item.gold', min: 1, max: 1 }] }] };
    expect(() => loadContent({ ...bundledContent, obstacles })).toThrow(/unknown item item.gold/);
    const trees = { trees: [{ id: 'tree.x', seed: 'item.tree-seed', stages: [{ object: 'object.nope', days: 1 }, { object: 'object.tree-oak' }] }] };
    expect(() => loadContent({ ...bundledContent, trees })).toThrow(/unknown object/);
    const items = { items: [{ id: 'tool.axe', category: 'tool' }] };
    expect(() => loadContent({ ...bundledContent, items })).toThrow(ContentError);
  });

  it('matches the GDD values for fruit plants, saplings and the cart', () => {
    const c = loadContent();
    const days = (id: string) => c.trees.get(id)!.stages.reduce((n, s) => n + (s.days ?? 0), 0);
    expect(days('tree.apple')).toBe(14);
    expect(days('tree.blackberry')).toBe(7);
    expect(c.trees.get('tree.apple')!.fruit).toEqual({ item: 'food.apple', everyDays: 3, max: 3 });
    expect(c.trees.get('tree.blackberry')!.fruit).toEqual({ item: 'food.blackberry', everyDays: 2, max: 3 });
    expect(c.trees.get('tree.apple')!.spacing).toBe(1);
    expect(c.obstacles.get('object.tree-apple')?.hits).toBe(10);
    expect(c.obstacles.get('object.bush-blackberry')!.hits).toBeLessThan(10);
    const cart = c.shops.get('shop.cart')!;
    expect([cart.openMinute, cart.closeMinute]).toEqual([540, 1020]);
    expect(c.balance.economy.startMoney).toBe(500);
  });

  it('rejects shop stock without a price and placeables that do not point back to their item', () => {
    const shop = { shops: [{ id: 'shop.x', object: 'object.cart', zone: 'shop', openMinute: 540, closeMinute: 1020, stock: ['food.apple'] }] };
    expect(() => loadContent({ ...bundledContent, shop })).toThrow(/buyPrice/);
    const building = structuredClone(bundledContent.building) as { placeables: { item: string; object: string }[] };
    building.placeables[0]!.object = 'object.stump';
    expect(() => loadContent({ ...bundledContent, building })).toThrow(/must have "item"/);
  });
});
