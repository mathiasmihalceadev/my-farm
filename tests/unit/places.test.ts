import { describe, expect, it } from 'vitest';
import { loadContent } from '../../src/content';
import {
  countOf,
  createSimulation,
  generateRegion,
  isBlocked,
  isExplored,
  loadSavedGame,
  objectsOf,
  placePosition,
  serializeGame,
  type Simulation,
  type TilesetJson,
} from '../../src/sim';
import { objectById } from '../../src/sim/systems/world';
import { caveSource, farmSource, readAsset, record } from './helpers';

const content = loadContent();
const tileset = readAsset('tilesets/ground.json') as TilesetJson;
const C = 'map.codru';
const sources = new Map<number, ReturnType<typeof generateRegion>>();
const world = (seed: number) => {
  if (!sources.has(seed)) sources.set(seed, generateRegion(content, C, seed, tileset));
  return [farmSource(), sources.get(seed)!, caveSource()];
};
function game(seed = 5): Simulation {
  const sim = createSimulation(loadContent(), world(seed), seed);
  sim.dispatch({ type: 'debugTravel', mapId: C });
  sim.step();
  return sim;
}

/** The object of a place and a free tile next to it; the player stands there. */
function standBy(sim: Simulation, place: string): { x: number; y: number } {
  const at = sim.state.places.at[place];
  const mapId = at ? at.mapId : sim.content.places.get(place)!.map;
  const o = at ? objectById(sim, at.mapId, at.objectId)! : objectsOf(sim, mapId).find((x) => x.type === sim.content.places.get(place)!.object)!;
  if (sim.state.player.mapId !== mapId) sim.dispatch({ type: 'debugTravel', mapId });
  const map = sim.maps.get(mapId);
  const tiles: number[] = [];
  for (let i = 0; i < map.occupant.length; i++) if (map.occupant[i] === o.id) tiles.push(i);
  for (const i of tiles) {
    const x = i % map.width;
    const y = Math.floor(i / map.width);
    for (const [dx, dy] of [
      [0, 1],
      [0, -1],
      [1, 0],
      [-1, 0],
    ] as const)
      if (!isBlocked(map, x + dx, y + dy) && !map.occupant[(y + dy) * map.width + x + dx] && sim.dispatch({ type: 'debugTeleport', x: (x + dx) * 16 + 8, y: (y + dy) * 16 + 12 }).ok)
        return { x, y };
  }
  throw new Error(`no free tile by ${place}`);
}
const use = (sim: Simulation, place: string) => sim.dispatch({ type: 'interact', tile: standBy(sim, place) });

describe('places: set up from the seed', () => {
  it('every generated place stands on the Codru, the same for the same seed', () => {
    const a = game(5);
    const b = game(5);
    for (const p of content.places.values()) {
      if (!p.spot || p.revealedBy) continue;
      expect(placePosition(a, p.id), p.id).not.toBeNull();
      expect(placePosition(a, p.id)).toEqual(placePosition(b, p.id));
    }
    // the bridge stands over the stream
    const br = placePosition(a, 'site.bridge')!;
    const map = a.maps.get(C);
    expect(map.water[Math.floor((br.y - 20) / 16) * map.width + Math.floor(br.x / 16)]).toBe(1);
  });
});

