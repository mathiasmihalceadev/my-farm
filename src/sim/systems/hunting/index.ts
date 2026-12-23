import { rand3 } from '../../core/noise';
import type { SimContext, System } from '../../core/system';
import { OK, reject } from '../../core/types';
import { dropOnGround, giveItems } from '../inventory';
import { isBlocked, isWater } from '../map/map';
import { addFriendship } from '../npcs';
import { startleWild, type WildActor } from '../wildlife';
import { isHuntNight, noticeRadius, windRelation, type Gait, type HuntingRules } from './detection';

/** An animal brought down: where (tiles) and on which day. Kept as long as the rules look back. */
export interface HuntKill {
  species: string;
  mapId: string;
  x: number;
  y: number;
  day: number;
}

export interface HuntingState {
  /** Where the wind blows from: index into `WIND_DIRS` (0 = north, clockwise). */
  wind: number;
  /** The day's turn of the wind has been decided. */
  windShifted: boolean;
  kills: HuntKill[];
}

declare module '../../core/types' {
  interface GameState {
    hunting: HuntingState;
  }
  interface CommandMap {
    /** F3 "hunting": the bow, arrows, and a hare let loose near the farmer. */
    debugHunt: NoPayload;
    /** Developer tool and tests: where the wind blows from (0 = north, clockwise). */
    debugSetWind: { from: number };
  }
  interface EventMap {
    windChanged: { from: number; cause: 'dayStart' | 'shift' | 'debug' };
    /** An arrow or stone struck game; `aimed`: it had not noticed the farmer and he was close. */
    animalHit: { id: number; species: string; damage: number; aimed: boolean; x: number; y: number };
    /** Game brought down: it lies at (x, y) px and its loot is on the ground. */
    animalHunted: { id: number; species: string; mapId: string; x: number; y: number };
    /** Too much hunting in one part of the forest: `npc` (the forester) took it badly. */
    overhunted: { npc: string; delta: number; kills: number };
  }
}

const TILE = 16;
const WIND_SALT = 0x77d1;

/**
 * Hunting with the bow: how game notices the farmer (gait, wind, night), the wind itself, arrows
 * striking game, its loot, the rest a hunted place gets and the forester's patience.
 */
