import type { BiomeDef, RegionDef } from '../../../content';
import type { SimContext, System } from '../../core/system';
import { giveItems } from '../inventory';
import { RegionShape, type Zone } from '../worldgen';
import { addObject, isFreeGround, objectAt, objectsOf, removeObject } from '../world';

export interface ForageState {
  /** The day whose finds are on the maps (new finds appear when the day changes, also after loading). */
  day: number;
}

declare module '../../core/types' {
  interface GameState {
    forage: ForageState;
  }
  interface EventMap {
    /** Something gathered from the ground with a right click. */
    foraged: { mapId: string; tile: TilePos; object: string; item: string; count: number };
    /** The morning's finds were placed on a map. */
    forageSpawned: { mapId: string; count: number };
  }
}

type Entry = NonNullable<BiomeDef['forage']>['entries'][number];

/** True if a tile of zone `zone` suits an entry that grows `where`. Forest finds also grow in deep forest. */
export function forageFits(where: Entry['where'], zone: Zone | null): boolean {
  if (!zone) return false;
  if (where === 'any') return true;
  if (where === 'forest') return zone === 'forest' || zone === 'deep';
  return zone === where;
}

/**
 * Gathering in generated regions: every morning the biome's finds (mushrooms, herbs, acorns...) come back
 * in new places, chosen with the seeded RNG in the zones they grow in; morning-only finds go at their
 * hour; a right click picks one up.
 */
export function createForageSystem(): System {
  let ctx: SimContext;
  const shapes = new Map<string, RegionShape>();

  function shapeOf(region: RegionDef, biome: BiomeDef): RegionShape {
    let s = shapes.get(region.id);
    if (!s) {
      s = new RegionShape(region, biome, ctx.state.seed);
      shapes.set(region.id, s);
    }
    return s;
  }

  /** Regions with finds whose map is loaded. */
  function regions(): { region: RegionDef; biome: BiomeDef; forage: NonNullable<BiomeDef['forage']> }[] {
    const out = [];
    for (const region of ctx.content.regions.values()) {
      const biome = ctx.content.biomes.get(region.biome);
      if (!biome?.forage || !ctx.maps.has(region.id)) continue;
      out.push({ region, biome, forage: biome.forage });
    }
    return out;
  }

  function pick(entries: readonly Entry[]): Entry {
    const total = entries.reduce((n, e) => n + e.weight, 0);
    let r = ctx.rng.next() * total;
    for (const e of entries) {
      r -= e.weight;
      if (r < 0) return e;
    }
    return entries[entries.length - 1]!;
  }

  function respawn(): void {
    for (const { region, biome, forage } of regions()) {
      const mapId = region.id;
      const types = new Set(forage.entries.map((e) => e.object));
      for (const o of objectsOf(ctx, mapId).filter((o) => types.has(o.type))) removeObject(ctx, mapId, o.id);
      const shape = shapeOf(region, biome);
      const map = ctx.maps.get(mapId);
      const wanted = Math.min(forage.maxOnMap, ctx.rng.int(forage.perDay[0], forage.perDay[1]));
      let placed = 0;
      for (let n = 0; n < wanted; n++) {
        const entry = pick(forage.entries);
        for (let a = 0; a < 40; a++) {
          const tile = { x: ctx.rng.int(1, map.width - 2), y: ctx.rng.int(1, map.height - 2) };
          if (!forageFits(entry.where, shape.zone(tile.x, tile.y)) || !isFreeGround(ctx, mapId, tile)) continue;
          if (addObject(ctx, mapId, entry.object, tile)) {
            placed++;
            break;
          }
        }
      }
      ctx.events.emit('forageSpawned', { mapId, count: placed });
    }
    ctx.state.forage.day = ctx.state.time.day;
  }

  /** Morning-only finds disappear at their hour. */
  function expire(minute: number): void {
    for (const { region, forage } of regions()) {
      const late = new Set(forage.entries.filter((e) => e.untilMinute !== undefined && minute >= e.untilMinute).map((e) => e.object));
      if (late.size === 0) continue;
      for (const o of objectsOf(ctx, region.id).filter((o) => late.has(o.type))) removeObject(ctx, region.id, o.id);
    }
  }

  function entryFor(mapId: string, type: string): Entry | undefined {
    const region = ctx.content.regions.get(mapId);
    const biome = region && ctx.content.biomes.get(region.biome);
    return biome?.forage?.entries.find((e) => e.object === type);
  }

  return {
    id: 'forage',
    init(c) {
      ctx = c;
      ctx.state.forage ??= { day: 0 };
      ctx.events.on('dayStarted', () => respawn());
      ctx.events.on('timeTick', ({ minute }) => expire(minute));
      ctx.events.on('tileInteracted', ({ mapId, tile, outcome }) => {
        if (outcome.handled) return;
        const object = objectAt(ctx, mapId, tile);
        const entry = object && entryFor(mapId, object.type);
        if (!object || !entry) return;
        outcome.handled = true;
        const count = ctx.rng.int(entry.count[0], entry.count[1]);
        removeObject(ctx, mapId, object.id);
        giveItems(ctx, [{ item: entry.item, count }]);
        ctx.events.emit('foraged', { mapId, tile: { x: tile.x, y: tile.y }, object: object.type, item: entry.item, count });
      });
    },
    step(c) {
      // A new game, or a save from before finds existed: place today's finds once.
      if (c.state.forage.day !== c.state.time.day) respawn();
    },
  };
}
