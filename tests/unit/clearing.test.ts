import { describe, expect, it } from 'vitest';
import { Rng } from '../../src/sim/core/rng';
import { canRegrowAt, rollDrops } from '../../src/sim/systems/clearing';
import { countOf, isFreeGround, objectAt } from '../../src/sim';
import { hold, simOn, standOn, swing } from './helpers';

const wood = (sim: ReturnType<typeof simOn>) => countOf(sim.state.inventory.slots, 'item.wood');

describe('obstacles', () => {
  it('a tree takes 10 axe hits, gives 10 wood and leaves a stump', () => {
    const sim = simOn(['S....', '..T..', '.....']);
    standOn(sim, 1, 1);
    hold(sim, 'tool.axe');
    const tile = { x: 2, y: 1 };
    const tree = objectAt(sim, 'map.test', tile)!;
    expect(tree.type).toBe('object.tree-oak');
    for (let i = 0; i < 9; i++) swing(sim, tile);
    expect(objectAt(sim, 'map.test', tile)?.type).toBe('object.tree-oak');
    expect(objectAt(sim, 'map.test', tile)?.hits).toBe(9);
    expect(wood(sim)).toBe(0);
    swing(sim, tile);
    expect(objectAt(sim, 'map.test', tile)?.type).toBe('object.stump');
    expect(wood(sim)).toBe(10);
    expect(sim.state.energy.current).toBe(150 - 20);
  });

  it('a stump takes 5 hits and gives 2 wood, then the tile is free and walkable', () => {
    const sim = simOn(['S....', '..u..', '.....']);
    standOn(sim, 1, 1);
    hold(sim, 'tool.axe');
    const tile = { x: 2, y: 1 };
    const map = sim.maps.get('map.test');
    expect(map.blocked[1 * map.width + 2]).toBe(1);
    for (let i = 0; i < 5; i++) swing(sim, tile);
    expect(objectAt(sim, 'map.test', tile)).toBeUndefined();
    expect(wood(sim)).toBe(2);
    expect(map.blocked[1 * map.width + 2]).toBe(0);
    expect(isFreeGround(sim, 'map.test', tile)).toBe(true);
  });

  it('twig: axe, 1 wood; stone: pickaxe, 1-2 stone; tall grass: scythe, 1 fiber', () => {
    const sim = simOn(['S....', '.tog.', '.....']);
    standOn(sim, 2, 2);
    hold(sim, 'tool.axe');
    swing(sim, { x: 1, y: 1 });
    expect(wood(sim)).toBe(1);
    hold(sim, 'tool.pickaxe', 1, 1);
    swing(sim, { x: 2, y: 1 });
    expect(countOf(sim.state.inventory.slots, 'item.stone')).toBeGreaterThanOrEqual(1);
    expect(countOf(sim.state.inventory.slots, 'item.stone')).toBeLessThanOrEqual(2);
    hold(sim, 'tool.scythe', 1, 2);
    swing(sim, { x: 3, y: 1 });
    expect(countOf(sim.state.inventory.slots, 'item.fiber')).toBe(1);
    for (const x of [1, 2, 3]) expect(objectAt(sim, 'map.test', { x, y: 1 })).toBeUndefined();
  });

  it('the wrong tool does nothing to the obstacle (but still costs energy)', () => {
    const sim = simOn(['S....', '.oTg.', '.....']);
    standOn(sim, 2, 2);
    hold(sim, 'tool.axe');
    swing(sim, { x: 1, y: 1 }); // axe on stone
    hold(sim, 'tool.pickaxe', 1, 1);
    swing(sim, { x: 2, y: 1 }); // pickaxe on tree
    hold(sim, 'tool.hoe', 1, 2);
    swing(sim, { x: 3, y: 1 }); // hoe on tall grass
    expect(objectAt(sim, 'map.test', { x: 1, y: 1 })?.type).toBe('object.stone');
    expect(objectAt(sim, 'map.test', { x: 2, y: 1 })?.hits).toBeUndefined();
    expect(objectAt(sim, 'map.test', { x: 3, y: 1 })?.type).toBe('object.grass-tall');
    expect(sim.state.energy.current).toBe(144);
  });

  it('weeds go with the scythe or any other tool except the watering can', () => {
    const sim = simOn(['S....', 'wwwww', '.....']);
    standOn(sim, 2, 2);
    hold(sim, 'tool.watering-can');
    swing(sim, { x: 1, y: 1 });
    expect(objectAt(sim, 'map.test', { x: 1, y: 1 })?.type).toBe('object.weed');
    for (const [slot, tool, x] of [[1, 'tool.scythe', 1], [2, 'tool.hoe', 2], [3, 'tool.axe', 3]] as const) {
      hold(sim, tool, 1, slot);
      swing(sim, { x, y: 1 });
      expect(objectAt(sim, 'map.test', { x, y: 1 })).toBeUndefined();
    }
  });

  it('drops are rolled with the seeded RNG and respect chance and range', () => {
    const drops = [
      { item: 'item.wood', min: 10, max: 10 },
      { item: 'item.tree-seed', min: 1, max: 1, chance: 0.5 },
    ];
    const a = new Rng(Rng.createState(7));
    const b = new Rng(Rng.createState(7));
    const runs = Array.from({ length: 200 }, () => rollDrops(a, drops));
    expect(runs).toEqual(Array.from({ length: 200 }, () => rollDrops(b, drops)));
    expect(runs.every((r) => r[0]!.count === 10)).toBe(true);
    const seeds = runs.filter((r) => r.some((d) => d.item === 'item.tree-seed')).length;
    expect(seeds).toBeGreaterThan(60);
    expect(seeds).toBeLessThan(140);
    expect(rollDrops(a, [{ item: 'item.fiber', min: 1, max: 1, chance: 0 }])).toEqual([]);
  });
});

