import type { WildSpeciesDef } from '../../../content';
import type { SimContext, System } from '../../core/system';
import type { Facing } from '../../core/types';
import { dropOnGround } from '../inventory';
import { isBlocked, isWater } from '../map/map';
import { RegionShape } from '../worldgen';

/** `hurt`: struck, it flinches then runs; `down`: brought down (hunting), it lies a while then is gone. */
export type WildMode = 'idle' | 'walk' | 'eat' | 'flee' | 'curl' | 'gone' | 'hurt' | 'down';

/** A wild animal near the player (saved, so a loaded game goes on exactly as it would have). */
export interface WildActor {
  id: number;
  species: string;
  mapId: string;
  x: number;
  y: number;
  facing: Facing;
  mode: WildMode;
  /** Seconds left in the current mode. */
  timer: number;
  /** Heading while walking or fleeing (unit vector). */
  dx: number;
  dy: number;
  /** Already startled once (it drops something at most once). */
  startled: boolean;
  /** Strength left, once it has been struck (game only; unset = unhurt). */
  hp?: number;
  /** v0.4 combat tuning: seconds until it bolts (it heard something); a zigzag's seconds to the next swerve and its side. */
  startleIn?: number;
  zig?: { t: number; side: number };
}

export interface WildlifeState {
  actors: WildActor[];
  nextId: number;
  /** Seconds until the next try to bring an animal near. */
  spawnIn: number;
  /** Species seen today (each is announced once a day). */
  seen: string[];
}

declare module '../../core/types' {
  interface GameState {
    wildlife: WildlifeState;
  }
  interface EventMap {
    /** A wild animal came near enough to be seen (the encyclopedia counts it). */
    wildSeen: { species: string; mapId: string };
    wildStartled: { id: number; species: string; x: number; y: number; drop: string | null };
    wildGone: { id: number };
    /**
     * Each step, for an animal that has not noticed the farmer yet: it notices him within
     * `outcome.radius` tiles (set to the startle radius; hunting refines it by gait, wind and light).
     */
    wildSensing: { id: number; species: string; x: number; y: number; outcome: { radius: number } };
    /** An animal is about to appear at (x, y) px: a system may forbid it (`outcome.cancel`). */
    wildSpawning: { species: string; mapId: string; x: number; y: number; outcome: { cancel: boolean } };
  }
}

const TILE = 16;

/** Is a species about at this minute of the day. */
export function wildAbout(s: WildSpeciesDef, minute: number): boolean {
  const m = ((minute % 1440) + 1440) % 1440;
  return s.hours.some(([a, b]) => m >= a && m < b);
}

function nearestWater(ctx: SimContext, a: WildActor): { x: number; y: number } | null {
  const map = ctx.maps.get(a.mapId);
  const cx = Math.floor(a.x / TILE);
  const cy = Math.floor(a.y / TILE);
  for (let r = 1; r <= 4; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) if (isWater(map, cx + dx, cy + dy)) return { x: (cx + dx) * TILE + 8, y: (cy + dy) * TILE + 8 };
  return null;
}

/** The animal notices the farmer: it runs off (or curls up), maybe leaving its drop behind. */
export function startleWild(ctx: SimContext, a: WildActor): void {
  const s = ctx.content.wildlife.species.get(a.species);
  if (!s) return;
  const p = ctx.state.player;
  let drop: string | null = null;
  if (!a.startled && s.drop && ctx.rng.chance(ctx.content.wildlife.rules.dropChance)) drop = s.drop;
  a.startled = true;
  if (s.curls || s.run <= 0) {
    a.mode = 'curl';
    a.timer = 4 + ctx.rng.next() * 3;
  } else {
    let dx = a.x - p.x;
    let dy = a.y - p.y;
    if (s.swims) {
      // a frog jumps for the nearest water
      const w = nearestWater(ctx, a);
      if (w) [dx, dy] = [w.x - a.x, w.y - a.y];
    }
    const len = Math.hypot(dx, dy) || 1;
    a.mode = 'flee';
    a.dx = dx / len;
    a.dy = dy / len;
    a.timer = ctx.content.wildlife.rules.fleeSeconds;
    // a roe deer swerves from the first bound (v0.4 combat tuning)
    if (s.zigzag && !s.swims) {
      a.zig = { t: 0, side: ctx.rng.chance(0.5) ? 1 : -1 };
      swerve(ctx, a, s);
    }
  }
  delete a.startleIn;
  if (drop) dropOnGround(ctx, drop, 1, { x: a.x, y: a.y });
  ctx.events.emit('wildStartled', { id: a.id, species: a.species, x: a.x, y: a.y, drop });
}

