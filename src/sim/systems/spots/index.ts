import type { SpotsDef } from '../../../content';
import type { SimContext, System } from '../../core/system';
import { hash3, rand3 } from '../../core/noise';
import type { TilePos } from '../../core/types';
import { changeMoney } from '../economy';
import { giveItems } from '../inventory';
import { anchorForTile, footprintTiles, type GameMap } from '../map/map';
import { spotFits } from '../npcs';
import { addObject, objectAt, objectById, objectsOf, removeObjects, touchObject, type WorldObject } from '../world';
import { RegionShape } from '../worldgen';

type SpotKindDef = SpotsDef['kinds'][number];

/**
 * Small places to search in every square of the Codru (v0.4): abandoned houses and sheds, hollow trees,
 * piles of stones, cold camps. Placed once per map (the objects are saved with the world); each square's
 * spot is known by its square, so a map built anew keeps what was already searched.
 */
export interface SpotsState {
  /** Maps whose spots are placed. */
  placed: string[];
  /** Squares searched, as "<map>:<cx>,<cy>". */
  searched: string[];
}

declare module '../../core/types' {
  interface GameState {
    spots: SpotsState;
  }
  interface EventMap {
    spotSearched: { mapId: string; kind: string; tile: TilePos; items: { item: string; count: number }[]; money: number };
    /** Right click on a spot already searched. */
    spotEmpty: { mapId: string; kind: string };
  }
}

declare module '../world' {
  interface WorldObject {
    /** A spot: its kind and square ("<cx>,<cy>"). */
    spot?: string;
    square?: string;
  }
}

const TILE = 16;

/** The spot an object is, with whether it was searched (null if it is no spot). */
export function spotOf(ctx: SimContext, mapId: string, o: WorldObject): { kind: string; searched: boolean } | null {
  if (!o.spot || !o.square) return null;
  return { kind: o.spot, searched: ctx.state.spots.searched.includes(`${mapId}:${o.square}`) };
}

