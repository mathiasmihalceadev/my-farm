import type { SimContext, System } from '../../core/system';
import { OK } from '../../core/types';
import { dropOnGround, giveItems } from '../inventory';
import { carriedLight } from '../light';
import { playerTile } from '../player/targeting';
import { objectAt, objectsOf, removeObject, type WorldObject } from '../world';

/** The farmer underground (v0.4 stage 5): webbed by a spider's spit. */
export interface UndergroundState {
  /** Seconds the spit's web still slows him, and how much. */
  webbed: number;
  webSlow: number;
}

declare module '../../core/types' {
  interface GameState {
    underground: UndergroundState;
  }
  interface CommandMap {
    /** Developer menu: what the way down needs (underground.json `debugKit`). */
    debugUndergroundKit: NoPayload;
  }
  interface EventMap {
    /** A spider's glob webbed the farmer: slowed to `multiplier` for `seconds`. */
    playerWebbed: { seconds: number; multiplier: number };
    /** A web was cut by a blade (silk dropped) or burned with a light. */
    webCut: { mapId: string; objectId: number; type: string; x: number; y: number };
    webBurned: { mapId: string; objectId: number; type: string; x: number; y: number };
    /** Right click on a web without a light: it is too strong for hands. */
    webTouched: { mapId: string; objectId: number };
    /** The farmer came down into a pitch-dark map, with or without a light of his own. */
    darknessEntered: { mapId: string; lit: boolean };
  }
}

const TILE = 16;

/** The pitch-dark rule of a map (underground.json `dark`), if it has one. */
export function pitchDark(ctx: SimContext, mapId: string): { shade: number; slow: number } | undefined {
  return ctx.content.underground.dark.find((d) => d.map === mapId);
}

/** A spider's glob: the farmer is webbed (the stronger of two webs holds). */
export function webPlayer(ctx: SimContext, seconds: number, multiplier: number): void {
  const u = ctx.state.underground;
  if (!u) return;
  u.webSlow = Math.min(u.webbed > 0 ? u.webSlow : 1, multiplier);
  u.webbed = Math.max(u.webbed, seconds);
  ctx.events.emit('playerWebbed', { seconds, multiplier });
}

/** The deep cave's rules: the pitch dark slows a farmer without light; webs slow, block, are cut and burned. */
export function createUndergroundSystem(): System {
  let ctx: SimContext;

  const webs = () => ctx.content.underground.webs;
  const isWeb = (type: string) => {
    const w = webs();
    return !!w && (type === w.floor || type === w.tunnel);
  };

  function cut(mapId: string, o: WorldObject): void {
    const w = webs()!;
    removeObject(ctx, mapId, o.id);
    const n = ctx.rng.int(w.silk.min, w.silk.max);
    if (n > 0) dropOnGround(ctx, w.silk.item, n, { x: o.x, y: o.y - 4 });
    ctx.events.emit('webCut', { mapId, objectId: o.id, type: o.type, x: o.x, y: o.y });
  }

  function burn(mapId: string, o: WorldObject): void {
    removeObject(ctx, mapId, o.id);
    ctx.events.emit('webBurned', { mapId, objectId: o.id, type: o.type, x: o.x, y: o.y });
  }

  return {
    id: 'underground',
    init(c) {
      ctx = c;
      ctx.state.underground = { webbed: 0, webSlow: 1 };

      ctx.events.on('playerPacing', ({ mapId, x, y, outcome }) => {
        const u = ctx.state.underground;
        if (u.webbed > 0) outcome.multiplier *= u.webSlow;
        const dark = pitchDark(ctx, mapId);
        // without a light of his own he feels his way in the pitch dark
        if (dark && !carriedLight(ctx)) outcome.multiplier *= dark.slow;
        const w = webs();
        if (w && ctx.maps.has(mapId)) {
          const under = objectAt(ctx, mapId, playerTile({ x, y }, TILE));
          if (under?.type === w.floor) outcome.multiplier *= w.slow;
        }
      });

      ctx.events.on('mapChanged', ({ to }) => {
        ctx.state.underground.webbed = 0;
        if (pitchDark(ctx, to)) ctx.events.emit('darknessEntered', { mapId: to, lit: !!carriedLight(ctx) });
      });

      // a blade cuts a web it sweeps through (once per swing)
      const struck = new Set<string>();
      ctx.events.on('attackStarted', () => struck.size > 64 && struck.clear());
      ctx.events.on('playerStrike', (s) => {
        const w = webs();
        if (!w || !w.blades.includes(s.weapon)) return;
        const mapId = ctx.state.player.mapId;
        const half = (s.arc / 2) * (Math.PI / 180);
        for (const o of objectsOf(ctx, mapId)) {
          if (!isWeb(o.type)) continue;
          const key = `${o.id}:${s.swing}`;
          if (struck.has(key)) continue;
          // the web's middle: a tunnel web stands up, a floor web lies flat over two tiles
          const cx = o.x;
          const cy = o.y - 12;
          const dx = cx - s.x;
          const dy = cy - s.y;
          const d = Math.hypot(dx, dy);
          if (d > s.reach + 12) continue;
          if (d > 14 && Math.acos(Math.max(-1, Math.min(1, (dx * s.dir.x + dy * s.dir.y) / d))) > half) continue;
          struck.add(key);
          cut(mapId, o);
        }
      });

      // right click: a light carried burns it; bare hands cannot tear it
      ctx.events.on('tileInteracted', ({ mapId, tile, outcome }) => {
        if (outcome.handled) return;
        const o = objectAt(ctx, mapId, tile);
        if (!o || !isWeb(o.type)) return;
        outcome.handled = true;
        if (carriedLight(ctx)) burn(mapId, o);
        else ctx.events.emit('webTouched', { mapId, objectId: o.id });
      });

      ctx.commands.register('debugUndergroundKit', () => {
        giveItems(ctx, ctx.content.underground.debugKit);
        return OK;
      });
    },
    step(c, dt) {
      const u = c.state.underground;
      if (u.webbed > 0) u.webbed = Math.max(0, u.webbed - dt);
      if (u.webbed === 0) u.webSlow = 1;
    },
  };
}