describe('places: what they do', () => {
  it('a wayside cross blesses once (full energy), then takes you home for some energy', () => {
    const sim = game();
    sim.dispatch({ type: 'debugSetEnergy', value: 10 });
    const asked = record(sim, 'placeAsked');
    expect(use(sim, 'site.troita-1').ok).toBe(true);
    expect(sim.state.energy.current).toBe(sim.state.energy.max);
    use(sim, 'site.troita-1');
    expect(asked[0]).toMatchObject({ place: 'site.troita-1', question: 'travel' });
    expect(sim.dispatch({ type: 'fastTravel', place: 'site.troita-1' }).ok).toBe(true);
    expect(sim.state.player.mapId).toBe('map.farm');
    expect(sim.state.energy.current).toBe(sim.state.energy.max - Math.round(sim.state.energy.max * sim.content.placeRules.travelEnergyFraction));
  });

  it('the sheepfold gives its journal and a map piece once', () => {
    const sim = game();
    use(sim, 'site.stana');
    expect(countOf(sim.state.inventory.slots, 'item.journal')).toBe(1);
    expect(countOf(sim.state.inventory.slots, 'item.map-piece-1')).toBe(1);
    const notices = record(sim, 'placeNotice');
    use(sim, 'site.stana');
    expect(notices).toEqual([{ place: 'site.stana', notice: 'empty' }]);
  });

  it('the broken bridge is repaired for planks and fiber, then the stream can be crossed there', () => {
    const sim = game();
    const br = placePosition(sim, 'site.bridge')!;
    const map = sim.maps.get(C);
    const water = { x: Math.floor(br.x / 16), y: Math.floor((br.y - 20) / 16) };
    expect(isBlocked(map, water.x, water.y)).toBe(true);
    const asked = record(sim, 'placeAsked');
    use(sim, 'site.bridge');
    expect(asked[0]).toMatchObject({ question: 'repair' });
    expect(sim.dispatch({ type: 'repairPlace', place: 'site.bridge' })).toEqual({ ok: false, reason: 'missingInputs' });
    sim.state.inventory.slots[5] = { item: 'item.plank-beech', count: 12 };
    sim.state.inventory.slots[6] = { item: 'item.fiber', count: 6 };
    expect(sim.dispatch({ type: 'repairPlace', place: 'site.bridge' }).ok).toBe(true);
    expect(isBlocked(map, water.x, water.y)).toBe(false);
    expect(countOf(sim.state.inventory.slots, 'item.plank-beech')).toBe(0);
  });

  it('the repaired mill grinds wheat into flour', () => {
    const sim = game();
    sim.state.inventory.slots[5] = { item: 'item.wood', count: 30 };
    sim.state.inventory.slots[6] = { item: 'item.stone', count: 20 };
    sim.state.inventory.slots[7] = { item: 'item.plank-beech', count: 10 };
    use(sim, 'site.mill');
    expect(sim.dispatch({ type: 'repairPlace', place: 'site.mill' }).ok).toBe(true);
    sim.state.inventory.slots[8] = { item: 'crop.wheat', count: 3 };
    use(sim, 'site.mill');
    expect(sim.state.cooking.open?.station).toBe('station.mill');
    expect(sim.dispatch({ type: 'cook', recipe: 'recipe.flour' }).ok).toBe(true);
    expect(countOf(sim.state.inventory.slots, 'item.flour')).toBe(1);
  });

  it('the cave entrance leads down and the rope ladder back up beside it', () => {
    const sim = game();
    use(sim, 'site.cave');
    expect(sim.state.player.mapId).toBe('map.cave');
    use(sim, 'site.cave-exit');
    expect(sim.state.player.mapId).toBe(C);
    const cave = placePosition(sim, 'site.cave')!;
    expect(Math.abs(sim.state.player.x - cave.x)).toBeLessThan(48);
  });

  it('the watchtower clears the fog far around', () => {
    const sim = game();
    const t = placePosition(sim, 'site.watchtower')!;
    const far = { x: Math.floor(t.x / 16) + 40, y: Math.floor(t.y / 16) };
    expect(isExplored(sim, C, far.x, far.y)).toBe(false);
    use(sim, 'site.watchtower');
    expect(isExplored(sim, C, far.x, far.y)).toBe(true);
  });

  it('at the camp in the evening the player sleeps out: the day starts there and nothing is saved', () => {
    const sim = game();
    const notices = record(sim, 'placeNotice');
    use(sim, 'site.camp');
    expect(notices[0]).toMatchObject({ notice: 'tooEarly' });
    sim.state.time.minute = 1140;
    const saves = record(sim, 'autosaveDue');
    const day = sim.state.time.day;
    expect(sim.dispatch({ type: 'campSleep', place: 'site.camp' }).ok).toBe(true);
    expect(sim.state.time.day).toBe(day + 1);
    expect(sim.state.player.mapId).toBe(C);
    expect(saves).toHaveLength(0);
  });

  it('the mushroom ring gives a ring and a map piece the first night, a small gift other nights', () => {
    const sim = game();
    const notices = record(sim, 'placeNotice');
    use(sim, 'site.fairy-ring');
    expect(notices[0]).toMatchObject({ notice: 'notNight' });
    sim.state.time.minute = 1300;
    use(sim, 'site.fairy-ring');
    expect(countOf(sim.state.inventory.slots, 'relic.ring')).toBe(1);
    use(sim, 'site.fairy-ring');
    expect(notices.at(-1)).toMatchObject({ notice: 'empty' });
    sim.state.time.day += 1;
    const found = record(sim, 'placeFound');
    use(sim, 'site.fairy-ring');
    expect(found[0]!.items).toHaveLength(1);
  });

  it('the old chest in the cave opens with the key from the oak', () => {
    const sim = game();
    use(sim, 'site.oak');
    expect(countOf(sim.state.inventory.slots, 'item.key-old')).toBe(1);
    const notices = record(sim, 'placeNotice');
    sim.state.inventory.slots.forEach((s, i) => s?.item === 'item.key-old' && (sim.state.inventory.slots[i] = null));
    use(sim, 'site.cave-chest');
    expect(notices[0]).toMatchObject({ notice: 'locked' });
    sim.state.inventory.slots[9] = { item: 'item.key-old', count: 1 };
    use(sim, 'site.cave-chest');
    expect(countOf(sim.state.inventory.slots, 'relic.coin')).toBe(1);
    expect(countOf(sim.state.inventory.slots, 'item.map-piece-2')).toBe(1);
    expect(objectsOf(sim, 'map.cave').some((o) => o.type === 'object.chest-old-open')).toBe(true);
  });

  it('the four map pieces make the whole map, which shows the treasure; dug with a hoe it pays and completes the relics', () => {
    const sim = game();
    for (let n = 1; n <= 4; n++) sim.state.inventory.slots[10 + n] = { item: `item.map-piece-${n}`, count: 1 };
    for (const r of ['relic.ring', 'relic.figurine', 'relic.coin']) sim.events.emit('itemsGained', { item: r, count: 1 });
    const revealed = record(sim, 'treasureRevealed');
    expect(sim.dispatch({ type: 'craft', recipe: 'recipe.map-full' }).ok).toBe(true);
    expect(revealed).toHaveLength(1);
    const pos = placePosition(sim, 'site.treasure')!;
    const tile = { x: Math.floor(pos.x / 16), y: Math.floor((pos.y - 1) / 16) };
    sim.dispatch({ type: 'debugTeleport', x: tile.x * 16 + 8, y: (tile.y + 1) * 16 + 12 });
    sim.state.inventory.slots[0] = { item: 'tool.hoe-copper', count: 1 };
    sim.state.inventory.selected = 0;
    const done = record(sim, 'relicsCompleted');
    const money = sim.state.economy.money;
    sim.dispatch({ type: 'useItem', tile });
    for (let i = 0; i < 40; i++) sim.step();
    expect(countOf(sim.state.inventory.slots, 'relic.bracelet')).toBe(1);
    expect(done).toEqual([{ money: 2000 }]);
    expect(sim.state.economy.money).toBe(money + 1500 + 2000);
    expect(placePosition(sim, 'site.treasure')).toBeNull();
  });

  it('places are saved: what was found and repaired stays so', () => {
    const sim = game();
    use(sim, 'site.stana');
    const loaded = loadSavedGame(sim.content, world(5), serializeGame(sim)).sim;
    expect(loaded.state.places.visited).toEqual(['site.stana']);
    expect(placePosition(loaded, 'site.stana')).toEqual(placePosition(sim, 'site.stana'));
  });

  it('rocks and ores come back in the cave each night', () => {
    const sim = game();
    const types = new Set(sim.content.cave.ores.map(([o]) => o));
    const ores = () => objectsOf(sim, 'map.cave').filter((o) => types.has(o.type)).length;
    for (const o of objectsOf(sim, 'map.cave').filter((x) => types.has(x.type))) sim.state.world.maps['map.cave']!.objects.splice(sim.state.world.maps['map.cave']!.objects.indexOf(o), 1);
    expect(ores()).toBe(0);
    sim.dispatch({ type: 'debugNextDay' });
    expect(ores()).toBeGreaterThanOrEqual(sim.content.cave.perNight[0]);
  });
});
