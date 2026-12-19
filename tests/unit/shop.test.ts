import { describe, expect, it } from 'vitest';
import { loadContent } from '../../src/content';
import { buyPriceOf, countOf, isShopOpenAt, sellPriceOf } from '../../src/sim';
import { farmPlaces, farmSim, interact, nextDay, record, standOn } from './helpers';

/** The cart tile the shop zone faces, and the path tile below it where the player stands. */
const { cart: CART, atCart: AT_CART } = farmPlaces();

function atCart(hour = 9) {
  const sim = farmSim();
  standOn(sim, AT_CART.x, AT_CART.y, 'up');
  const minutes = hour * 60 - sim.state.time.minute;
  if (minutes > 0) sim.dispatch({ type: 'debugAdvanceTime', minutes });
  return sim;
}

const slots = (sim: ReturnType<typeof farmSim>) => sim.state.inventory.slots;

describe('shop rules', () => {
  it('is open from 9:00 to 17:00', () => {
    const cart = loadContent().shops.get('shop.cart')!;
    expect(isShopOpenAt(cart, 8 * 60 + 50)).toBe(false);
    expect(isShopOpenAt(cart, 9 * 60)).toBe(true);
    expect(isShopOpenAt(cart, 16 * 60 + 50)).toBe(true);
    expect(isShopOpenAt(cart, 17 * 60)).toBe(false);
  });

  it('prices come from content: seeds, saplings and tools are bought, not sold', () => {
    const c = loadContent();
    const cart = c.shops.get('shop.cart')!;
    expect(buyPriceOf(c, cart, 'sapling.apple')).toBe(400);
    expect(buyPriceOf(c, cart, 'sapling.blackberry')).toBe(200);
    expect(buyPriceOf(c, cart, 'tool.pickaxe')).toBe(500);
    expect(buyPriceOf(c, cart, 'tool.scythe')).toBe(300);
    expect(buyPriceOf(c, cart, 'seed.radish')).toBe(20);
    expect(buyPriceOf(c, cart, 'food.apple')).toBeNull();
    expect(sellPriceOf(c, 'crop.radish')).toBe(35);
    expect(sellPriceOf(c, 'food.apple')).toBe(50);
    expect(sellPriceOf(c, 'item.wood')).toBe(2);
    expect(sellPriceOf(c, 'seed.radish')).toBeNull();
    expect(sellPriceOf(c, 'tool.axe')).toBeNull();
    expect(sellPriceOf(c, 'sapling.apple')).toBeNull();
  });
});

