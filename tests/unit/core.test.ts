import { describe, expect, it, vi } from 'vitest';
import { FixedStepClock } from '../../src/sim/core/clock';
import { CommandBus } from '../../src/sim/core/commands';
import { EventBus } from '../../src/sim/core/events';
import { Rng } from '../../src/sim/core/rng';
import { OK } from '../../src/sim';
import { simOn } from './helpers';

describe('Rng', () => {
  it('is deterministic for a seed and resumes from saved state', () => {
    const a = new Rng(Rng.createState(42));
    const b = new Rng(Rng.createState(42));
    const seqA = [a.next(), a.next(), a.next()];
    expect([b.next(), b.next(), b.next()]).toEqual(seqA);
    const saved = JSON.parse(JSON.stringify(a.state));
    const resumed = new Rng(saved);
    expect(resumed.next()).toBe(a.next());
  });

  it('int stays in range and pick returns members', () => {
    const r = new Rng(Rng.createState(7));
    for (let i = 0; i < 500; i++) {
      const v = r.int(1, 3);
      expect(v).toBeGreaterThanOrEqual(1);
      expect(v).toBeLessThanOrEqual(3);
    }
    expect(['a', 'b']).toContain(r.pick(['a', 'b']));
    expect(() => r.pick([])).toThrow();
  });
});

describe('EventBus', () => {
  it('delivers to listeners until unsubscribed', () => {
    const bus = new EventBus();
    const fn = vi.fn();
    const off = bus.on('resumed', fn);
    bus.emit('resumed', {});
    off();
    bus.emit('resumed', {});
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('CommandBus', () => {
  it('rejects unknown commands and duplicate handlers', () => {
    const bus = new CommandBus();
    expect(bus.dispatch({ type: 'pause', reason: 'x' })).toEqual({ ok: false, reason: 'unknownCommand' });
    bus.register('pause', () => OK);
    expect(() => bus.register('pause', () => OK)).toThrow();
    expect(bus.dispatch({ type: 'pause', reason: 'x' }).ok).toBe(true);
  });
});

describe('FixedStepClock', () => {
  it('runs whole steps and carries the remainder', () => {
    const clock = new FixedStepClock(10);
    const step = vi.fn();
    expect(clock.advance(25, step)).toBe(2);
    expect(clock.advance(5, step)).toBe(1);
    expect(step).toHaveBeenCalledTimes(3);
  });

  it('drops the backlog after a long stall', () => {
    const clock = new FixedStepClock(10, 5);
    const step = vi.fn();
    expect(clock.advance(10_000, step)).toBe(5);
    expect(clock.advance(10, step)).toBe(1);
  });
});

describe('pause', () => {
  it('stops the simulation until every reason is resumed', () => {
    const sim = simOn(['#####', '#.S.#', '#####']);
    const events: string[] = [];
    sim.events.on('paused', () => events.push('paused'));
    sim.events.on('resumed', () => events.push('resumed'));
    sim.dispatch({ type: 'pause', reason: 'menu' });
    sim.dispatch({ type: 'pause', reason: 'dialog' });
    const before = sim.state.time.tickProgress;
    sim.update(1000);
    expect(sim.state.time.tickProgress).toBe(before);
    sim.dispatch({ type: 'resume', reason: 'menu' });
    expect(sim.paused).toBe(true);
    sim.dispatch({ type: 'resume', reason: 'dialog' });
    expect(sim.paused).toBe(false);
    expect(sim.dispatch({ type: 'resume', reason: 'dialog' }).ok).toBe(false);
    expect(events).toEqual(['paused', 'paused', 'resumed']);
  });

  it('emits commandRejected for invalid commands', () => {
    const sim = simOn(['#####', '#.S.#', '#####']);
    const fn = vi.fn();
    sim.events.on('commandRejected', fn);
    sim.dispatch({ type: 'resume', reason: 'nothing' });
    expect(fn).toHaveBeenCalledWith({ command: 'resume', reason: 'notPaused' });
  });
});
