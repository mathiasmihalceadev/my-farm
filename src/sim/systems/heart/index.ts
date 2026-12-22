import type { SimContext, System } from '../../core/system';
import { OK, reject, type Vec2 } from '../../core/types';
import { setEnergy } from '../energy';
import { countOf, giveItems, takeItems } from '../inventory';
import { isBlocked } from '../map/map';
import { placePosition } from '../places';
import { bossBeaten, recordBoss } from '../story';
import { regionShape } from '../worldgen';

/** One of the iele about their ring at night: where she is and what she does (the view draws her). */
export interface Iele {
  x: number;
  y: number;
  mode: 'dance' | 'beckon' | 'vanish';
}

/**
 * The heart of the Codru (v0.4 stage 6): the mist round the old forest, the iele and their blessing, and
 * the ending of v0.4's story once Muma Pădurii is calmed. Rules in heart.json.
 */
export interface HeartState {
  /** The mist has let the farmer through (he carried the moonstone). */
  mistOpened: boolean;
  /** Times the mist turned him back. */
  turned: number;
  /** The iele gave their blessing (for good). */
  blessed: boolean;
  /** v0.4's ending: `playing` = due (the scene plays, again after a reload until seen), `done` = seen. */
  ending: 'none' | 'playing' | 'done';
  endingDay: number;
  /** The iele about their ring tonight (empty by day or away from it). */
  iele: Iele[];
  /** Their dance round the ring (rad). */
  spin: number;
  /** The farmer caught in their dance: presses still needed, seconds to the next drain, his angle round the ring. */
  dance: { left: number; tick: number; angle: number } | null;
  /** Seconds they leave him alone after he broke free. */
  grace: number;
  /** Seconds he has stood in their ring with the blessed candle tonight. */
  trial: number;
  /** The day (night) they vanished after their trial. */
  goneDay: number;
}

export type HeartDebug = 'mist' | 'iele' | 'boss' | 'ending';

declare module '../../core/types' {
  interface GameState {
    heart: HeartState;
  }
  interface CommandMap {
    /** Caught in the iele's dance: one press of attack or roll to break free. */
    danceStruggle: NoPayload;
    /** The ending scene was shown to the end (the interface says so). */
    endingSeen: NoPayload;
    /** Developer menu: to the mist's edge with the moonstone, the iele's ring at night, her arena, the ending. */
    debugHeart: { what: HeartDebug };
  }
  interface EventMap {
    /** The mist turned the farmer back (he had no moonstone): he stands at `x, y`, outside it. */
    mistTurned: { x: number; y: number };
    /** The mist parted for the moonstone (the first time). */
    mistParted: Record<string, never>;
    /** A troiță blessed a candle. */
    candleBlessed: { place: string; item: string };
    ieleCaught: { mashes: number };
    ieleStruggled: { left: number };
    /** Out of the dance: broken free, or let go (the night ended). */
    ieleReleased: { broken: boolean };
    /** He stepped into their ring with the blessed candle: they cannot touch him. */
    ieleWarded: Record<string, never>;
    /** Their trial passed: their blessing (`hearts` more half-hearts of health). */
    ieleBlessed: { hearts: number };
    /** Muma Pădurii is calmed: v0.4's ending is due. */
    endingStarted: { boss: string };
    /** The ending was seen: the story of v0.4 is complete; free play goes on. */
    storyCompleted: Record<string, never>;
  }
}

const TILE = 16;

/** The heart of the Codru's rules (null when the content has none). */
const rulesOf = (ctx: SimContext) => ctx.content.heart;

/** True while the iele are about (their hours) on the night of this day. */
export function ieleNight(ctx: SimContext): boolean {
  const r = rulesOf(ctx);
  const m = ((ctx.state.time.minute % 1440) + 1440) % 1440;
  return !!r && r.iele.hours.some(([a, b]) => m >= a && m < b);
}

