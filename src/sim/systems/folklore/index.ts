import type { SimContext, System } from '../../core/system';
import { OK } from '../../core/types';
import { giveItems } from '../inventory';

/** The farmer's folk protections (v0.4 stage 4): the troiță's shield and garlic. */
export interface FolkloreState {
  /** Hits the troiță's blessing still takes for the farmer; it lasts until morning. */
  shield: number;
  /** Game time (day × 1440 + minute) until which garlic keeps the strigoi off; 0: none. */
  garlicUntil: number;
}

export type Ward = 'garlic';

declare module '../../core/types' {
  interface GameState {
    folklore: FolkloreState;
  }
  interface CommandMap {
    /** Developer menu: the blessed lantern, candles and garlic. */
    debugFolkloreKit: NoPayload;
  }
  interface EventMap {
    /** A wayside cross blessed the farmer: his lantern (the item it became, if any) and a shield until morning. */
    troitaBlessed: { place: string; lantern: string | null; shield: boolean };
    /** The shield took a hit in the farmer's place, and is gone. */
    shieldBroken: { source: string };
    wardGained: { ward: Ward; minutes: number };
    wardLost: { ward: Ward };
  }
}

/** Game time as one growing number of minutes (the clock runs past midnight until the day ends). */
export function gameMinute(ctx: SimContext): number {
  return ctx.state.time.day * 1440 + ctx.state.time.minute;
}

/** True while the farmer is protected (garlic eaten not long ago). */
export function isWarded(ctx: SimContext, ward: Ward): boolean {
  const f = ctx.state.folklore;
  return !!f && ward === 'garlic' && f.garlicUntil > gameMinute(ctx);
}

/** Folk ways against the night: the troiță blesses lantern and farmer, garlic keeps the strigoi off. */
export function createFolkloreSystem(): System {
  let ctx: SimContext;
  const rules = () => ctx.content.folklore;

  /** At a wayside cross: the lantern carried is blessed (for good); from dusk the farmer is shielded until morning. */
  function bless(place: string): void {
    const b = rules().blessing;
    const slots = ctx.state.inventory.slots;
    let lantern: string | null = null;
    for (const [from, to] of b.lantern) {
      const i = slots.findIndex((s) => s?.item === from);
      if (i < 0) continue;
      slots[i] = { item: to, count: 1 };
      lantern = to;
      ctx.events.emit('inventoryChanged', {});
      break;
    }
    const f = ctx.state.folklore;
    const shield = ctx.state.time.minute >= b.fromMinute && f.shield < b.shield;
    if (shield) f.shield = b.shield;
    if (lantern || shield) ctx.events.emit('troitaBlessed', { place, lantern, shield });
  }

  const isCross = (place: string) => ctx.content.places.get(place)?.kind === 'cross';

  return {
    id: 'folklore',
    init(c) {
      ctx = c;
      ctx.state.folklore = { shield: 0, garlicUntil: 0 };

      // a cross blessed for the first time, or asked again (it offers the way home): it blesses each time
      ctx.events.on('placeBlessed', ({ place }) => isCross(place) && bless(place));
      ctx.events.on('placeAsked', ({ place, question }) => question === 'travel' && isCross(place) && bless(place));

      ctx.events.on('playerHitting', ({ source, outcome }) => {
        const f = ctx.state.folklore;
        if (outcome.absorbed || f.shield <= 0) return;
        f.shield--;
        outcome.absorbed = true;
        ctx.events.emit('shieldBroken', { source });
      });

      ctx.events.on('itemEaten', ({ item }) => {
        const g = rules().garlic.find((x) => x.item === item);
        if (!g) return;
        const f = ctx.state.folklore;
        f.garlicUntil = Math.max(f.garlicUntil, gameMinute(ctx) + g.minutes);
        ctx.events.emit('wardGained', { ward: 'garlic', minutes: g.minutes });
      });

      ctx.events.on('timeTick', () => {
        const f = ctx.state.folklore;
        if (f.garlicUntil > 0 && f.garlicUntil <= gameMinute(ctx)) {
          f.garlicUntil = 0;
          ctx.events.emit('wardLost', { ward: 'garlic' });
        }
      });
      // the blessing lasts until morning
      ctx.events.on('dayStarted', () => (ctx.state.folklore.shield = 0));

      ctx.commands.register('debugFolkloreKit', () => {
        giveItems(ctx, rules().debugKit);
        return OK;
      });
    },
  };
}
