import type { SurpriseDef } from '../../../content';
import type { SimContext, System } from '../../core/system';
import { changeMoney } from '../economy';
import { giveItems } from '../inventory';
import { spotFits } from '../npcs';
import { addObject, objectAt, objectById, removeObject } from '../world';
import { RegionShape } from '../worldgen';

export interface SurprisesState {
  /** Surprises out now: where, and the last day they stay. */
  active: { id: string; mapId: string; objectId: number; until: number }[];
  /** Yesterday's weather (a storm brings down trees, the sun after rain a rainbow). */
  lastWeather: string;
}

declare module '../../core/types' {
  interface GameState {
    surprises: SurprisesState;
  }
  interface EventMap {
    surpriseAppeared: { surprise: string; mapId: string; tile: TilePos };
    surpriseFound: { surprise: string; money: number; items: { item: string; count: number }[] };
  }
}

const TILE = 16;

/** Daily surprises: each morning something may appear in the Codru for a few days. */
export function createSurprisesSystem(): System {
  let ctx: SimContext;

  /** Tiles under a tree's crown (or any tall sprite): a surprise there would be hidden. Built once per morning. */
  let cover: { mapId: string; day: number; grid: Uint8Array } | null = null;
  function coveredGrid(mapId: string): Uint8Array {
    if (cover && cover.mapId === mapId && cover.day === ctx.state.time.day) return cover.grid;
    const map = ctx.maps.get(mapId);
    const grid = new Uint8Array(map.width * map.height);
    for (const o of ctx.state.world.maps[mapId]?.objects ?? []) {
      const def = ctx.content.objects.get(o.type);
      if (!def || def.size[1] <= TILE) continue;
      const base = Math.floor((o.y - 1) / TILE);
      const x0 = Math.max(0, Math.floor((o.x - def.size[0] / 2) / TILE));
      const x1 = Math.min(map.width - 1, Math.floor((o.x + def.size[0] / 2 - 1) / TILE));
      const y0 = Math.max(0, Math.floor((o.y - def.size[1]) / TILE));
      for (let ty = y0; ty < base; ty++) for (let tx = x0; tx <= x1; tx++) grid[ty * map.width + tx] = 1;
    }
    cover = { mapId, day: ctx.state.time.day, grid };
    return grid;
  }

  function place(s: SurpriseDef): boolean {
    if (!ctx.maps.has(s.map)) return false;
    const region = ctx.content.regions.get(s.map);
    const biome = region && ctx.content.biomes.get(region.biome);
    if (!region || !biome) return false;
    const map = ctx.maps.get(s.map);
    const shape = new RegionShape(region, biome, ctx.state.seed);
    const def = ctx.content.objects.get(s.object)!;
    const wt = Math.max(1, Math.ceil(def.collision.w / TILE));
    const ht = Math.max(1, Math.ceil(def.collision.h / TILE));
    const p = ctx.state.player;
    for (let attempt = 0; attempt < 400; attempt++) {
      const y = ctx.rng.int(8, map.height - 8);
      // across the trail: centred on it; elsewhere: a tile of the right kind of ground
      const x = s.where === 'trail' ? shape.trailX(y) - Math.floor(wt / 2) : ctx.rng.int(8, map.width - 8);
      if (s.where !== 'trail' && !spotFits(shape, s.where, x, y)) continue;
      // not right under the player's nose, and never on the way in
      if (p.mapId === s.map && Math.hypot(p.x / TILE - x, p.y / TILE - y) < 14) continue;
      if (map.height - y < 20) continue;
      let water = false;
      for (let dy = 0; dy < ht; dy++) for (let dx = 0; dx < wt; dx++) water ||= map.water[(y + dy) * map.width + x + dx] === 1;
      if (water) continue;
      // in plain sight (its whole sprite), and with a free tile in front to stand on
      const grid = coveredGrid(s.map);
      const top = y + ht - Math.ceil(def.size[1] / TILE);
      let hidden = false;
      for (let ty = Math.max(0, top); ty < y + ht && !hidden; ty++) for (let dx = 0; dx < wt; dx++) hidden ||= grid[ty * map.width + x + dx] === 1;
      const front = (y + ht) * map.width + x;
      if (hidden || map.blocked[front] || map.water[front]) continue;
      const o = addObject(ctx, s.map, s.object, { x, y });
      if (!o) continue;
      ctx.state.surprises.active.push({ id: s.id, mapId: s.map, objectId: o.id, until: ctx.state.time.day + s.days - 1 });
      ctx.events.emit('surpriseAppeared', { surprise: s.id, mapId: s.map, tile: { x, y } });
      return true;
    }
    return false;
  }

  function morning(): void {
    const st = ctx.state.surprises;
    const day = ctx.state.time.day;
    // yesterday's surprises that are over go away (unless the player already took them)
    st.active = st.active.filter((a) => {
      if (a.until >= day) return !!objectById(ctx, a.mapId, a.objectId);
      const o = objectById(ctx, a.mapId, a.objectId);
      const def = ctx.content.surprises.get(a.id);
      if (o && def && o.type === def.object) removeObject(ctx, a.mapId, o.id);
      return false;
    });
    const rained = st.lastWeather === 'rain';
    for (const s of ctx.content.surprises.values()) {
      if (st.active.some((a) => a.id === s.id)) continue;
      if (s.sunny && ctx.state.weather?.today !== 'sunny') continue;
      const chance = rained && s.afterRain !== undefined ? s.afterRain : s.chance;
      if (chance > 0 && ctx.rng.chance(chance)) place(s);
    }
  }

  return {
    id: 'surprises',
    init(c) {
      ctx = c;
      ctx.state.surprises = { active: [], lastWeather: 'sunny' };
      ctx.events.on('dayEnded', () => (ctx.state.surprises.lastWeather = ctx.state.weather?.today ?? 'sunny'));
      ctx.events.on('dayStarted', morning);
      ctx.events.on('mapRegenerated', ({ mapId }) => (ctx.state.surprises.active = ctx.state.surprises.active.filter((a) => a.mapId !== mapId)));

      // a surprise with a reward (the rainbow's pot of coins) is taken with a right click
      ctx.events.on('tileInteracted', ({ mapId, tile, outcome }) => {
        if (outcome.handled) return;
        const o = objectAt(ctx, mapId, tile);
        if (!o) return;
        const a = ctx.state.surprises.active.find((x) => x.mapId === mapId && x.objectId === o.id);
        const s = a && ctx.content.surprises.get(a.id);
        if (!a || !s?.reward) return;
        outcome.handled = true;
        removeObject(ctx, mapId, o.id);
        ctx.state.surprises.active = ctx.state.surprises.active.filter((x) => x !== a);
        if (s.reward.money > 0) changeMoney(ctx, s.reward.money, 'treasure');
        if (s.reward.items.length) giveItems(ctx, s.reward.items);
        ctx.events.emit('surpriseFound', { surprise: s.id, money: s.reward.money, items: s.reward.items });
      });
    },
  };
}
