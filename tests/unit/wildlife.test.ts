import { describe, expect, it } from 'vitest';
import { loadContent } from '../../src/content';
import { countOf, createSimulation, generateRegion, loadSavedGame, serializeGame, wildAbout, type Simulation, type TilesetJson } from '../../src/sim';
import { caveSource, farmSource, readAsset, record, runSeconds } from './helpers';

const content = loadContent();
const tileset = readAsset('tilesets/ground.json') as TilesetJson;
const codru = generateRegion(content, 'map.codru', 9, tileset);
function game(): Simulation {
  const sim = createSimulation(loadContent(), [farmSource(), codru, caveSource()], 9);
  sim.dispatch({ type: 'debugTravel', mapId: 'map.codru' });
  sim.step();
  return sim;
}

describe('wildlife', () => {
  it('keeps hours: deer at dawn and dusk, owls at night, hedgehogs in the evening', () => {
    const s = (id: string) => content.wildlife.species.get(id)!;
    expect(wildAbout(s('wild.deer'), 6 * 60)).toBe(true);
    expect(wildAbout(s('wild.deer'), 13 * 60)).toBe(false);
    expect(wildAbout(s('wild.owl'), 23 * 60)).toBe(true);
    expect(wildAbout(s('wild.owl'), 25 * 60)).toBe(true);
    expect(wildAbout(s('wild.owl'), 12 * 60)).toBe(false);
    expect(wildAbout(s('wild.hedgehog'), 19 * 60)).toBe(true);
  });

  it('animals come near the player in the Codru, by their ground, never on the farm', () => {
    const sim = game();
    sim.state.time.minute = 7 * 60;
    runSeconds(sim, 40);
    const near = sim.state.wildlife.actors;
    expect(near.length).toBeGreaterThan(0);
    expect(near.length).toBeLessThanOrEqual(sim.content.wildlife.rules.maxNear);
    for (const a of near) expect(wildAbout(sim.content.wildlife.species.get(a.species)!, sim.state.time.minute)).toBe(true);
    sim.dispatch({ type: 'debugTravel', mapId: 'map.farm' });
    runSeconds(sim, 20);
    expect(sim.state.wildlife.actors).toHaveLength(0);
  });

  it('an animal the player comes close to is seen and startled: it runs off (and may leave a hazelnut)', () => {
    const sim = game();
    sim.state.time.minute = 9 * 60;
    sim.content.wildlife.rules.dropChance = 1;
    const p = sim.state.player;
    // on the side with open ground to run into
    const map = sim.maps.get('map.codru');
    const open = (dx: number) => [1, 2, 3, 4].every((k) => !map.blocked[Math.floor(p.y / 16) * map.width + Math.floor((p.x + dx * (k + 1) * 16) / 16)]);
    const side = open(1) ? 1 : -1;
    sim.state.wildlife.actors.push({ id: 99, species: 'wild.squirrel', mapId: 'map.codru', x: p.x + side * 20, y: p.y, facing: 'left', mode: 'idle', timer: 5, dx: 0, dy: 0, startled: false });
    const seen = record(sim, 'wildSeen');
    const startled = record(sim, 'wildStartled');
    sim.step();
    expect(seen.map((s) => s.species)).toContain('wild.squirrel');
    expect(startled[0]).toMatchObject({ species: 'wild.squirrel', drop: 'food.hazelnut' });
    const a = sim.state.wildlife.actors.find((x) => x.id === 99)!;
    expect(a.mode).toBe('flee');
    expect(sim.state.inventory.ground.some((g) => g.item === 'food.hazelnut')).toBe(true);
    const x0 = a.x;
    runSeconds(sim, 0.5);
    expect(Math.abs(a.x - p.x)).toBeGreaterThan(Math.abs(x0 - p.x));
  });

  it('a hedgehog curls up instead of running', () => {
    const sim = game();
    sim.state.time.minute = 19 * 60;
    const p = sim.state.player;
    sim.state.wildlife.actors.push({ id: 7, species: 'wild.hedgehog', mapId: 'map.codru', x: p.x + 16, y: p.y, facing: 'left', mode: 'walk', timer: 5, dx: -1, dy: 0, startled: false });
    sim.step();
    expect(sim.state.wildlife.actors.find((a) => a.id === 7)!.mode).toBe('curl');
  });

  it('a loaded game has the same animals where they were', () => {
    const sim = game();
    sim.state.time.minute = 7 * 60;
    runSeconds(sim, 30);
    const back = loadSavedGame(sim.content, [farmSource(), codru, caveSource()], JSON.stringify(serializeGame(sim))).sim;
    expect(back.state.wildlife).toEqual(sim.state.wildlife);
  });
});

