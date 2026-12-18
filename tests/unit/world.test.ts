import { describe, expect, it } from 'vitest';
import { addObject, isFreeGround, objectAt, removeObject, replaceObject } from '../../src/sim/systems/world';
import { farmSim, simOn } from './helpers';

describe('world objects', () => {
  it('loads the map objects into state with unique IDs and the same collision', () => {
    const sim = farmSim();
    const objects = sim.state.world.maps['map.farm']!.objects;
    const map = sim.maps.get('map.farm');
    expect(objects).toHaveLength(map.objects.length);
    expect(new Set(objects.map((o) => o.id)).size).toBe(objects.length);
    const house = objects.find((o) => o.type === 'object.house')!;
    const tile = { x: Math.floor(house.x / 16), y: Math.floor((house.y - 1) / 16) };
    expect(objectAt(sim, 'map.farm', tile)?.id).toBe(house.id);
  });

  it('adding and removing objects updates collision and occupancy', () => {
    const sim = simOn(['S....', '.....']);
    const map = sim.maps.get('map.test');
    const tile = { x: 3, y: 1 };
    const i = tile.y * map.width + tile.x;
    const events: string[] = [];
    sim.events.on('objectAdded', () => events.push('added'));
    sim.events.on('objectRemoved', () => events.push('removed'));
    sim.events.on('objectChanged', () => events.push('changed'));
    const o = addObject(sim, 'map.test', 'object.stone', tile)!;
    expect(map.blocked[i]).toBe(1);
    expect(isFreeGround(sim, 'map.test', tile)).toBe(false);
    expect(addObject(sim, 'map.test', 'object.weed', tile)).toBeNull();
    replaceObject(sim, 'map.test', o.id, 'object.tree-oak-stage-0');
    expect(map.blocked[i]).toBe(0); // not solid, still occupied
    expect(map.occupant[i]).toBe(o.id);
    removeObject(sim, 'map.test', o.id);
    expect(map.occupant[i]).toBe(0);
    expect(events).toEqual(['added', 'changed', 'removed']);
    expect(sim.state.world.rev).toBe(3);
  });
});
