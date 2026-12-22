import { describe, expect, it, vi } from 'vitest';
import { calendarOf, formatClock } from '../../src/sim';
import { loadContent } from '../../src/content';
import { runSeconds, simOn } from './helpers';

const ROOM = ['#######', '###D###', '#..S..#', '#.....#', '#.....#', '#######'];
const time = loadContent().balance.time;

describe('time: clock', () => {
  it('starts on day 1 at 6:00', () => {
    const sim = simOn(ROOM);
    expect(sim.state.time.day).toBe(1);
    expect(formatClock(sim.state.time.minute)).toBe('06:00');
  });

  it('advances 10 game minutes every 7 real seconds', () => {
    const sim = simOn(ROOM);
    const ticks = vi.fn();
    sim.events.on('timeTick', ticks);
    runSeconds(sim, 6.9);
    expect(sim.state.time.minute).toBe(360);
    runSeconds(sim, 0.1);
    expect(sim.state.time.minute).toBe(370);
    runSeconds(sim, 70);
    expect(sim.state.time.minute).toBe(470);
    expect(ticks).toHaveBeenCalledTimes(11);
  });

  it('is frame-rate independent through update()', () => {
    const a = simOn(ROOM);
    const b = simOn(ROOM);
    for (let i = 0; i < 700; i++) a.update(1000 / 60);
    for (let i = 0; i < 350; i++) b.update(1000 / 30);
    expect(a.state.time.minute).toBe(b.state.time.minute);
  });

  it('time scale speeds the clock up', () => {
    const sim = simOn(ROOM);
    expect(sim.dispatch({ type: 'setTimeScale', scale: 20 }).ok).toBe(true);
    runSeconds(sim, 7);
    expect(sim.state.time.minute).toBe(360 + 200);
    expect(sim.dispatch({ type: 'setTimeScale', scale: 0 }).ok).toBe(false);
  });

  it('does not advance while paused', () => {
    const sim = simOn(ROOM);
    sim.dispatch({ type: 'pause', reason: 'menu' });
    runSeconds(sim, 60);
    expect(sim.state.time.minute).toBe(360);
    sim.dispatch({ type: 'resume', reason: 'menu' });
    runSeconds(sim, 7);
    expect(sim.state.time.minute).toBe(370);
  });
});

describe('time: day rollover', () => {
  it('passes 1:50 to 2:00 and rolls over to the next day at 6:00', () => {
    const sim = simOn(ROOM);
    const started = vi.fn();
    sim.events.on('dayStarted', started);
    sim.dispatch({ type: 'debugAdvanceTime', minutes: 1550 - 360 });
    expect(formatClock(sim.state.time.minute)).toBe('01:50');
    expect(sim.state.time.day).toBe(1);
    runSeconds(sim, 7);
    expect(sim.state.time.day).toBe(2);
    expect(sim.state.time.minute).toBe(time.dayStartMinute);
    expect(started).toHaveBeenCalledWith({ day: 2, cause: 'passOut' });
  });

  it('debugAdvanceTime stops at the day boundary', () => {
    const sim = simOn(ROOM);
    sim.dispatch({ type: 'debugAdvanceTime', minutes: 5000 });
    expect(sim.state.time.day).toBe(2);
    expect(sim.state.time.minute).toBe(360);
  });

  it('debugNextDay starts the next day', () => {
    const sim = simOn(ROOM);
    sim.dispatch({ type: 'debugAdvanceTime', minutes: 60 });
    sim.dispatch({ type: 'debugNextDay' });
    expect(sim.state.time.day).toBe(2);
    expect(sim.state.time.minute).toBe(360);
  });
});

describe('time: sleep', () => {
  it('sleeping at the door ends the day, restores energy and emits dayStarted', () => {
    const sim = simOn(ROOM);
    const events: string[] = [];
    sim.events.on('dayEnded', (e) => events.push(`ended:${e.day}:${e.cause}`));
    sim.events.on('dayStarted', (e) => events.push(`started:${e.day}:${e.cause}`));
    sim.state.energy.current = 10;
    sim.dispatch({ type: 'debugAdvanceTime', minutes: 600 });
    expect(sim.dispatch({ type: 'sleep' }).ok).toBe(true);
    expect(sim.state.time.day).toBe(2);
    expect(sim.state.time.minute).toBe(360);
    expect(sim.state.energy.current).toBe(sim.state.energy.max);
    expect(sim.state.economy.money).toBe(500);
    expect(events).toEqual(['ended:1:sleep', 'started:2:sleep']);
  });

  it('cannot sleep away from the door', () => {
    const sim = simOn(ROOM);
    sim.state.player.y += 32;
    expect(sim.dispatch({ type: 'sleep' })).toEqual({ ok: false, reason: 'notAtDoor' });
    expect(sim.state.time.day).toBe(1);
  });
});

describe('time: pass-out', () => {
  it('loses 10% of money, wakes at home with reduced energy', () => {
    const sim = simOn(ROOM);
    sim.state.economy.money = 1234;
    sim.state.player.x += 24;
    sim.state.player.y += 24;
    const money = vi.fn();
    sim.events.on('moneyChanged', money);
    sim.dispatch({ type: 'debugAdvanceTime', minutes: 1560 - 360 });
    expect(sim.state.economy.money).toBe(1234 - 123);
    expect(money).toHaveBeenCalledWith({ money: 1111, delta: -123, reason: 'passOut' });
    expect(sim.state.energy.current).toBe(75);
    expect({ x: sim.state.player.x, y: sim.state.player.y }).toEqual({ x: 56, y: 44 });
    expect(sim.state.player.facing).toBe('down');
  });

  it('caps the money loss at 1000', () => {
    const sim = simOn(ROOM);
    sim.state.economy.money = 50_000;
    sim.dispatch({ type: 'debugAdvanceTime', minutes: 1200 });
    expect(sim.state.economy.money).toBe(49_000);
  });
});

describe('calendar', () => {
  it('numbers weekdays and is ready for 4 seasons of 28 days', () => {
    expect(calendarOf(1, time)).toEqual({ day: 1, weekday: 0, season: 0, dayOfSeason: 1, year: 1, moon: 'new' });
    expect(calendarOf(8, time).weekday).toBe(0);
    expect(calendarOf(29, time)).toMatchObject({ season: 1, dayOfSeason: 1 });
    expect(calendarOf(113, time)).toMatchObject({ season: 0, year: 2 });
  });

  it('formats clock times past midnight', () => {
    expect(formatClock(1500)).toBe('01:00');
    expect(formatClock(1265)).toBe('21:05');
  });
});
