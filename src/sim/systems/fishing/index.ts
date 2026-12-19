import type { Content, FishDef } from '../../../content';
import type { SimContext, System } from '../../core/system';
import { OK, reject, type Facing, type TilePos } from '../../core/types';
import { countOf, giveItems, selectedStack, takeItems } from '../inventory';
import { isWater, zonesAt, type GameMap } from '../map/map';
import { facingFromDir } from '../player/movement';
import { playerTile } from '../player/targeting';

export type FishingPhase = 'casting' | 'waiting' | 'bite' | 'reeling';

/** The reeling mini-game, in meter heights (0 = bottom, 1 = top). */
export interface ReelState {
  /** Bottom of the green bar, its speed and its height. */
  bar: number;
  barVel: number;
  barSize: number;
  /** Centre of the fish, its speed, where it swims to and seconds until it picks a new spot. */
  fish: number;
  fishVel: number;
  target: number;
  retarget: number;
  /** A sudden dash (darting fish): faster for this move. */
  dash: boolean;
  /** 0..1: caught at 1, lost at 0. */
  progress: number;
}

export interface FishingAction {
  phase: FishingPhase;
  rod: string;
  mapId: string;
  /** Where the bobber is. */
  tile: TilePos;
  /** Kind of water there (pond, lake, stream). */
  water: string;
  /** Seconds in the current phase. */
  elapsed: number;
  /** Seconds of waiting before the bite. */
  waitFor: number;
  baited: boolean;
  /** What bites (picked when it bites; hidden from the player until caught). */
  catch: string | null;
  junk: boolean;
  reel: ReelState | null;
}

export interface FishRecord {
  caught: number;
  /** Biggest catch in cm. */
  biggest: number;
}

export interface FishingState {
  /** The line in the water, or null. Not saved. */
  action: FishingAction | null;
  /** The reel button is held (mini-game). Not saved. */
  hold: boolean;
  /** Every kind of fish caught: how many and the biggest (for the encyclopedia). */
  records: Record<string, FishRecord>;
}

declare module '../../core/types' {
  interface GameState {
    fishing: FishingState;
  }
  interface CommandMap {
    /**
     * The rod button (left click / Space with a rod selected): cast towards `tile` (or ahead), reel the line
     * back in while waiting, strike when a fish bites.
     */
    fish: { tile?: TilePos };
    /** Hold to lift the bar in the mini-game. */
    reel: { hold: boolean };
    /** Pull the line out of the water (a hooked fish gets away). */
    stopFishing: NoPayload;
  }
  interface EventMap {
    lineCast: { mapId: string; rod: string; tile: TilePos; water: string };
    bobberLanded: { mapId: string; tile: TilePos; water: string };
    fishBit: { mapId: string; tile: TilePos };
    fishHooked: { mapId: string; tile: TilePos };
    fishCaught: { mapId: string; tile: TilePos; item: string; size: number; junk: boolean; record: boolean; first: boolean };
    fishEscaped: { mapId: string; tile: TilePos; reason: 'missed' | 'lost' | 'cancelled' };
    lineReeledIn: { mapId: string; tile: TilePos };
  }
}

const DIRS: Record<Facing, TilePos> = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };
const cheb = (a: TilePos, b: TilePos) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

/** True while the line is out (the player stands still). */
export function isFishing(ctx: SimContext): boolean {
  return !!ctx.state.fishing?.action;
}

/** Rod stats of a tool, if it is a fishing rod. */
export function rodOf(content: Content, item: string | undefined) {
  return item ? content.fishing.rods.find((r) => r.item === item) : undefined;
}

/** The kind of water at a tile (fishing.json `waters`, first match), or null where no fish live. */
export function waterKindAt(content: Content, map: GameMap, tile: TilePos): string | null {
  if (!isWater(map, tile.x, tile.y)) return null;
  const zones = zonesAt(map, tile)
    .filter((z) => z.type === 'water')
    .map((z) => z.name);
  for (const w of content.fishing.waters) {
    if (w.map && w.map !== map.id) continue;
    if (w.zone && !zones.includes(w.zone)) continue;
    return w.kind;
  }
  return null;
}