export function createHuntingSystem(): System {
  let ctx: SimContext;
  const rules = (): HuntingRules | undefined => ctx.content.wildlife.rules.hunting;

  /** The day's wind, from the game's seed (it does not draw on the shared RNG stream). */
  function rollWind(day: number): number {
    return Math.floor(rand3(ctx.state.seed, day, WIND_SALT) * 8) % 8;
  }

  function setWind(from: number, cause: 'dayStart' | 'shift' | 'debug'): void {
    ctx.state.hunting.wind = ((from % 8) + 8) % 8;
    ctx.events.emit('windChanged', { from: ctx.state.hunting.wind, cause });
  }

  function gait(): Gait {
    const p = ctx.state.player;
    if (p.sneaking) return 'sneak';
    // drawing, he walks slowly (v0.4 combat tuning)
    return p.running && p.moving && !ctx.state.combat?.draw ? 'run' : 'walk';
  }

  function recordKill(a: WildActor): void {
    const h = rules()!;
    const st = ctx.state.hunting;
    const day = ctx.state.time.day;
    const kill: HuntKill = { species: a.species, mapId: a.mapId, x: Math.floor(a.x / TILE), y: Math.floor(a.y / TILE), day };
    st.kills.push(kill);
    const o = h.overhunt;
    const recent = st.kills.filter((k) => k.mapId === kill.mapId && day - k.day < o.days && Math.hypot(k.x - kill.x, k.y - kill.y) <= o.radius);
    if (recent.length > o.kills) {
      if (ctx.state.npcs) addFriendship(ctx, o.npc, -o.friendship);
      ctx.events.emit('overhunted', { npc: o.npc, delta: -o.friendship, kills: recent.length });
    }
  }

  function bringDown(a: WildActor): void {
    const s = ctx.content.wildlife.species.get(a.species)!;
    const hunt = s.hunt!;
    a.mode = 'down';
    a.timer = hunt.koSeconds;
    a.dx = 0;
    a.dy = 0;
    for (const l of hunt.loot)
      if (ctx.rng.chance(l.chance)) dropOnGround(ctx, l.item, ctx.rng.int(l.min, l.max), { x: a.x + (ctx.rng.next() - 0.5) * 12, y: a.y - 1 + (ctx.rng.next() - 0.5) * 6 });
    // shot from afar it still counts as seen
    const seen = ctx.state.wildlife.seen;
    if (!seen.includes(a.species)) {
      seen.push(a.species);
      ctx.events.emit('wildSeen', { species: a.species, mapId: a.mapId });
    }
    recordKill(a);
    ctx.events.emit('animalHunted', { id: a.id, species: a.species, mapId: a.mapId, x: a.x, y: a.y });
  }

  /** Not yet aware of the farmer: grazing, idling or wandering. */
  const unaware = (a: WildActor) => a.mode === 'idle' || a.mode === 'walk' || a.mode === 'eat';

  return {
    id: 'hunting',
    init(c) {
      ctx = c;
      ctx.state.hunting = { wind: rollWind(ctx.state.time?.day ?? 1), windShifted: false, kills: [] };

      // the wind: a new one each morning, and maybe a turn about midday
      ctx.events.on('dayStarted', ({ day }) => {
        const h = rules();
        const st = ctx.state.hunting;
        st.windShifted = false;
        setWind(rollWind(day), 'dayStart');
        if (h) {
          const keep = Math.max(h.cooldown.days, h.overhunt.days);
          st.kills = st.kills.filter((k) => day - k.day < keep);
        }
      });
      ctx.events.on('timeTick', ({ day, minute }) => {
        const h = rules();
        const st = ctx.state.hunting;
        if (!h || st.windShifted || minute < h.wind.shiftMinute) return;
        st.windShifted = true;
        if (rand3(ctx.state.seed, day, WIND_SALT + 1) >= h.wind.shiftChance) return;
        setWind(st.wind + (rand3(ctx.state.seed, day, WIND_SALT + 2) < 0.5 ? -1 : 1), 'shift');
      });

      // how far an animal notices the farmer
      ctx.events.on('wildSensing', ({ species, x, y, outcome }) => {
        const h = rules();
        if (!h) return;
        const s = ctx.content.wildlife.species.get(species);
        const base = s?.notice ?? ctx.content.wildlife.rules.startleRadius;
        const p = ctx.state.player;
        const wind = windRelation(ctx.state.hunting.wind, p, { x, y }, h.detect.windCone);
        outcome.radius = noticeRadius(base, h.detect, { gait: gait(), wind, night: isHuntNight(ctx.state.time.minute, h.detect) });
      });

      // a hunted place rests: the species does not come back there for a while
      ctx.events.on('wildSpawning', ({ species, mapId, x, y, outcome }) => {
        const h = rules();
        if (!h) return;
        const day = ctx.state.time.day;
        const tx = Math.floor(x / TILE);
        const ty = Math.floor(y / TILE);
        const cd = h.cooldown;
        if (ctx.state.hunting.kills.some((k) => k.species === species && k.mapId === mapId && day - k.day < cd.days && Math.hypot(k.x - tx, k.y - ty) <= cd.radius)) outcome.cancel = true;
      });

      // the twang of a bowstring: a hare within earshot bolts a moment later (v0.4 combat tuning)
      ctx.events.on('attackStarted', ({ kind }) => {
        if (kind !== 'ranged') return;
        const p = ctx.state.player;
        for (const a of ctx.state.wildlife.actors) {
          const hs = ctx.content.wildlife.species.get(a.species)?.hearsShot;
          if (!hs || a.mapId !== p.mapId || !unaware(a) || a.startleIn !== undefined) continue;
          if (Math.hypot(a.x - p.x, a.y - p.y) / TILE <= hs.radius) a.startleIn = hs.react;
        }
      });

      // arrows and stones: they strike game, and a near miss sends an animal running
      ctx.events.on('projectileMoved', (pr) => {
        const h = rules();
        if (!h || pr.outcome.hit) return;
        const p = ctx.state.player;
        for (const a of ctx.state.wildlife.actors) {
          if (a.mapId !== pr.mapId || a.mode === 'down' || a.mode === 'gone') continue;
          const s = ctx.content.wildlife.species.get(a.species);
          if (!s) continue;
          const r = s.hunt?.radius ?? 7;
          const dist = Math.hypot(a.x - pr.x, a.y - r - pr.y);
          if (s.hunt && dist <= r + 3) {
            pr.outcome.hit = true;
            const aimed = unaware(a) && Math.hypot(a.x - p.x, a.y - p.y) / TILE <= h.aimedRange;
            const damage = pr.damage * (aimed ? h.aimedMultiplier : 1);
            a.hp = (a.hp ?? s.hunt.hp) - damage;
            ctx.events.emit('animalHit', { id: a.id, species: a.species, damage, aimed, x: a.x, y: a.y });
            if (a.hp <= 0) bringDown(a);
            else {
              a.mode = 'hurt';
              a.timer = 0.25;
            }
            return;
          }
          // a near miss: the arrow has just gone past it
          const past = pr.vx * (a.x - pr.x) + pr.vy * (a.y - r - pr.y) < 0;
          if (past && unaware(a) && dist / TILE <= h.whizRadius) startleWild(ctx, a);
        }
      });

      ctx.commands.register('debugSetWind', ({ from }) => {
        if (!Number.isInteger(from)) return reject('invalidWind');
        setWind(from, 'debug');
        return OK;
      });

      ctx.commands.register('debugHunt', () => {
        const h = rules();
        if (!h) return reject('noHunting');
        const s = ctx.content.wildlife.species.get(h.debug.species)!;
        giveItems(ctx, h.debug.items);
        const p = ctx.state.player;
        const map = ctx.maps.get(p.mapId);
        // the first open spot right, left, below or above the farmer
        const tries = [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ] as const;
        for (const [dx, dy] of tries) {
          const x = p.x + dx * h.debug.distance;
          const y = p.y + dy * h.debug.distance;
          const tx = Math.floor(x / TILE);
          const ty = Math.floor((y - 2) / TILE);
          if (isBlocked(map, tx, ty) || isWater(map, tx, ty)) continue;
          const w = ctx.state.wildlife;
          w.actors.push({ id: w.nextId++, species: s.id, mapId: p.mapId, x, y, facing: dx < 0 ? 'right' : 'left', mode: 'eat', timer: 6, dx: 0, dy: 0, startled: false });
          return OK;
        }
        return reject('blocked');
      });
    },
  };
}

export * from './detection';