/** The middle of the iele's ring (px), if it is set up. */
export function ieleRing(ctx: SimContext): { mapId: string; x: number; y: number } | null {
  const r = rulesOf(ctx);
  const at = r && placePosition(ctx, r.iele.place);
  return at ? { mapId: at.mapId, x: at.x, y: at.y - 12 } : null;
}

export function createHeartSystem(): System {
  let ctx: SimContext;

  const fresh = (): HeartState => ({ mistOpened: false, turned: 0, blessed: false, ending: 'none', endingDay: 0, iele: [], spin: 0, dance: null, grace: 0, trial: 0, goneDay: -1 });

  // ------------------------------------------------------------------ the mist

  function turnBack(): void {
    const r = rulesOf(ctx)!;
    const p = ctx.state.player;
    const of = regionShape(ctx.content, p.mapId, ctx.state.seed)?.oldForest;
    if (!of) return;
    const tx = Math.floor(p.x / TILE);
    const ty = Math.floor((p.y - 1) / TILE);
    const out = of.outward(tx, ty);
    let x = p.x;
    let y = p.y;
    // out of the mist, then a few steps more
    for (let i = 0; i < 64; i++) {
      const cx = Math.floor(x / TILE);
      const cy = Math.floor((y - 1) / TILE);
      if (!of.inMist(cx, cy) && !of.inside(cx, cy)) break;
      x += out.x * 8;
      y += out.y * 8;
    }
    x += out.x * r.mist.push * TILE;
    y += out.y * r.mist.push * TILE;
    // the nearest open tile there
    const map = ctx.maps.get(p.mapId);
    const bx = Math.floor(x / TILE);
    const by = Math.floor((y - 1) / TILE);
    let best: Vec2 | null = null;
    for (let d = 0; d <= 4 && !best; d++)
      for (let dy = -d; dy <= d && !best; dy++)
        for (let dx = -d; dx <= d && !best; dx++) {
          const nx = bx + dx;
          const ny = by + dy;
          if (nx < 1 || ny < 1 || nx >= map.width - 1 || ny >= map.height - 1 || isBlocked(map, nx, ny) || of.inMist(nx, ny) || of.inside(nx, ny)) continue;
          best = { x: nx * TILE + 8, y: ny * TILE + 12 };
        }
    if (!best) return;
    Object.assign(p, best);
    // he finds himself facing away from it
    p.facing = Math.abs(out.x) > Math.abs(out.y) ? (out.x > 0 ? 'right' : 'left') : out.y > 0 ? 'down' : 'up';
    ctx.state.heart.turned++;
    ctx.events.emit('mistTurned', { x: best.x, y: best.y });
  }

  function mist(): void {
    const r = rulesOf(ctx)!;
    const p = ctx.state.player;
    if (p.mapId !== r.map) return;
    const of = regionShape(ctx.content, p.mapId, ctx.state.seed)?.oldForest;
    const tx = Math.floor(p.x / TILE);
    const ty = Math.floor((p.y - 1) / TILE);
    if (!of?.inMist(tx, ty)) return;
    if (countOf(ctx.state.inventory.slots, r.mist.key) > 0) {
      if (!ctx.state.heart.mistOpened) {
        ctx.state.heart.mistOpened = true;
        ctx.events.emit('mistParted', {});
      }
      return;
    }
    turnBack();
  }

  // ------------------------------------------------------------------ the iele

  function release(broken: boolean): void {
    const h = ctx.state.heart;
    if (!h.dance) return;
    h.dance = null;
    const r = rulesOf(ctx)!;
    h.grace = r.iele.dance.grace;
    // he stumbles out of the ring, south of it
    const ring = ieleRing(ctx);
    if (ring && ctx.state.player.mapId === ring.mapId) Object.assign(ctx.state.player, { x: ring.x, y: ring.y + r.iele.catchRadius + 14, facing: 'down' });
    ctx.events.emit('ieleReleased', { broken });
  }

  function bless(): void {
    const r = rulesOf(ctx)!;
    const h = ctx.state.heart;
    const hp = ctx.state.health;
    h.blessed = true;
    h.goneDay = ctx.state.time.day;
    h.trial = 0;
    const max = Math.min(ctx.content.balance.health.maxMax, hp.max + r.iele.blessing.hearts);
    const more = max - hp.max;
    hp.max = max;
    hp.current = max;
    ctx.events.emit('healthChanged', { current: hp.current, max: hp.max });
    for (const d of h.iele) d.mode = 'vanish';
    ctx.events.emit('ieleBlessed', { hearts: more });
  }

  function iele(dt: number): void {
    const r = rulesOf(ctx)!.iele;
    const h = ctx.state.heart;
    const p = ctx.state.player;
    h.grace = Math.max(0, h.grace - dt);
    const ring = ieleRing(ctx);
    const near = !!ring && p.mapId === ring.mapId && Math.hypot(p.x - ring.x, p.y - ring.y) < 24 * TILE;
    const night = ieleNight(ctx);
    if (!ring || !near || !night || h.goneDay === ctx.state.time.day) {
      if (h.dance) release(false);
      // the vanishing ones finish vanishing
      h.iele = h.goneDay === ctx.state.time.day && near && night ? h.iele.filter((d) => d.mode === 'vanish') : [];
      h.trial = 0;
      return;
    }
    h.spin += r.speed * dt;
    const feet = { x: p.x, y: p.y - 3 };
    const d = Math.hypot(feet.x - ring.x, (feet.y - ring.y) * 1.3);
    const ward = countOf(ctx.state.inventory.slots, r.ward) > 0;

    if (h.dance) {
      // round and round with them: no control, energy going
      const dn = r.dance;
      h.dance.angle += dn.spin * dt;
      p.x = ring.x + Math.cos(h.dance.angle) * dn.radius;
      p.y = ring.y + 3 + Math.sin(h.dance.angle) * dn.radius * 0.6;
      const f = ((Math.round(h.dance.angle / (Math.PI / 2)) % 4) + 4) % 4;
      p.facing = (['right', 'down', 'left', 'up'] as const)[f]!;
      h.dance.tick -= dt;
      if (h.dance.tick <= 0) {
        h.dance.tick += dn.tick;
        setEnergy(ctx, ctx.state.energy.current - dn.energy);
      }
    } else if (d < r.catchRadius && h.grace <= 0) {
      if (ward) {
        // the candle keeps their hands off; standing in their ring with it is their trial
        if (h.trial === 0) ctx.events.emit('ieleWarded', {});
        h.trial += dt;
        if (!h.blessed && h.trial >= r.trial) bless();
      } else if (!h.blessed) {
        h.dance = { left: r.dance.mashes, tick: r.dance.tick, angle: Math.atan2(feet.y - ring.y, feet.x - ring.x) };
        ctx.events.emit('ieleCaught', { mashes: r.dance.mashes });
      }
    } else h.trial = 0;

    // where they dance: round the ring, closer round a farmer caught with them, wider round the candle
    const wide = ward && d < r.catchRadius * 1.6 ? 1.5 : 1;
    const radius = h.dance ? r.dance.radius + 12 : r.radius * wide;
    const beckon = !h.dance && !h.blessed && !ward && d >= r.catchRadius && d < r.beckon;
    h.iele = Array.from({ length: r.count }, (_, i) => {
      const a = h.spin + (i * Math.PI * 2) / r.count;
      return { x: ring.x + Math.cos(a) * radius, y: ring.y + 3 + Math.sin(a) * radius * 0.55, mode: beckon ? 'beckon' : 'dance' };
    });
  }

  // ------------------------------------------------------------------ the ending

  function startEnding(boss: string): void {
    const h = ctx.state.heart;
    if (h.ending !== 'none') return;
    h.ending = 'playing';
    h.endingDay = ctx.state.time.day;
    ctx.events.emit('endingStarted', { boss });
  }

  // ------------------------------------------------------------------ the developer menu

  function debug(what: HeartDebug): void {
    const r = rulesOf(ctx)!;
    const toNight = (minute: number) => {
      const m = ctx.state.time.minute;
      if (m < minute) ctx.commands.dispatch({ type: 'debugAdvanceTime', minutes: minute - m });
    };
    switch (what) {
      case 'mist':
        giveItems(ctx, r.debug.mistKit);
        ctx.commands.dispatch({ type: 'debugGoToPlace', place: 'site.mist-idol' });
        return;
      case 'iele': {
        giveItems(ctx, r.debug.ieleKit);
        toNight(r.iele.hours[0]![0] + 30);
        const ring = ieleRing(ctx);
        if (ring) {
          ctx.commands.dispatch({ type: 'debugGoToPlace', place: r.iele.place });
          Object.assign(ctx.state.player, { x: ring.x, y: ring.y + r.iele.catchRadius + 28, facing: 'up' });
        }
        return;
      }
      case 'boss': {
        giveItems(ctx, r.debug.bossKit);
        const boss = ctx.content.enemies.byId.get(r.ending.boss);
        if (boss?.boss) {
          ctx.commands.dispatch({ type: 'debugGoToPlace', place: boss.boss.place });
          // a little way in front of the stones, inside her arena
          ctx.state.player.y += 7 * TILE;
        }
        return;
      }
      case 'ending':
        // every chapter's boss beaten and every page found, as at the end of the story
        for (const c of ctx.content.story.chapters) {
          for (const page of c.pages) ctx.commands.dispatch({ type: 'debugGivePage', page });
          if (c.boss && !bossBeaten(ctx, c.boss)) recordBoss(ctx, c.boss);
        }
        startEnding(r.ending.boss);
        return;
    }
  }

  return {
    id: 'heart',
    init(c) {
      ctx = c;
      ctx.state.heart = fresh();

      // a troiță blesses a candle too (one at a time: a farmer carrying a blessed one keeps it)
      const blessCandle = (place: string) => {
        const r = rulesOf(ctx);
        if (!r || ctx.content.places.get(place)?.kind !== 'cross') return;
        const [from, to] = r.candle;
        const slots = ctx.state.inventory.slots;
        if (countOf(slots, to) > 0 || countOf(slots, from) < 1) return;
        takeItems(ctx, [{ item: from, count: 1 }]);
        giveItems(ctx, [{ item: to, count: 1 }]);
        ctx.events.emit('candleBlessed', { place, item: to });
      };
      ctx.events.on('placeBlessed', ({ place }) => blessCandle(place));
      ctx.events.on('placeAsked', ({ place, question }) => question === 'travel' && blessCandle(place));

      ctx.events.on('bossEnded', ({ enemy, beaten }) => {
        if (beaten && enemy === rulesOf(ctx)?.ending.boss) startEnding(enemy);
      });
      // a new day or map: the iele are gone, the dance is over
      const clear = () => {
        const h = ctx.state.heart;
        if (h.dance) release(false);
        Object.assign(h, { iele: [], dance: null, grace: 0, trial: 0 });
      };
      ctx.events.on('dayStarted', clear);
      ctx.events.on('mapChanged', clear);

      ctx.commands.register('danceStruggle', () => {
        const h = ctx.state.heart;
        if (!h.dance) return reject('notDancing');
        h.dance.left--;
        ctx.events.emit('ieleStruggled', { left: Math.max(0, h.dance.left) });
        if (h.dance.left <= 0) release(true);
        return OK;
      });
      ctx.commands.register('endingSeen', () => {
        const h = ctx.state.heart;
        if (h.ending !== 'playing') return reject('noEnding');
        h.ending = 'done';
        ctx.events.emit('storyCompleted', {});
        return OK;
      });
      ctx.commands.register('debugHeart', ({ what }) => {
        if (!rulesOf(ctx)) return reject('noHeart');
        debug(what);
        return OK;
      });
    },
    step(c, dt) {
      if (!rulesOf(c)) return;
      mist();
      iele(dt);
    },
  };
}
