import { describe, expect, it } from 'vitest';
import { animalsOf, countOf, homeInfo, isBlocked, loadSavedGame, objectsOf, productOf, serializeGame, spriteOf, type Simulation } from '../../src/sim';
import { asciiMap, farmPlaces, farmSim, hold, interact, nextDay, noRegrowth, record, runSeconds, simOn, standOn, swing, testContent } from './helpers';

const M = 'map.test';
const ROWS = [
  '####################',
  '#S.................#',
  '#..................#',
  '#..................#',
  '#..................#',
  '#..................#',
  '#..................#',
  '#..................#',
  '#..................#',
  '#..................#',
  '#..................#',
  '####################',
];

/** A sunny test farm with a coop placed at (6,4) (footprint 5-7 x 3-4, door below at (6,5)). */
function withCoop(seed = 3): Simulation {
  const sim = noRegrowth(simOn(ROWS, seed));
  sim.dispatch({ type: 'debugSetWeather', weather: 'sunny' });
  standOn(sim, 6, 5);
  hold(sim, 'place.coop', 1, 9);
  expect(sim.dispatch({ type: 'useItem', tile: { x: 6, y: 4 } }).ok).toBe(true);
  return sim;
}
const coop = (sim: Simulation) => objectsOf(sim, M).find((o) => o.type === 'object.coop')!;
const adopt = (sim: Simulation, item = 'animal.chicken') => sim.dispatch({ type: 'adoptAnimal', item });
const animals = (sim: Simulation) => animalsOf(sim, M);
/** Feeds the coop with hay from slot 1, standing below it. */
function feed(sim: Simulation, n: number): void {
  standOn(sim, 6, 5, 'up');
  hold(sim, 'item.hay', n, 1);
  expect(interact(sim, { x: 6, y: 4 }).ok).toBe(true);
}
/** Stands next to the animal and right-clicks its tile. */
function touch(sim: Simulation, index = 0): ReturnType<Simulation['dispatch']> {
  const a = animals(sim)[index]!;
  const tile = { x: Math.floor(a.x / 16), y: Math.floor((a.y - 1) / 16) };
  standOn(sim, tile.x, tile.y + 1, 'up');
  // the farmer standing there does not move the animal; freeze it for the click
  a.act = 'idle';
  a.timer = 5;
  return interact(sim, tile);
}

describe('animals: homes and buying', () => {
  it('a placed coop covers its 3x2 footprint, with the pointer tile in the middle of the bottom row', () => {
    const sim = withCoop();
    const map = sim.maps.get(M);
    for (const [x, y] of [[5, 3], [7, 3], [5, 4], [7, 4]]) expect(isBlocked(map, x!, y!)).toBe(true);
    expect(isBlocked(map, 6, 5)).toBe(false);
    expect(homeInfo(sim, M, coop(sim))).toMatchObject({ kind: 'coop', hay: 0, animals: 0, capacity: 6 });
  });

  it('refuses a building that does not fit: walls, other objects, the player', () => {
    const sim = withCoop();
    hold(sim, 'place.barn', 1, 9);
    standOn(sim, 7, 7);
    expect(sim.dispatch({ type: 'useItem', tile: { x: 7, y: 6 } }).ok).toBe(false); // overlaps the coop
    standOn(sim, 2, 9);
    expect(sim.dispatch({ type: 'useItem', tile: { x: 2, y: 10 } }).ok).toBe(false); // into the wall
    standOn(sim, 14, 8);
    expect(sim.dispatch({ type: 'useItem', tile: { x: 14, y: 8 } }).ok).toBe(false); // on the farmer
    standOn(sim, 14, 9);
    expect(sim.dispatch({ type: 'useItem', tile: { x: 14, y: 8 } }).ok).toBe(true);
  });

  it('an animal needs a home of its kind with room', () => {
    const sim = noRegrowth(simOn(ROWS));
    expect(adopt(sim)).toEqual({ ok: false, reason: 'noHome.coop' });
    const s2 = withCoop();
    expect(adopt(s2, 'animal.cow')).toEqual({ ok: false, reason: 'noHome.barn' });
    for (let i = 0; i < 6; i++) expect(adopt(s2).ok).toBe(true);
    expect(adopt(s2, 'animal.duck')).toEqual({ ok: false, reason: 'homeFull.coop' });
    expect(homeInfo(s2, M, coop(s2))?.animals).toBe(6);
  });

  it('the cart sells animals into a home and takes the money only when it worked', () => {
    const sim = noRegrowth(farmSim(4));
    const { cart, atCart } = farmPlaces();
    standOn(sim, atCart.x, atCart.y, 'up');
    sim.dispatch({ type: 'debugAdvanceTime', minutes: 9 * 60 - sim.state.time.minute });
    sim.state.economy.money = 5000;
    expect(interact(sim, cart).ok).toBe(true);
    expect(sim.dispatch({ type: 'buy', item: 'animal.chicken' })).toEqual({ ok: false, reason: 'noHome.coop' });
    expect(sim.state.economy.money).toBe(5000);
    expect(sim.dispatch({ type: 'buy', item: 'place.coop' }).ok).toBe(true);
    expect(countOf(sim.state.inventory.slots, 'place.coop')).toBe(1);
    sim.dispatch({ type: 'closeShop' });
    // place it on the pasture
    const p = sim.maps.get('map.farm').zones.find((z) => z.type === 'pasture')!;
    const t = { x: p.x / 16 + 4, y: p.y / 16 + 3 };
    standOn(sim, t.x, t.y + 1);
    sim.state.inventory.selected = sim.state.inventory.slots.findIndex((s) => s?.item === 'place.coop');
    expect(sim.dispatch({ type: 'useItem', tile: t }).ok).toBe(true);
    standOn(sim, atCart.x, atCart.y, 'up');
    expect(interact(sim, cart).ok).toBe(true);
    expect(sim.dispatch({ type: 'buy', item: 'animal.chicken', count: 5 })).toEqual({ ok: false, reason: 'invalidCount' });
    expect(sim.dispatch({ type: 'buy', item: 'animal.chicken' }).ok).toBe(true);
    // the first animal also completes a task
    expect(sim.state.economy.money).toBe(5000 - 1000 - 300 + sim.content.tasks.get('task.first-animal')!.reward);
    expect(animalsOf(sim, 'map.farm')).toHaveLength(1);
    expect(countOf(sim.state.inventory.slots, 'animal.chicken')).toBe(0);
  });
});

