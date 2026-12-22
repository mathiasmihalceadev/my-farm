import type { Content, ShopDef } from '../../../content';
import type { SimContext, System } from '../../core/system';
import { OK, reject, type Command, type TilePos } from '../../core/types';
import { changeMoney } from '../economy';
import { fitsAll, giveItems, takeFromSlot } from '../inventory';
import { zonesAt } from '../map/map';
import { isPlayerNearZone } from '../player';
import { isNpcNear } from '../npcs';
import { shopDiscount } from '../perks';
import { objectAt } from '../world';

export interface ShopState {
  /** ID of the shop whose window is open (time is paused meanwhile), or null. */
  open: string | null;
}

declare module '../../core/types' {
  interface GameState {
    shop: ShopState;
  }
  interface CommandMap {
    closeShop: NoPayload;
    /** Open a person's shop (the travelling merchant), from the conversation with them. */
    openShop: { shop: string };
    /** Buy `count` (default 1) of an item from the open shop's stock. */
    buy: { item: string; count?: number };
    /** Sell `count` (default: the whole stack) from an inventory slot to the open shop. */
    sell: { slot: number; count?: number };
  }
  interface EventMap {
    shopOpened: { shop: string };
    shopClosed: { shop: string };
    /** Right click on a shop outside its opening hours. */
    shopClosedNotice: { shop: string; openMinute: number; closeMinute: number };
    itemBought: { shop: string; item: string; count: number; price: number };
    itemSold: { shop: string; item: string; count: number; price: number };
  }
}

export const SHOP_PAUSE = 'menu.shop';

// ------------------------------------------------------------------ pure rules

/** Open from openMinute (inclusive) to closeMinute (exclusive). */
export function isShopOpenAt(shop: Pick<ShopDef, 'openMinute' | 'closeMinute'>, minute: number): boolean {
  return minute >= shop.openMinute && minute < shop.closeMinute;
}

/** Price the shop pays for one item, or null if it does not buy it (no sell price: seeds, tools, saplings). */
export function sellPriceOf(content: Content, item: string): number | null {
  const price = content.items.get(item)?.sellPrice;
  return price === undefined || content.items.get(item)?.category === 'tool' ? null : price;
}

/** Price of one item in the shop, or null if the shop does not sell it. */
export function buyPriceOf(content: Content, shop: ShopDef, item: string): number | null {
  if (!shop.stock.includes(item)) return null;
  return content.items.get(item)?.buyPrice ?? null;
}

/** What one item costs this player: the shop's price less any friendship discount (v0.4 perks). */
export function buyPriceFor(ctx: SimContext, shop: ShopDef, item: string): number | null {
  const base = buyPriceOf(ctx.content, shop, item);
  const pct = base === null ? 0 : shopDiscount(ctx, shop.id);
  return base === null || !pct ? base : Math.max(1, Math.round((base * (100 - pct)) / 100));
}

// ------------------------------------------------------------------ public interface

/** The shop reached by right-clicking the tile: its object or its zone, with the player at the zone. */
export function shopAt(ctx: SimContext, mapId: string, tile: TilePos): ShopDef | undefined {
  const object = objectAt(ctx, mapId, tile);
  const map = ctx.maps.get(mapId);
  const zones = zonesAt(map, tile);
  for (const shop of ctx.content.shops.values()) {
    if (!shop.object || !shop.zone) continue;
    const onShop = object?.type === shop.object || zones.some((z) => z.type === shop.zone);
    if (onShop && ctx.state.player.mapId === mapId && isPlayerNearZone(ctx, shop.zone)) return shop;
  }
  return undefined;
}

/** Shops: opening hours, buying from fixed-price unlimited stock, selling for instant payment. */
export function createShopSystem(): System {
  let ctx: SimContext;

  const openShop = (): ShopDef | undefined => {
    const id = ctx.state.shop.open;
    return id ? ctx.content.shops.get(id) : undefined;
  };

  function close(): boolean {
    const id = ctx.state.shop.open;
    if (!id) return false;
    ctx.state.shop.open = null;
    ctx.commands.dispatch({ type: 'resume', reason: SHOP_PAUSE });
    ctx.events.emit('shopClosed', { shop: id });
    return true;
  }

  return {
    id: 'shop',
    init(c) {
      ctx = c;
      ctx.state.shop = { open: null };

      ctx.events.on('tileInteracted', ({ mapId, tile, outcome }) => {
        if (outcome.handled || ctx.state.shop.open) return;
        const shop = shopAt(ctx, mapId, tile);
        if (!shop) return;
        outcome.handled = true;
        if (!isShopOpenAt(shop, ctx.state.time.minute)) {
          ctx.events.emit('shopClosedNotice', { shop: shop.id, openMinute: shop.openMinute, closeMinute: shop.closeMinute });
          return;
        }
        ctx.state.shop.open = shop.id;
        ctx.commands.dispatch({ type: 'pause', reason: SHOP_PAUSE });
        ctx.events.emit('shopOpened', { shop: shop.id });
      });

      ctx.commands.register('closeShop', () => (close() ? OK : reject('shopNotOpen')));
      ctx.commands.register('openShop', ({ shop: id }) => {
        const shop = ctx.content.shops.get(id);
        if (!shop?.npc) return reject('unknownShop');
        if (ctx.state.shop.open) return reject('shopOpen');
        if (!isNpcNear(ctx, shop.npc)) return reject('tooFar');
        if (!isShopOpenAt(shop, ctx.state.time.minute)) return reject('shopClosed');
        ctx.state.shop.open = shop.id;
        ctx.commands.dispatch({ type: 'pause', reason: SHOP_PAUSE });
        ctx.events.emit('shopOpened', { shop: shop.id });
        return OK;
      });

      ctx.commands.register('buy', ({ item, count = 1 }) => {
        const shop = openShop();
        if (!shop) return reject('shopNotOpen');
        if (!Number.isInteger(count) || count <= 0) return reject('invalidCount');
        const price = buyPriceFor(ctx, shop, item);
        if (price === null) return reject('notForSale');
        const total = price * count;
        if (ctx.state.economy.money < total) return reject('notEnoughMoney');
        const onBuy = ctx.content.items.get(item)?.onBuy;
        if (onBuy) {
          // Delivered by another system (an animal moves into a home): one at a time, paid only if it worked.
          if (count !== 1) return reject('invalidCount');
          const delivered = ctx.commands.dispatch({ type: onBuy, item } as Command);
          if (!delivered.ok) return delivered;
        } else {
          if (!fitsAll(ctx.content, ctx.state.inventory.slots, [{ item, count }])) return reject('noRoom');
          giveItems(ctx, [{ item, count }]);
        }
        changeMoney(ctx, -total, 'buy');
        ctx.events.emit('itemBought', { shop: shop.id, item, count, price: total });
        return OK;
      });

      ctx.commands.register('sell', ({ slot, count }) => {
        const shop = openShop();
        if (!shop) return reject('shopNotOpen');
        const stack = ctx.state.inventory.slots[slot];
        if (!Number.isInteger(slot) || !stack) return reject('emptySlot');
        const price = sellPriceOf(ctx.content, stack.item);
        if (price === null) return reject('notSellable');
        const n = count ?? stack.count;
        if (!Number.isInteger(n) || n <= 0 || n > stack.count) return reject('invalidCount');
        const item = stack.item;
        takeFromSlot(ctx, slot, n);
        changeMoney(ctx, price * n, 'sell');
        ctx.events.emit('itemSold', { shop: shop.id, item, count: n, price: price * n });
        return OK;
      });

      ctx.events.on('dayStarted', close);
    },
  };
}
