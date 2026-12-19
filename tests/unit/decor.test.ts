import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadContent } from '../../src/content';
import en from '../../src/i18n/en.json';
import ro from '../../src/i18n/ro.json';
import { connectionMask, isBlocked, objectAt, type Simulation } from '../../src/sim';
import { hold, noRegrowth, record, runSeconds, simOn, standOn, swing } from './helpers';

const assets = fileURLToPath(new URL('../../public/assets', import.meta.url));
const ROWS = ['##########', '#S.......#', '#........#', '#........#', '#........#', '#........#', '##########'];
const M = 'map.test';

describe('decorations (v0.2)', () => {
  const c = loadContent();
  const decor = c.building.placeables.filter((p) => !['place.fence-wattle', 'place.gate', 'place.chest', 'place.coop', 'place.barn'].includes(p.item));

  it('every decoration is crafted, placed as its object, has an icon, a sprite and names', () => {
    expect(decor.length).toBeGreaterThanOrEqual(20);
    const crafted = new Set([...c.recipes.values()].map((r) => r.output.item));
    for (const p of decor) {
      const o = c.objects.get(p.object)!;
      expect(crafted.has(p.item), p.item).toBe(true);
      expect(existsSync(join(assets, 'items', `${p.item}.png`)), p.item).toBe(true);
      expect(existsSync(join(assets, 'sprites', `${o.sprite}.png`)), o.sprite).toBe(true);
      if (o.light) expect(existsSync(join(assets, 'sprites', `${o.sprite}.light.png`)), o.sprite).toBe(true);
      expect((en as Record<string, string>)[`items.${p.item}`], p.item).toBeTruthy();
      expect((ro as Record<string, string>)[`items.${p.item}`], p.item).toBeTruthy();
    }
    // the three lanterns light up at night
    expect(decor.filter((p) => c.objects.get(p.object)?.light).map((p) => p.item).sort()).toEqual(['place.lantern-iron', 'place.lantern-post', 'place.lantern-small', 'place.lantern-street']);
  });

  function place(sim: Simulation, item: string, tile: { x: number; y: number }, from: { x: number; y: number }) {
    standOn(sim, from.x, from.y);
    hold(sim, item, 1, 9);
    return sim.dispatch({ type: 'useItem', tile });
  }

  it('a bench blocks its two tiles; an arch covers three tiles and can be walked under', () => {
    const sim = noRegrowth(simOn(ROWS));
    const map = sim.maps.get(M);
    expect(place(sim, 'place.bench', { x: 2, y: 2 }, { x: 2, y: 3 }).ok).toBe(true);
    expect([isBlocked(map, 2, 2), isBlocked(map, 3, 2), isBlocked(map, 4, 2)]).toEqual([true, true, false]);
    expect(place(sim, 'place.arch-roses', { x: 6, y: 3 }, { x: 6, y: 4 }).ok).toBe(true);
    expect([5, 6, 7].map((x) => isBlocked(map, x, 3))).toEqual([false, false, false]);
    expect([5, 6, 7].map((x) => objectAt(sim, M, { x, y: 3 })?.type)).toEqual(['object.arch-roses', 'object.arch-roses', 'object.arch-roses']);
  });

  it('a well refills the watering can', () => {
    const sim = noRegrowth(simOn(ROWS));
    expect(place(sim, 'place.well', { x: 5, y: 3 }, { x: 5, y: 4 }).ok).toBe(true);
    sim.state.inventory.slots[2] = { item: 'tool.watering-can', count: 1, data: { water: 0 } };
    sim.state.inventory.selected = 2;
    const refills = record(sim, 'wateringCanRefilled');
    standOn(sim, 5, 4, 'up');
    swing(sim, { x: 5, y: 3 });
    runSeconds(sim, 0.1);
    expect(refills).toHaveLength(1);
    expect((sim.state.inventory.slots[2]?.data as { water: number }).water).toBeGreaterThan(0);
  });

  it('decorations come back with the pickaxe', () => {
    const sim = noRegrowth(simOn(ROWS));
    expect(place(sim, 'place.lantern-post', { x: 3, y: 3 }, { x: 3, y: 4 }).ok).toBe(true);
    hold(sim, 'tool.pickaxe', 1, 1);
    swing(sim, { x: 3, y: 3 });
    expect(objectAt(sim, M, { x: 3, y: 3 })).toBeUndefined();
    expect(sim.state.inventory.slots.some((s) => s?.item === 'place.lantern-post')).toBe(true);
  });

  it('a fence next to a building joins it (the building counts as a neighbour), not next to a bush or crate', () => {
    const sim = noRegrowth(simOn(ROWS));
    expect(place(sim, 'place.well', { x: 5, y: 3 }, { x: 5, y: 4 }).ok).toBe(true); // footprint 4-6 x 2-3
    expect(place(sim, 'place.fence-wattle', { x: 3, y: 3 }, { x: 3, y: 4 }).ok).toBe(true);
    expect(place(sim, 'place.fence-wattle', { x: 2, y: 3 }, { x: 2, y: 4 }).ok).toBe(true);
    expect(connectionMask(sim, M, { x: 3, y: 3 })).toBe(2 | 8); // east: the well, west: the fence
    expect(place(sim, 'place.crate', { x: 7, y: 5 }, { x: 7, y: 4 }).ok).toBe(true);
    expect(place(sim, 'place.fence-wattle', { x: 8, y: 5 }, { x: 8, y: 4 }).ok).toBe(true);
    expect(connectionMask(sim, M, { x: 8, y: 5 })).toBe(0);
  });
});
