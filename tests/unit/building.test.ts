import { describe, expect, it } from 'vitest';
import { canRegrowAt } from '../../src/sim/systems/clearing';
import { connectionMask, countOf, isFreeGround, isGateVertical, neighbourMask, objectAt, pathAt, placementProblem } from '../../src/sim';
import { speedMultiplier } from '../../src/sim/systems/player';
import { hold, interact, noRegrowth, record, runSeconds, simOn, standOn, swing } from './helpers';

const M = 'map.test';
const ROWS = ['S.......', '........', '........', '........', '...#....', '..~D....'];
const build = () => noRegrowth(simOn(ROWS));
const place = (sim: ReturnType<typeof build>, item: string, tile: { x: number; y: number }, slot = 5) => {
  hold(sim, item, 10, slot);
  return sim.dispatch({ type: 'useItem', tile });
};
const blocked = (sim: ReturnType<typeof build>, x: number, y: number) => {
  const map = sim.maps.get(M);
  return map.blocked[y * map.width + x] === 1;
};
const count = (sim: ReturnType<typeof build>, item: string) => countOf(sim.state.inventory.slots, item);

describe('placement', () => {
  it('places a fence from the hotbar: one item is used and the fence blocks movement', () => {
    const sim = build();
    standOn(sim, 2, 2);
    const placed = record(sim, 'objectPlaced');
    expect(place(sim, 'place.fence-wattle', { x: 3, y: 2 }).ok).toBe(true);
    expect(objectAt(sim, M, { x: 3, y: 2 })?.type).toBe('object.fence-wattle');
    expect(sim.state.inventory.slots[5]!.count).toBe(9);
    expect(blocked(sim, 3, 2)).toBe(true);
    expect(placed[0]).toMatchObject({ item: 'place.fence-wattle', tile: { x: 3, y: 2 } });
  });

  it('refuses walls, water, objects, tilled soil, zones that must stay clear and the player tile', () => {
    const sim = build();
    standOn(sim, 2, 4);
    expect(placementProblem(sim, M, 'place.fence-wattle', { x: 3, y: 4 })).toBe('blocked');
    expect(placementProblem(sim, M, 'place.fence-wattle', { x: 2, y: 5 })).toBe('blocked');
    expect(placementProblem(sim, M, 'place.fence-wattle', { x: 3, y: 5 })).toBe('blocked'); // door (blocked)
    expect(placementProblem(sim, M, 'place.fence-wattle', { x: 2, y: 4 })).toBe('player');
    expect(placementProblem(sim, M, 'place.path-wood', { x: 2, y: 4 })).toBeNull();
    expect(placementProblem(sim, M, 'place.fence-wattle', { x: -1, y: 4 })).toBe('outOfMap');
    expect(placementProblem(sim, M, 'item.wood', { x: 1, y: 3 })).toBe('notPlaceable');
    sim.maps.get(M).zones.push({ id: 99, type: 'shop', name: 'shop', x: 5 * 16, y: 1 * 16, width: 16, height: 16 });
    expect(placementProblem(sim, M, 'place.chest', { x: 5, y: 1 })).toBe('keepClear');

    place(sim, 'place.fence-wattle', { x: 1, y: 3 });
    expect(placementProblem(sim, M, 'place.chest', { x: 1, y: 3 })).toBe('occupied');
    expect(placementProblem(sim, M, 'place.path-stone', { x: 1, y: 3 })).toBe('occupied');

    hold(sim, 'tool.hoe', 1, 0);
    swing(sim, { x: 1, y: 4 });
    expect(placementProblem(sim, M, 'place.fence-wattle', { x: 1, y: 4 })).toBe('soil');
    expect(placementProblem(sim, M, 'place.path-straw', { x: 1, y: 4 })).toBe('soil');
    // A refused placement keeps the item.
    standOn(sim, 2, 4);
    hold(sim, 'place.fence-wattle', 3, 5);
    expect(sim.dispatch({ type: 'useItem', tile: { x: 1, y: 4 } }).ok).toBe(false);
    expect(sim.state.inventory.slots[5]!.count).toBe(3);
  });

  it('placed objects come back with the pickaxe or the axe, not with other tools', () => {
    const sim = build();
    standOn(sim, 2, 2);
    place(sim, 'place.fence-wattle', { x: 3, y: 2 });
    hold(sim, 'tool.hoe', 1, 0);
    swing(sim, { x: 3, y: 2 });
    expect(objectAt(sim, M, { x: 3, y: 2 })).toBeDefined();
    hold(sim, 'tool.pickaxe', 1, 0);
    swing(sim, { x: 3, y: 2 });
    expect(objectAt(sim, M, { x: 3, y: 2 })).toBeUndefined();
    expect(count(sim, 'place.fence-wattle')).toBe(10);
    place(sim, 'place.gate', { x: 3, y: 2 });
    hold(sim, 'tool.axe', 1, 0);
    swing(sim, { x: 3, y: 2 });
    expect(count(sim, 'place.gate')).toBe(10);
  });
});