/**
 * Where the bobber lands: the clicked water tile if it is within reach, otherwise the farthest water tile
 * within reach in the clicked direction (or ahead). Null if there is no water there.
 */
export function castTarget(content: Content, map: GameMap, from: TilePos, facing: Facing, wanted?: TilePos): TilePos | null {
  const range = content.fishing.rules.castRange;
  if (wanted && cheb(from, wanted) >= 1 && cheb(from, wanted) <= range && isWater(map, wanted.x, wanted.y)) return { x: wanted.x, y: wanted.y };
  const dir = wanted && cheb(from, wanted) > 0 ? { x: Math.sign(wanted.x - from.x), y: Math.sign(wanted.y - from.y) } : DIRS[facing];
  let best: TilePos | null = null;
  for (let k = 1; k <= range; k++) {
    const t = { x: from.x + dir.x * k, y: from.y + dir.y * k };
    if (isWater(map, t.x, t.y)) best = t;
  }
  return best;
}

function inHours(minute: number, from?: number, to?: number): boolean {
  return (from === undefined || minute >= from) && (to === undefined || minute < to);
}

/** The fish that can bite here and now, with their weights (a fish with several matching spots adds them up). */
export function fishTable(
  content: Content,
  water: string,
  minute: number,
  weather: string,
  baited: boolean,
  records: Readonly<Record<string, FishRecord>>,
): { item: string; weight: number }[] {
  const out: { item: string; weight: number }[] = [];
  for (const f of content.fish.values()) {
    if (f.once && records[f.item]) continue;
    if (f.needsBait && !baited) continue;
    let weight = 0;
    for (const s of f.spots) if (s.waters.includes(water) && inHours(minute, s.from, s.to) && (!s.weather || s.weather === weather)) weight += s.weight;
    if (weight > 0) out.push({ item: f.item, weight });
  }
  return out;
}

