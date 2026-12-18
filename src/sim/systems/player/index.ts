import type { SimContext, System } from '../../core/system';
import { OK, reject, type Facing, type Vec2 } from '../../core/types';
import { findZone, zonesAt, type Zone } from '../map/map';
import { facingFromDir, moveWithCollision, normalizeDir, speedMultiplier } from './movement';
import { isAdjacent, playerTile } from './targeting';

export interface PlayerState {
  mapId: string;
  /** Feet position in px (bottom-centre of the sprite). */
  x: number;
  y: number;
  facing: Facing;
  moving: boolean;
  /** Current movement intent from input, -1..1 per axis. */
  input: Vec2;
}

declare module '../../core/types' {
  interface GameState {
    player: PlayerState;
  }
  interface CommandMap {
    move: { dir: Vec2 };
    interact: { tile: TilePos };
  }
  interface EventMap {
    doorInteracted: { mapId: string; zone: string };
    playerTeleported: { mapId: string; x: number; y: number };
  }
}

function spawnPoint(ctx: SimContext, mapId: string): Vec2 {
  const map = ctx.maps.get(mapId);
  const spawn = findZone(map, 'spawn');
  if (spawn) return { x: spawn.x, y: spawn.y };
  return { x: (map.width * map.tileSize) / 2, y: (map.height * map.tileSize) / 2 };
}

/** True if the player stands on or next to a zone of the given type. */
export function isPlayerNearZone(ctx: SimContext, type: string): boolean {
  const p = ctx.state.player;
  const map = ctx.maps.get(p.mapId);
  const here = playerTile(p, map.tileSize);
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) if (zonesAt(map, { x: here.x + dx, y: here.y + dy }).some((z) => z.type === type)) return true;
  return false;
}

/** Movement, facing, collision and interaction with the world. */
export function createPlayerSystem(): System {
  let ctx: SimContext;

  function teleportHome(): void {
    const mapId = ctx.content.world.homeMap;
    const p = ctx.state.player;
    const at = spawnPoint(ctx, mapId);
    Object.assign(p, { mapId, x: at.x, y: at.y, facing: 'down' as Facing, moving: false });
    ctx.events.emit('playerTeleported', { mapId, x: p.x, y: p.y });
  }

  return {
    id: 'player',
    init(c) {
      ctx = c;
      const mapId = ctx.content.world.startMap;
      const at = spawnPoint(ctx, mapId);
      ctx.state.player = { mapId, x: at.x, y: at.y, facing: 'down', moving: false, input: { x: 0, y: 0 } };

      ctx.commands.register('move', ({ dir }) => {
        if (!Number.isFinite(dir.x) || !Number.isFinite(dir.y)) return reject('invalidDirection');
        ctx.state.player.input = { x: Math.max(-1, Math.min(1, dir.x)), y: Math.max(-1, Math.min(1, dir.y)) };
        return OK;
      });

      ctx.commands.register('interact', ({ tile }) => {
        const p = ctx.state.player;
        const map = ctx.maps.get(p.mapId);
        const here = playerTile(p, map.tileSize);
        const reach = isAdjacent(here, tile) || (here.x === tile.x && here.y === tile.y);
        if (!reach) return reject('outOfReach');
        const zone: Zone | undefined = zonesAt(map, tile).find((z) => z.type === 'door');
        if (zone) {
          ctx.events.emit('doorInteracted', { mapId: map.id, zone: zone.name });
          return OK;
        }
        return reject('nothingToInteract');
      });

      ctx.events.on('dayStarted', teleportHome);
    },
    step(c, dt) {
      const p = c.state.player;
      const dir = normalizeDir(p.input);
      p.moving = dir.x !== 0 || dir.y !== 0;
      if (!p.moving) return;
      p.facing = facingFromDir(dir, p.facing);
      const map = c.maps.get(p.mapId);
      const cfg = c.content.balance.player;
      const speed = cfg.speed * speedMultiplier(map, p, cfg.collider, cfg.pathSpeedMultiplier);
      const next = moveWithCollision(map, p, dir.x * speed * dt, dir.y * speed * dt, cfg.collider);
      p.x = next.x;
      p.y = next.y;
    },
  };
}

export * from './movement';
export * from './targeting';