describe('fences and gates', () => {
  it('connection mask: N=1 E=2 S=4 W=8', () => {
    const at = new Set(['2,1', '3,2', '2,3', '1,2']);
    expect(neighbourMask({ x: 2, y: 2 }, (x, y) => at.has(`${x},${y}`))).toBe(15);
    expect(neighbourMask({ x: 2, y: 2 }, (x, y) => x === 2 && y === 1)).toBe(1);
    expect(neighbourMask({ x: 2, y: 2 }, (x, y) => x === 1 && y === 2)).toBe(8);
  });

  it('fences connect to neighbouring fences and gates, not to other objects', () => {
    const sim = noRegrowth(simOn(['S.......', '........', '...w....', '........', '........']));
    standOn(sim, 2, 3);
    for (const x of [1, 2, 3]) place(sim, 'place.fence-wattle', { x, y: 4 });
    place(sim, 'place.gate', { x: 1, y: 3 });
    place(sim, 'place.fence-wattle', { x: 3, y: 3 });
    expect(connectionMask(sim, M, { x: 1, y: 4 })).toBe(1 | 2);
    expect(connectionMask(sim, M, { x: 2, y: 4 })).toBe(2 | 8);
    // (3,3) has a weed to the north: no connection to it.
    expect(connectionMask(sim, M, { x: 3, y: 3 })).toBe(4);
    expect(connectionMask(sim, M, { x: 1, y: 3 })).toBe(4);
    expect(isGateVertical(connectionMask(sim, M, { x: 1, y: 3 }))).toBe(true);
    expect(isGateVertical(2 | 8)).toBe(false);
    expect(isGateVertical(0)).toBe(false);
    expect(isGateVertical(1 | 2)).toBe(false);
  });

  it('a gate opens and closes with right click; open it can be walked through', () => {
    const sim = build();
    standOn(sim, 2, 2);
    place(sim, 'place.gate', { x: 3, y: 2 });
    expect(blocked(sim, 3, 2)).toBe(true);
    const toggled = record(sim, 'gateToggled');
    expect(interact(sim, { x: 3, y: 2 }).ok).toBe(true);
    expect(objectAt(sim, M, { x: 3, y: 2 })?.type).toBe('object.gate-open');
    expect(blocked(sim, 3, 2)).toBe(false);
    // Walk east through the open gate.
    sim.dispatch({ type: 'move', dir: { x: 1, y: 0 } });
    runSeconds(sim, 0.5);
    expect(sim.state.player.x).toBeGreaterThan(3 * 16 + 8);
    sim.dispatch({ type: 'move', dir: { x: 0, y: 0 } });
    interact(sim, { x: 3, y: 2 });
    expect(blocked(sim, 3, 2)).toBe(true);
    expect(toggled.map((e) => e.open)).toEqual([true, false]);
  });

  it('a gate does not close on the player', () => {
    const sim = build();
    standOn(sim, 2, 2);
    place(sim, 'place.gate', { x: 3, y: 2 });
    interact(sim, { x: 3, y: 2 });
    standOn(sim, 3, 2);
    interact(sim, { x: 3, y: 2 });
    expect(objectAt(sim, M, { x: 3, y: 2 })?.type).toBe('object.gate-open');
  });
});

describe('paths', () => {
  it('a placed path is a ground tile: speed bonus, no weeds, no tilling, no seeds', () => {
    const sim = build();
    standOn(sim, 2, 2);
    expect(place(sim, 'place.path-straw', { x: 3, y: 2 }).ok).toBe(true);
    expect(pathAt(sim, M, { x: 3, y: 2 })).toBe('path.straw');
    const map = sim.maps.get(M);
    expect(blocked(sim, 3, 2)).toBe(false);
    const c = sim.content.balance.player.collider;
    expect(speedMultiplier(map, { x: 3 * 16 + 8, y: 2 * 16 + 12 }, c, 1.25)).toBe(1.25);
    expect(isFreeGround(sim, M, { x: 3, y: 2 })).toBe(false);
    expect(canRegrowAt(sim, M, { x: 3, y: 2 })).toBe(false);
    hold(sim, 'item.tree-seed', 1, 6);
    expect(sim.dispatch({ type: 'useItem', tile: { x: 3, y: 2 } }).ok).toBe(false);
    expect(placementProblem(sim, M, 'place.path-wood', { x: 3, y: 2 })).toBe('path');
    // Objects may stand on a path.
    expect(placementProblem(sim, M, 'place.fence-wattle', { x: 3, y: 2 })).toBeNull();
  });

  it('the hoe or the pickaxe takes a path back up instead of tilling', () => {
    const sim = build();
    standOn(sim, 2, 2);
    place(sim, 'place.path-stone', { x: 3, y: 2 });
    place(sim, 'place.path-wood', { x: 3, y: 3 });
    hold(sim, 'tool.hoe', 1, 0);
    swing(sim, { x: 3, y: 2 });
    expect(pathAt(sim, M, { x: 3, y: 2 })).toBeUndefined();
    expect(sim.state.farming.maps[M]!.soil['3,2']).toBeUndefined();
    expect(count(sim, 'place.path-stone')).toBe(1);
    hold(sim, 'tool.axe', 1, 0);
    swing(sim, { x: 3, y: 3 });
    expect(pathAt(sim, M, { x: 3, y: 3 })).toBe('path.wood');
    hold(sim, 'tool.pickaxe', 1, 0);
    swing(sim, { x: 3, y: 3 });
    expect(pathAt(sim, M, { x: 3, y: 3 })).toBeUndefined();
    expect(sim.maps.get(M).floor[3 * 8 + 3]).toBe(0);
    // Without a path the hoe tills again.
    hold(sim, 'tool.hoe', 1, 0);
    swing(sim, { x: 3, y: 2 });
    expect(sim.state.farming.maps[M]!.soil['3,2']).toBeDefined();
  });

  it('with a fence on a path, a tool hit picks up the fence first', () => {
    const sim = build();
    standOn(sim, 2, 2);
    place(sim, 'place.path-wood', { x: 3, y: 2 });
    place(sim, 'place.fence-wattle', { x: 3, y: 2 });
    hold(sim, 'tool.pickaxe', 1, 0);
    swing(sim, { x: 3, y: 2 });
    expect(objectAt(sim, M, { x: 3, y: 2 })).toBeUndefined();
    expect(pathAt(sim, M, { x: 3, y: 2 })).toBe('path.wood');
  });
});
