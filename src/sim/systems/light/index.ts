import type { SimContext, System } from '../../core/system';
import type { WorldObject } from '../world';
import { nightFactor } from './daylight';

/** How bright a spot is (0 dark .. 1 full day) and whether blessed light (a troiță, a blessed lantern) falls on it. */
export interface LightSample {
  level: number;
  blessed: boolean;
}

export interface LightOptions {
  /** Count the lantern the farmer carries (default true). */
  carried?: boolean;
  /** Count daylight (default true). */
  daylight?: boolean;
}

interface Source {
  id: number;
  x: number;
  y: number;
  /** px */
  radius: number;
  level: number;
  blessed: boolean;
}

/** Static lights of one map in cells of CELL px, built from its objects the first time they are asked for. */
interface Grid {
  objects: WorldObject[];
  cells: Map<number, Source[]>;
  byId: Map<number, Source>;
}

const TILE = 16;
const CELL = 8 * TILE;
const cellKey = (cx: number, cy: number) => cx * 65536 + cy;

/** Per game (its state object: the systems' context and a test's simulation share it). */
const grids = new WeakMap<object, Map<string, Grid>>();

function gridsOf(ctx: SimContext): Map<string, Grid> {
  let g = grids.get(ctx.state);
  if (!g) grids.set(ctx.state, (g = new Map()));
  return g;
}

function sourceOf(ctx: SimContext, o: WorldObject): Source | null {
  const def = ctx.content.objects.get(o.type);
  if (!def?.light) return null;
  const r = (def.lightRadius ?? ctx.content.folklore.light.defaultRadius) * TILE;
  // the light hangs a little above the object's foot
  return { id: o.id, x: o.x, y: o.y - Math.min(16, def.size[1] / 2), radius: r, level: 1, blessed: !!def.lightBlessed };
}

/** The cells a source's light reaches: it is listed in each, so a lookup reads one cell. */
function cellsOf(s: Source): number[] {
  const r = Math.ceil(s.radius / CELL);
  const cx = Math.floor(s.x / CELL);
  const cy = Math.floor(s.y / CELL);
  const out: number[] = [];
  for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) out.push(cellKey(x, y));
  return out;
}

function insert(grid: Grid, s: Source): void {
  for (const k of cellsOf(s)) {
    let list = grid.cells.get(k);
    if (!list) grid.cells.set(k, (list = []));
    list.push(s);
  }
  grid.byId.set(s.id, s);
}

function remove(grid: Grid, id: number): void {
  const s = grid.byId.get(id);
  if (!s) return;
  grid.byId.delete(id);
  for (const k of cellsOf(s)) {
    const next = (grid.cells.get(k) ?? []).filter((q) => q.id !== id);
    if (next.length) grid.cells.set(k, next);
    else grid.cells.delete(k);
  }
}

function gridOf(ctx: SimContext, mapId: string): Grid | null {
  const objects = ctx.state.world?.maps[mapId]?.objects;
  if (!objects) return null;
  const all = gridsOf(ctx);
  let g = all.get(mapId);
  // a loaded game or a rebuilt map brings a new list of objects
  if (g && g.objects === objects) return g;
  g = { objects, cells: new Map(), byId: new Map() };
  for (const o of objects) {
    const s = sourceOf(ctx, o);
    if (s) insert(g, s);
  }
  all.set(mapId, g);
  return g;
}

/** Daylight 0..1 on a map: underground it is always dark. */
export function daylightOf(ctx: SimContext, mapId: string): number {
  if (ctx.content.world.maps.find((m) => m.id === mapId)?.dark) return 0;
  return 1 - nightFactor(ctx.state.time.minute, ctx.content.balance.dayNight);
}

/** The light the farmer carries (the brightest lantern in the inventory; a blessed one wins a tie). */
export function carriedLight(ctx: SimContext): { radius: number; level: number; blessed: boolean } | null {
  let best: { radius: number; level: number; blessed: boolean } | null = null;
  for (const s of ctx.state.inventory?.slots ?? []) {
    const l = s && ctx.content.items.get(s.item)?.light;
    if (!l) continue;
    if (!best || (l.blessed && !best.blessed) || (l.blessed === best.blessed && l.level > best.level)) best = l;
  }
  return best;
}

const falloff = (d: number, r: number) => (d >= r ? 0 : 1 - (d / r) ** 2);

/**
 * How lit a spot (px) is: daylight, the lights standing on the map (lanterns, lit fires and lamps, the
 * troițe) and the lantern the farmer carries; each light is brightest at its heart and fades to its edge.
 */
export function lightAt(ctx: SimContext, mapId: string, x: number, y: number, opts: LightOptions = {}): LightSample {
  let level = opts.daylight === false ? 0 : daylightOf(ctx, mapId);
  let blessed = false;
  const min = ctx.content.folklore.light.blessedMin;
  const add = (lx: number, ly: number, radius: number, peak: number, bless: boolean) => {
    const v = falloff(Math.hypot(x - lx, y - ly), radius) * peak;
    if (v > level) level = v;
    if (bless && v >= min) blessed = true;
  };
  const grid = gridOf(ctx, mapId);
  for (const s of grid?.cells.get(cellKey(Math.floor(x / CELL), Math.floor(y / CELL))) ?? []) add(s.x, s.y, s.radius, s.level, s.blessed);
  const p = ctx.state.player;
  if (opts.carried !== false && p.mapId === mapId) {
    const l = carriedLight(ctx);
    if (l) add(p.x, p.y - 10, l.radius * TILE, l.level, l.blessed);
  }
  return { level, blessed };
}

/** Light as a fact of the world: keeps the map's lights in a grid as objects come, go and change (a fire lit). */
export function createLightSystem(): System {
  return {
    id: 'light',
    init(ctx) {
      const update = ({ mapId, object }: { mapId: string; object: WorldObject }, gone = false) => {
        const g = gridsOf(ctx).get(mapId);
        if (!g || g.objects !== ctx.state.world.maps[mapId]?.objects) return;
        remove(g, object.id);
        const s = !gone && sourceOf(ctx, object);
        if (s) insert(g, s);
      };
      ctx.events.on('objectAdded', (e) => update(e));
      ctx.events.on('objectChanged', (e) => update(e));
      ctx.events.on('objectRemoved', (e) => update(e, true));
      ctx.events.on('stateLoaded', () => gridsOf(ctx).clear());
      ctx.events.on('mapRegenerated', () => gridsOf(ctx).clear());
    },
  };
}

export { nightFactor } from './daylight';
