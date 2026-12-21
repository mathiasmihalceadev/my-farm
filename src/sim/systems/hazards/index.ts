import type { SimContext, System } from '../../core/system';
import { playerTile } from '../player/targeting';
import { objectAt } from '../world';

declare module '../../core/types' {
  interface EventMap {
    /** The player walked into something that stings (nettles): it cost `energyCost` energy. */
    playerStung: { mapId: string; tile: TilePos; object: string; energyCost: number };
  }
}

/** Plants that hurt: stepping onto a stinging object (nettles) costs energy, once per step onto it. */
export function createHazardsSystem(): System {
  let last = '';
  return {
    id: 'hazards',
    init(ctx: SimContext) {
      ctx.events.on('playerTeleported', () => (last = ''));
    },
    step(ctx: SimContext) {
      const p = ctx.state.player;
      const map = ctx.maps.get(p.mapId);
      const tile = playerTile(p, map.tileSize);
      const key = `${p.mapId}:${tile.x},${tile.y}`;
      if (key === last) return;
      last = key;
      const object = objectAt(ctx, p.mapId, tile);
      const sting = object && ctx.content.objects.get(object.type)?.sting;
      if (!object || !sting) return;
      ctx.events.emit('playerExerted', { energyCost: sting });
      ctx.events.emit('playerStung', { mapId: p.mapId, tile, object: object.type, energyCost: sting });
    },
  };
}
