import type { SimContext, System } from '../../core/system';
import { countOf, removeFromSlots } from '../inventory';

export interface FindsState {
  /** The day the finds below were made. */
  day: number;
  /** What was gathered or caught today, by item. */
  items: Record<string, number>;
}

declare module '../../core/types' {
  interface GameState {
    finds: FindsState;
  }
  interface EventMap {
    /** Passing out away from home: part of the day's finds were lost on the way back. */
    findsLost: { items: { item: string; count: number }[] };
  }
}

/** Keeps today's finds (forage, fish); passing out away from home loses part of them. */
export function createFindsSystem(): System {
  let ctx: SimContext;
  const add = (item: string, count: number) => {
    const f = ctx.state.finds;
    if (f.day !== ctx.state.time.day) Object.assign(f, { day: ctx.state.time.day, items: {} });
    f.items[item] = (f.items[item] ?? 0) + count;
  };

  return {
    id: 'finds',
    init(c) {
      ctx = c;
      ctx.state.finds = { day: 1, items: {} };
      ctx.events.on('foraged', (e) => add(e.item, e.count));
      ctx.events.on('fishCaught', (e) => {
        if (!e.junk) add(e.item, 1);
      });
      ctx.events.on('dayEnded', ({ cause, day }) => {
        const f = ctx.state.finds;
        const away = ctx.state.player.mapId !== ctx.content.world.homeMap;
        if (cause === 'passOut' && away && f.day === day) {
          const share = ctx.content.balance.economy.passOutFindsLossFraction;
          const slots = ctx.state.inventory.slots;
          const lost: { item: string; count: number }[] = [];
          for (const [item, n] of Object.entries(f.items)) {
            const count = Math.min(countOf(slots, item), Math.floor(n * share));
            if (count > 0 && removeFromSlots(slots, item, count)) lost.push({ item, count });
          }
          if (lost.length) {
            ctx.events.emit('inventoryChanged', {});
            ctx.events.emit('findsLost', { items: lost });
          }
        }
        f.items = {};
      });
    },
  };
}
