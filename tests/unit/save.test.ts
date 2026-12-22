import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadContent } from '../../src/content';
import {
  chunkKey,
  countOf,
  FARM_V1_OFFSET,
  loadSavedGame,
  mapDiff,
  migrateSave,
  objectAt,
  parseSave,
  SAVE_FORMAT,
  SAVE_VERSION,
  SaveError,
  serializeGame,
  type Migration,
  type Simulation,
} from '../../src/sim';
import { dropOnGround } from '../../src/sim/systems/inventory';
import { asciiMap, farmPlaces, farmSim, farmSource, hold, nextDay, record, runSeconds, simOn, standOn, swing, testContent } from './helpers';

const fixture = (v: number) => new URL(`../fixtures/save-v${v}.json`, import.meta.url);
const FIXTURE_V1 = fixture(1);
const FIXTURE = fixture(SAVE_VERSION);
const M = 'map.test';
const ROWS = ['S.....T.....', '..w...w.....', '....A.......', '..o.........', '........~~..', '...D....~~..'];

/** State without what is never saved (pause, open windows, swings, debug speed, input, render counters). */
function comparable(sim: Simulation): unknown {
  const s = structuredClone(sim.state) as unknown as Record<string, Record<string, unknown>>;
  for (const k of ['pause', 'tools', 'shop', 'storage']) delete s[k];
  delete s.time!.timeScale;
  delete s.player!.moving;
  delete s.player!.input;
  // a loaded game never replays the opening story (onboarding marks it seen on load)
  delete s.onboarding!.intro;
  for (const k of ['world', 'farming', 'building', 'animals']) delete s[k]!.rev;
  return s;
}

function caches(sim: Simulation, mapId: string) {
  const m = sim.maps.get(mapId);
  return { blocked: [...m.blocked], occupant: [...m.occupant], cover: [...m.cover], floor: [...m.floor] };
}

/** A bit of everything: cleared and damaged objects, soil, crops, water, placed objects, a chest, items on the ground, days passing. */
function play(sim: Simulation): void {
  standOn(sim, 2, 0);
  hold(sim, 'tool.scythe', 1, 3);
  swing(sim, { x: 2, y: 1 }); // weed cleared (authored object removed)
  standOn(sim, 5, 0);
  hold(sim, 'tool.axe', 1, 1);
  swing(sim, { x: 6, y: 0 }); // tree damaged (authored object changed)
  standOn(sim, 2, 2);
  hold(sim, 'tool.hoe', 1, 0);
  swing(sim, { x: 1, y: 2 });
  swing(sim, { x: 3, y: 2 });
  hold(sim, 'seed.radish', 5, 4);
  sim.dispatch({ type: 'useItem', tile: { x: 1, y: 2 } });
  sim.state.inventory.slots[2] = { item: 'tool.watering-can', count: 1, data: { water: 40 } };
  sim.state.inventory.selected = 2;
  swing(sim, { x: 1, y: 2 });
  hold(sim, 'place.fence-wattle', 5, 5);
  sim.dispatch({ type: 'useItem', tile: { x: 1, y: 3 } });
  hold(sim, 'place.path-wood', 5, 6);
  sim.dispatch({ type: 'useItem', tile: { x: 3, y: 1 } });
  hold(sim, 'place.chest', 1, 7);
  standOn(sim, 7, 2);
  sim.dispatch({ type: 'useItem', tile: { x: 7, y: 3 } });
  const chest = objectAt(sim, M, { x: 7, y: 3 })!;
  chest.items = [{ item: 'item.wood', count: 12 }, null, { item: 'tool.watering-can', count: 1, data: { water: 3 } }];
  dropOnGround(sim, 'item.stone', 4, { x: 100, y: 60 });
  dropOnGround(sim, 'tool.watering-can', 1, { x: 120, y: 60 }, { water: 7 });
  sim.dispatch({ type: 'debugAddMoney', amount: 123 });
  nextDay(sim, 3);
  runSeconds(sim, 30);
}