describe('animals: feeding and products', () => {
  it('hay goes into the home; a fed chicken lays an egg the next morning, collected with a right click', () => {
    const sim = withCoop();
    adopt(sim);
    const fed = record(sim, 'homeFed');
    feed(sim, 5);
    expect(fed[0]).toMatchObject({ count: 5, hay: 4 }); // the hungry chicken ate one at once
    expect(animals(sim)[0]!.fed).toBe(true);
    expect(countOf(sim.state.inventory.slots, 'item.hay')).toBe(0);
    nextDay(sim);
    expect(animals(sim)[0]!.ready).toBe(true);
    expect(coop(sim).hay).toBe(3); // breakfast
    // out of the coop at 7:00
    sim.dispatch({ type: 'debugAdvanceTime', minutes: 7 * 60 + 30 - sim.state.time.minute });
    runSeconds(sim, 4);
    expect(animals(sim)[0]!.inside).toBe(false);
    const got = record(sim, 'productCollected');
    expect(touch(sim).ok).toBe(true);
    const egg = productOf(sim.content.animals.get('animal.chicken')!, animals(sim)[0]!);
    expect(got).toEqual([expect.objectContaining({ item: egg })]);
    expect(countOf(sim.state.inventory.slots, egg)).toBe(1);
    expect(animals(sim)[0]!.ready).toBe(false);
  });

  it('a hungry animal gives nothing and likes the farmer less; petting once a day raises friendship', () => {
    const sim = withCoop();
    adopt(sim);
    sim.dispatch({ type: 'debugAdvanceTime', minutes: 8 * 60 - sim.state.time.minute });
    runSeconds(sim, 4);
    const pets = record(sim, 'animalPetted');
    touch(sim);
    touch(sim);
    const r = sim.content.animalRules;
    expect(animals(sim)[0]!.friendship).toBe(r.petFriendship);
    expect(pets).toHaveLength(2);
    nextDay(sim);
    expect(animals(sim)[0]!.ready).toBe(false);
    expect(animals(sim)[0]!.friendship).toBe(Math.max(0, r.petFriendship + r.hungryFriendship));
  });

  it('products come every `everyDays` fed days: a sheep every 3, and it looks shorn until the wool grows back', () => {
    const sim = noRegrowth(simOn(ROWS, 5));
    sim.dispatch({ type: 'debugSetWeather', weather: 'sunny' });
    standOn(sim, 8, 6);
    hold(sim, 'place.barn', 1, 9);
    expect(sim.dispatch({ type: 'useItem', tile: { x: 8, y: 5 } }).ok).toBe(true);
    expect(adopt(sim, 'animal.sheep').ok).toBe(true);
    standOn(sim, 8, 6, 'up');
    hold(sim, 'item.hay', 10, 1);
    interact(sim, { x: 8, y: 5 });
    const def = sim.content.animals.get('animal.sheep')!;
    const sheep = () => animals(sim)[0]!;
    nextDay(sim, 2);
    expect(sheep().ready).toBe(false);
    expect(spriteOf(def, sheep())).toBe('animals/sheep-shorn');
    nextDay(sim);
    expect(sheep().ready).toBe(true);
    expect(spriteOf(def, sheep())).toBe('animals/sheep');
  });
});

