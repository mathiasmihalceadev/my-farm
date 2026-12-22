import { describe, expect, it } from 'vitest';
import { loadContent } from '../../src/content';
import { areaAt, countOf, createSimulation, generateRegion, loadSavedGame, objectsOf, placePosition, serializeGame, type Simulation, type TilesetJson } from '../../src/sim';
import type { GameMap } from '../../src/sim/systems/map/map';
import { reachableTiles } from '../../src/sim/systems/npcs';
import { objectById } from '../../src/sim/systems/world';
import { GENERATOR_VERSION, RegionShape, type VillageLayout } from '../../src/sim/systems/worldgen';
import { caveSource, farmSource, interact, readAsset, record, standOn } from './helpers';

const C = 'map.codru';
const content = loadContent();
const tileset = readAsset('tilesets/ground.json') as TilesetJson;
const region = content.regions.get(C)!;
const biome = content.biomes.get(region.biome)!;
const sources = new Map<number, ReturnType<typeof generateRegion>>();
const world = (seed: number) => {
  if (!sources.has(seed)) sources.set(seed, generateRegion(content, C, seed, tileset));
  return [farmSource(), sources.get(seed)!, caveSource()];
};
const shapeOf = (seed: number) => new RegionShape(region, biome, seed);

function game(seed = 5): Simulation {
  const sim = createSimulation(loadContent(), world(seed), seed);
  sim.dispatch({ type: 'debugTravel', mapId: C });
  sim.step();
  sim.step();
  return sim;
}

const VILLAGE_PLACES = [...content.places.values()].filter((p) => p.spot?.where === 'village').map((p) => p.id);
const HOUSES = [...content.places.values()].filter((p) => p.spot?.where === 'village' && p.kind === 'find').map((p) => p.id);

/** The tiles of a place's object. */
function tilesOf(sim: Simulation, place: string): { x: number; y: number }[] {
  const at = sim.state.places.at[place]!;
  const map = sim.maps.get(at.mapId);
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < map.occupant.length; i++) if (map.occupant[i] === at.objectId) out.push({ x: i % map.width, y: Math.floor(i / map.width) });
  return out;
}

/** Stands the farmer on a free tile beside a place and right-clicks it. */
function use(sim: Simulation, place: string): void {
  const map = sim.maps.get(C);
  for (const t of tilesOf(sim, place))
    for (const [dx, dy] of [
      [0, 1],
      [0, -1],
      [1, 0],
      [-1, 0],
    ] as const) {
      const i = (t.y + dy) * map.width + t.x + dx;
      if (!map.blocked[i] && !map.occupant[i]) {
        sim.state.player.mapId = C;
        standOn(sim, t.x + dx, t.y + dy, 'up');
        interact(sim, t);
        return;
      }
    }
  throw new Error(`no free tile by ${place}`);
}

/** Tiles reachable on foot from `from` without leaving the rectangle (BFS on the collision grid). */
function walk(map: GameMap, from: { x: number; y: number }, v: VillageLayout): Uint8Array {
  const seen = new Uint8Array(map.width * map.height);
  const queue = [from.y * map.width + from.x];
  seen[queue[0]!] = 1;
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q]!;
    const x = i % map.width;
    const y = (i - x) / map.width;
    for (const [nx, ny] of [
      [x + 1, y],
      [x - 1, y],
      [x, y + 1],
      [x, y - 1],
    ] as const) {
      const j = ny * map.width + nx;
      if (!v.inside(nx, ny) || seen[j] || map.blocked[j]) continue;
      seen[j] = 1;
      queue.push(j);
    }
  }
  return seen;
}

