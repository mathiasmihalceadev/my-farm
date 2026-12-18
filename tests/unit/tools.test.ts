import { describe, expect, it } from 'vitest';
import { hold, runSeconds, simOn, standOn, swing } from './helpers';

describe('tools and energy', () => {
  it('a swing costs the tool energy from balance.json at the moment of impact', () => {
    const sim = simOn(['S....', '.....']);
    standOn(sim, 1, 1);
    hold(sim, 'tool.hoe');
    expect(sim.dispatch({ type: 'useItem', tile: { x: 2, y: 1 } }).ok).toBe(true);
    expect(sim.state.energy.current).toBe(150);
    runSeconds(sim, sim.content.balance.tools.impactSeconds + 0.02);
    expect(sim.state.energy.current).toBe(148);
  });

  it('the scythe costs no energy', () => {
    const sim = simOn(['S....', '.....']);
    standOn(sim, 1, 1);
    hold(sim, 'tool.scythe');
    swing(sim, { x: 2, y: 1 });
    expect(sim.state.energy.current).toBe(150);
  });

  it('one swing at a time; the player cannot walk while swinging', () => {
    const sim = simOn(['S....', '.....', '.....']);
    standOn(sim, 1, 1);
    hold(sim, 'tool.axe');
    sim.dispatch({ type: 'move', dir: { x: 1, y: 0 } });
    expect(sim.dispatch({ type: 'useItem', tile: { x: 2, y: 1 } }).ok).toBe(true);
    expect(sim.dispatch({ type: 'useItem', tile: { x: 2, y: 1 } })).toEqual({ ok: false, reason: 'busy' });
    const x = sim.state.player.x;
    runSeconds(sim, 0.1);
    expect(sim.state.player.x).toBe(x);
    runSeconds(sim, sim.content.balance.tools.swingSeconds);
    expect(sim.state.player.x).toBeGreaterThan(x);
  });

  it('turns the player towards the tile and only reaches the 8 tiles around', () => {
    const sim = simOn(['S....', '.....', '.....']);
    standOn(sim, 1, 1, 'down');
    hold(sim, 'tool.axe');
    expect(sim.dispatch({ type: 'useItem', tile: { x: 3, y: 1 } })).toEqual({ ok: false, reason: 'outOfReach' });
    expect(sim.dispatch({ type: 'useItem', tile: { x: 1, y: 1 } })).toEqual({ ok: false, reason: 'outOfReach' });
    swing(sim, { x: 1, y: 0 });
    expect(sim.state.player.facing).toBe('up');
    swing(sim, { x: 0, y: 1 });
    expect(sim.state.player.facing).toBe('left');
  });

  it('at zero energy tools cannot be used and the player walks slowly', () => {
    const sim = simOn(['S.........', '..........']);
    standOn(sim, 1, 1);
    hold(sim, 'tool.axe');
    sim.dispatch({ type: 'debugSetEnergy', value: 1 });
    swing(sim, { x: 2, y: 1 });
    expect(sim.state.energy.current).toBe(0);
    expect(sim.dispatch({ type: 'useItem', tile: { x: 2, y: 1 } })).toEqual({ ok: false, reason: 'noEnergy' });

    const x0 = sim.state.player.x;
    sim.dispatch({ type: 'move', dir: { x: 1, y: 0 } });
    runSeconds(sim, 0.5);
    const slow = sim.state.player.x - x0;
    sim.dispatch({ type: 'debugSetEnergy', value: 150 });
    const x1 = sim.state.player.x;
    runSeconds(sim, 0.5);
    expect(sim.state.player.x - x1).toBeCloseTo(slow * 2, 0);
  });

  it('cannot use items with an empty slot or while paused', () => {
    const sim = simOn(['S....', '.....']);
    standOn(sim, 1, 1);
    sim.state.inventory.selected = 5;
    expect(sim.dispatch({ type: 'useItem', tile: { x: 2, y: 1 } })).toEqual({ ok: false, reason: 'noItem' });
    hold(sim, 'tool.axe');
    sim.dispatch({ type: 'pause', reason: 'menu' });
    expect(sim.dispatch({ type: 'useItem', tile: { x: 2, y: 1 } })).toEqual({ ok: false, reason: 'paused' });
  });

  it('eating food restores energy up to the max and uses one item', () => {
    const sim = simOn(['S....']);
    hold(sim, 'food.apple', 3, 4);
    sim.dispatch({ type: 'debugSetEnergy', value: 100 });
    expect(sim.dispatch({ type: 'eat' }).ok).toBe(true);
    expect(sim.state.energy.current).toBe(130);
    expect(sim.state.inventory.slots[4]!.count).toBe(2);
    sim.dispatch({ type: 'eat', slot: 4 });
    expect(sim.state.energy.current).toBe(150);
    sim.dispatch({ type: 'eat', slot: 4 });
    expect(sim.state.inventory.slots[4]).toBeNull();
  });

  it('only food can be eaten', () => {
    const sim = simOn(['S....']);
    expect(sim.dispatch({ type: 'eat', slot: 0 })).toEqual({ ok: false, reason: 'notFood' });
    expect(sim.dispatch({ type: 'eat', slot: 20 })).toEqual({ ok: false, reason: 'noItem' });
  });

  it('sleep restores energy after tool use', () => {
    const sim = simOn(['S....', '.....']);
    standOn(sim, 1, 1);
    hold(sim, 'tool.axe');
    swing(sim, { x: 2, y: 1 });
    sim.dispatch({ type: 'debugNextDay' });
    expect(sim.state.energy.current).toBe(150);
  });

  it('energy comes back slowly while no tool is used, never above the max', () => {
    const sim = simOn(['S....', '.....']);
    standOn(sim, 1, 1);
    hold(sim, 'tool.axe');
    swing(sim, { x: 2, y: 1 });
    expect(sim.state.energy.current).toBe(148);
    const { secondsPerTick } = sim.content.balance.time;
    const { regenPerTick, regenAfterIdleTicks } = sim.content.balance.energy;
    runSeconds(sim, secondsPerTick * (regenAfterIdleTicks + 1) + 0.05);
    expect(sim.state.energy.current).toBe(148 + regenPerTick);
    runSeconds(sim, secondsPerTick * 5);
    expect(sim.state.energy.current).toBe(150);
  });

  it('using a tool resets the rest timer', () => {
    const sim = simOn(['S....', '.....']);
    standOn(sim, 1, 1);
    hold(sim, 'tool.hoe');
    const { secondsPerTick } = sim.content.balance.time;
    swing(sim, { x: 2, y: 1 });
    runSeconds(sim, secondsPerTick * 0.9);
    swing(sim, { x: 2, y: 1 });
    runSeconds(sim, secondsPerTick * 0.9);
    expect(sim.state.energy.current).toBe(146);
  });
});