describe('save: round trip', () => {
  it('play -> save -> load gives the identical state, caches and RNG', () => {
    const a = simOn(ROWS, 99);
    play(a);
    const save = serializeGame(a, '2026-12-18T10:00:00.000Z');
    // The scenario touched every kind of per-map data.
    expect(Object.keys(save.world[M]!.chunks['0,0']!).sort()).toEqual(['ground', 'objects', 'paths', 'removed', 'soil']);
    expect(save.world[M]!.chunks['0,0']!.objects!.map((o) => o.type)).toEqual(expect.arrayContaining(['object.tree-oak', 'object.fence-wattle', 'object.chest']));
    const json = JSON.stringify(save);
    const { sim: b, warnings } = loadSavedGame(testContent(), [asciiMap(ROWS)], json);
    expect(warnings).toEqual([]);
    expect(comparable(b)).toEqual(comparable(a));
    expect(caches(b, M)).toEqual(caches(a, M));
    expect(b.state.rng).toEqual(a.state.rng);
    // Both games go on identically: same weather, regrowth, crops, IDs.
    for (const sim of [a, b]) {
      nextDay(sim, 4);
      runSeconds(sim, 20);
    }
    expect(comparable(b)).toEqual(comparable(a));
    expect(a.rng.next()).toBe(b.rng.next());
  });

  it('round-trips the real farm', () => {
    const a = farmSim(5);
    nextDay(a, 2);
    a.dispatch({ type: 'debugGiveItems' });
    const { sim: b } = loadSavedGame(loadContent(), [farmSource()], serializeGame(a));
    expect(comparable(b)).toEqual(comparable(a));
    expect(caches(b, 'map.farm')).toEqual(caches(a, 'map.farm'));
  });

  it('a new game saves almost nothing for the world', () => {
    const save = serializeGame(farmSim(1));
    expect(save.world).toEqual({});
    expect(save).toMatchObject({ format: SAVE_FORMAT, version: SAVE_VERSION, seed: 1 });
    expect(Object.keys(save.global).sort()).toEqual(['animals', 'building', 'crafting', 'economy', 'encyclopedia', 'enemies', 'energy', 'exploration', 'farming', 'finds', 'fishing', 'folklore', 'forage', 'health', 'heart', 'hunting', 'inventory', 'npcs', 'onboarding', 'perks', 'places', 'player', 'quests', 'requests', 'rng', 'spots', 'story', 'surprises', 'tasks', 'time', 'underground', 'weather', 'wildlife', 'world']);
    expect(save.global.player).not.toHaveProperty('input');
    expect(save.global.time).not.toHaveProperty('timeScale');
  });

  it('loading never keeps the game paused and keeps item data (watering can water)', () => {
    const a = simOn(ROWS, 3);
    play(a);
    a.dispatch({ type: 'pause', reason: 'menu' });
    const { sim: b } = loadSavedGame(testContent(), [asciiMap(ROWS)], serializeGame(a));
    expect(b.paused).toBe(false);
    expect(b.state.inventory.ground.find((g) => g.item === 'tool.watering-can')?.data).toEqual({ water: 7 });
    expect(objectAt(b, M, { x: 7, y: 3 })?.items?.[2]?.data).toEqual({ water: 3 });
  });
});

describe('save: when', () => {
  it('asks for an autosave after sleeping and passing out, after every system handled the new day; never on debug days', () => {
    const sim = farmSim(8);
    const due = record(sim, 'autosaveDue');
    let timeAtSave = '';
    sim.events.on('autosaveDue', () => (timeAtSave = `${sim.state.time.day}:${sim.state.time.minute}`));
    nextDay(sim);
    expect(due).toEqual([]);
    const { atDoor } = farmPlaces();
    standOn(sim, atDoor.x, atDoor.y, 'up');
    expect(sim.dispatch({ type: 'sleep' }).ok).toBe(true);
    sim.dispatch({ type: 'debugAdvanceTime', minutes: 24 * 60 });
    expect(due).toEqual([
      { day: 3, cause: 'sleep' },
      { day: 4, cause: 'passOut' },
    ]);
    expect(timeAtSave).toBe('4:360');
  });
});