describe('the village: where and how it stands', () => {
  it('lies in the north where the trail ends, inside one fence ring with exactly one gate', () => {
    for (const seed of [5, 42, 777]) {
      const shape = shapeOf(seed);
      const v = shape.village!;
      expect(v.y1, `seed ${seed}`).toBeLessThan(shape.height * 0.25);
      // the gate stands right above the trail's last row
      expect(shape.isTrail(v.gate.x + 1, v.y1 + 1) || shape.isTrail(v.gate.x + 2, v.y1 + 1), `seed ${seed}: trail at the gate`).toBe(true);
      // no water inside or at the fence
      for (let y = v.y0 - 2; y <= v.y1 + 2; y++) for (let x = v.x0 - 2; x <= v.x1 + 2; x++) expect(shape.isWater(x, y), `seed ${seed} ${x},${y}`).toBe(false);
      expect(shape.zone(v.x0 + 3, v.y0 + 30)).toBe('village');
      expect(shape.zone(v.cemetery.x + 1, v.cemetery.y + 1)).toBe('cemetery');
      expect(areaAt(content, C, seed, { x: v.gate.x, y: v.y1 - 3 })).toBe('village');
      expect(areaAt(content, C, seed, { x: v.gate.x, y: v.y1 + 3 })).toBeNull();
    }
    const sim = game(5);
    const v = shapeOf(5).village!;
    const map = sim.maps.get(C);
    const gate = new Set<number>();
    for (let x = v.gate.x; x < v.gate.x + v.gate.w; x++) gate.add(v.y1 * map.width + x);
    // every tile of the ring is blocked: by the fence, or by the locked gate (its only opening)
    for (let x = v.x0; x <= v.x1; x++)
      for (const y of [v.y0, v.y1]) {
        const i = y * map.width + x;
        expect(map.blocked[i], `${x},${y}`).toBe(1);
        const o = objectById(sim, C, map.occupant[i]!)!;
        expect(o.type).toBe(gate.has(i) ? 'object.gate-locked' : 'object.village-fence');
      }
    for (let y = v.y0; y <= v.y1; y++) for (const x of [v.x0, v.x1]) expect(map.blocked[y * map.width + x], `${x},${y}`).toBe(1);
    expect(objectsOf(sim, C).filter((o) => o.type === 'object.gate-locked')).toHaveLength(1);
    // so the way in from the farm stops at the fence
    const reach = reachableTiles(map);
    expect(reach[(v.y1 + 1) * map.width + v.gate.x + 1]).toBe(1);
    expect(reach[(v.y1 - 1) * map.width + v.gate.x + 1]).toBe(0);
  });

  it('every village place stands on its lot, the same for the same seed; the street leads from the gate to the church', () => {
    for (const seed of [5, 42, 777]) {
      const sim = game(seed);
      const v = shapeOf(seed).village!;
      for (const id of VILLAGE_PLACES) {
        const pos = placePosition(sim, id);
        expect(pos, `seed ${seed}: ${id}`).not.toBeNull();
        expect(v.inside(Math.floor(pos!.x / 16), Math.floor((pos!.y - 1) / 16)), `seed ${seed}: ${id}`).toBe(true);
      }
      // open the gate, then walk inside the fence from it to the door of every house and of the church
      sim.state.places.visited.push('site.village-gate');
      const at = sim.state.places.at['site.village-gate']!;
      objectById(sim, C, at.objectId)!.type = 'object.gate-unlocked';
      sim.events.emit('stateLoaded', {});
      const map = sim.maps.get(C);
      const seen = walk(map, { x: v.gate.x + 1, y: v.y1 }, v);
      for (const id of VILLAGE_PLACES) {
        if (id === 'site.village-gate') continue;
        const tiles = tilesOf(sim, id);
        const bottom = Math.max(...tiles.map((t) => t.y));
        const front = tiles.filter((t) => t.y === bottom).some((t) => seen[(t.y + 1) * map.width + t.x]);
        expect(front, `seed ${seed}: the front of ${id} can be walked to`).toBe(true);
      }
      expect(seen[(v.church.y + 1) * map.width + v.church.x], `seed ${seed}: the church door`).toBe(1);
    }
  }, 60_000);

  it('the church (site.belfry) has a clear glade before it for a fight in the churchyard', () => {
    const sim = game(5);
    const church = placePosition(sim, 'site.belfry')!;
    const map = sim.maps.get(C);
    const places = new Set(Object.values(sim.state.places.at).map((a) => a.objectId));
    // the glade the places system keeps: an oval 7 tiles deep before it
    const cx = church.x;
    const cy = church.y + (7 * 16) / 2;
    const inGlade = objectsOf(sim, C).filter((o) => !places.has(o.id) && o.y > church.y - 4 && ((o.x - cx) / (7 * 16 * 1.2)) ** 2 + ((o.y - cy) / (7 * 16 * 0.9)) ** 2 <= 1);
    expect(inGlade.map((o) => o.type)).toEqual([]);
    const tx = Math.floor(church.x / 16);
    const ty = Math.floor((church.y - 1) / 16);
    for (let dy = 1; dy <= 6; dy++) for (let dx = -6; dx <= 5; dx++) expect(map.blocked[(ty + dy) * map.width + tx + dx], `${dx},${dy}`).toBe(0);
    // it says something when clicked, and names no boss (the integrator wires one)
    const said = record(sim, 'placeNotice');
    use(sim, 'site.belfry');
    expect(said).toEqual([{ place: 'site.belfry', notice: 'church' }]);
  });
});

describe('the gate and its key', () => {
  it('the key and its page lie under the overturned cart in the swamp', () => {
    const sim = game(5);
    const shape = shapeOf(5);
    const cart = placePosition(sim, 'site.swamp-cart')!;
    expect(shape.zone(Math.floor(cart.x / 16), Math.floor((cart.y - 1) / 16))).toBe('swamp');
    use(sim, 'site.swamp-cart');
    expect(countOf(sim.state.inventory.slots, 'item.swamp-key')).toBe(1);
    expect(sim.state.story.pages).toContain('page.swamp-key');
  });

  it('the locked gate stops the farmer without the key and opens for good with it, also after saving', () => {
    const sim = game(5);
    const said = record(sim, 'placeNotice');
    const opened = record(sim, 'placeOpened');
    use(sim, 'site.village-gate');
    expect(said).toEqual([{ place: 'site.village-gate', notice: 'gateLocked' }]);
    const at = sim.state.places.at['site.village-gate']!;
    expect(objectById(sim, C, at.objectId)!.type).toBe('object.gate-locked');
    sim.dispatch({ type: 'debugGiveItems', items: [{ item: 'item.swamp-key', count: 1 }] });
    use(sim, 'site.village-gate');
    expect(opened).toEqual([{ place: 'site.village-gate' }]);
    expect(objectById(sim, C, at.objectId)!.type).toBe('object.gate-unlocked');
    expect(countOf(sim.state.inventory.slots, 'item.swamp-key')).toBe(0);
    const v = shapeOf(5).village!;
    const map = sim.maps.get(C);
    expect(reachableTiles(map)[(v.church.y + 1) * map.width + v.church.x]).toBe(1);
    // saved and loaded: still open, the village still reachable
    const { sim: b } = loadSavedGame(loadContent(), world(5), JSON.parse(JSON.stringify(serializeGame(sim))));
    b.step();
    const bat = b.state.places.at['site.village-gate']!;
    expect(objectById(b, C, bat.objectId)!.type).toBe('object.gate-unlocked');
    const bmap = b.maps.get(C);
    expect(reachableTiles(bmap)[(v.church.y + 1) * bmap.width + v.church.x]).toBe(1);
  });
});

