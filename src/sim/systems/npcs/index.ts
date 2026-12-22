import type { NpcActivity, NpcDef, NpcStop, SpotKind } from '../../../content';
import type { SimContext, System } from '../../core/system';
import { OK, reject, type Command, type Facing, type TilePos, type Vec2 } from '../../core/types';
import { rand3 } from '../../core/noise';
import { isBlocked, isPath, isWater, occupantAt, zonesAt, type GameMap } from '../map/map';
import { facingFromDir, moveWithCollision, normalizeDir } from '../player/movement';
import { playerTile } from '../player/targeting';
import { calendarOf } from '../time/calendar';
import { addObject, objectAt, objectById } from '../world';
import { RegionShape } from '../worldgen';

export type Mood = 'neutral' | 'happy' | 'worried';

/** A line of dialogue: an i18n key and its parameters. */
export interface Line {
  key: string;
  params?: Record<string, string | number>;
}

export interface DialogueOption {
  /** i18n key of the button. */
  label: string;
  /** Command run when chosen (accept a quest, hand items over, open a shop). */
  action: Command | null;
  /** Afterwards: new lines and mood, or close the conversation ('closeFirst': close, then run the action). */
  then: { lines: Line[]; mood: Mood } | 'close' | 'closeFirst';
}

export interface Dialogue {
  npc: string;
  lines: Line[];
  mood: Mood;
  options: DialogueOption[];
}

/** A person (or an animal) out in the world right now. Not saved: rebuilt from the schedule. */
export interface NpcActor {
  id: string;
  mapId: string;
  /** Feet position in px. */
  x: number;
  y: number;
  facing: Facing;
  moving: boolean;
  /** Where they are strolling to, and seconds of rest before the next stroll. */
  target: Vec2 | null;
  wait: number;
  /** Walking behind the player (escorted). */
  follow: boolean;
  /** Seconds stuck while following (then they catch up by stepping next to the player). */
  stuck: number;
  /** The routine entry they are on (-1: none, they stroll round their place) and its stop (tile). */
  stop: number;
  anchor: TilePos | null;
  /** On the way to the stop (they walk while the player can see them, else they are simply there). */
  travel: boolean;
  /** Seconds stuck on the way (past a few they are placed at the stop). */
  lost: number;
  /** What they do at the stop, the point they face while doing it (a tree, the water, the fire) and a timer. */
  activity: NpcActivity;
  face: Vec2 | null;
  work: number;
}

export interface NpcsState {
  /** Each person's place (tile), found once from the world seed. */
  homes: Record<string, { mapId: string; x: number; y: number }>;
  /** Who is out now. */
  actors: Record<string, NpcActor>;
  /** People who appear because a quest needs them: npc -> quest. */
  summoned: Record<string, string>;
  /** Friendship points per person. */
  friendship: Record<string, number>;
  /** Day of the last talk per person (the first talk of a day adds friendship). */
  talkedDay: Record<string, number>;
  /** The conversation open now (time is paused), or null. */
  talking: Dialogue | null;
  /** Routine stops of a kind found once (`<npc>#<entry>`), like their places. */
  stops: Record<string, { mapId: string; x: number; y: number }>;
  /** Story lines told per person. */
  tales: Record<string, number>;
}

declare module '../../core/types' {
  interface GameState {
    npcs: NpcsState;
  }
  interface CommandMap {
    /** Pick an answer in the open conversation. */
    chooseOption: { index: number };
    endTalk: NoPayload;
    /** Developer menu and tests: everyone appears now, whatever the day. */
    debugSummonNpcs: NoPayload;
  }
  interface EventMap {
    /** A conversation is being put together: systems with something to say add lines and options. */
    npcDialogue: { npc: string; dialogue: Dialogue };
    talkStarted: { npc: string };
    dialogueChanged: { npc: string };
    talkEnded: { npc: string };
    npcArrived: { npc: string; mapId: string };
    npcLeft: { npc: string; mapId: string };
    friendshipChanged: { npc: string; value: number; delta: number };
    /** A quest summoned or dismissed someone (who is out is worked out again). */
    npcSummoned: { npc: string };
    /** Someone at work where the player can see (a chop at a tree, a splash where they fish): `x`/`y` in px. */
    npcWorked: { npc: string; activity: NpcActivity; mapId: string; x: number; y: number };
    /** Someone set off for the next stop of their day. */
    npcRoutine: { npc: string; entry: number; activity: NpcActivity };
  }
}