describe('encyclopedia', () => {
  it('counts mushrooms gathered, fish caught and animals seen; a full category gives its reward once', () => {
    const sim = game();
    const entries = record(sim, 'encyclopediaEntry');
    const done = record(sim, 'encyclopediaCompleted');
    sim.events.emit('itemsGained', { item: 'food.porcini', count: 1 });
    sim.events.emit('itemsGained', { item: 'food.porcini', count: 1 });
    sim.events.emit('wildSeen', { species: 'wild.fox', mapId: 'map.codru' });
    expect(entries.map((e) => e.entry)).toEqual(['food.porcini', 'wild.fox']);
    expect(entries[0]).toMatchObject({ category: 'book.mushrooms', found: 1, total: 3 });
    const money = sim.state.economy.money;
    sim.events.emit('itemsGained', { item: 'food.chanterelle', count: 1 });
    sim.events.emit('itemsGained', { item: 'food.deathcap', count: 1 });
    expect(done).toHaveLength(1);
    expect(done[0]!.category).toBe('book.mushrooms');
    expect(sim.state.economy.money).toBe(money + 300);
    expect(countOf(sim.state.inventory.slots, 'dish.mushroom-stew')).toBeGreaterThanOrEqual(2);
    sim.events.emit('itemsGained', { item: 'food.deathcap', count: 1 });
    expect(done).toHaveLength(1);
  });

  it('is saved with the game', () => {
    const sim = game();
    sim.dispatch({ type: 'debugFillEncyclopedia' });
    const back = loadSavedGame(sim.content, [farmSource(), codru, caveSource()], serializeGame(sim)).sim;
    expect(back.state.encyclopedia.done).toHaveLength(sim.content.encyclopedia.length);
  });
});

describe('passing out far from home', () => {
  it('loses half of the day\'s finds; at home nothing is lost', () => {
    const sim = game();
    sim.state.inventory.slots[5] = { item: 'food.porcini', count: 4 };
    sim.events.emit('foraged', { mapId: 'map.codru', tile: { x: 1, y: 1 }, object: 'object.forage-porcini', item: 'food.porcini', count: 4 });
    const lost = record(sim, 'findsLost');
    sim.state.time.minute = sim.content.balance.time.dayEndMinute - 1;
    runSeconds(sim, 10);
    expect(lost).toHaveLength(1);
    expect(lost[0]!.items).toEqual([{ item: 'food.porcini', count: 2 }]);
    expect(countOf(sim.state.inventory.slots, 'food.porcini')).toBe(2);

    const home = createSimulation(loadContent(), [farmSource(), codru, caveSource()], 9);
    home.state.inventory.slots[5] = { item: 'food.porcini', count: 4 };
    home.events.emit('foraged', { mapId: 'map.codru', tile: { x: 1, y: 1 }, object: 'object.forage-porcini', item: 'food.porcini', count: 4 });
    home.state.time.minute = home.content.balance.time.dayEndMinute - 1;
    runSeconds(home, 10);
    expect(countOf(home.state.inventory.slots, 'food.porcini')).toBe(4);
  });
});