describe('animals: moving around', () => {
  it('sleep inside at night, come out after 7:00, wander near home on walkable tiles, go home in the evening', () => {
    const sim = withCoop(8);
    for (let i = 0; i < 4; i++) adopt(sim);
    expect(animals(sim).every((a) => a.inside)).toBe(true); // 6:00: still inside
    sim.dispatch({ type: 'debugAdvanceTime', minutes: 8 * 60 - sim.state.time.minute });
    const map = sim.maps.get(M);
    const door = { x: 6 * 16 + 8, y: 5 * 16 + 4 };
    const r = sim.content.animalRules.wanderRadius * 16 + 16;
    let moved = false;
    for (let s = 0; s < 60; s++) {
      runSeconds(sim, 1);
      for (const a of animals(sim)) {
        if (a.inside) continue;
        if (Math.hypot(a.x - door.x, a.y - door.y) > 4) moved = true;
        expect(isBlocked(map, Math.floor(a.x / 16), Math.floor((a.y - 1) / 16))).toBe(false);
        expect(Math.abs(a.x - door.x)).toBeLessThanOrEqual(r);
      }
    }
    expect(moved).toBe(true);
    expect(animals(sim).every((a) => !a.inside)).toBe(true);
    sim.dispatch({ type: 'debugAdvanceTime', minutes: sim.content.animalRules.homeAtMinute - sim.state.time.minute });
    runSeconds(sim, 30);
    expect(animals(sim).every((a) => a.inside)).toBe(true);
  });

  it('stay inside on rainy days', () => {
    const sim = withCoop();
    adopt(sim);
    sim.dispatch({ type: 'debugSetWeather', weather: 'rain' });
    sim.dispatch({ type: 'debugAdvanceTime', minutes: 10 * 60 - sim.state.time.minute });
    runSeconds(sim, 10);
    expect(animals(sim)[0]!.inside).toBe(true);
  });

  it('is deterministic for a seed', () => {
    const run = () => {
      const sim = withCoop(21);
      for (let i = 0; i < 3; i++) adopt(sim);
      sim.dispatch({ type: 'debugAdvanceTime', minutes: 9 * 60 - sim.state.time.minute });
      runSeconds(sim, 20);
      return animals(sim).map((a) => [a.variant, Math.round(a.x), Math.round(a.y)]);
    };
    expect(run()).toEqual(run());
  });

  it('a home with animals cannot be picked up', () => {
    const sim = withCoop();
    adopt(sim);
    const seen = record(sim, 'homeInspected');
    standOn(sim, 6, 5, 'up');
    hold(sim, 'tool.pickaxe', 1, 2);
    swing(sim, { x: 6, y: 4 });
    expect(coop(sim)).toBeDefined();
    expect(seen).toHaveLength(1);
  });
});

describe('animals: saving', () => {
  it('animals, their home feed and their state survive save and load', () => {
    const sim = withCoop();
    adopt(sim);
    adopt(sim, 'animal.duck');
    feed(sim, 6);
    nextDay(sim);
    const before = structuredClone(animals(sim));
    const save = serializeGame(sim);
    expect(Object.values(save.world[M]!.chunks).flatMap((c) => (c as { animals?: unknown[] }).animals ?? [])).toHaveLength(2);
    const { sim: b, warnings } = loadSavedGame(testContent(), [asciiMap(ROWS)], JSON.parse(JSON.stringify(save)));
    expect(warnings).toEqual([]);
    expect(animalsOf(b, M)).toEqual(before);
    expect(objectsOf(b, M).find((o) => o.type === 'object.coop')?.hay).toBe(coop(sim).hay);
    // and they keep living: the next day they eat again
    nextDay(b);
    expect(objectsOf(b, M).find((o) => o.type === 'object.coop')?.hay).toBe((coop(sim).hay ?? 0) - 2);
  });
});