export const TALK_PAUSE = 'dialog.npc';
const COLLIDER = { w: 8, h: 6 };
const TILE = 16;
/** How close (tiles) the player must be to talk to someone or use their shop. */
const NEAR = 3;
/** About a screen (tiles from the player, each way): people walk to their next stop only while seen. */
const VIEW = { w: 20, h: 12 };
/** Seconds of being stuck on the way after which they are simply placed at their stop. */
const LOST_AFTER = 8;

/** The person standing on (or covering) a tile, or whose prop (stall) is there. */
export function npcAt(ctx: SimContext, mapId: string, tile: TilePos): NpcActor | undefined {
  for (const a of Object.values(ctx.state.npcs.actors)) {
    if (a.mapId !== mapId) continue;
    const t = playerTile(a, TILE);
    if (t.x === tile.x && t.y === tile.y) return a;
  }
  const object = objectAt(ctx, mapId, tile);
  if (!object) return undefined;
  for (const n of ctx.content.npcs.values()) if (n.prop?.object === object.type) return ctx.state.npcs.actors[n.id];
  return undefined;
}

/** True if the person is out and the player is close to them (or to their stall). */
export function isNpcNear(ctx: SimContext, npc: string, reach = NEAR): boolean {
  const a = ctx.state.npcs?.actors[npc];
  const p = ctx.state.player;
  if (!a || a.mapId !== p.mapId) return false;
  return Math.hypot(a.x - p.x, a.y - p.y) <= reach * TILE;
}

/** Friendship hearts (0..max/perHeart). */
export function heartsOf(ctx: SimContext, npc: string): number {
  return Math.floor((ctx.state.npcs.friendship[npc] ?? 0) / ctx.content.npcRules.perHeart);
}

export function addFriendship(ctx: SimContext, npc: string, delta: number): void {
  if (!delta) return;
  const f = ctx.state.npcs.friendship;
  const value = Math.max(0, Math.min(ctx.content.npcRules.friendshipMax, (f[npc] ?? 0) + delta));
  if (value === (f[npc] ?? 0)) return;
  f[npc] = value;
  ctx.events.emit('friendshipChanged', { npc, value, delta });
}

/** A quest needs this person out (the lost child, the goat): they appear at once. */
export function summonNpc(ctx: SimContext, npc: string, quest: string): void {
  ctx.state.npcs.summoned[npc] = quest;
  ctx.events.emit('npcSummoned', { npc });
}

/** The quest no longer needs them: they go (home) at once, unless their hours keep them out. */
export function dismissNpc(ctx: SimContext, npc: string): void {
  delete ctx.state.npcs.summoned[npc];
  ctx.events.emit('npcSummoned', { npc });
}

/** The routine entry a person is on now (weekday and time of day), or -1. */
export function routineNow(ctx: SimContext, n: NpcDef): number {
  if (!n.routine.length) return -1;
  const { weekday } = calendarOf(ctx.state.time.day, ctx.content.balance.time);
  const minute = ctx.state.time.minute;
  return n.routine.findIndex((r) => (!r.days || r.days.includes(weekday)) && minute >= r.from && minute < r.to);
}

/** True if the person keeps hours now (weekday and time of day). */
export function scheduledNow(ctx: SimContext, n: NpcDef): boolean {
  const { weekday } = calendarOf(ctx.state.time.day, ctx.content.balance.time);
  const minute = ctx.state.time.minute;
  return n.schedule.some((s) => (!s.days || s.days.includes(weekday)) && minute >= s.from && minute < s.to);
}

/** A tile someone can stand on: free, dry (no swamp), not on a way in or out of the map (a lake's clear zone is fine). */
function standable(map: GameMap, x: number, y: number): boolean {
  if (x < 1 || y < 1 || x >= map.width - 1 || y >= map.height - 1) return false;
  const i = y * map.width + x;
  if (map.blocked[i] || map.occupant[i] || map.swamp[i] || isWater(map, x, y)) return false;
  return !zonesAt(map, { x, y }).some((z) => z.type === 'exit' || z.type === 'entry');
}

function spotFits(shape: RegionShape, kind: SpotKind, x: number, y: number): boolean {
  // nothing of the forest's (stops, nests, spots, places) inside the village or at its fence
  if (shape.nearVillage(x, y) || shape.nearOldForest(x, y)) return false;
  switch (kind) {
    case 'trail':
      return shape.nearTrail(x, y, 2) && !shape.isTrail(x, y);
    case 'lakeShore': {
      if (shape.isWater(x, y)) return false;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (shape.isLake(x + dx, y + dy)) return true;
      return false;
    }
    case 'eastBank': {
      // dry ground east of the stream, south of the swamp's strip
      const band = shape.swampBand(x);
      const inside = y < shape.height - 12 && x < shape.width - 8;
      return inside && shape.eastOfStream(x, y) && shape.base(x, y) === 'grass' && !shape.isMud(x, y) && (!band || y > band.bottom + 2);
    }
    case 'beyondSwamp':
      return y > 12 && x < shape.width - 8 && shape.beyondSwamp(x, y) && shape.base(x, y) === 'grass' && !shape.isMud(x, y);
    default:
      return shape.zone(x, y) === kind;
  }
}