describe('regrowth', () => {
  it('never places debris on paths, water, collision, objects, zones or next to the player', () => {
    const sim = simOn(['S.==~~#', '...T...', 'D......', '.......']);
    standOn(sim, 1, 1);
    const at = (x: number, y: number) => canRegrowAt(sim, 'map.test', { x, y });
    expect(at(2, 0)).toBe(false); // path
    expect(at(4, 0)).toBe(false); // water
    expect(at(6, 0)).toBe(false); // collision
    expect(at(3, 1)).toBe(false); // tree
    expect(at(0, 2)).toBe(false); // door zone
    expect(at(2, 2)).toBe(false); // next to the player
    expect(at(5, 3)).toBe(true);
    sim.state.inventory.ground.push({ id: 1, mapId: 'map.test', item: 'item.wood', count: 1, x: 5 * 16 + 8, y: 3 * 16 + 10 });
    expect(at(5, 3)).toBe(false); // item lying there
  });

  it('adds weeds, stones or twigs each night only on allowed tiles, up to the cap', () => {
    const rows = ['S' + '.'.repeat(15), ...Array.from({ length: 9 }, (_, y) => (y % 3 === 0 ? '='.repeat(16) : '.'.repeat(16)))];
    const sim = simOn(rows, 42);
    const map = sim.maps.get('map.test');
    const allowed = new Set(['object.weed', 'object.twig', 'object.stone']);
    for (let d = 0; d < 20; d++) sim.dispatch({ type: 'debugNextDay' });
    const objects = sim.state.world.maps['map.test']!.objects;
    expect(objects.length).toBeGreaterThan(20);
    for (const o of objects) {
      expect(allowed.has(o.type)).toBe(true);
      const tx = Math.floor(o.x / 16);
      const ty = Math.floor((o.y - 1) / 16);
      expect(map.path[ty * map.width + tx]).toBe(0);
    }
    sim.content.balance.regrowth.maxDebris = objects.length;
    sim.dispatch({ type: 'debugNextDay' });
    expect(sim.state.world.maps['map.test']!.objects.length).toBe(objects.length);
  });

  it('regrowth is deterministic for a seed', () => {
    const rows = Array.from({ length: 8 }, (_, y) => (y === 0 ? 'S' : '.') + '.'.repeat(11));
    const a = simOn(rows, 5);
    const b = simOn(rows, 5);
    for (let d = 0; d < 5; d++) {
      a.dispatch({ type: 'debugNextDay' });
      b.dispatch({ type: 'debugNextDay' });
    }
    expect(a.state.world).toEqual(b.state.world);
  });
});
