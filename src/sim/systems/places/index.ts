import type { PlaceDef } from '../../../content';
import type { SimContext, System } from '../../core/system';
import { OK, reject, type TilePos } from '../../core/types';
import { rand3 } from '../../core/noise';
import { changeMoney } from '../economy';
import { setEnergy } from '../energy';
import { revealArea } from '../exploration';
import { countOf, giveItems, takeItems } from '../inventory';
import { anchorForTile, footprintTiles, type GameMap } from '../map/map';
import { reachableTiles, spotFits } from '../npcs';
import { isAdjacent, playerTile } from '../player/targeting';
import { moveToMap } from '../travel';
import { addObject, isFreeGround, objectAt, objectById, objectsOf, removeObject, removeObjects, replaceObject, type WorldObject } from '../world';
import { RegionShape, type OldForestLot, type VillageLot } from '../worldgen';

export interface PlacesState {
  /** Where each generated place stands: its object on its map. */
  at: Record<string, { mapId: string; objectId: number }>;
  /** Places used up: crosses blessed, things found, the first night gift, chests opened, the treasure dug. */
  visited: string[];
  repaired: string[];
  /** Day of the last night gift per place. */
  nightDay: Record<string, number>;
  /** Relics found so far (the collection), and whether its reward was paid. */
  relics: string[];
  relicsDone: boolean;
}

export type PlaceQuestion = 'repair' | 'travel' | 'camp';

declare module '../../core/types' {
  interface GameState {
    places: PlacesState;
  }
  interface CommandMap {
    repairPlace: { place: string };
    /** From a wayside cross already blessed: home, for some energy. */
    fastTravel: { place: string };
    /** At the abandoned camp in the evening: sleep there (the day starts there, no save). */
    campSleep: { place: string };
    /** Developer menu and tests: stand just in front of a place. */
    debugGoToPlace: { place: string };
  }
  interface EventMap {
    /** A place needs a yes from the player (repair for materials, travel home, sleep at the camp). */
    placeAsked: { place: string; question: PlaceQuestion; cost: { item: string; count: number }[] };
    /** Something to say about a place (empty, too early, not night, locked). */
    placeNotice: { place: string; notice: string };
    placeBlessed: { place: string };
    placeFound: { place: string; items: { item: string; count: number }[]; money: number };
    placeRepaired: { place: string };
    /** A locked gate opened with its key (for good). */
    placeOpened: { place: string };
    lookoutClimbed: { place: string; cells: number };
    treasureRevealed: { place: string; mapId: string; tile: TilePos };
    relicsCompleted: { money: number };
  }
}

const TILE = 16;

/** The place an object belongs to: a generated one by its object, a drawn one by its type and map. */
export function placeOfObject(ctx: SimContext, mapId: string, object: WorldObject): PlaceDef | undefined {
  for (const [id, at] of Object.entries(ctx.state.places.at)) if (at.mapId === mapId && at.objectId === object.id) return ctx.content.places.get(id);
  for (const p of ctx.content.places.values()) if (!p.spot && p.map === mapId && (p.object === object.type || p.becomes === object.type)) return p;
  return undefined;
}

/** Where a generated place stands (its object's anchor), or null if not set up. */
export function placePosition(ctx: SimContext, place: string): { mapId: string; x: number; y: number } | null {
  const at = ctx.state.places?.at[place];
  const o = at && objectById(ctx, at.mapId, at.objectId);
  if (at && o) return { mapId: at.mapId, x: o.x, y: o.y };
  // v0.4 stage 5: a place drawn on its map (the deep cave's): its object there
  const drawn = drawnPlaceObject(ctx, place);
  return drawn ? { mapId: drawn.mapId, x: drawn.object.x, y: drawn.object.y } : null;
}

/** The object of a place drawn on a map (no `spot`): the first object of its type (or `becomes`) there. */
function drawnPlaceObject(ctx: SimContext, place: string): { mapId: string; object: WorldObject } | null {
  const p = ctx.content.places.get(place);
  if (!p || p.spot || !ctx.state.world?.maps[p.map]) return null;
  const o = objectsOf(ctx, p.map).find((x) => x.type === p.object || x.type === p.becomes);
  return o ? { mapId: p.map, object: o } : null;
}

