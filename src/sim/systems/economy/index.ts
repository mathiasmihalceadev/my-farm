import type { SimContext, System } from '../../core/system';
import { OK, reject } from '../../core/types';

export interface EconomyState {
  money: number;
}

declare module '../../core/types' {
  interface GameState {
    economy: EconomyState;
  }
  interface CommandMap {
    /** Developer menu: adds coins (default balance.debug.money). */
    debugAddMoney: { amount?: number };
  }
  interface EventMap {
    moneyChanged: { money: number; delta: number; reason: string };
  }
}

export function moneyOf(ctx: SimContext): number {
  return ctx.state.economy.money;
}

/**
 * Adds (or, with a negative delta, spends) money. Returns false and changes nothing if
 * the player cannot afford a payment. `reason` tells listeners why (sell, buy, passOut, ...).
 */
export function changeMoney(ctx: SimContext, delta: number, reason: string): boolean {
  if (!Number.isInteger(delta)) throw new Error(`money delta must be an integer, got ${delta}`);
  const e = ctx.state.economy;
  if (e.money + delta < 0) return false;
  if (delta === 0) return true;
  e.money += delta;
  ctx.events.emit('moneyChanged', { money: e.money, delta, reason });
  return true;
}

/** Money lost when passing out: a fraction of the money, capped. */
export function passOutPenalty(money: number, fraction: number, max: number): number {
  return Math.min(max, Math.floor(Math.max(0, money) * fraction));
}

/** Money: start money, payments for other systems (shop, tasks), the pass-out penalty. */
export function createEconomySystem(): System {
  let ctx: SimContext;
  return {
    id: 'economy',
    init(c) {
      ctx = c;
      const cfg = ctx.content.balance.economy;
      ctx.state.economy = { money: cfg.startMoney };
      ctx.events.on('dayEnded', ({ cause }) => {
        if (cause !== 'passOut') return;
        const loss = passOutPenalty(ctx.state.economy.money, cfg.passOutMoneyLossFraction, cfg.passOutMoneyLossMax);
        if (loss > 0) changeMoney(ctx, -loss, 'passOut');
      });
      ctx.commands.register('debugAddMoney', ({ amount }) => {
        const value = amount ?? ctx.content.balance.debug.money;
        if (!Number.isInteger(value) || value <= 0) return reject('invalidAmount');
        changeMoney(ctx, value, 'debug');
        return OK;
      });
    },
  };
}