/**
 * Tiles reachable on foot from a region's way in (its `entry` zone), worked out now. Used to choose places
 * for people and special places, so nobody stands where the player cannot walk.
 */
export function reachableTiles(map: GameMap): Uint8Array {
  const r = new Uint8Array(map.width * map.height);
  const queue: number[] = [];
  for (const z of map.zones) {
    if (z.type !== 'entry') continue;
    for (let y = Math.floor(z.y / TILE); y < Math.ceil((z.y + Math.max(1, z.height)) / TILE); y++)
      for (let x = Math.floor(z.x / TILE); x < Math.ceil((z.x + Math.max(1, z.width)) / TILE); x++) {
        const i = y * map.width + x;
        if (x >= 0 && y >= 0 && x < map.width && y < map.height && !r[i]) {
          r[i] = 1;
          queue.push(i);
        }
      }
  }
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q]!;
    const x = i % map.width;
    const y = (i - x) / map.width;
    for (const [nx, ny] of [
      [x + 1, y],
      [x - 1, y],
      [x, y + 1],
      [x, y - 1],
    ] as const) {
      if (nx < 0 || ny < 0 || nx >= map.width || ny >= map.height) continue;
      const j = ny * map.width + nx;
      if (r[j] || isBlocked(map, nx, ny)) continue;
      r[j] = 1;
      queue.push(j);
    }
  }
  return r;
}

