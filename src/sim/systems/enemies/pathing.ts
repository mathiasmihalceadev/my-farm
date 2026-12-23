/**
 * Finding a way round: a ground creature that cannot walk straight at the farmer (a tree, a rock, a fence
 * between them) takes the shortest way round on the collision grid instead of pressing into the obstacle.
 *
 * Pure and stateless: the way is worked out again whenever it is needed (only while the straight line is
 * blocked), so nothing extra is saved and a loaded game behaves exactly like one that never stopped.
 */
import type { Vec2 } from '../../core/types';
import type { GameMap } from '../map/map';

/** How far (in tiles, each way) the search looks; a farmer further round than this is chased straight. */
export const PATH_RADIUS = 14;

/**
 * True when no blocked tile lies on the straight segment between two points: every tile the segment touches
 * is checked (a grid walk along the real line, Amanatides-Woo), so a creature walking it never clips a corner.
 */
export function clearLine(map: GameMap, a: Vec2, b: Vec2): boolean {
  const ts = map.tileSize;
  const ax = a.x / ts;
  const ay = (a.y - 1) / ts;
  const bx = b.x / ts;
  const by = (b.y - 1) / ts;
  let x = Math.floor(ax);
  let y = Math.floor(ay);
  const tx = Math.floor(bx);
  const ty = Math.floor(by);
  const dx = bx - ax;
  const dy = by - ay;
  const sx = dx > 0 ? 1 : -1;
  const sy = dy > 0 ? 1 : -1;
  const tDx = dx === 0 ? Infinity : Math.abs(1 / dx);
  const tDy = dy === 0 ? Infinity : Math.abs(1 / dy);
  let tMx = dx === 0 ? Infinity : (sx > 0 ? x + 1 - ax : ax - x) * tDx;
  let tMy = dy === 0 ? Infinity : (sy > 0 ? y + 1 - ay : ay - y) * tDy;
  for (let guard = 0; guard < 512; guard++) {
    if (x < 0 || y < 0 || x >= map.width || y >= map.height || map.blocked[y * map.width + x]) return false;
    if (x === tx && y === ty) return true;
    if (Math.abs(tMx - tMy) < 1e-9) {
      // through a corner exactly: both neighbours count
      if (map.blocked[y * map.width + x + sx] || map.blocked[(y + sy) * map.width + x]) return false;
      x += sx;
      y += sy;
      tMx += tDx;
      tMy += tDy;
    } else if (tMx < tMy) {
      x += sx;
      tMx += tDx;
    } else {
      y += sy;
      tMy += tDy;
    }
  }
  return false;
}

/**
 * The point to walk towards on the shortest way round from `from` to `to` (feet positions, px), or null when
 * there is none within `PATH_RADIUS` tiles (or the goal is walled in). Four-way steps only, so the way never
 * cuts a blocked corner; the point given is the furthest tile along the way still in a straight clear line.
 */
export function wayPoint(map: GameMap, from: Vec2, to: Vec2): Vec2 | null {
  const ts = map.tileSize;
  const W = map.width;
  const sx = Math.floor(from.x / ts);
  const sy = Math.floor((from.y - 1) / ts);
  const gx = Math.floor(to.x / ts);
  const gy = Math.floor((to.y - 1) / ts);
  if (Math.abs(gx - sx) > PATH_RADIUS || Math.abs(gy - sy) > PATH_RADIUS) return null;
  const x0 = Math.max(0, Math.min(sx, gx) - PATH_RADIUS);
  const y0 = Math.max(0, Math.min(sy, gy) - PATH_RADIUS);
  const x1 = Math.min(W - 1, Math.max(sx, gx) + PATH_RADIUS);
  const y1 = Math.min(map.height - 1, Math.max(sy, gy) + PATH_RADIUS);
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const prev = new Int32Array(bw * bh).fill(-1);
  const at = (x: number, y: number) => (y - y0) * bw + (x - x0);
  const start = at(sx, sy);
  const goal = at(gx, gy);
  const queue = new Int32Array(bw * bh);
  let head = 0;
  let tail = 0;
  queue[tail++] = start;
  prev[start] = start;
  const steps = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ] as const;
  while (head < tail) {
    const cur = queue[head++]!;
    if (cur === goal) break;
    const cx = (cur % bw) + x0;
    const cy = Math.floor(cur / bw) + y0;
    for (const [ox, oy] of steps) {
      const nx = cx + ox;
      const ny = cy + oy;
      if (nx < x0 || ny < y0 || nx > x1 || ny > y1) continue;
      const n = at(nx, ny);
      if (prev[n] !== -1) continue;
      // the goal tile itself may be "blocked" (the farmer standing by a fence post): it is still the goal
      if (map.blocked[ny * W + nx] && n !== goal) continue;
      prev[n] = cur;
      queue[tail++] = n;
    }
  }
  if (prev[goal] === -1) return null;
  // walk back to the start, then pick the furthest tile still in a clear straight line
  const way: number[] = [];
  for (let c = goal; c !== start; c = prev[c]!) way.push(c);
  way.reverse();
  const centre = (c: number): Vec2 => ({ x: ((c % bw) + x0) * ts + ts / 2, y: (Math.floor(c / bw) + y0) * ts + ts / 2 + 1 });
  let pick = way[0];
  for (let i = 0; i < Math.min(way.length, 8); i++) {
    if (clearLine(map, from, centre(way[i]!))) pick = way[i];
    else break;
  }
  return pick === undefined ? null : centre(pick);
}