/** Special places: set up once in the Codru from the seed, then blessings, finds, repairs, travel, a treasure. */
export function createPlacesSystem(): System {
  let ctx: SimContext;
  let started = false;
  /** Reachable tiles per map while the places are being set up (cleared after). */
  const reachCache = new Map<string, Uint8Array>();
  const rules = () => ctx.content.placeRules;

  function hashOf(id: string): number {
    let h = 0;
    for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) | 0;
    return h;
  }

  /** Finds a spot of the place's kind, clears what grows there and sets the place up. */
  const shapes = new Map<string, RegionShape>();

  function setUp(p: PlaceDef): void {
    if (!p.spot || ctx.state.places.at[p.id] || !ctx.maps.has(p.map)) return;
    // a place already repaired or opened (on a map made anew) comes back repaired or open
    const type = p.becomes && (ctx.state.places.repaired.includes(p.id) || (p.kind === 'gate' && visited(p.id))) ? p.becomes : p.object;
    const region = ctx.content.regions.get(p.map);
    const biome = region && ctx.content.biomes.get(region.biome);
    if (!region || !biome) return;
    const map = ctx.maps.get(p.map);
    // one shape per map and seed: it remembers what it worked out (the swamp) for the next place
    const sk = `${p.map}:${ctx.state.seed}`;
    const shape = shapes.get(sk) ?? new RegionShape(region, biome, ctx.state.seed);
    shapes.set(sk, shape);
    const def = ctx.content.objects.get(p.object)!;
    const wt = Math.max(1, Math.ceil(def.collision.w / TILE));
    const ht = Math.max(1, Math.ceil(def.collision.h / TILE));
    if (p.spot.where === 'village' || p.spot.where === 'oldForest') return setUpInVillage(p, shape, type, wt, ht);
    const reach = reachCache.get(map.id) ?? reachableTiles(map);
    reachCache.set(map.id, reach);
    const entry = { x: shape.entryAt, y: map.height - 1 };
    const others = Object.values(ctx.state.places.at)
      .map((a) => objectById(ctx, a.mapId, a.objectId))
      .filter((o): o is WorldObject => !!o);
    const [near, far] = p.spot.distance;
    const where = p.spot.where;
    const candidates: number[] = [];
    const water = (x: number, y: number) => map.water[y * map.width + x] === 1;
    // every other tile: plenty of spots, a quarter of the work
    for (let y = 4; y < map.height - ht - 4; y += 2)
      for (let x = 4; x < map.width - wt - 4; x += 2) {
        const cx = x + wt / 2;
        const d = Math.hypot(cx - entry.x, y + ht - entry.y);
        if (d < near || d > far) continue;
        if (others.some((o) => Math.hypot(o.x / TILE - cx, o.y / TILE - (y + ht)) < 16)) continue;
        // reachable from the way in: some tile along its front (south side) or its sides; across the stream
        // (reached over the bridge, or through the swamp) the front only has to be open ground
        const across = where === 'eastBank' || where === 'beyondSwamp' || where === 'swamp';
        const open = across ? (i: number) => !map.blocked[i] && !water(i % map.width, Math.floor(i / map.width)) : (i: number) => !!reach[i];
        let ok = false;
        for (let k = -1; k <= wt && !ok; k++) ok = open((y + ht) * map.width + x + k);
        for (let k = 0; k < ht && !ok; k++) ok = open((y + k) * map.width + x - 1) || open((y + k) * map.width + x + wt);
        if (!ok || !fits(shape, map, where, x, y, wt, ht, water)) continue;
        // the village keeps its own ground: its places stand on its lots
        if (shape.nearVillage(x, y, 2) || shape.nearVillage(x + wt - 1, y + ht - 1, 2)) continue;
        // and so does the old Codru (v0.4 stage 6)
        if (shape.nearOldForest(x, y, 2) || shape.nearOldForest(x + wt - 1, y + ht - 1, 2)) continue;
        if (p.spot.southOfSwamp) {
          const band = shape.swampBand(x + Math.floor(wt / 2));
          if (band && y < band.bottom + 8) continue;
        }
        candidates.push(y * map.width + x);
      }
    if (!candidates.length) return;
    const pick = candidates[Math.min(candidates.length - 1, Math.floor(rand3(ctx.state.seed, hashOf(p.id), 23) * candidates.length))]!;
    const tile = { x: pick % map.width, y: Math.floor(pick / map.width) };
    clearFor(map, def, tile, p.glade);
    const object = addObject(ctx, p.map, type, tile, { overWater: where === 'streamCrossing' });
    if (object) ctx.state.places.at[p.id] = { mapId: p.map, objectId: object.id };
    if (object && p.guard && !visited(p.id)) ring(p.map, object, p.guard.object, p.guard.radius);
  }

  /**
   * A place of the village (v0.4 stage 4) or the old Codru (stage 6) stands on its lot of the layout: its footprint centred on
   * the lot, bottoms aligned. The generator kept the lot free, so only a boss's glade is cleared.
   */
  function setUpInVillage(p: PlaceDef, shape: RegionShape, type: string, wt: number, ht: number): void {
    const name = p.spot?.lot;
    const lot = name && (p.spot?.where === 'oldForest' ? shape.oldForest?.lots.get(name as OldForestLot) : shape.village?.lots.get(name as VillageLot));
    if (!lot) return;
    const tile = { x: lot.x + Math.floor((lot.w - wt) / 2), y: lot.y + lot.h - ht };
    const map = ctx.maps.get(p.map);
    if (p.glade) clearFor(map, ctx.content.objects.get(type)!, tile, p.glade, false);
    const object = addObject(ctx, p.map, type, tile);
    if (object) ctx.state.places.at[p.id] = { mapId: p.map, objectId: object.id };
  }

  /**
   * A closed ring of a barrier round a place: every open tile at `radius` (rounded out to a band
   * 1.4 tiles thick, so no gap opens even at a diagonal). Trees and rocks already there close the rest.
   */
  function ring(mapId: string, around: WorldObject, type: string, radius: number): void {
    const map = ctx.maps.get(mapId);
    const cx = around.x / TILE;
    const cy = around.y / TILE - 0.5;
    const small: number[] = [];
    const tiles: TilePos[] = [];
    for (let y = Math.floor(cy - radius - 2); y <= Math.ceil(cy + radius + 2); y++)
      for (let x = Math.floor(cx - radius - 2); x <= Math.ceil(cx + radius + 2); x++) {
        if (x < 1 || y < 1 || x >= map.width - 1 || y >= map.height - 1) continue;
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
        if (Math.abs(d - radius) > 0.7) continue;
        const i = y * map.width + x;
        if (map.water[i]) continue;
        // small things in the way (grass, flowers) make room; trees and rocks are part of the ring
        const there = objectAt(ctx, mapId, { x, y });
        if (there) {
          if ((ctx.content.objects.get(there.type)?.collision.w ?? 0) > 0) continue;
          small.push(there.id);
        }
        if (!map.blocked[i]) tiles.push({ x, y });
      }
    // the small things go first (one rebuild for all), then the barrier takes their tiles
    removeObjects(ctx, mapId, new Set(small));
    for (const t of tiles) addObject(ctx, mapId, type, t);
  }

  function fits(shape: RegionShape, map: GameMap, where: string, x: number, y: number, wt: number, ht: number, water: (x: number, y: number) => boolean): boolean {
    if (where === 'streamCrossing') {
      // a straight stretch of stream exactly as wide as the bridge's middle, with ground at both ends
      for (let r = y; r < y + ht; r++) {
        if (water(x, r) || water(x + wt - 1, r)) return false;
        for (let k = x + 1; k < x + wt - 1; k++) if (!water(k, r) || shape.isLake(k, r)) return false;
      }
      return true;
    }
    for (let r = y; r < y + ht; r++) for (let k = x; k < x + wt; k++) if (water(k, r) || map.path[r * map.width + k]) return false;
    if (where === 'streamBank') return water(x + wt, y + ht - 1) && water(x + wt, y) && !shape.isLake(x + wt, y);
    return spotFits(shape, where as Parameters<typeof spotFits>[1], Math.floor(x + wt / 2), y + ht - 1);
  }

  /** Removes what grows where the place will stand, and under its picture. */
  function clearFor(map: GameMap, def: NonNullable<ReturnType<typeof ctx.content.objects.get>>, tile: TilePos, glade?: number, picture = true): void {
    const at = anchorForTile(tile, TILE, def);
    // and a band in front (south), where crowns would hide it
    const box = { left: at.x - def.size[0] / 2 - 8, right: at.x + def.size[0] / 2 + 8, top: at.y - def.size[1] - 4, bottom: at.y + 40 };
    const foot = new Set(footprintTiles(map.width, map.height, TILE, at, def));
    const gone = new Set<number>();
    for (const i of foot) if (map.occupant[i]) gone.add(map.occupant[i]!);
    if (picture) for (const o of objectsOf(ctx, map.id)) if (o.x >= box.left && o.x <= box.right && o.y >= box.top && o.y <= box.bottom) gone.add(o.id);
    if (glade) {
      // an oval of open ground before it, a little wider than deep
      const cx = at.x;
      const cy = at.y + (glade * TILE) / 2;
      const rx = glade * TILE * 1.2;
      const ry = glade * TILE * 0.9;
      const kept = new Set(Object.values(ctx.state.places.at).filter((a) => a.mapId === map.id).map((a) => a.objectId));
      for (const o of objectsOf(ctx, map.id)) if (!kept.has(o.id) && o.y > at.y - 4 && ((o.x - cx) / rx) ** 2 + ((o.y - cy) / ry) ** 2 <= 1) gone.add(o.id);
    }
    removeObjects(ctx, map.id, gone);
  }

  function reward(p: PlaceDef, extra?: { item: string; count: number }[]): void {
    const items = extra ?? p.reward?.items ?? [];
    const money = extra ? 0 : (p.reward?.money ?? 0);
    if (items.length) giveItems(ctx, items);
    if (money > 0) changeMoney(ctx, money, 'treasure');
    ctx.events.emit('placeFound', { place: p.id, items, money });
  }

  const visited = (id: string) => ctx.state.places.visited.includes(id);
  const visit = (id: string) => ctx.state.places.visited.push(id);
  const notice = (place: string, n: string) => ctx.events.emit('placeNotice', { place, notice: n });

  function homeSpawn(): { mapId: string; x: number; y: number } {
    const mapId = ctx.content.world.homeMap;
    const map = ctx.maps.get(mapId);
    const z = map.zones.find((zone) => zone.type === 'spawn');
    return { mapId, x: z ? z.x : (map.width * TILE) / 2, y: z ? z.y : (map.height * TILE) / 2 };
  }

  /** The spot just in front of a place (its south side), where the player arrives. */
  function frontOf(mapId: string, object: WorldObject): { x: number; y: number } {
    const map = ctx.maps.get(mapId);
    const def = ctx.content.objects.get(object.type)!;
    const tiles = footprintTiles(map.width, map.height, TILE, object, def);
    const bottom = Math.max(...tiles.map((i) => Math.floor(i / map.width)));
    const xs = tiles.filter((i) => Math.floor(i / map.width) === bottom).map((i) => i % map.width);
    const cx = xs[Math.floor(xs.length / 2)] ?? Math.floor(object.x / TILE);
    return { x: cx * TILE + 8, y: (bottom + 2) * TILE - 4 };
  }

  function go(p: PlaceDef): void {
    const to = p.to;
    if (!to) return;
    if (to.place) {
      const pos = placePosition(ctx, to.place);
      const at = pos && ctx.state.places.at[to.place];
      const o = at && objectById(ctx, at.mapId, at.objectId);
      if (o && at) {
        const f = frontOf(at.mapId, o);
        moveToMap(ctx, at.mapId, f.x, f.y, 'down');
        return;
      }
      // a place drawn on a map (the deep cave's way back up to the hole in the cave)
      const drawn = drawnPlaceObject(ctx, to.place);
      if (drawn) {
        const f = frontOf(drawn.mapId, drawn.object);
        moveToMap(ctx, drawn.mapId, f.x, f.y, 'down');
      }
      return;
    }
    if (!to.map || !ctx.maps.has(to.map)) return;
    const map = ctx.maps.get(to.map);
    const z = map.zones.find((zone) => (to.zone ? zone.name === to.zone : zone.type === 'entry'));
    const x = z ? Math.floor((z.x + Math.max(1, z.width) / 2) / TILE) : Math.floor(map.width / 2);
    const y = z ? Math.floor((z.y + Math.max(1, z.height) / 2) / TILE) : Math.floor(map.height / 2);
    moveToMap(ctx, to.map, x * TILE + 8, (y + 1) * TILE - 4, 'up');
  }

  function use(p: PlaceDef, mapId: string, object: WorldObject): void {
    const s = ctx.state.places;
    const minute = ctx.state.time.minute;
    switch (p.kind) {
      case 'cross':
        if (!visited(p.id)) {
          visit(p.id);
          setEnergy(ctx, ctx.state.energy.max);
          ctx.events.emit('placeBlessed', { place: p.id });
        } else ctx.events.emit('placeAsked', { place: p.id, question: 'travel', cost: [] });
        return;
      case 'find':
        if (visited(p.id)) return notice(p.id, 'empty');
        visit(p.id);
        reward(p);
        return;
      case 'repair':
        if (s.repaired.includes(p.id) || object.type !== p.object) return;
        ctx.events.emit('placeAsked', { place: p.id, question: 'repair', cost: p.cost ?? [] });
        return;
      case 'cave':
      case 'exit':
        go(p);
        return;
      case 'lookout': {
        const cells = revealArea(ctx, mapId, Math.floor(object.x / TILE), Math.floor(object.y / TILE), rules().lookoutRadius);
        ctx.events.emit('lookoutClimbed', { place: p.id, cells });
        return;
      }
      case 'camp':
        if (minute < rules().campFromMinute) return notice(p.id, 'tooEarly');
        ctx.events.emit('placeAsked', { place: p.id, question: 'camp', cost: [] });
        return;
      case 'night': {
        if (minute < rules().nightFromMinute) return notice(p.id, 'notNight');
        if (s.nightDay[p.id] === ctx.state.time.day) return notice(p.id, 'empty');
        s.nightDay[p.id] = ctx.state.time.day;
        if (!visited(p.id)) {
          visit(p.id);
          reward(p);
          return;
        }
        const pool = p.nightly ?? [];
        const total = pool.reduce((n, [, w]) => n + w, 0);
        let r = ctx.rng.next() * total;
        const got = pool.find(([, w]) => (r -= w) < 0) ?? pool[0];
        if (got) reward(p, [{ item: got[0], count: 1 }]);
        return;
      }
      case 'chest':
        if (object.type !== p.object) return notice(p.id, 'empty');
        if (!p.key || countOf(ctx.state.inventory.slots, p.key) < 1) return notice(p.id, 'locked');
        takeItems(ctx, [{ item: p.key, count: 1 }]);
        replaceObject(ctx, mapId, object.id, p.becomes!);
        visit(p.id);
        reward(p);
        return;
      case 'dig':
        return notice(p.id, 'dig');
      case 'den':
        return notice(p.id, p.notice ?? 'den');
      case 'church':
        return notice(p.id, 'church');
      case 'gate':
        // open, it is just a way through
        if (object.type !== p.object) return;
        if (!p.key || countOf(ctx.state.inventory.slots, p.key) < 1) return notice(p.id, 'gateLocked');
        takeItems(ctx, [{ item: p.key, count: 1 }]);
        replaceObject(ctx, mapId, object.id, p.becomes!);
        visit(p.id);
        ctx.events.emit('placeOpened', { place: p.id });
        return;
    }
  }

  /** Hidden places (the treasure) appear once the player holds what reveals them. */
  function reveal(): void {
    for (const p of ctx.content.places.values()) {
      if (!p.revealedBy || ctx.state.places.at[p.id] || visited(p.id)) continue;
      if (countOf(ctx.state.inventory.slots, p.revealedBy) < 1) continue;
      setUp(p);
      const pos = placePosition(ctx, p.id);
      if (pos) ctx.events.emit('treasureRevealed', { place: p.id, mapId: pos.mapId, tile: { x: Math.floor(pos.x / TILE), y: Math.floor((pos.y - 1) / TILE) } });
    }
  }

  function countRelics(item: string): void {
    const s = ctx.state.places;
    const set = ctx.content.relics;
    if (!set.items.includes(item) || s.relics.includes(item)) return;
    s.relics.push(item);
    if (!s.relicsDone && set.items.every((r) => s.relics.includes(r))) {
      s.relicsDone = true;
      if (set.money > 0) changeMoney(ctx, set.money, 'treasure');
      ctx.events.emit('relicsCompleted', { money: set.money });
    }
  }

  /** Each night rocks and ores come back in the cave's `ore` zones. */
  function refillCave(): void {
    const cave = ctx.content.cave;
    if (!ctx.maps.has(cave.map)) return;
    const map = ctx.maps.get(cave.map);
    const types = new Set(cave.ores.map(([o]) => o));
    let count = objectsOf(ctx, cave.map).filter((o) => types.has(o.type)).length;
    let n = Math.min(cave.max - count, ctx.rng.int(cave.perNight[0], cave.perNight[1]));
    const zones = map.zones.filter((z) => z.type === 'ore');
    if (!zones.length) return;
    const total = cave.ores.reduce((t, [, w]) => t + w, 0);
    for (let attempt = 0; n > 0 && attempt < 200; attempt++) {
      const z = zones[ctx.rng.int(0, zones.length - 1)]!;
      const tile = { x: Math.floor(z.x / TILE) + ctx.rng.int(0, Math.max(0, Math.floor(z.width / TILE) - 1)), y: Math.floor(z.y / TILE) + ctx.rng.int(0, Math.max(0, Math.floor(z.height / TILE) - 1)) };
      if (!isFreeGround(ctx, cave.map, tile)) continue;
      const p = ctx.state.player;
      if (p.mapId === cave.map && Math.abs(Math.floor(p.x / TILE) - tile.x) <= 1 && Math.abs(Math.floor((p.y - 1) / TILE) - tile.y) <= 1) continue;
      let r = ctx.rng.next() * total;
      const type = cave.ores.find(([, w]) => (r -= w) < 0)?.[0] ?? cave.ores[0]![0];
      if (addObject(ctx, cave.map, type, tile)) {
        n--;
        count++;
      }
    }
  }

  /** The object of a place (generated, or drawn on its map). */
  function placeObject(p: PlaceDef): { mapId: string; object: WorldObject } | null {
    const at = ctx.state.places.at[p.id];
    if (at) {
      const o = objectById(ctx, at.mapId, at.objectId);
      return o ? { mapId: at.mapId, object: o } : null;
    }
    if (p.spot) return null;
    const o = objectsOf(ctx, p.map).find((x) => x.type === p.object || x.type === p.becomes);
    return o ? { mapId: p.map, object: o } : null;
  }

  /** The player stands by the object (next to any tile of it). */
  function near(mapId: string, object: WorldObject): boolean {
    const pl = ctx.state.player;
    if (pl.mapId !== mapId) return false;
    const map = ctx.maps.get(mapId);
    const here = playerTile(pl, TILE);
    const def = ctx.content.objects.get(object.type)!;
    return footprintTiles(map.width, map.height, TILE, object, def).some((i) => {
      const t = { x: i % map.width, y: Math.floor(i / map.width) };
      return isAdjacent(here, t) || (here.x === t.x && here.y === t.y);
    });
  }

  return {
    id: 'places',
    init(c) {
      ctx = c;
      ctx.state.places = { at: {}, visited: [], repaired: [], nightDay: {}, relics: [], relicsDone: false };
      ctx.events.on('mapRegenerated', ({ mapId }) => {
        for (const [id, at] of Object.entries(ctx.state.places.at)) if (at.mapId === mapId) delete ctx.state.places.at[id];
      });

      ctx.commands.register('debugGoToPlace', ({ place }) => {
        const at = ctx.state.places.at[place];
        const o = at && objectById(ctx, at.mapId, at.objectId);
        // or a place drawn on a map (v0.4 stage 5)
        const spot = at && o ? { mapId: at.mapId, object: o } : drawnPlaceObject(ctx, place);
        if (!spot) return reject('unknownPlace');
        const f = frontOf(spot.mapId, spot.object);
        moveToMap(ctx, spot.mapId, f.x, f.y, 'up');
        return OK;
      });

      ctx.events.on('tileInteracted', ({ mapId, tile, outcome }) => {
        if (outcome.handled) return;
        const object = objectAt(ctx, mapId, tile);
        const p = object && placeOfObject(ctx, mapId, object);
        if (!object || !p) return;
        // a repaired mill is a station: the cooking system takes the click
        if (p.kind === 'repair' && object.type !== p.object) return;
        outcome.handled = true;
        use(p, mapId, object);
      });

      // the treasure: dig with a hoe where the map shows
      ctx.events.on('toolUsed', ({ tool, mapId, tile, outcome }) => {
        if (outcome.handled || tool !== 'tool.hoe') return;
        const object = objectAt(ctx, mapId, tile);
        const p = object && placeOfObject(ctx, mapId, object);
        if (!object || p?.kind !== 'dig') return;
        outcome.handled = true;
        removeObject(ctx, mapId, object.id);
        delete ctx.state.places.at[p.id];
        visit(p.id);
        reward(p);
      });

      ctx.commands.register('repairPlace', ({ place }) => {
        const p = ctx.content.places.get(place);
        const at = p && placeObject(p);
        if (!p || p.kind !== 'repair' || !at) return reject('unknownPlace');
        if (ctx.state.places.repaired.includes(p.id)) return reject('alreadyRepaired');
        if (!near(at.mapId, at.object)) return reject('tooFar');
        if (!takeItems(ctx, p.cost ?? [])) return reject('missingInputs');
        replaceObject(ctx, at.mapId, at.object.id, p.becomes!);
        ctx.state.places.repaired.push(p.id);
        ctx.events.emit('placeRepaired', { place: p.id });
        return OK;
      });

      ctx.commands.register('fastTravel', ({ place }) => {
        const p = ctx.content.places.get(place);
        const at = p && placeObject(p);
        if (!p || p.kind !== 'cross' || !at) return reject('unknownPlace');
        if (!visited(p.id)) return reject('notBlessed');
        if (!near(at.mapId, at.object)) return reject('tooFar');
        ctx.events.emit('playerExerted', { energyCost: Math.round(ctx.state.energy.max * rules().travelEnergyFraction) });
        const home = homeSpawn();
        moveToMap(ctx, home.mapId, home.x, home.y, 'down');
        return OK;
      });

      ctx.commands.register('campSleep', ({ place }) => {
        const p = ctx.content.places.get(place);
        const at = p && placeObject(p);
        if (!p || p.kind !== 'camp' || !at) return reject('unknownPlace');
        if (!near(at.mapId, at.object)) return reject('tooFar');
        if (ctx.state.time.minute < rules().campFromMinute) return reject('tooEarly');
        return ctx.commands.dispatch({ type: 'sleepOutside' });
      });

      ctx.events.on('itemsGained', ({ item }) => {
        countRelics(item);
        if ([...ctx.content.places.values()].some((p) => p.revealedBy === item)) reveal();
      });
      ctx.events.on('dayStarted', refillCave);
    },
    step() {
      if (started) return;
      // first step: the places are set up in their regions (before people choose where to stand)
      started = true;
      for (const p of ctx.content.places.values()) if (!p.revealedBy) setUp(p);
      reveal();
      reachCache.clear();
    },
  };

}
