import type { SimContext, System } from '../../core/system';
import { OK, reject, type Facing } from '../../core/types';
import { zonesAt } from '../map/map';
import { playerTile } from '../player/targeting';

declare module '../../core/types' {
  interface CommandMap {
    /** Developer menu: go to a map's entry zone (the first `entry` zone, else its middle). */
    debugTravel: { mapId: string };
  }
  interface EventMap {
    /** The player walked into an exit and arrived on another map. */
    mapChanged: { from: string; to: string; zone: string };
  }
}

/** Facing that walks away from the edge the arrival point is nearest to (into the map). */
function facingInto(width: number, height: number, tx: number, ty: number): Facing {
  const d = { up: ty, down: height - 1 - ty, left: tx, right: width - 1 - tx };
  const nearest = (Object.keys(d) as (keyof typeof d)[]).reduce((a, b) => (d[a] <= d[b] ? a : b));
  return ({ up: 'down', down: 'up', left: 'right', right: 'left' } as const)[nearest];
}

/**
 * Travel between maps: stepping on an `exit` zone that world.json links to another map's zone moves the
 * player there. A link to a map that is not loaded (a test without generated regions) does nothing.
 */
/** Moves the player to a spot on any map (fast travel, a cave and back). */
export function moveToMap(ctx: SimContext, mapId: string, x: number, y: number, facing: Facing = 'down'): boolean {
  if (!ctx.maps.has(mapId)) return false;
  const from = ctx.state.player.mapId;
  Object.assign(ctx.state.player, { mapId, x, y, facing, moving: false });
  ctx.events.emit('playerTeleported', { mapId, x, y });
  if (from !== mapId) ctx.events.emit('mapChanged', { from, to: mapId, zone: '' });
  return true;
}

export function createTravelSystem(): System {
  let ctx: SimContext;

  function arrive(mapId: string, zoneName: string | null, from: string): boolean {
    if (!ctx.maps.has(mapId)) return false;
    const map = ctx.maps.get(mapId);
    const zone = zoneName ? map.zones.find((z) => z.name === zoneName) : map.zones.find((z) => z.type === 'entry');
    const ts = map.tileSize;
    const tx = zone ? Math.floor((zone.x + Math.max(1, zone.width) / 2) / ts) : Math.floor(map.width / 2);
    const ty = zone ? Math.floor((zone.y + Math.max(1, zone.height) / 2) / ts) : Math.floor(map.height / 2);
    const p = ctx.state.player;
    Object.assign(p, { mapId, x: tx * ts + ts / 2, y: (ty + 1) * ts - 3, facing: facingInto(map.width, map.height, tx, ty), moving: false });
    ctx.events.emit('playerTeleported', { mapId, x: p.x, y: p.y });
    ctx.events.emit('mapChanged', { from, to: mapId, zone: zoneName ?? '' });
    return true;
  }

  return {
    id: 'travel',
    init(c) {
      ctx = c;
      ctx.commands.register('debugTravel', ({ mapId }) => (arrive(mapId, null, ctx.state.player.mapId) ? OK : reject('unknownMap')));
    },
    step() {
      const p = ctx.state.player;
      if (!p.moving) return;
      const map = ctx.maps.get(p.mapId);
      for (const z of zonesAt(map, playerTile(p, map.tileSize))) {
        if (z.type !== 'exit') continue;
        const link = ctx.content.world.links.find((l) => l.from.map === p.mapId && l.from.zone === z.name);
        if (link && arrive(link.to.map, link.to.zone, p.mapId)) return;
      }
    },
  };
}