/** People: where they stand, when they are out, how they stroll or follow, and talking to them. */
export function createNpcsSystem(): System {
  let ctx: SimContext;
  let started = false;
  /** While places are chosen: reachable and hidden tiles per map (cleared after). */
  const reachCache = new Map<string, Uint8Array>();
  const hiddenCache = new Map<string, Uint8Array>();
  /** Routine stops of a kind that could not be found (not searched again until the map is made anew). */
  const failed = new Set<string>();

  /** Tiles drawn over by an object standing further south (a tree's crown): someone there would be hidden. */
  function covered(map: GameMap): Uint8Array {
    const out = new Uint8Array(map.width * map.height);
    for (const o of ctx.state.world.maps[map.id]?.objects ?? []) {
      const def = ctx.content.objects.get(o.type);
      if (!def) continue;
      const base = Math.floor((o.y - 1) / TILE);
      const x0 = Math.max(0, Math.floor((o.x - def.size[0] / 2) / TILE));
      const x1 = Math.min(map.width - 1, Math.floor((o.x + def.size[0] / 2 - 1) / TILE));
      const y0 = Math.max(0, Math.floor((o.y - def.size[1]) / TILE));
      for (let ty = y0; ty < base; ty++) for (let tx = x0; tx <= x1; tx++) out[ty * map.width + tx] = 1;
    }
    return out;
  }

  function hashOf(id: string): number {
    let h = 0;
    for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) | 0;
    return h;
  }

  /**
   * A free tile of a kind on the person's map, reachable, `distance` tiles from the way in, with `footprint` tiles
   * free; `spacing`: away from the others' places. Picked from the world seed (`salt` tells searches apart).
   */
  function search(n: NpcDef, where: SpotKind, distance: readonly [number, number], footprint: readonly [number, number], salt: number, spacing: boolean): { mapId: string; x: number; y: number } | null {
    if (!ctx.maps.has(n.map)) return null;
    const region = ctx.content.regions.get(n.map);
    const biome = region && ctx.content.biomes.get(region.biome);
    if (!region || !biome) return null;
    const map = ctx.maps.get(n.map);
    const shape = new RegionShape(region, biome, ctx.state.seed);
    const r = reachCache.get(map.id) ?? reachableTiles(map);
    reachCache.set(map.id, r);
    const hidden = hiddenCache.get(map.id) ?? covered(map);
    hiddenCache.set(map.id, hidden);
    const others = spacing ? Object.values(ctx.state.npcs.homes).filter((h) => h.mapId === n.map) : [];
    const [fw, fh] = footprint;
    const entry = { x: shape.entryAt, y: map.height - 1 };
    const candidates: number[] = [];
    const [near, far] = distance;
    for (let y = 4; y < map.height - 4; y++)
      for (let x = 4; x < map.width - 4; x++) {
        // cheap tests first; the kind of ground (noise) last
        if (!r[y * map.width + x] || hidden[y * map.width + x] || hidden[(y - 1) * map.width + x]) continue;
        const d = Math.hypot(x - entry.x, y - entry.y);
        if (d < near || d > far) continue;
        if (others.some((o) => Math.hypot(o.x - x, o.y - y) < 10)) continue;
        let ok = true;
        for (let dy = 0; dy < fh && ok; dy++) for (let dx = 0; dx < fw && ok; dx++) ok = standable(map, x + dx, y + dy);
        if (ok && spotFits(shape, where, x, y)) candidates.push(y * map.width + x);
      }
    if (!candidates.length) return null;
    const pick = candidates[Math.min(candidates.length - 1, Math.floor(rand3(ctx.state.seed, hashOf(n.id), salt) * candidates.length))]!;
    return { mapId: n.map, x: pick % map.width, y: Math.floor(pick / map.width) };
  }

  /**
   * A free tile beside a special place on the person's map (1–2 tiles from its solid part), picked per person so
   * a crowd spreads round it; `front`: in front of it (south) if possible, as at a door.
   */
  function besidePlace(n: NpcDef, place: string, front: boolean): { mapId: string; x: number; y: number } | null {
    const at = ctx.state.places?.at[place];
    const o = at && at.mapId === n.map && ctx.maps.has(at.mapId) ? objectById(ctx, at.mapId, at.objectId) : undefined;
    const def = o && ctx.content.objects.get(o.type);
    if (!at || !o || !def) return null;
    const map = ctx.maps.get(at.mapId);
    const c = def.collision;
    const x0 = Math.floor((o.x + c.x) / TILE);
    const x1 = Math.floor((o.x + c.x + Math.max(1, c.w) - 1) / TILE);
    const y0 = Math.floor((o.y + c.y) / TILE);
    const y1 = Math.floor((o.y + c.y + Math.max(1, c.h) - 1) / TILE);
    const good: number[] = [];
    const rest: number[] = [];
    // a tile someone else already stands at here stays theirs
    const taken = new Set(
      Object.values(ctx.state.npcs.actors)
        .filter((o) => o.id !== n.id && o.mapId === map.id && o.anchor)
        .map((o) => o.anchor!.y * map.width + o.anchor!.x),
    );
    for (let y = y0 - 3; y <= y1 + 3; y++)
      for (let x = x0 - 3; x <= x1 + 3; x++) {
        const ring = Math.max(x0 - x, x - x1, y0 - y, y - y1);
        if (ring < 1 || !standable(map, x, y) || taken.has(y * map.width + x)) continue;
        if (ring <= 2 && (!front || y > y1)) good.push(y * map.width + x);
        else rest.push(y * map.width + x);
      }
    const list = good.length ? good : rest;
    if (!list.length) return null;
    const pick = list[Math.min(list.length - 1, Math.floor(rand3(ctx.state.seed, hashOf(n.id), 29) * list.length))]!;
    return { mapId: map.id, x: pick % map.width, y: Math.floor(pick / map.width) };
  }

  /** Finds (once) the person's place: beside their place (the hermit's hut), else a free tile of their kind, reachable, away from the way in and from the others. */
  function homeOf(n: NpcDef): { mapId: string; x: number; y: number } | null {
    const known = ctx.state.npcs.homes[n.id];
    if (known) return known;
    if (!ctx.maps.has(n.map)) return null;
    const home = (n.spot.place ? besidePlace(n, n.spot.place, true) : null) ?? search(n, n.spot.where, n.spot.distance, n.spot.footprint, 17, true);
    if (!home) return null;
    ctx.state.npcs.homes[n.id] = home;
    if (n.prop) {
      const def = ctx.content.objects.get(n.prop.object)!;
      const wt = Math.max(1, Math.ceil(def.collision.w / TILE));
      const ht = Math.max(1, Math.ceil(def.collision.h / TILE));
      addObject(ctx, n.map, n.prop.object, { x: home.x + n.prop.dx - Math.floor(wt / 2), y: home.y + n.prop.dy - (ht - 1) });
    }
    return home;
  }

  /** Where a routine entry takes the person (-1: their place). Spots of a kind are found once and kept. */
  function stopOf(n: NpcDef, index: number): { mapId: string; x: number; y: number } | null {
    const home = homeOf(n);
    const entry = index >= 0 ? n.routine[index] : undefined;
    if (!entry) return home;
    const stop: NpcStop = entry.stop;
    if (stop === 'home') return home;
    if ('place' in stop) return besidePlace(n, stop.place, false) ?? home;
    const key = `${n.id}#${index}`;
    const known = ctx.state.npcs.stops[key];
    if (known) return known;
    if (failed.has(key)) return home;
    const found = search(n, stop.where, stop.distance, [1, 1], 31 + index, false);
    if (found) ctx.state.npcs.stops[key] = found;
    else failed.add(key);
    return found ?? home;
  }

  /** The player could see them (or the point): same map, within about a screen. */
  function inView(mapId: string, x: number, y: number): boolean {
    const p = ctx.state.player;
    return p.mapId === mapId && Math.abs(p.x - x) < VIEW.w * TILE && Math.abs(p.y - y) < VIEW.h * TILE;
  }

  /** A grown tree stands on the tile. */
  function isTree(mapId: string, map: GameMap, x: number, y: number): boolean {
    const id = occupantAt(map, x, y);
    const o = id ? objectById(ctx, mapId, id) : undefined;
    return !!o && o.type.startsWith('object.tree-') && !o.type.includes('-stage-');
  }

  /** What they face at the stop while working: the nearest tree (chopping), water (fishing) or the place (resting by the fire). */
  function facePoint(a: NpcActor, n: NpcDef): Vec2 | null {
    if (!a.anchor || !ctx.maps.has(a.mapId)) return null;
    const map = ctx.maps.get(a.mapId);
    const entry = a.stop >= 0 ? n.routine[a.stop] : undefined;
    if (a.activity === 'rest' && entry && typeof entry.stop === 'object' && 'place' in entry.stop) {
      const at = ctx.state.places?.at[entry.stop.place];
      const o = at && at.mapId === a.mapId ? objectById(ctx, at.mapId, at.objectId) : undefined;
      return o ? { x: o.x, y: o.y - 6 } : null;
    }
    const reach = a.activity === 'chop' ? 2 : a.activity === 'fish' ? 3 : 0;
    let best: Vec2 | null = null;
    let bestD = Infinity;
    for (let dy = -reach; dy <= reach; dy++)
      for (let dx = -reach; dx <= reach; dx++) {
        const x = a.anchor.x + dx;
        const y = a.anchor.y + dy;
        if ((dx === 0 && dy === 0) || x < 0 || y < 0 || x >= map.width || y >= map.height) continue;
        const d = dx * dx + dy * dy;
        if (d >= bestD) continue;
        if (a.activity === 'fish' ? isWater(map, x, y) : isTree(a.mapId, map, x, y)) {
          best = { x: x * TILE + 8, y: y * TILE + 8 };
          bestD = d;
        }
      }
    return best;
  }

  /** At the stop: placed there (`snap`) or arrived on foot; they turn to their work. */
  function arrive(a: NpcActor, n: NpcDef, snap: boolean): void {
    if (snap && a.anchor) {
      a.x = a.anchor.x * TILE + 8;
      a.y = a.anchor.y * TILE + 12;
    }
    Object.assign(a, { travel: false, target: null, moving: false, lost: 0, stuck: 0, wait: 1 + ctx.rng.next() * 2, work: 0.5 + ctx.rng.next() });
    a.face = facePoint(a, n);
    if (a.face) a.facing = facingFromDir({ x: a.face.x - a.x, y: a.face.y - a.y }, a.facing);
  }

  /** The next part of their day: they set off for its stop (or are simply there when nobody sees). */
  function setStop(a: NpcActor, n: NpcDef, index: number, snap: boolean): void {
    const entry = index >= 0 ? n.routine[index] : undefined;
    const tile = stopOf(n, index);
    a.stop = index;
    a.activity = entry?.activity ?? 'stroll';
    a.anchor = tile && tile.mapId === a.mapId ? { x: tile.x, y: tile.y } : null;
    a.target = null;
    a.face = null;
    if (!a.anchor) {
      a.travel = false;
      return;
    }
    const px = a.anchor.x * TILE + 8;
    const py = a.anchor.y * TILE + 12;
    if (snap || !inView(a.mapId, a.x, a.y)) arrive(a, n, true);
    else if (Math.hypot(px - a.x, py - a.y) < 4) arrive(a, n, false);
    else Object.assign(a, { travel: true, lost: 0, stuck: 0 });
    if (index >= 0) ctx.events.emit('npcRoutine', { npc: a.id, entry: index, activity: a.activity });
  }

  function spawn(n: NpcDef): void {
    const home = homeOf(n);
    if (!home) return;
    const a: NpcActor = {
      id: n.id,
      mapId: home.mapId,
      x: home.x * TILE + 8,
      y: home.y * TILE + 12,
      facing: 'down',
      moving: false,
      target: null,
      wait: 1,
      follow: false,
      stuck: 0,
      stop: -1,
      anchor: { x: home.x, y: home.y },
      travel: false,
      lost: 0,
      activity: 'stroll',
      face: null,
      work: 1,
    };
    ctx.state.npcs.actors[n.id] = a;
    // they come out where their day has them now
    const index = ctx.state.npcs.summoned[n.id] ? -1 : routineNow(ctx, n);
    if (index >= 0) setStop(a, n, index, true);
    ctx.events.emit('npcArrived', { npc: n.id, mapId: a.mapId });
  }

  function leave(id: string): void {
    const a = ctx.state.npcs.actors[id];
    if (!a) return;
    if (ctx.state.npcs.talking?.npc === id) end();
    delete ctx.state.npcs.actors[id];
    ctx.events.emit('npcLeft', { npc: id, mapId: a.mapId });
  }

  /** Who should be out now: their hours, or a quest that needs them. */
  function refresh(): void {
    const s = ctx.state.npcs;
    // everyone's place (and the stops of their day) is found once, in list order, so it does not depend on the day the game starts
    for (const n of ctx.content.npcs.values()) homeOf(n);
    for (const n of ctx.content.npcs.values()) n.routine.forEach((r, i) => typeof r.stop === 'object' && 'where' in r.stop && stopOf(n, i));
    reachCache.clear();
    hiddenCache.clear();
    for (const n of ctx.content.npcs.values()) {
      const out = !!s.summoned[n.id] || scheduledNow(ctx, n);
      if (out && !s.actors[n.id]) spawn(n);
      else if (!out && s.actors[n.id]) leave(n.id);
      // the next part of their day (not while led by the player or waiting to be found)
      const a = s.actors[n.id];
      if (!a || a.follow || s.summoned[n.id]) continue;
      const index = routineNow(ctx, n);
      if (index !== a.stop) setStop(a, n, index, false);
    }
  }

  /** A story line (one more on the first talk of a day), or once all are told a hint about the first page still missing. */
  function tell(npc: string, first: boolean, d: Dialogue): void {
    const def = ctx.content.npcs.get(npc)!;
    const told = ctx.state.npcs.tales[npc] ?? 0;
    if (first && told < def.tales) {
      ctx.state.npcs.tales[npc] = told + 1;
      d.lines.push({ key: `npc.${npc}.tale.${told + 1}` });
      return;
    }
    if (!def.hints || told < def.tales) return;
    const found = ctx.state.story?.pages ?? [];
    const missing = ctx.content.story.chapters.flatMap((c) => c.pages).find((p) => !found.includes(p));
    d.lines.push({ key: `npc.${npc}.hint.${missing ?? 'none'}` });
  }

  function build(npc: string, first = false): Dialogue {
    const d: Dialogue = { npc, lines: [], mood: 'neutral', options: [] };
    tell(npc, first, d);
    ctx.events.emit('npcDialogue', { npc, dialogue: d });
    const def = ctx.content.npcs.get(npc)!;
    if (!d.lines.length) d.lines.push({ key: `npc.${npc}.greet.${((ctx.state.time.day - 1) % def.greetings) + 1}` });
    for (const shop of ctx.content.shops.values())
      if (shop.npc === npc && ctx.state.time.minute >= shop.openMinute && ctx.state.time.minute < shop.closeMinute)
        d.options.push({ label: 'dialog.shop', action: { type: 'openShop', shop: shop.id }, then: 'closeFirst' });
    d.options.push({ label: 'dialog.bye', action: null, then: 'close' });
    return d;
  }

  function end(): boolean {
    const t = ctx.state.npcs.talking;
    if (!t) return false;
    ctx.state.npcs.talking = null;
    ctx.commands.dispatch({ type: 'resume', reason: TALK_PAUSE });
    ctx.events.emit('talkEnded', { npc: t.npc });
    return true;
  }

  function stepActor(a: NpcActor, n: NpcDef, dt: number): void {
    const map = ctx.maps.get(a.mapId);
    const p = ctx.state.player;
    let goal: Vec2 | null = null;
    let speed = n.speed;
    if (ctx.state.npcs.talking?.npc === a.id) {
      a.moving = false;
      a.facing = facingFromDir({ x: p.x - a.x, y: p.y - a.y }, a.facing);
      return;
    }
    if (a.follow) {
      if (p.mapId !== a.mapId) {
        a.moving = false;
        return;
      }
      const d = Math.hypot(p.x - a.x, p.y - a.y);
      // keep a step behind; hurry to catch up when far
      if (d > 22) goal = { x: p.x, y: p.y };
      speed = Math.max(n.speed, ctx.content.balance.player.speed * (d > 48 ? 1.35 : 1));
      if (d > 40 && a.stuck > 1.5) {
        const back = { x: p.x - Math.sign(p.x - a.x) * 12, y: p.y - Math.sign(p.y - a.y) * 4 };
        const t = playerTile(back, TILE);
        if (standable(map, t.x, t.y)) Object.assign(a, { x: back.x, y: back.y, stuck: 0 });
      }
    } else if (a.travel && a.anchor) {
      // on the way to the next stop: walking while seen, simply there once out of sight (or hopelessly stuck)
      if (!inView(a.mapId, a.x, a.y) || a.lost > LOST_AFTER) {
        arrive(a, n, true);
        return;
      }
      if (a.stuck > 1.2 && !a.target) {
        // stuck against something: a step aside, then on again
        const t = playerTile(a, TILE);
        const dx = ctx.rng.int(-3, 3);
        const dy = ctx.rng.int(-3, 3);
        if (standable(map, t.x + dx, t.y + dy)) a.target = { x: (t.x + dx) * TILE + 8, y: (t.y + dy) * TILE + 12 };
        a.lost += a.stuck;
        a.stuck = 0;
      }
      goal = a.target ?? { x: a.anchor.x * TILE + 8, y: a.anchor.y * TILE + 12 };
    } else {
      if (!a.target) {
        a.wait -= dt;
        a.moving = false;
        if (work(a, dt)) return;
        const anchor = a.anchor ?? ctx.state.npcs.homes[a.id];
        const entry = a.stop >= 0 ? n.routine[a.stop] : undefined;
        const w = entry?.wander ?? (a.activity === 'walk' ? 2 * n.spot.wander : n.spot.wander);
        if (a.wait > 0 || w === 0 || !anchor) return;
        a.wait = 2 + ctx.rng.next() * 5;
        // walking about keeps to paths where there are any
        let tx = anchor.x + ctx.rng.int(-w, w);
        let ty = anchor.y + ctx.rng.int(-w, w);
        for (let k = 0; a.activity === 'walk' && k < 4 && !isPath(map, tx, ty); k++) {
          tx = anchor.x + ctx.rng.int(-w, w);
          ty = anchor.y + ctx.rng.int(-w, w);
        }
        if (!standable(map, tx, ty)) return;
        a.target = { x: tx * TILE + 8, y: ty * TILE + 12 };
      }
      goal = a.target;
      if (a.activity === 'herd') speed *= 0.7;
    }
    if (!goal) {
      a.moving = false;
      a.stuck = 0;
      return;
    }
    const dir = normalizeDir({ x: goal.x - a.x, y: goal.y - a.y });
    const dist = Math.hypot(goal.x - a.x, goal.y - a.y);
    const step = Math.min(dist, speed * dt);
    const next = moveWithCollision(map, a, dir.x * step, dir.y * step, COLLIDER, true);
    const moved = Math.hypot(next.x - a.x, next.y - a.y);
    a.facing = facingFromDir(dir, a.facing);
    a.x = next.x;
    a.y = next.y;
    a.moving = moved > 0.01;
    a.stuck = moved < step * 0.3 ? a.stuck + dt : 0;
    if (a.travel && !a.follow) {
      if (dist < 1 && a.target) a.target = null;
      else if (dist < 1) arrive(a, n, false);
      else if (a.target && a.stuck > 1) Object.assign(a, { target: null, stuck: 0 });
      return;
    }
    if (!a.follow && (dist < 1 || a.stuck > 1)) {
      a.target = null;
      a.stuck = 0;
    }
  }

  /**
   * Work at the stop while standing (chopping, fishing, resting by the fire): they face their work and now and
   * then something shows (`npcWorked`). True if they stay put rather than stroll.
   */
  function work(a: NpcActor, dt: number): boolean {
    if (a.activity !== 'chop' && a.activity !== 'fish' && a.activity !== 'rest') return false;
    if (a.anchor && Math.hypot(a.anchor.x * TILE + 8 - a.x, a.anchor.y * TILE + 12 - a.y) > 2) {
      // talked to or pushed off their spot: back to it
      a.target = { x: a.anchor.x * TILE + 8, y: a.anchor.y * TILE + 12 };
      return false;
    }
    if (a.face) a.facing = facingFromDir({ x: a.face.x - a.x, y: a.face.y - a.y }, a.facing);
    if (a.activity === 'rest') return true;
    a.work -= dt;
    if (a.work > 0) return true;
    a.work = a.activity === 'chop' ? 2 + ctx.rng.next() * 0.8 : 5 + ctx.rng.next() * 5;
    const at = a.face ?? { x: a.x, y: a.y };
    if (inView(a.mapId, a.x, a.y)) ctx.events.emit('npcWorked', { npc: a.id, activity: a.activity, mapId: a.mapId, x: at.x, y: at.y });
    return true;
  }

  return {
    id: 'npcs',
    init(c) {
      ctx = c;
      ctx.state.npcs = { homes: {}, actors: {}, summoned: {}, friendship: {}, talkedDay: {}, talking: null, stops: {}, tales: {} };
      // their homes (and the stops of their day) on a map made anew are found again
      ctx.events.on('mapRegenerated', ({ mapId }) => {
        for (const [id, h] of Object.entries(ctx.state.npcs.homes)) if (h.mapId === mapId) delete ctx.state.npcs.homes[id];
        for (const [id, h] of Object.entries(ctx.state.npcs.stops)) if (h.mapId === mapId) delete ctx.state.npcs.stops[id];
        failed.clear();
      });

      ctx.events.on('tileInteracted', ({ mapId, tile, outcome }) => {
        if (outcome.handled || ctx.state.npcs.talking) return;
        const a = npcAt(ctx, mapId, tile);
        if (!a) return;
        outcome.handled = true;
        const s = ctx.state.npcs;
        const def = ctx.content.npcs.get(a.id)!;
        const first = s.talkedDay[a.id] !== ctx.state.time.day;
        if (def.schedule.length && first) {
          s.talkedDay[a.id] = ctx.state.time.day;
          addFriendship(ctx, a.id, ctx.content.npcRules.talkFriendship);
        }
        a.target = null;
        s.talking = build(a.id, first);
        ctx.commands.dispatch({ type: 'pause', reason: TALK_PAUSE });
        ctx.events.emit('talkStarted', { npc: a.id });
      });

      ctx.commands.register('endTalk', () => (end() ? OK : reject('notTalking')));
      ctx.commands.register('chooseOption', ({ index }) => {
        const d = ctx.state.npcs.talking;
        if (!d) return reject('notTalking');
        const opt = d.options[index];
        if (!opt) return reject('noOption');
        if (opt.then === 'closeFirst') {
          end();
          return opt.action ? ctx.commands.dispatch(opt.action) : OK;
        }
        if (opt.action) {
          const r = ctx.commands.dispatch(opt.action);
          if (!r.ok) return r;
        }
        if (opt.then === 'close') {
          end();
          return OK;
        }
        // the conversation goes on with new lines (a thank-you)
        if (ctx.state.npcs.talking) {
          ctx.state.npcs.talking = { npc: d.npc, lines: opt.then.lines, mood: opt.then.mood, options: [{ label: 'dialog.bye', action: null, then: 'close' }] };
          ctx.events.emit('dialogueChanged', { npc: d.npc });
        }
        return OK;
      });
      ctx.commands.register('debugSummonNpcs', () => {
        for (const n of ctx.content.npcs.values()) if (n.schedule.length && !ctx.state.npcs.actors[n.id]) spawn(n);
        return OK;
      });

      ctx.events.on('timeTick', refresh);
      ctx.events.on('npcSummoned', refresh);
      ctx.events.on('dayStarted', () => {
        end();
        refresh();
      });
      ctx.events.on('stateLoaded', () => {
        started = true;
        ctx.state.npcs.actors = {};
        ctx.state.npcs.talking = null;
        refresh();
      });
      ctx.events.on('playerTeleported', () => {
        // an escorted companion left on another map stops following
        for (const a of Object.values(ctx.state.npcs.actors)) if (a.mapId !== ctx.state.player.mapId) a.follow = false;
      });
    },
    step(c, dt) {
      if (!started) {
        // first step: people whose hours have begun come out (later the clock ticks decide)
        started = true;
        refresh();
      }
      for (const a of Object.values(c.state.npcs.actors)) {
        const n = c.content.npcs.get(a.id);
        if (n && c.maps.has(a.mapId)) stepActor(a, n, dt);
      }
    },
  };
}

/** Exposed for tests: the spot rule (zone kinds, the lake shore, beside the trail). */
export { spotFits };