describe('cart shop', () => {
  it('starts with 500 coins', () => {
    expect(farmSim().state.economy.money).toBe(500);
  });

  it('right click on the cart before 9:00 shows the closed notice and does not open', () => {
    const sim = atCart(6);
    const notices = record(sim, 'shopClosedNotice');
    expect(interact(sim, CART).ok).toBe(true);
    expect(notices).toEqual([{ shop: 'shop.cart', openMinute: 540, closeMinute: 1020 }]);
    expect(sim.state.shop.open).toBeNull();
    expect(sim.paused).toBe(false);
  });

  it('opens during opening hours and pauses time until closed', () => {
    const sim = atCart(9);
    expect(interact(sim, CART).ok).toBe(true);
    expect(sim.state.shop.open).toBe('shop.cart');
    expect(sim.paused).toBe(true);
    const minute = sim.state.time.minute;
    for (let i = 0; i < 600; i++) sim.step();
    expect(sim.state.time.minute).toBe(minute);
    expect(sim.dispatch({ type: 'closeShop' }).ok).toBe(true);
    expect(sim.paused).toBe(false);
    expect(sim.state.shop.open).toBeNull();
  });

  it('is closed again from 17:00', () => {
    const sim = atCart(17);
    interact(sim, CART);
    expect(sim.state.shop.open).toBeNull();
  });

  it('only opens from the shop zone', () => {
    const sim = atCart(9);
    standOn(sim, 20, 7);
    expect(interact(sim, CART).ok).toBe(false);
    expect(sim.state.shop.open).toBeNull();
  });

  it('buying takes money and gives the item; fails without money or room', () => {
    const sim = atCart(9);
    interact(sim, CART);
    expect(sim.dispatch({ type: 'buy', item: 'sapling.blackberry' }).ok).toBe(true);
    expect(sim.state.economy.money).toBe(300);
    expect(countOf(slots(sim), 'sapling.blackberry')).toBe(1);
    expect(sim.dispatch({ type: 'buy', item: 'seed.radish', count: 5 }).ok).toBe(true);
    expect(sim.state.economy.money).toBe(200);
    expect(sim.dispatch({ type: 'buy', item: 'sapling.apple' })).toEqual({ ok: false, reason: 'notEnoughMoney' });
    expect(sim.state.economy.money).toBe(200);
    expect(sim.dispatch({ type: 'buy', item: 'food.apple' })).toEqual({ ok: false, reason: 'notForSale' });
    expect(sim.dispatch({ type: 'buy', item: 'seed.radish', count: 0 }).ok).toBe(false);

    // A full inventory takes no tool.
    sim.dispatch({ type: 'debugAddMoney', amount: 1000 });
    const inv = slots(sim);
    for (let i = 0; i < inv.length; i++) if (!inv[i]) inv[i] = { item: 'item.stone', count: 99 };
    expect(sim.dispatch({ type: 'buy', item: 'tool.scythe' })).toEqual({ ok: false, reason: 'noRoom' });
    // ...but tops up a stack that has room.
    expect(sim.dispatch({ type: 'buy', item: 'seed.radish' }).ok).toBe(true);
  });

  it('selling pays instantly; seeds and tools are not sellable', () => {
    const sim = atCart(9);
    const inv = slots(sim);
    inv[4] = { item: 'crop.radish', count: 3 };
    inv[5] = { item: 'seed.radish', count: 3 };
    inv[6] = { item: 'food.apple', count: 2 };
    interact(sim, CART);
    const sold = record(sim, 'itemSold');
    expect(sim.dispatch({ type: 'sell', slot: 4, count: 1 }).ok).toBe(true);
    expect(sim.state.economy.money).toBe(535);
    expect(sim.dispatch({ type: 'sell', slot: 4 }).ok).toBe(true);
    expect(sim.state.economy.money).toBe(605);
    expect(inv[4]).toBeNull();
    expect(sim.dispatch({ type: 'sell', slot: 6 }).ok).toBe(true);
    expect(sim.state.economy.money).toBe(705);
    expect(sold.map((e) => e.price)).toEqual([35, 70, 100]);
    expect(sim.dispatch({ type: 'sell', slot: 5 })).toEqual({ ok: false, reason: 'notSellable' });
    expect(sim.dispatch({ type: 'sell', slot: 1 })).toEqual({ ok: false, reason: 'notSellable' }); // the axe
    expect(sim.dispatch({ type: 'sell', slot: 4 })).toEqual({ ok: false, reason: 'emptySlot' });
    expect(sim.dispatch({ type: 'sell', slot: 6, count: 9 }).ok).toBe(false);
  });

  it('buying and selling need the shop window open', () => {
    const sim = atCart(9);
    slots(sim)[4] = { item: 'crop.radish', count: 3 };
    expect(sim.dispatch({ type: 'buy', item: 'seed.radish' })).toEqual({ ok: false, reason: 'shopNotOpen' });
    expect(sim.dispatch({ type: 'sell', slot: 4 })).toEqual({ ok: false, reason: 'shopNotOpen' });
    expect(sim.dispatch({ type: 'closeShop' }).ok).toBe(false);
  });

  it('a new day closes the shop', () => {
    const sim = atCart(9);
    interact(sim, CART);
    nextDay(sim);
    expect(sim.state.shop.open).toBeNull();
    expect(sim.paused).toBe(false);
  });

  it('money cannot go below zero; the developer menu adds money', () => {
    const sim = farmSim();
    sim.dispatch({ type: 'debugAddMoney' });
    expect(sim.state.economy.money).toBe(1500);
    expect(sim.dispatch({ type: 'debugAddMoney', amount: -5 }).ok).toBe(false);
  });
});
