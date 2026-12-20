import type { NpcDef, SpotKind } from '../../../content';
import type { SimContext, System } from '../../core/system';
import { OK, reject, type Command, type Facing, type TilePos, type Vec2 } from '../../core/types';
import { rand3 } from '../../core/noise';
import { isBlocked, isWater, zonesAt, type GameMap } from '../map/map';
import { facingFromDir, moveWithCollision, normalizeDir } from '../player/movement';
import { playerTile } from '../player/targeting';
import { calendarOf } from '../time/calendar';
import { addObject, objectAt } from '../world';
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
  }
}

export const TALK_PAUSE = 'dialog.npc';
const COLLIDER = { w: 8, h: 6 };
const TILE = 16;
/** How close (tiles) the player must be to talk to someone or use their shop. */
const NEAR = 3;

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

/** True if the person keeps hours now (weekday and time of day). */
export function scheduledNow(ctx: SimContext, n: NpcDef): boolean {
  const { weekday } = calendarOf(ctx.state.time.day, ctx.content.balance.time);
  const minute = ctx.state.time.minute;
  return n.schedule.some((s) => (!s.days || s.days.includes(weekday)) && minute >= s.from && minute < s.to);
}

/** A tile someone can stand on: free, dry, not on a way in or out of the map (a lake's clear zone is fine). */
function standable(map: GameMap, x: number, y: number): boolean {
  if (x < 1 || y < 1 || x >= map.width - 1 || y >= map.height - 1) return false;
  const i = y * map.width + x;
  if (map.blocked[i] || map.occupant[i] || isWater(map, x, y)) return false;
  return !zonesAt(map, { x, y }).some((z) => z.type === 'exit' || z.type === 'entry');
}

function spotFits(shape: RegionShape, kind: SpotKind, x: number, y: number): boolean {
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

  /** Finds (once) the person's place: a free tile of their kind, reachable, away from the way in and from the others. */
  function homeOf(n: NpcDef): { mapId: string; x: number; y: number } | null {
    const known = ctx.state.npcs.homes[n.id];
    if (known) return known;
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
    const others = Object.values(ctx.state.npcs.homes).filter((h) => h.mapId === n.map);
    const [fw, fh] = n.spot.footprint;
    const entry = { x: shape.entryAt, y: map.height - 1 };
    const candidates: number[] = [];
    const [near, far] = n.spot.distance;
    for (let y = 4; y < map.height - 4; y++)
      for (let x = 4; x < map.width - 4; x++) {
        // cheap tests first; the kind of ground (noise) last
        if (!r[y * map.width + x] || hidden[y * map.width + x] || hidden[(y - 1) * map.width + x]) continue;
        const d = Math.hypot(x - entry.x, y - entry.y);
        if (d < near || d > far) continue;
        if (others.some((o) => Math.hypot(o.x - x, o.y - y) < 10)) continue;
        let ok = true;
        for (let dy = 0; dy < fh && ok; dy++) for (let dx = 0; dx < fw && ok; dx++) ok = standable(map, x + dx, y + dy);
        if (ok && spotFits(shape, n.spot.where, x, y)) candidates.push(y * map.width + x);
      }
    if (!candidates.length) return null;
    let h = 0;
    for (const ch of n.id) h = (h * 31 + ch.charCodeAt(0)) | 0;
    const pick = candidates[Math.min(candidates.length - 1, Math.floor(rand3(ctx.state.seed, h, 17) * candidates.length))]!;
    const home = { mapId: n.map, x: pick % map.width, y: Math.floor(pick / map.width) };
    ctx.state.npcs.homes[n.id] = home;
    if (n.prop) {
      const def = ctx.content.objects.get(n.prop.object)!;
      const wt = Math.max(1, Math.ceil(def.collision.w / TILE));
      const ht = Math.max(1, Math.ceil(def.collision.h / TILE));
      addObject(ctx, n.map, n.prop.object, { x: home.x + n.prop.dx - Math.floor(wt / 2), y: home.y + n.prop.dy - (ht - 1) });
    }
    return home;
  }

  function spawn(n: NpcDef): void {
    const home = homeOf(n);
    if (!home) return;
    const a: NpcActor = { id: n.id, mapId: home.mapId, x: home.x * TILE + 8, y: home.y * TILE + 12, facing: 'down', moving: false, target: null, wait: 1, follow: false, stuck: 0 };
    ctx.state.npcs.actors[n.id] = a;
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
    // everyone's place is found once, in list order, so it does not depend on the day the game starts
    for (const n of ctx.content.npcs.values()) homeOf(n);
    reachCache.clear();
    hiddenCache.clear();
    for (const n of ctx.content.npcs.values()) {
      const out = !!s.summoned[n.id] || scheduledNow(ctx, n);
      if (out && !s.actors[n.id]) spawn(n);
      else if (!out && s.actors[n.id]) leave(n.id);
    }
  }

  function build(npc: string): Dialogue {
    const d: Dialogue = { npc, lines: [], mood: 'neutral', options: [] };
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
    } else {
      if (!a.target) {
        a.wait -= dt;
        a.moving = false;
        if (a.wait > 0 || n.spot.wander === 0) return;
        const home = ctx.state.npcs.homes[a.id]!;
        const w = n.spot.wander;
        const tx = home.x + ctx.rng.int(-w, w);
        const ty = home.y + ctx.rng.int(-w, w);
        a.wait = 2 + ctx.rng.next() * 5;
        if (!standable(map, tx, ty)) return;
        a.target = { x: tx * TILE + 8, y: ty * TILE + 12 };
      }
      goal = a.target;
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
    if (!a.follow && (dist < 1 || a.stuck > 1)) {
      a.target = null;
      a.stuck = 0;
    }
  }

  return {
    id: 'npcs',
    init(c) {
      ctx = c;
      ctx.state.npcs = { homes: {}, actors: {}, summoned: {}, friendship: {}, talkedDay: {}, talking: null };
      // their homes on a map made anew are found again
      ctx.events.on('mapRegenerated', ({ mapId }) => {
        for (const [id, h] of Object.entries(ctx.state.npcs.homes)) if (h.mapId === mapId) delete ctx.state.npcs.homes[id];
      });

      ctx.events.on('tileInteracted', ({ mapId, tile, outcome }) => {
        if (outcome.handled || ctx.state.npcs.talking) return;
        const a = npcAt(ctx, mapId, tile);
        if (!a) return;
        outcome.handled = true;
        const s = ctx.state.npcs;
        const def = ctx.content.npcs.get(a.id)!;
        if (def.schedule.length && s.talkedDay[a.id] !== ctx.state.time.day) {
          s.talkedDay[a.id] = ctx.state.time.day;
          addFriendship(ctx, a.id, ctx.content.npcRules.talkFriendship);
        }
        a.target = null;
        s.talking = build(a.id);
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
