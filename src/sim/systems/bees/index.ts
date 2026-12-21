import type { SimContext, System } from '../../core/system';
import { soilOf } from '../farming';
import { countOf, giveItems, takeFromSlot, takeItems } from '../inventory';
import { objectAt, objectsOf, removeObject, replaceObject, touchObject, type WorldObject } from '../world';

declare module '../world' {
  interface WorldObject {
    /** A hive with honey ready: which honey (decided by what grew near when it filled). */
    honey?: string;
    /** A wild hive: the day its honeycomb was last taken. */
    takenDay?: number;
  }
}

declare module '../../core/types' {
  interface EventMap {
    hiveColonized: { mapId: string; objectId: number; tile: TilePos };
    hiveFilled: { mapId: string; objectId: number; honey: string };
    honeyHarvested: { mapId: string; tile: TilePos; honey: string; wax: number };
    swarmCaught: { mapId: string; tile: TilePos };
    /** Honeycomb taken from a wild hive (the bees sting); `empty`: already taken today. */
    wildHiveRobbed: { mapId: string; tile: TilePos; empty: boolean };
    /** A right click on a hive without honey ready: empty, or the days until honey. */
    hiveChecked: { empty: boolean; days: number };
  }
}

/** The honey a hive at this anchor makes: the first kind whose plants grow within the bees' reach. */
export function honeyAt(ctx: SimContext, mapId: string, hive: WorldObject): string {
  const cfg = ctx.content.bees;
  const r = cfg.hive.radius * 16;
  const near = (x: number, y: number) => Math.abs(x - hive.x) <= r && Math.abs(y - hive.y) <= r;
  const objects = objectsOf(ctx, mapId).filter((o) => o.id !== hive.id && near(o.x, o.y));
  const crops = Object.values(soilOf(ctx, mapId)).filter((s) => s.crop && near(s.x * 16 + 8, s.y * 16 + 16));
  for (const h of cfg.honeys) {
    if (!h.objects && !h.crops) return h.item;
    if (h.objects && objects.some((o) => h.objects!.includes(o.type))) return h.item;
    if (h.crops && crops.some((s) => h.crops!.includes(s.crop!.id))) return h.item;
  }
  return cfg.honeys[cfg.honeys.length - 1]!.item;
}

/** Bees: a colony moves into an empty hive, honey fills every few days, wild hives give honeycomb or a swarm. */
export function createBeesSystem(): System {
  let ctx: SimContext;
  const cfg = () => ctx.content.bees;

  return {
    id: 'bees',
    init(c) {
      ctx = c;

      // a colony (from a wild swarm) used on an empty hive
      ctx.events.on('itemUsed', (e) => {
        if (e.outcome.handled || e.item !== cfg().hive.colony) return;
        const hive = objectAt(ctx, e.mapId, e.tile);
        if (!hive || hive.type !== cfg().hive.empty) return;
        if (!takeFromSlot(ctx, e.slot, 1)) return;
        e.outcome.handled = true;
        replaceObject(ctx, e.mapId, hive.id, cfg().hive.active);
        ctx.events.emit('hiveColonized', { mapId: e.mapId, objectId: hive.id, tile: { x: e.tile.x, y: e.tile.y } });
      });

      ctx.events.on('tileInteracted', ({ mapId, tile, outcome }) => {
        if (outcome.handled) return;
        const o = objectAt(ctx, mapId, tile);
        if (!o) return;
        const b = cfg();
        if (o.type === b.hive.empty || o.type === b.hive.active) {
          outcome.handled = true;
          ctx.events.emit('hiveChecked', { empty: o.type === b.hive.empty, days: Math.max(1, b.hive.everyDays - (o.age ?? 0)) });
          return;
        }
        if (o.type === b.hive.full) {
          outcome.handled = true;
          const honey = o.honey ?? b.honeys[b.honeys.length - 1]!.item;
          const wax = ctx.rng.chance(b.wax.chance) ? 1 : 0;
          giveItems(ctx, [{ item: honey, count: 1 }, ...(wax ? [{ item: b.wax.item, count: 1 }] : [])]);
          replaceObject(ctx, mapId, o.id, b.hive.active);
          delete o.honey;
          ctx.events.emit('honeyHarvested', { mapId, tile: { x: tile.x, y: tile.y }, honey, wax });
          return;
        }
        if (o.type !== b.wildHive.object) return;
        outcome.handled = true;
        if (countOf(ctx.state.inventory.slots, b.wildHive.swarmBox) > 0) {
          takeItems(ctx, [{ item: b.wildHive.swarmBox, count: 1 }]);
          giveItems(ctx, [{ item: b.wildHive.colony, count: 1 }]);
          // the swarm moves into the box: the wild hive is gone
          removeObject(ctx, mapId, o.id);
          ctx.events.emit('swarmCaught', { mapId, tile: { x: tile.x, y: tile.y } });
          return;
        }
        if (o.takenDay === ctx.state.time.day) {
          ctx.events.emit('wildHiveRobbed', { mapId, tile: { x: tile.x, y: tile.y }, empty: true });
          return;
        }
        o.takenDay = ctx.state.time.day;
        touchObject(ctx, mapId, o);
        giveItems(ctx, [b.wildHive.honeycomb]);
        ctx.events.emit('playerExerted', { energyCost: b.wildHive.sting });
        ctx.events.emit('wildHiveRobbed', { mapId, tile: { x: tile.x, y: tile.y }, empty: false });
      });

      // hives with bees fill every few days; the honey takes after what grows around them now
      ctx.events.on('dayStarted', () => {
        const b = cfg();
        for (const mapId of Object.keys(ctx.state.world.maps))
          for (const o of [...objectsOf(ctx, mapId)]) {
            if (o.type !== b.hive.active) continue;
            const age = (o.age ?? 0) + 1;
            if (age < b.hive.everyDays) {
              o.age = age;
              touchObject(ctx, mapId, o);
              continue;
            }
            const honey = honeyAt(ctx, mapId, o);
            replaceObject(ctx, mapId, o.id, b.hive.full);
            o.honey = honey;
            ctx.events.emit('hiveFilled', { mapId, objectId: o.id, honey });
          }
      });
    },
  };
}