describe('save: chunked world diff', () => {
  const big = () => {
    const rows = Array.from({ length: 40 }, () => '.'.repeat(70).split(''));
    rows[0]![0] = 'S';
    for (const [x, y] of [
      [1, 1],
      [40, 1],
      [1, 35],
      [65, 35],
    ] as const)
      rows[y]![x] = 'w';
    return rows.map((r) => r.join(''));
  };

  it('stores removed, added and changed objects and tile changes in the chunk of their tile', () => {
    const rows = big();
    const sim = createBig(rows);
    standOn(sim, 40, 2, 'up');
    hold(sim, 'tool.scythe', 1, 3);
    swing(sim, { x: 40, y: 1 }); // weed in chunk 1,0 removed
    standOn(sim, 64, 36);
    hold(sim, 'tool.hoe', 1, 0);
    swing(sim, { x: 64, y: 37 }); // soil in chunk 2,1
    hold(sim, 'place.fence-wattle', 3, 5);
    sim.dispatch({ type: 'useItem', tile: { x: 63, y: 36 } }); // fence in chunk 1,1
    const chunks = mapDiff(sim, M);
    expect(Object.keys(chunks).sort()).toEqual(['1,0', '1,1', '2,1']);
    expect(chunks['1,0']!.removed).toHaveLength(1);
    expect(chunks['1,1']!.objects?.map((o) => o.type)).toEqual(['object.fence-wattle']);
    expect(chunks['1,1']!.objects?.[0]?.ref).toBeUndefined();
    expect(chunks['2,1']!.soil).toEqual([expect.objectContaining({ x: 64, y: 37 })]);
    expect(chunkKey({ x: 31, y: 32 })).toBe('0,1');

    const { sim: b } = loadSavedGame(testContent(), [asciiMap(rows)], serializeGame(sim));
    expect(comparable(b)).toEqual(comparable(sim));
    expect(objectAt(b, M, { x: 40, y: 1 })).toBeUndefined();
    expect(objectAt(b, M, { x: 1, y: 35 })?.type).toBe('object.weed');
  });

  it('keeps saved object IDs when an update adds authored objects, and never reuses an ID', () => {
    const rows = big();
    const sim = createBig(rows);
    standOn(sim, 5, 5);
    hold(sim, 'place.fence-wattle', 3, 5);
    sim.dispatch({ type: 'useItem', tile: { x: 5, y: 6 } });
    const fence = objectAt(sim, M, { x: 5, y: 6 })!;
    const save = serializeGame(sim);
    // The next version of the map has two more weeds: fresh IDs shift and collide with the fence's ID.
    const updated = rows.map((r) => r.split(''));
    updated[20]![20] = 'w';
    updated[21]![21] = 'w';
    const { sim: b } = loadSavedGame(testContent(), [asciiMap(updated.map((r) => r.join('')))], save);
    const ids = b.state.world.maps[M]!.objects.map((o) => o.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(objectAt(b, M, { x: 5, y: 6 })?.id).toBe(fence.id);
    expect(b.state.world.nextObjectId).toBeGreaterThan(Math.max(...ids));
    expect(b.state.world.maps[M]!.objects.filter((o) => o.type === 'object.weed')).toHaveLength(6);
  });

  function createBig(rows: string[]): Simulation {
    const sim = simOn(rows, 4);
    sim.content.balance.regrowth.spawnsPerNight = { min: 0, max: 0 };
    return sim;
  }
});

describe('save: versions and migrations', () => {
  it('loads the v1 fixture through the migration path, in the same place on the bigger farm', () => {
    const raw = JSON.parse(readFileSync(FIXTURE_V1, 'utf8')) as unknown;
    const migrated = migrateSave(raw);
    expect(migrated.version).toBe(SAVE_VERSION);
    const { sim, warnings } = loadSavedGame(loadContent(), [farmSource()], raw);
    expect(warnings).toEqual([]);
    expect(sim.state.time.day).toBe(4);
    expect(sim.state.economy.money).toBe(1500);
    expect(countOf(sim.state.inventory.slots, 'seed.radish')).toBe(7);
    expect(sim.state.inventory.slots[2]?.data).toEqual({ water: 38 });
    expect(sim.state.tasks.progress['task.plant-seeds']).toBe(2);
    // v0.1 tiles (12,9) (13,9) were in the field; they still are, moved with the farm
    const { x: ox, y: oy } = FARM_V1_OFFSET;
    expect(Object.keys(sim.state.farming.maps['map.farm']!.soil).sort()).toEqual([`${12 + ox},${9 + oy}`, `${13 + ox},${9 + oy}`].sort());
    const field = farmPlaces().field;
    for (const k of Object.keys(sim.state.farming.maps['map.farm']!.soil)) {
      const [x, y] = k.split(',').map(Number) as [number, number];
      expect(x >= field.x && x < field.x + field.w && y >= field.y && y < field.y + field.h).toBe(true);
    }
    expect(sim.maps.get('map.farm').cover.reduce((n, v) => n + v, 0)).toBe(2);
    expect(objectAt(sim, 'map.farm', { x: 11 + ox, y: 10 + oy })?.type).toBe('object.fence-wattle');
    // the player slept at the door: still in front of it
    const door = farmPlaces().atDoor;
    expect([Math.floor(sim.state.player.x / 16), Math.floor(sim.state.player.y / 16)]).toEqual([door.x, door.y]);
    // the weed cleared at v0.1 (11,1) stays cleared
    expect(objectAt(sim, 'map.farm', { x: 11 + ox, y: 1 + oy })).toBeUndefined();
  });

  it(`loads the v${SAVE_VERSION} fixture`, () => {
    const { sim, warnings } = loadSavedGame(loadContent(), [farmSource()], JSON.parse(readFileSync(FIXTURE, 'utf8')) as unknown);
    expect(warnings).toEqual([]);
    expect(sim.state.time.day).toBe(4);
    expect(Object.keys(sim.state.farming.maps['map.farm']!.soil)).toHaveLength(2);
  });

  it('runs every step of a migration chain in order', () => {
    const raw = JSON.parse(readFileSync(FIXTURE_V1, 'utf8')) as Record<string, unknown>;
    const chain: Record<number, Migration> = {
      1: (s) => ({ ...s, global: { ...(s.global as object), renamed: { from: 1 } } }),
      2: (s) => ({ ...s, steps: ['2->3'] }),
    };
    const out = migrateSave(raw, 3, chain);
    expect(out.version).toBe(3);
    expect(out).toMatchObject({ steps: ['2->3'], global: { renamed: { from: 1 } } });
    expect(raw.version).toBe(1); // the input is not changed
  });

  it('rejects other files, newer versions and gaps in the chain', () => {
    const code = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return e instanceof SaveError ? e.code : 'other';
      }
      return 'none';
    };
    expect(code(() => parseSave('{oops'))).toBe('notJson');
    expect(code(() => parseSave({ hello: 1 }))).toBe('notASave');
    expect(code(() => parseSave({ format: SAVE_FORMAT, version: 99 }))).toBe('newerVersion');
    expect(code(() => migrateSave({ format: SAVE_FORMAT, version: 1 }, 2, {}))).toBe('noMigration');
    expect(code(() => parseSave({ format: SAVE_FORMAT, version: SAVE_VERSION, seed: 1, global: {}, world: { 'map.farm': { chunks: { bad: {} } } } }))).toBe('invalid');
  });

  it('drops content that no longer exists with a warning', () => {
    const save = serializeGame(farmSim(2));
    (save.global.inventory!.slots as unknown[])[5] = { item: 'item.unobtainium', count: 3 };
    const { sim, warnings } = loadSavedGame(loadContent(), [farmSource()], save);
    expect(sim.state.inventory.slots[5]).toBeNull();
    expect(warnings).toEqual(['unknown item item.unobtainium removed']);
  });
});