/** The next leg of a zigzag: away from the farmer, `angle` degrees to one side, then to the other. */
function swerve(ctx: SimContext, a: WildActor, s: WildSpeciesDef): void {
  const z = s.zigzag;
  if (!z || !a.zig) return;
  const p = ctx.state.player;
  const away = Math.atan2(a.y - p.y, a.x - p.x);
  const h = away + (a.zig.side * z.angle * Math.PI) / 180;
  a.dx = Math.cos(h);
  a.dy = Math.sin(h);
  a.zig.side = -a.zig.side;
  a.zig.t = z.every * (0.8 + ctx.rng.next() * 0.4);
}

/**
 * Wild animals of the generated regions: they appear out of sight around the player, by their
 * ground and hour, wander, eat, run off when the player comes close (the hedgehog curls up, the
 * owl flies away, the frog jumps into the water) and sometimes leave a feather or a hazelnut.
 */
export function createWildlifeSystem(): System {
  let ctx: SimContext;
  const shapes = new Map<string, RegionShape>();
  const cfg = () => ctx.content.wildlife.rules;

  function shapeOf(mapId: string): RegionShape | null {
    const key = `${mapId}:${ctx.state.seed}`;
    let s = shapes.get(key);
    if (!s) {
      const region = ctx.content.regions.get(mapId);
      const biome = region && ctx.content.biomes.get(region.biome);
      if (!region || !biome) return null;
      s = new RegionShape(region, biome, ctx.state.seed);
      shapes.set(key, s);
    }
    return s;
  }

  function free(a: WildActor, s: WildSpeciesDef, x: number, y: number): boolean {
    if (s.flies) return true;
    if (!ctx.maps.has(a.mapId)) return false;
    const map = ctx.maps.get(a.mapId);
    const tx = Math.floor(x / TILE);
    const ty = Math.floor((y - 2) / TILE);
    if (tx < 1 || ty < 1 || tx >= map.width - 1 || ty >= map.height - 1) return false;
    if (isWater(map, tx, ty)) return !!s.swims && a.mode === 'flee';
    return !isBlocked(map, tx, ty);
  }

  function trySpawn(): void {
    const r = cfg();
    const p = ctx.state.player;
    if (!r.regions.includes(p.mapId) || !ctx.maps.has(p.mapId)) return;
    const near = ctx.state.wildlife.actors.filter((a) => a.mapId === p.mapId);
    if (near.length >= r.maxNear) return;
    const shape = shapeOf(p.mapId);
    if (!shape) return;
    const map = ctx.maps.get(p.mapId);
    const about = [...ctx.content.wildlife.species.values()].filter((s) => wildAbout(s, ctx.state.time.minute));
    if (!about.length) return;
    const angle = ctx.rng.next() * Math.PI * 2;
    const dist = r.spawnRadius[0] + ctx.rng.next() * (r.spawnRadius[1] - r.spawnRadius[0]);
    const tx = Math.floor(p.x / TILE + Math.cos(angle) * dist);
    const ty = Math.floor(p.y / TILE + Math.sin(angle) * dist);
    if (tx < 2 || ty < 2 || tx >= map.width - 2 || ty >= map.height - 2) return;
    if (isBlocked(map, tx, ty) || isWater(map, tx, ty)) return;
    const zone = shape.zone(tx, ty);
    // (no game in the village: none of its species lists it)
    const fits = about.filter((s) => zone && (s.where as readonly string[]).includes(zone));
    if (!fits.length) return;
    let roll = ctx.rng.next() * fits.reduce((n, s) => n + s.weight, 0);
    const s = fits.find((x) => (roll -= x.weight) < 0) ?? fits[fits.length - 1]!;
    // one of a kind at a time keeps the forest varied
    if (near.some((a) => a.species === s.id)) return;
    const veto = { cancel: false };
    ctx.events.emit('wildSpawning', { species: s.id, mapId: p.mapId, x: tx * TILE + 8, y: ty * TILE + 12, outcome: veto });
    if (veto.cancel) return;
    const a: WildActor = {
      id: ctx.state.wildlife.nextId++,
      species: s.id,
      mapId: p.mapId,
      x: tx * TILE + 8,
      y: ty * TILE + 12,
      facing: ctx.rng.chance(0.5) ? 'left' : 'right',
      mode: 'idle',
      timer: 1 + ctx.rng.next() * 3,
      dx: 0,
      dy: 0,
      startled: false,
    };
    ctx.state.wildlife.actors.push(a);
  }

  function nextMode(a: WildActor, s: WildSpeciesDef): void {
    const roll = ctx.rng.next();
    if (s.walk > 0 && roll < 0.45) {
      const ang = ctx.rng.next() * Math.PI * 2;
      a.mode = 'walk';
      a.dx = Math.cos(ang);
      a.dy = Math.sin(ang) * 0.6;
      a.timer = 1 + ctx.rng.next() * 2.5;
    } else if (s.rows.eat && roll < 0.75) {
      a.mode = 'eat';
      a.timer = 2 + ctx.rng.next() * 3;
    } else {
      a.mode = 'idle';
      a.timer = 1.5 + ctx.rng.next() * 3;
    }
  }

  function stepActor(a: WildActor, s: WildSpeciesDef, dt: number): void {
    const r = cfg();
    const p = ctx.state.player;
    const d = Math.hypot(a.x - p.x, a.y - p.y) / TILE;
    const seen = ctx.state.wildlife.seen;
    if (d <= r.seeRadius && !seen.includes(a.species)) {
      seen.push(a.species);
      ctx.events.emit('wildSeen', { species: a.species, mapId: a.mapId });
    }
    if (a.mode === 'down') {
      // brought down: it lies still, then is gone
      a.timer -= dt;
      if (a.timer <= 0) a.mode = 'gone';
      return;
    }
    if (a.mode === 'hurt') {
      // a flinch, then it runs for its life
      a.timer -= dt;
      if (a.timer <= 0) startleWild(ctx, a);
      return;
    }
    // it heard something (a bowstring) and bolts a moment later
    if (a.startleIn !== undefined && a.mode !== 'flee' && a.mode !== 'curl') {
      a.startleIn -= dt;
      if (a.startleIn <= 0) {
        startleWild(ctx, a);
        return;
      }
    }
    if (a.mode === 'flee' && a.zig) {
      a.zig.t -= dt;
      if (a.zig.t <= 0) swerve(ctx, a, s);
    }
    if (a.mode !== 'flee' && a.mode !== 'curl') {
      const sense = { radius: p.running ? r.startleRadiusRunning : r.startleRadius };
      ctx.events.emit('wildSensing', { id: a.id, species: a.species, x: a.x, y: a.y, outcome: sense });
      if (d <= sense.radius) startleWild(ctx, a);
    }
    a.timer -= dt;
    if (a.mode === 'walk' || a.mode === 'flee') {
      const speed = a.mode === 'flee' ? s.run : s.walk;
      const nx = a.x + a.dx * speed * dt;
      const ny = a.y + a.dy * speed * dt;
      if (Math.abs(a.dx) > 0.2) a.facing = a.dx < 0 ? 'left' : 'right';
      if (free(a, s, nx, ny)) {
        a.x = nx;
        a.y = ny;
      } else if (a.mode === 'flee') {
        // around the obstacle: try the two sideways headings
        const side = ctx.rng.chance(0.5) ? 1 : -1;
        [a.dx, a.dy] = [-a.dy * side, a.dx * side];
      } else a.timer = 0;
      if (a.mode === 'flee' && s.swims && ctx.maps.has(a.mapId) && isWater(ctx.maps.get(a.mapId), Math.floor(a.x / TILE), Math.floor((a.y - 2) / TILE))) a.mode = 'gone';
    }
    if (a.timer <= 0) {
      if (a.mode === 'flee') a.mode = 'gone';
      else if (a.mode === 'curl') nextMode(a, s);
      else nextMode(a, s);
    }
  }

  return {
    id: 'wildlife',
    init(c) {
      ctx = c;
      ctx.state.wildlife = { actors: [], nextId: 1, spawnIn: 1, seen: [] };
      // a new map (or a new day) brings new animals; the encyclopedia remembers who was seen
      ctx.events.on('mapChanged', () => {
        ctx.state.wildlife.actors = [];
        ctx.state.wildlife.spawnIn = 0.5;
      });
      ctx.events.on('dayStarted', () => {
        ctx.state.wildlife.actors = [];
        ctx.state.wildlife.seen = [];
      });
    },
    step(c, dt) {
      const w = c.state.wildlife;
      const r = cfg();
      w.spawnIn -= dt;
      if (w.spawnIn <= 0) {
        w.spawnIn = r.spawnEverySeconds;
        trySpawn();
      }
      const p = c.state.player;
      const keep: WildActor[] = [];
      for (const a of w.actors) {
        const s = c.content.wildlife.species.get(a.species);
        if (!s || a.mapId !== p.mapId) continue;
        stepActor(a, s, dt);
        const far = Math.hypot(a.x - p.x, a.y - p.y) / TILE > r.despawnRadius;
        // out of hours: it slips away once out of sight
        const late = !wildAbout(s, c.state.time.minute) && Math.hypot(a.x - p.x, a.y - p.y) / TILE > r.spawnRadius[0];
        if (a.mode === 'gone' || far || late) {
          c.events.emit('wildGone', { id: a.id });
          continue;
        }
        keep.push(a);
      }
      w.actors = keep;
    },
  };
}
