import type { Facing, TilePos, Vec2 } from '../../core/types';
import { FACING_VECTORS } from './movement';

/** Tile the player stands on (the tile containing the feet). */
export function playerTile(pos: Vec2, tileSize: number): TilePos {
  return { x: Math.floor(pos.x / tileSize), y: Math.floor((pos.y - 0.001) / tileSize) };
}

export function frontTile(pos: Vec2, facing: Facing, tileSize: number): TilePos {
  const t = playerTile(pos, tileSize);
  const v = FACING_VECTORS[facing];
  return { x: t.x + v.x, y: t.y + v.y };
}

export function isAdjacent(a: TilePos, b: TilePos): boolean {
  const dx = Math.abs(a.x - b.x);
  const dy = Math.abs(a.y - b.y);
  return Math.max(dx, dy) === 1;
}

/**
 * Targeting rule: the tile under the mouse if it is one of the 8 tiles around
 * the player; otherwise the tile in front of the player.
 */
export function targetTile(pos: Vec2, facing: Facing, tileSize: number, mouseTile: TilePos | null): TilePos {
  if (mouseTile && isAdjacent(playerTile(pos, tileSize), mouseTile)) return { x: mouseTile.x, y: mouseTile.y };
  return frontTile(pos, facing, tileSize);
}