describe('the houses of the vanished', () => {
  it('each house is searched once: its letter goes into the journal, not a slot; the mayor\'s house holds the night\'s page', () => {
    const sim = game(5);
    const letters = record(sim, 'letterFound');
    const found = record(sim, 'placeFound');
    for (const h of HOUSES) use(sim, h);
    expect(found.map((f) => f.place).sort()).toEqual([...HOUSES].sort());
    expect([...sim.state.story.letters].sort()).toEqual(content.story.letters.map((l) => l.id).sort());
    expect(letters.every((l) => !l.quiet)).toBe(true);
    for (const l of content.story.letters) expect(countOf(sim.state.inventory.slots, l.id)).toBe(0);
    expect(sim.state.story.pages).toContain('page.village-night');
    expect(countOf(sim.state.inventory.slots, 'item.rag-doll')).toBe(1);
    // a second search finds nothing
    const said = record(sim, 'placeNotice');
    use(sim, 'site.house-widow');
    expect(said).toEqual([{ place: 'site.house-widow', notice: 'empty' }]);
    expect(found).toHaveLength(HOUSES.length);
    // a letter is read like a page
    expect(sim.state.story.unread).toContain('letter.widow');
    expect(sim.dispatch({ type: 'readPage', page: 'letter.widow' }).ok).toBe(true);
    expect(sim.state.story.unread).not.toContain('letter.widow');
  });

  it('chapter 3 has its three pages; the mayor\'s page comes from the debug menu until the boss gives it', () => {
    const ch = content.story.chapters.find((c) => c.id === 'chapter.village')!;
    expect(ch.pages).toEqual(['page.swamp-key', 'page.village-night', 'page.mayor']);
    const sim = game(5);
    const pages = record(sim, 'pageFound');
    expect(sim.dispatch({ type: 'debugGivePage', page: 'page.mayor' }).ok).toBe(true);
    expect(pages).toEqual([{ page: 'page.mayor', chapter: 'chapter.village', quiet: false }]);
  });
});

describe('saves from before the village', () => {
  it('a save of the previous generator loads: the Codru is made anew with the village, its finds and pages kept', () => {
    const sim = game(5);
    sim.state.places.visited.push('site.stana');
    const save = JSON.parse(JSON.stringify(serializeGame(sim))) as { worldgen: number; global: { places: { at: Record<string, unknown> } } };
    expect(save.worldgen).toBe(GENERATOR_VERSION);
    // as the previous generator wrote it: no village places yet
    save.worldgen = GENERATOR_VERSION - 1;
    for (const id of VILLAGE_PLACES) delete save.global.places.at[id];
    delete save.global.places.at['site.swamp-cart'];
    const { sim: b, warnings } = loadSavedGame(loadContent(), world(5), save);
    expect(warnings.some((w) => w.includes('map.codru') && w.includes('generated anew'))).toBe(true);
    b.step();
    for (const id of [...VILLAGE_PLACES, 'site.swamp-cart']) expect(placePosition(b, id), id).not.toBeNull();
    expect(b.state.places.visited).toContain('site.stana');
    expect(objectById(b, C, b.state.places.at['site.village-gate']!.objectId)!.type).toBe('object.gate-locked');
    // an old save's story slice has no letters yet
    const old = JSON.parse(JSON.stringify(serializeGame(b))) as { global: { story: Record<string, unknown> } };
    delete old.global.story.letters;
    const { sim: c } = loadSavedGame(loadContent(), world(5), old);
    expect(c.state.story.letters).toEqual([]);
  });

  it('a gate opened before the map was made anew comes back open', () => {
    const sim = game(5);
    sim.state.places.visited.push('site.village-gate');
    const save = JSON.parse(JSON.stringify(serializeGame(sim))) as { worldgen: number };
    save.worldgen = GENERATOR_VERSION - 1;
    const { sim: b } = loadSavedGame(loadContent(), world(5), save);
    b.step();
    expect(objectById(b, C, b.state.places.at['site.village-gate']!.objectId)!.type).toBe('object.gate-unlocked');
  });
});
