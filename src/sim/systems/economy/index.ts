import type { SimContext, System } from '../../core/system';

export interface EconomyState {
  money: number;
}

declare module '../../core/types' {
  interface GameState {
    economy: EconomyState;
  }
  interface EventMap {
    moneyChanged: { money: number; delta: number; reason: string };
  }
}

/** Money lost when passing out: a fraction of the money, capped. */
export function passOutPenalty(money: number, fraction: number, max: number): number {
  return Math.min(max, Math.floor(Math.max(0, money) * fraction));
}

/** Money. Stage 1: start money and the pass-out penalty. */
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
        if (loss <= 0) return;
        ctx.state.economy.money -= loss;
        ctx.events.emit('moneyChanged', { money: ctx.state.economy.money, delta: -loss, reason: 'passOut' });
      });
    },
  };
}
