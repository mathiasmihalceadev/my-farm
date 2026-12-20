import type { Facing, Vec2 } from '../../core/types';
import { isBlocked, isPath, isSwamp, type GameMap } from '../map/map';

export interface Collider {
  w: number;
  h: number;
}

/** Feet box: centred on x, bottom edge at y. */
function box(x: number, y: number, c: Collider) {
  return { left: x - c.w / 2, right: x + c.w / 2, top: y - c.h, bottom: y };
}

/** Blocked tiles overlapping the box (touching edges do not overlap); with `swamp`, swamp tiles count too. */
function overlapsBlocked(map: GameMap, x: number, y: number, c: Collider, swamp = false): boolean {
  const b = box(x, y, c);
  const ts = map.tileSize;
  const eps = 1e-6;
  const x0 = Math.floor(b.left / ts);
  const x1 = Math.floor((b.right - eps) / ts);
  const y0 = Math.floor(b.top / ts);
  const y1 = Math.floor((b.bottom - eps) / ts);
  for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) if (isBlocked(map, tx, ty) || (swamp && isSwamp(map, tx, ty))) return true;
  return false;
}

/** Whether the feet box stands on any swamp tile. */
export function inSwamp(map: GameMap, pos: Vec2, c: Collider): boolean {
  const b = box(pos.x, pos.y, c);
  const ts = map.tileSize;
  for (let ty = Math.floor(b.top / ts); ty <= Math.floor((b.bottom - 1e-6) / ts); ty++)
    for (let tx = Math.floor(b.left / ts); tx <= Math.floor((b.right - 1e-6) / ts); tx++) if (isSwamp(map, tx, ty)) return true;
  return false;
}

/**
 * Moves the collider by (dx, dy), resolving each axis separately so the player
 * slides along walls. When an axis is blocked the player stops flush against it.
 * Large moves are split into sub-steps so nothing can tunnel through a wall.
 */
export function moveWithCollision(map: GameMap, pos: Vec2, dx: number, dy: number, c: Collider, blockSwamp = false): Vec2 {
  const maxStep = 4;
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / maxStep));
  let p = { x: pos.x, y: pos.y };
  for (let i = 0; i < steps; i++) p = moveStep(map, p, dx / steps, dy / steps, c, blockSwamp);
  return p;
}

function moveStep(map: GameMap, pos: Vec2, dx: number, dy: number, c: Collider, sw: boolean): Vec2 {
  const ts = map.tileSize;
  const eps = 1e-6;
  let { x, y } = pos;
  if (dx !== 0) {
    const nx = x + dx;
    if (!overlapsBlocked(map, nx, y, c, sw)) x = nx;
    else if (dx > 0) x = Math.max(x, Math.floor((nx + c.w / 2 - eps) / ts) * ts - c.w / 2);
    else x = Math.min(x, (Math.floor((nx - c.w / 2) / ts) + 1) * ts + c.w / 2);
  }
  if (dy !== 0) {
    const ny = y + dy;
    if (!overlapsBlocked(map, x, ny, c, sw)) y = ny;
    else if (dy > 0) y = Math.max(y, Math.floor((ny - eps) / ts) * ts);
    else y = Math.min(y, (Math.floor((ny - c.h) / ts) + 1) * ts + c.h);
  }
  // Safety: never end inside a wall.
  if (overlapsBlocked(map, x, y, c, sw)) return { ...pos };
  return { x, y };
}

/** Normalised direction from raw input (-1..1 per axis); diagonals are not faster. */
export function normalizeDir(dir: Vec2): Vec2 {
  const x = Math.max(-1, Math.min(1, dir.x));
  const y = Math.max(-1, Math.min(1, dir.y));
  const len = Math.hypot(x, y);
  return len > 1 ? { x: x / len, y: y / len } : { x, y };
}

/** Nearest of the 4 facings; on exact diagonals keeps the current facing if it matches. */
export function facingFromDir(dir: Vec2, current: Facing): Facing {
  const ax = Math.abs(dir.x);
  const ay = Math.abs(dir.y);
  if (ax < 1e-9 && ay < 1e-9) return current;
  const h: Facing = dir.x > 0 ? 'right' : 'left';
  const v: Facing = dir.y > 0 ? 'down' : 'up';
  if (Math.abs(ax - ay) < 1e-9) return current === h || current === v ? current : h;
  return ax > ay ? h : v;
}

export const FACING_VECTORS: Record<Facing, Vec2> = {
  down: { x: 0, y: 1 },
  up: { x: 0, y: -1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

/** Speed multiplier for the tile under the player's feet. */
export function speedMultiplier(map: GameMap, pos: Vec2, c: Collider, pathMultiplier: number): number {
  const tx = Math.floor(pos.x / map.tileSize);
  const ty = Math.floor((pos.y - c.h / 2) / map.tileSize);
  return isPath(map, tx, ty) ? pathMultiplier : 1;
}

/** True if the feet box at `pos` overlaps the tile (touching edges do not overlap). */
export function colliderOverlapsTile(pos: Vec2, c: Collider, tile: { x: number; y: number }, ts: number): boolean {
  const b = box(pos.x, pos.y, c);
  const eps = 1e-6;
  return b.right - eps > tile.x * ts && b.left + eps < (tile.x + 1) * ts && b.bottom - eps > tile.y * ts && b.top + eps < (tile.y + 1) * ts;
}
