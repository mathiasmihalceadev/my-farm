import type { SimContext, System } from '../../core/system';
import { playerTile } from '../player/targeting';

/** Revealed cells of fogged maps: one bit per cell, row-major, saved as base64. */
export interface ExplorationState {
  maps: Record<string, string>;
}

declare module '../../core/types' {
  interface GameState {
    exploration: ExplorationState;
  }
  interface EventMap {
    /** New cells of a fogged map were revealed around the player. */
    mapExplored: { mapId: string; cells: number };
  }
}

/** Grid of a fogged map's cells. */
export interface FogGrid {
  cell: number;
  cols: number;
  rows: number;
  /** One byte per cell: 1 = explored. */
  explored: Uint8Array;
  /** The saved text these cells were read from (re-read when the state holds another, e.g. after loading). */
  text: string | undefined;
}

function encode(bits: Uint8Array): string {
  const bytes = new Uint8Array(Math.ceil(bits.length / 8));
  for (let i = 0; i < bits.length; i++) if (bits[i]) bytes[i >> 3]! |= 1 << (i & 7);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function decode(text: string | undefined, length: number): Uint8Array {
  const bits = new Uint8Array(length);
  if (!text) return bits;
  let s: string;
  try {
    s = atob(text);
  } catch {
    return bits;
  }
  for (let i = 0; i < length; i++) if ((s.charCodeAt(i >> 3) >> (i & 7)) & 1) bits[i] = 1;
  return bits;
}

/** Generated regions are fogged until explored; drawn maps (the farm) are always known. */
export function isFogged(ctx: SimContext, mapId: string): boolean {
  return ctx.content.regions.has(mapId);
}

const grids = new WeakMap<SimContext, Map<string, FogGrid>>();

/** The fog grid of a map, or null for a map without fog. Shared with the save through state.exploration. */
export function fogGrid(ctx: SimContext, mapId: string): FogGrid | null {
  if (!isFogged(ctx, mapId) || !ctx.maps.has(mapId)) return null;
  let byMap = grids.get(ctx);
  if (!byMap) grids.set(ctx, (byMap = new Map()));
  let g = byMap.get(mapId);
  if (g && g.text !== ctx.state.exploration.maps[mapId]) g = undefined;
  if (!g) {
    const map = ctx.maps.get(mapId);
    const cell = ctx.content.balance.exploration.cell;
    const cols = Math.ceil(map.width / cell);
    const rows = Math.ceil(map.height / cell);
    const text = ctx.state.exploration.maps[mapId];
    g = { cell, cols, rows, explored: decode(text, cols * rows), text };
    byMap.set(mapId, g);
  }
  return g;
}

/** True if the tile has been seen (always true on maps without fog). */
export function isExplored(ctx: SimContext, mapId: string, x: number, y: number): boolean {
  const g = fogGrid(ctx, mapId);
  if (!g) return true;
  const cx = Math.floor(x / g.cell);
  const cy = Math.floor(y / g.cell);
  return cx >= 0 && cy >= 0 && cx < g.cols && cy < g.rows && g.explored[cy * g.cols + cx] === 1;
}

/** Exploration: the map of a generated region starts fogged and clears in a circle around the player as they walk. */
/** Reveals the fog within `radius` tiles of a tile (the view from a watchtower). Returns the cells revealed. */
export function revealArea(ctx: SimContext, mapId: string, x: number, y: number, radius: number): number {
  const g = fogGrid(ctx, mapId);
  if (!g) return 0;
  let revealed = 0;
  const c0x = Math.max(0, Math.floor((x - radius) / g.cell));
  const c1x = Math.min(g.cols - 1, Math.floor((x + radius) / g.cell));
  const c0y = Math.max(0, Math.floor((y - radius) / g.cell));
  const c1y = Math.min(g.rows - 1, Math.floor((y + radius) / g.cell));
  for (let cy = c0y; cy <= c1y; cy++)
    for (let cx = c0x; cx <= c1x; cx++) {
      const i = cy * g.cols + cx;
      if (g.explored[i]) continue;
      const dx = (cx + 0.5) * g.cell - x;
      const dy = (cy + 0.5) * g.cell - y;
      if (dx * dx + dy * dy > (radius + g.cell / 2) ** 2) continue;
      g.explored[i] = 1;
      revealed++;
    }
  if (revealed === 0) return 0;
  g.text = encode(g.explored);
  ctx.state.exploration.maps[mapId] = g.text;
  ctx.events.emit('mapExplored', { mapId, cells: revealed });
  return revealed;
}

export function createExplorationSystem(): System {
  let lastKey = '';
  return {
    id: 'exploration',
    init(ctx) {
      ctx.state.exploration ??= { maps: {} };
      ctx.events.on('playerTeleported', () => (lastKey = ''));
    },
    step(ctx) {
      const p = ctx.state.player;
      const g = fogGrid(ctx, p.mapId);
      if (!g) return;
      const map = ctx.maps.get(p.mapId);
      const t = playerTile(p, map.tileSize);
      const key = `${p.mapId}:${Math.floor(t.x / g.cell)},${Math.floor(t.y / g.cell)}`;
      if (key === lastKey) return;
      lastKey = key;
      const r = ctx.content.balance.exploration.radius;
      const c0x = Math.max(0, Math.floor((t.x - r) / g.cell));
      const c1x = Math.min(g.cols - 1, Math.floor((t.x + r) / g.cell));
      const c0y = Math.max(0, Math.floor((t.y - r) / g.cell));
      const c1y = Math.min(g.rows - 1, Math.floor((t.y + r) / g.cell));
      let revealed = 0;
      for (let cy = c0y; cy <= c1y; cy++)
        for (let cx = c0x; cx <= c1x; cx++) {
          const i = cy * g.cols + cx;
          if (g.explored[i]) continue;
          const dx = (cx + 0.5) * g.cell - t.x;
          const dy = (cy + 0.5) * g.cell - t.y;
          if (dx * dx + dy * dy > (r + g.cell / 2) ** 2) continue;
          g.explored[i] = 1;
          revealed++;
        }
      if (revealed === 0) return;
      g.text = encode(g.explored);
      ctx.state.exploration.maps[p.mapId] = g.text;
      ctx.events.emit('mapExplored', { mapId: p.mapId, cells: revealed });
    },
  };
}
