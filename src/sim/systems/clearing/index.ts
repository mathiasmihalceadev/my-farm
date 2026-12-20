import type { ObstacleDef } from '../../../content';
import type { Rng } from '../../core/rng';
import type { SimContext, System } from '../../core/system';
import type { TilePos } from '../../core/types';
import { giveItems, type ItemStack } from '../inventory';
import { playerTile } from '../player/targeting';
import { addObject, isFreeGround, objectAt, objectsOf, removeObject, replaceObject, touchObject } from '../world';

declare module '../../core/types' {
  interface EventMap {
    obstacleHit: { mapId: string; objectId: number; type: string; tool: string; tile: TilePos; hits: number; maxHits: number };
    /** The tool cannot damage this object (pickaxe on a tree). */
    obstacleResisted: { mapId: string; objectId: number; type: string; tool: string; tile: TilePos };
    obstacleCleared: { mapId: string; objectId: number; type: string; tool: string; tile: TilePos; leaves: string | null; drops: ItemStack[] };
    objectsRegrown: { mapId: string; count: number };
  }
}

/** Rolls an obstacle's drops with the seeded RNG. */
export function rollDrops(rng: Rng, drops: ObstacleDef['drops']): ItemStack[] {
  const out: ItemStack[] = [];
  for (const d of drops) {
    if (d.chance !== undefined && !rng.chance(d.chance)) continue;
    const count = rng.int(d.min, d.max);
    if (count > 0) out.push({ item: d.item, count });
  }
  return out;
}

/** Regrowth rule: free natural ground, no item lying there, and not right next to the player. */
export function canRegrowAt(ctx: SimContext, mapId: string, tile: TilePos): boolean {
  if (!isFreeGround(ctx, mapId, tile)) return false;
  const p = ctx.state.player;
  const map = ctx.maps.get(mapId);
  if (p.mapId === mapId) {
    const pt = playerTile(p, map.tileSize);
    if (Math.max(Math.abs(pt.x - tile.x), Math.abs(pt.y - tile.y)) <= ctx.content.balance.regrowth.playerClearance) return false;
  }
  const ts = map.tileSize;
  return !ctx.state.inventory.ground.some((g) => g.mapId === mapId && Math.floor(g.x / ts) === tile.x && Math.floor((g.y - 0.001) / ts) === tile.y);
}

function pickWeighted<T extends { weight: number }>(rng: Rng, list: readonly T[]): T {
  const total = list.reduce((n, e) => n + e.weight, 0);
  let r = rng.next() * total;
  for (const e of list) {
    r -= e.weight;
    if (r < 0) return e;
  }
  return list[list.length - 1]!;
}

/** Obstacles: tool hits, drops, stumps; nightly regrowth of weeds, stones and twigs. */
export function createClearingSystem(): System {
  let ctx: SimContext;

  function regrow(mapId: string): void {
    const cfg = ctx.content.balance.regrowth;
    const types = new Set(cfg.objects.map((o) => o.object));
    let debris = objectsOf(ctx, mapId).filter((o) => types.has(o.type)).length;
    const map = ctx.maps.get(mapId);
    const wanted = ctx.rng.int(cfg.spawnsPerNight.min, cfg.spawnsPerNight.max);
    let count = 0;
    for (let s = 0; s < wanted && debris < cfg.maxDebris; s++) {
      const type = pickWeighted(ctx.rng, cfg.objects).object;
      for (let a = 0; a < cfg.attemptsPerSpawn; a++) {
        const tile = { x: ctx.rng.int(0, map.width - 1), y: ctx.rng.int(0, map.height - 1) };
        if (!canRegrowAt(ctx, mapId, tile)) continue;
        if (addObject(ctx, mapId, type, tile)) {
          count++;
          debris++;
          break;
        }
      }
    }
    if (count > 0) ctx.events.emit('objectsRegrown', { mapId, count });
  }

  return {
    id: 'clearing',
    init(c) {
      ctx = c;
      ctx.events.on('toolUsed', ({ tool, item, tile, mapId, power, outcome }) => {
        if (outcome.handled) return;
        const object = objectAt(ctx, mapId, tile);
        const obstacle = object && ctx.content.obstacles.get(object.type);
        if (!object || !obstacle) return;
        outcome.handled = true;
        const base = { mapId, objectId: object.id, type: object.type, tool, tile };
        // a tool kind (any axe), or one tool exactly (a copper sickle for thorns)
        if (!obstacle.tools.includes(tool) && !obstacle.tools.includes(item)) {
          ctx.events.emit('obstacleResisted', base);
          return;
        }
        const hits = Math.min(obstacle.hits, (object.hits ?? 0) + power);
        if (hits < obstacle.hits) {
          object.hits = hits;
          touchObject(ctx, mapId, object);
          ctx.events.emit('obstacleHit', { ...base, hits, maxHits: obstacle.hits });
          return;
        }
        const drops = rollDrops(ctx.rng, obstacle.drops);
        if (obstacle.leaves) replaceObject(ctx, mapId, object.id, obstacle.leaves);
        else removeObject(ctx, mapId, object.id);
        ctx.events.emit('obstacleHit', { ...base, hits, maxHits: obstacle.hits });
        ctx.events.emit('obstacleCleared', { ...base, leaves: obstacle.leaves ?? null, drops });
        giveItems(ctx, drops);
      });
      ctx.events.on('dayStarted', () => {
        for (const mapId of ctx.maps.ids()) regrow(mapId);
      });
    },
  };
}