export function createSpotsSystem(): System {
  let ctx: SimContext;
  const def = () => ctx.content.spots;
  const kindOf = (id: string) => def().kinds.find((k) => k.id === id);

  type Ground = SpotKindDef['where'][number];

  /** What a tile counts as for spots: its zone, and the swamp's east bank or beyond (their own ground). */
  function groundOf(shape: RegionShape, x: number, y: number): Set<Ground> {
    const out = new Set<Ground>();
    const zone = shape.zone(x, y);
    if (zone && zone !== 'swamp' && zone !== 'village' && zone !== 'cemetery' && zone !== 'old') out.add(zone);
    // (a zone is only found on plain ground, so east-bank and beyond-swamp checks are needed only there)
    if (zone && shape.eastOfStream(x, y)) for (const g of ['eastBank', 'beyondSwamp'] as const) if (spotFits(shape, g, x, y)) out.add(g);
    return out;
  }

  function free(map: GameMap, o: { x: number; y: number }, typeDef: NonNullable<ReturnType<typeof ctx.content.objects.get>>): boolean {
    for (const i of footprintTiles(map.width, map.height, TILE, o, typeDef)) {
      const x = i % map.width;
      const y = Math.floor(i / map.width);
      if (map.blocked[i] || map.water[i] || map.swamp[i] || map.path[i] || x < 2 || y < 2 || x >= map.width - 2 || y >= map.height - 2) return false;
      const there = objectAt(ctx, map.id, { x, y });
      if (there && (ctx.content.objects.get(there.type)?.collision.w ?? 0) > 0) return false;
    }
    return true;
  }

  /** One spot in every square, by the seed: a kind that fits the square's ground, on a free spot in it. */
  function place(mapId: string): void {
    const d = def();
    if (!ctx.maps.has(mapId)) return;
    const region = ctx.content.regions.get(mapId);
    const biome = region && ctx.content.biomes.get(region.biome);
    if (!region || !biome) return;
    const map = ctx.maps.get(mapId);
    const shape = new RegionShape(region, biome, ctx.state.seed);
    const seed = hash3(ctx.state.seed, 0x5907, 71);
    const entry = { x: shape.entryAt, y: map.height - 1 };
    const places = Object.values(ctx.state.places?.at ?? {})
      .filter((a) => a.mapId === mapId)
      .map((a) => objectById(ctx, mapId, a.objectId))
      .filter((o): o is WorldObject => !!o)
      .map((o) => ({ x: o.x / TILE, y: o.y / TILE }));
    const pageSquares = new Map<string, string>();
    const sq = d.square;
    const cols = Math.ceil(map.width / sq);
    const rows = Math.ceil(map.height / sq);
    const placedKinds: { square: string; kind: string }[] = [];
    const gone = new Set<number>();
    for (let cy = 0; cy < rows; cy++)
      for (let cx = 0; cx < cols; cx++) {
        // kinds that fit somewhere in this square, by weight; then free tiles for the one picked
        const tries: TilePos[] = [];
        for (let t = 0; t < 48; t++)
          tries.push({ x: cx * sq + Math.floor(rand3(seed + t, cx, cy) * sq), y: cy * sq + Math.floor(rand3(seed + 97 + t, cx, cy) * sq) });
        const ok = tries.filter(
          (p) =>
            Math.hypot(p.x - entry.x, p.y - entry.y) >= d.awayFromEntry &&
            !shape.nearVillage(p.x, p.y, 2) &&
            !shape.nearOldForest(p.x, p.y, 2) &&
            places.every((q) => Math.hypot(p.x - q.x, p.y - q.y) >= d.awayFromPlaces),
        );
        // the ground of each try, worked out once (zones cost noise lookups)
        const grounds = ok.map((p) => groundOf(shape, p.x, p.y));
        const fitsAt = (k: SpotKindDef, i: number) => k.where.some((w) => grounds[i]!.has(w));
        const kinds = d.kinds.filter((k) => ok.some((_, i) => fitsAt(k, i)));
        if (!kinds.length) continue;
        let roll = rand3(seed + 501, cx, cy) * kinds.reduce((n, k) => n + k.weight, 0);
        const order = [...kinds].sort((a, b) => a.id.localeCompare(b.id));
        let k = order[order.length - 1]!;
        for (const c of order) if ((roll -= c.weight) < 0) {
          k = c;
          break;
        }
        // the picked kind first; any other that fits if it finds no room
        for (const kind of [k, ...order.filter((o) => o !== k)]) {
          const typeDef = ctx.content.objects.get(kind.object)!;
          const spot = ok.find((p, i) => fitsAt(kind, i) && free(map, anchorForTile(p, TILE, typeDef), typeDef));
          if (!spot) continue;
          clearAround(map, typeDef, spot, gone);
          const o = addObject(ctx, mapId, kind.object, spot);
          if (!o) continue;
          o.spot = kind.id;
          o.square = `${cx},${cy}`;
          touchObject(ctx, mapId, o);
          placedKinds.push({ square: o.square, kind: kind.id });
          break;
        }
      }
    removeObjects(ctx, mapId, gone);
    // journal pages hide in a spot of their kind, picked by the seed
    d.pages.forEach((pg, i) => {
      const of = placedKinds.filter((p) => p.kind === pg.kind);
      if (of.length) pageSquares.set(of[Math.floor(rand3(seed + 800 + i, 3, 5) * of.length)]!.square, pg.page);
    });
    hidden.set(mapId, pageSquares);
    ctx.state.spots.placed.push(mapId);
  }

  /** Grass and flowers under a spot's picture make room for it (collected, removed all at once). */
  function clearAround(map: GameMap, typeDef: NonNullable<ReturnType<typeof ctx.content.objects.get>>, tile: TilePos, gone: Set<number>): void {
    const at = anchorForTile(tile, TILE, typeDef);
    // the tiles under its picture (looked up through the map's occupants, not by going through every object)
    const x0 = Math.floor((at.x - typeDef.size[0] / 2) / TILE);
    const x1 = Math.floor((at.x + typeDef.size[0] / 2 - 1) / TILE);
    const y0 = Math.floor((at.y - typeDef.size[1]) / TILE);
    const y1 = Math.floor((at.y - 1) / TILE);
    for (let y = Math.max(0, y0); y <= Math.min(map.height - 1, y1); y++)
      for (let x = Math.max(0, x0); x <= Math.min(map.width - 1, x1); x++) {
        const o = objectAt(ctx, map.id, { x, y });
        if (o && !o.spot && (ctx.content.objects.get(o.type)?.collision.w ?? 0) === 0) gone.add(o.id);
      }
  }

  /** Squares that hold a journal page, per map (from the seed: the same after loading). */
  const hidden = new Map<string, Map<string, string>>();

  function pageIn(mapId: string, square: string): string | undefined {
    let m = hidden.get(mapId);
    if (!m) {
      // after loading: work it out again from the spots on the map, in the same way
      m = new Map();
      const seed = hash3(ctx.state.seed, 0x5907, 71);
      const all = objectsOf(ctx, mapId).filter((o) => o.spot && o.square);
      def().pages.forEach((pg, i) => {
        const of = all
          .filter((o) => o.spot === pg.kind)
          .map((o) => o.square!)
          .sort(bySquare);
        if (of.length) m!.set(of[Math.floor(rand3(seed + 800 + i, 3, 5) * of.length)]!, pg.page);
      });
      hidden.set(mapId, m);
    }
    return m.get(square);
  }

  function search(mapId: string, o: WorldObject, kind: SpotKindDef): void {
    const key = `${mapId}:${o.square}`;
    ctx.state.spots.searched.push(key);
    const items: { item: string; count: number }[] = [];
    const rolls = ctx.rng.int(kind.rolls[0], kind.rolls[1]);
    const total = kind.loot.reduce((n, l) => n + l.weight, 0);
    for (let r = 0; r < rolls; r++) {
      let roll = ctx.rng.next() * total;
      const l = kind.loot.find((x) => (roll -= x.weight) < 0) ?? kind.loot[kind.loot.length - 1]!;
      const count = ctx.rng.int(l.min, l.max);
      const same = items.find((i) => i.item === l.item);
      if (same) same.count += count;
      else items.push({ item: l.item, count });
    }
    const page = pageIn(mapId, o.square!);
    if (page) items.push({ item: page, count: 1 });
    const money = kind.money[1] > 0 ? ctx.rng.int(kind.money[0], kind.money[1]) : 0;
    giveItems(ctx, items, { x: o.x, y: o.y + 8 });
    if (money > 0) changeMoney(ctx, money, 'treasure');
    touchObject(ctx, mapId, o);
    ctx.events.emit('spotSearched', { mapId, kind: kind.id, tile: { x: Math.floor(o.x / TILE), y: Math.floor((o.y - 1) / TILE) }, items, money });
  }

  return {
    id: 'spots',
    init(c) {
      ctx = c;
      ctx.state.spots = { placed: [], searched: [] };
      ctx.events.on('mapRegenerated', ({ mapId }) => {
        ctx.state.spots.placed = ctx.state.spots.placed.filter((m) => m !== mapId);
        hidden.delete(mapId);
      });
      ctx.events.on('tileInteracted', ({ mapId, tile, outcome }) => {
        if (outcome.handled) return;
        const o = objectAt(ctx, mapId, tile);
        const kind = o?.spot ? kindOf(o.spot) : undefined;
        if (!o || !kind) return;
        outcome.handled = true;
        if (ctx.state.spots.searched.includes(`${mapId}:${o.square}`)) ctx.events.emit('spotEmpty', { mapId, kind: kind.id });
        else search(mapId, o, kind);
      });
    },
    step(c) {
      // once the special places stand (they keep their room), the spots fill the squares around them
      const mapId = c.content.spots.map;
      if (!c.state.spots.placed.includes(mapId) && c.maps.has(mapId) && Object.keys(c.state.places?.at ?? {}).length) place(mapId);
    },
  };
}

function bySquare(a: string, b: string): number {
  const [ax, ay] = a.split(',').map(Number) as [number, number];
  const [bx, by] = b.split(',').map(Number) as [number, number];
  return ay - by || ax - bx;
}
