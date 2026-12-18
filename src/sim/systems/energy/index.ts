import type { SimContext, System } from '../../core/system';

export interface EnergyState {
  current: number;
  max: number;
}

declare module '../../core/types' {
  interface GameState {
    energy: EnergyState;
  }
  interface EventMap {
    energyChanged: { current: number; max: number };
  }
}

/** Player energy. Stage 1: restored on sleep, reduced after passing out. */
export function createEnergySystem(): System {
  let ctx: SimContext;
  return {
    id: 'energy',
    init(c) {
      ctx = c;
      const cfg = ctx.content.balance.energy;
      ctx.state.energy = { current: cfg.max, max: cfg.max };
      ctx.events.on('dayStarted', ({ cause }) => {
        const e = ctx.state.energy;
        e.current = cause === 'passOut' ? Math.round(e.max * cfg.passOutEnergyFraction) : e.max;
        ctx.events.emit('energyChanged', { current: e.current, max: e.max });
      });
    },
  };
}
