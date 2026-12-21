import type { SimContext, System } from '../../core/system';
import { OK, reject } from '../../core/types';
import { takeFromSlot } from '../inventory';

export interface EnergyState {
  current: number;
  max: number;
  /** Clock ticks since the last tool use; energy slowly comes back while resting. */
  restedTicks: number;
}

declare module '../../core/types' {
  interface GameState {
    energy: EnergyState;
  }
  interface CommandMap {
    /** Right click with food selected (or on food in the inventory). Default slot: the selected one. */
    eat: { slot?: number };
    debugSetEnergy: { value: number };
  }
  interface EventMap {
    energyChanged: { current: number; max: number };
    itemEaten: { item: string; energy: number };
  }
}

/** Sets the player's energy (a blessing fills it). */
export function setEnergy(ctx: SimContext, value: number): void {
  const e = ctx.state.energy;
  const next = Math.max(0, Math.min(e.max, value));
  if (next === e.current) return;
  e.current = next;
  ctx.events.emit('energyChanged', { current: e.current, max: e.max });
}

/** Player energy: spent by tools, restored by food, sleep and slowly by resting; reduced after passing out. */
export function createEnergySystem(): System {
  let ctx: SimContext;

  function set(value: number): void {
    const e = ctx.state.energy;
    const next = Math.max(0, Math.min(e.max, value));
    if (next === e.current) return;
    e.current = next;
    ctx.events.emit('energyChanged', { current: e.current, max: e.max });
  }

  return {
    id: 'energy',
    init(c) {
      ctx = c;
      const cfg = ctx.content.balance.energy;
      ctx.state.energy = { current: cfg.max, max: cfg.max, restedTicks: 0 };
      ctx.events.on('dayStarted', ({ cause }) => {
        const e = ctx.state.energy;
        e.current = cause === 'passOut' ? Math.round(e.max * cfg.passOutEnergyFraction) : e.max;
        ctx.events.emit('energyChanged', { current: e.current, max: e.max });
      });
      ctx.events.on('toolUsed', ({ energyCost }) => {
        ctx.state.energy.restedTicks = 0;
        if (energyCost > 0) set(ctx.state.energy.current - energyCost);
      });
      // running tires you like tool work: it costs energy and pauses the slow regeneration
      ctx.events.on('playerExerted', ({ energyCost }) => {
        ctx.state.energy.restedTicks = 0;
        if (energyCost > 0) set(ctx.state.energy.current - energyCost);
      });
      ctx.events.on('timeTick', () => {
        const e = ctx.state.energy;
        e.restedTicks += 1;
        if (e.restedTicks > cfg.regenAfterIdleTicks && cfg.regenPerTick > 0) set(e.current + cfg.regenPerTick);
      });

      ctx.commands.register('eat', ({ slot }) => {
        const inv = ctx.state.inventory;
        const i = slot ?? inv.selected;
        const stack = inv.slots[i];
        if (!stack) return reject('noItem');
        const def = ctx.content.items.get(stack.item);
        if (!def?.energy) return reject('notFood');
        if (!takeFromSlot(ctx, i, 1)) return reject('noItem');
        ctx.events.emit('itemEaten', { item: def.id, energy: def.energy });
        set(ctx.state.energy.current + def.energy);
        return OK;
      });
      ctx.commands.register('debugSetEnergy', ({ value }) => {
        if (!Number.isFinite(value)) return reject('invalidValue');
        set(value);
        return OK;
      });
    },
  };
}