/** Junk that can come up in this water. */
export function junkTable(content: Content, water: string): { item: string; weight: number }[] {
  return content.fishing.junk.filter((j) => !j.waters || j.waters.includes(water)).map((j) => ({ item: j.item, weight: j.weight }));
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Fishing: cast, wait for the bite, strike in time, keep the fish in the bar until it is caught. */
export function createFishingSystem(): System {
  let ctx: SimContext;
  const rules = () => ctx.content.fishing.rules;

  function pick<T extends { weight: number }>(list: readonly T[]): T | null {
    const total = list.reduce((s, e) => s + e.weight, 0);
    if (total <= 0) return null;
    let r = ctx.rng.next() * total;
    for (const e of list) {
      r -= e.weight;
      if (r < 0) return e;
    }
    return list[list.length - 1] ?? null;
  }

  function end(a: FishingAction): void {
    ctx.state.fishing.action = null;
    ctx.events.emit('lineReeledIn', { mapId: a.mapId, tile: a.tile });
  }

  function escape(a: FishingAction, reason: 'missed' | 'lost' | 'cancelled'): void {
    ctx.events.emit('fishEscaped', { mapId: a.mapId, tile: a.tile, reason });
    end(a);
  }

  function catchIt(a: FishingAction, item: string, size: number, junk: boolean): void {
    let record = false;
    let first = false;
    if (!junk) {
      const recs = ctx.state.fishing.records;
      const r = recs[item];
      first = !r;
      record = !r || size > r.biggest;
      recs[item] = { caught: (r?.caught ?? 0) + 1, biggest: Math.max(r?.biggest ?? 0, size) };
    }
    giveItems(ctx, [{ item, count: 1 }]);
    ctx.events.emit('fishCaught', { mapId: a.mapId, tile: a.tile, item, size, junk, record, first });
    end(a);
  }

  /** The fish picks a new spot: harder fish move more often and farther; each kind of motion has its own habit. */
  function retarget(r: ReelState, f: FishDef): void {
    const d = f.difficulty / 100;
    r.retarget = lerp(2.0, 0.6, d) * (0.6 + ctx.rng.next() * 0.8);
    const amp = lerp(0.15, 0.7, d);
    const u = ctx.rng.next() * 2 - 1;
    r.dash = false;
    let t: number;
    switch (f.motion) {
      case 'calm':
        t = r.fish + u * amp * 0.6;
        break;
      case 'mixed':
        t = r.fish + u * amp;
        break;
      case 'dart':
        // now and then a sudden dash to anywhere on the meter
        r.dash = ctx.rng.chance(0.3);
        t = r.dash ? ctx.rng.next() : r.fish + u * amp;
        break;
      case 'sinker':
        t = r.fish + (u - 0.3) * amp;
        break;
      case 'floater':
        t = r.fish + (u + 0.3) * amp;
        break;
    }
    r.target = clamp(t, 0.03, 0.97);
  }

  function stepReel(a: FishingAction, dt: number): void {
    const r = a.reel!;
    const f = ctx.content.fish.get(a.catch!)!;
    const cfg = rules().reel;
    // the bar: lifted while the button is held, falls otherwise, bounces off the bottom
    r.barVel = clamp(r.barVel + (ctx.state.fishing.hold ? cfg.lift : -cfg.gravity) * dt, -cfg.maxSpeed, cfg.maxSpeed);
    r.bar += r.barVel * dt;
    if (r.bar < 0) {
      r.bar = 0;
      r.barVel = r.barVel < -0.2 ? -r.barVel * cfg.bounce : 0;
    } else if (r.bar > 1 - r.barSize) {
      r.bar = 1 - r.barSize;
      r.barVel = 0;
    }
    // the fish swims towards a spot that it changes every so often; harder fish are faster and restless
    r.retarget -= dt;
    if (r.retarget <= 0 || Math.abs(r.target - r.fish) < 0.01) retarget(r, f);
    const speed = lerp(cfg.fishSpeed[0], cfg.fishSpeed[1], f.difficulty / 100) * (r.dash ? 1.3 : 1);
    const desired = clamp((r.target - r.fish) * 5, -speed, speed);
    r.fishVel += (desired - r.fishVel) * Math.min(1, dt * 7);
    r.fish = clamp(r.fish + r.fishVel * dt, 0, 1);
    const inside = r.fish >= r.bar && r.fish <= r.bar + r.barSize;
    r.progress = clamp(r.progress + (inside ? cfg.catchRate : -cfg.escapeRate) * dt, 0, 1);
    if (r.progress >= 1) catchIt(a, f.item, ctx.rng.int(f.size[0], f.size[1]), false);
    else if (r.progress <= 0) escape(a, 'lost');
  }

  function cast(wanted?: TilePos) {
    if (ctx.state.tools?.action) return reject('busy');
    const stack = selectedStack(ctx);
    const rod = rodOf(ctx.content, stack?.item);
    if (!rod) return reject('noRod');
    if (ctx.state.energy.current <= 0) return reject('noEnergy');
    const p = ctx.state.player;
    const map = ctx.maps.get(p.mapId);
    const here = playerTile(p, map.tileSize);
    const tile = castTarget(ctx.content, map, here, p.facing, wanted);
    if (!tile) return reject('noWater');
    const water = waterKindAt(ctx.content, map, tile);
    if (!water) return reject('noFish');
    p.facing = facingFromDir({ x: tile.x - here.x, y: tile.y - here.y }, p.facing);
    const baited = countOf(ctx.state.inventory.slots, rules().bait) > 0;
    ctx.state.fishing.action = { phase: 'casting', rod: rod.item, mapId: map.id, tile, water, elapsed: 0, waitFor: 0, baited, catch: null, junk: false, reel: null };
    ctx.events.emit('playerExerted', { energyCost: rules().castEnergy });
    ctx.events.emit('lineCast', { mapId: map.id, rod: rod.item, tile, water });
    return OK;
  }

  function strike(a: FishingAction) {
    if (a.junk) {
      catchIt(a, a.catch!, 0, true);
      return OK;
    }
    const f = ctx.content.fish.get(a.catch!)!;
    if (a.baited) takeItems(ctx, [{ item: rules().bait, count: 1 }]);
    const barSize = rodOf(ctx.content, a.rod)?.bar ?? 0.25;
    a.phase = 'reeling';
    a.elapsed = 0;
    a.reel = { bar: 0, barVel: 0, barSize, fish: 0.3, fishVel: 0, target: 0.3, retarget: 0, dash: false, progress: rules().reel.startProgress };
    retarget(a.reel, f);
    ctx.events.emit('fishHooked', { mapId: a.mapId, tile: a.tile });
    return OK;
  }

  return {
    id: 'fishing',
    init(c) {
      ctx = c;
      ctx.state.fishing = { action: null, hold: false, records: {} };

      ctx.commands.register('fish', ({ tile }) => {
        if (ctx.state.pause.length > 0) return reject('paused');
        if (tile && (!Number.isInteger(tile.x) || !Number.isInteger(tile.y))) return reject('invalidTile');
        const a = ctx.state.fishing.action;
        if (!a) return cast(tile);
        switch (a.phase) {
          case 'casting':
            return reject('busy');
          case 'waiting':
            end(a);
            return OK;
          case 'bite':
            return strike(a);
          case 'reeling':
            return reject('reeling');
        }
      });
      ctx.commands.register('reel', ({ hold }) => {
        ctx.state.fishing.hold = hold === true;
        return OK;
      });
      ctx.commands.register('stopFishing', () => {
        const a = ctx.state.fishing.action;
        if (!a) return reject('notFishing');
        if (a.phase === 'reeling' || a.phase === 'bite') escape(a, 'cancelled');
        else end(a);
        return OK;
      });

      const drop = () => {
        ctx.state.fishing.action = null;
        ctx.state.fishing.hold = false;
      };
      ctx.events.on('dayStarted', drop);
      ctx.events.on('playerTeleported', drop);
      ctx.events.on('stateLoaded', drop);
    },
    step(c, dt) {
      const a = c.state.fishing.action;
      if (!a) return;
      // switching to another item (or the map changing under the player) pulls the line out
      if (selectedStack(c)?.item !== a.rod || c.state.player.mapId !== a.mapId) {
        if (a.phase === 'reeling' || a.phase === 'bite') escape(a, 'cancelled');
        else end(a);
        return;
      }
      a.elapsed += dt;
      const r = rules();
      switch (a.phase) {
        case 'casting':
          if (a.elapsed >= r.castSeconds) {
            const rod = rodOf(c.content, a.rod);
            a.phase = 'waiting';
            a.elapsed = 0;
            a.waitFor = lerp(r.biteSeconds[0], r.biteSeconds[1], c.rng.next()) * (a.baited ? r.baitMultiplier : 1) * (rod?.biteMultiplier ?? 1);
            c.events.emit('bobberLanded', { mapId: a.mapId, tile: a.tile, water: a.water });
          }
          break;
        case 'waiting':
          if (a.elapsed >= a.waitFor) {
            const junk = junkTable(c.content, a.water);
            const fish = fishTable(c.content, a.water, c.state.time.minute, c.state.weather?.today ?? 'sunny', a.baited, c.state.fishing.records);
            const isJunk = junk.length > 0 && (fish.length === 0 || c.rng.chance(r.junkChance));
            const got = pick(isJunk ? junk : fish);
            if (!got) {
              // nothing lives here at this hour: wait a while longer
              a.elapsed = 0;
              break;
            }
            a.catch = got.item;
            a.junk = isJunk;
            a.phase = 'bite';
            a.elapsed = 0;
            c.events.emit('fishBit', { mapId: a.mapId, tile: a.tile });
          }
          break;
        case 'bite':
          if (a.elapsed >= r.biteWindowSeconds) escape(a, 'missed');
          break;
        case 'reeling':
          stepReel(a, dt);
          break;
      }
    },
  };
}