/** Writes tests/fixtures/save-v<SAVE_VERSION>.json (run once per save version: WRITE_SAVE_FIXTURE=1 npx vitest run tests/unit/save.test.ts). */
describe.runIf(process.env.WRITE_SAVE_FIXTURE)('fixture writer', () => {
  it(`writes the v${SAVE_VERSION} fixture`, () => {
    const sim = farmSim(11);
    sim.content.balance.regrowth.spawnsPerNight = { min: 0, max: 0 };
    const { field, atDoor } = farmPlaces();
    const a = { x: field.x + 3, y: field.y + 1 };
    const b = { x: a.x + 1, y: a.y };
    standOn(sim, a.x, a.y + 1);
    hold(sim, 'tool.hoe', 1, 0);
    swing(sim, a);
    swing(sim, b);
    hold(sim, 'seed.radish', 9, 4);
    sim.dispatch({ type: 'useItem', tile: a });
    sim.dispatch({ type: 'useItem', tile: b });
    sim.state.inventory.selected = 2;
    swing(sim, a);
    swing(sim, b);
    hold(sim, 'place.fence-wattle', 2, 5);
    sim.dispatch({ type: 'useItem', tile: { x: a.x - 1, y: a.y + 1 } });
    sim.state.economy.money = 1500;
    standOn(sim, atDoor.x, atDoor.y);
    nextDay(sim, 3);
    mkdirSync(new URL('../fixtures/', import.meta.url), { recursive: true });
    writeFileSync(FIXTURE, `${JSON.stringify(serializeGame(sim, '2026-12-19T12:00:00.000Z'), null, 1)}\n`);
  });
});
