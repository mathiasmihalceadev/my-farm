import type { SimContext, System } from '../../core/system';
import { OK, reject } from '../../core/types';
import { isPlayerNearZone } from '../player';

export type DayChangeCause = 'sleep' | 'passOut' | 'debug' | 'camp';

export interface TimeState {
  /** 1-based day counter. */
  day: number;
  /** Minutes since midnight of the current day; runs past 1440 until dayEndMinute. */
  minute: number;
  /** Real seconds accumulated towards the next tick. */
  tickProgress: number;
  /** Debug time speed multiplier. */
  timeScale: number;
}

declare module '../../core/types' {
  interface GameState {
    time: TimeState;
  }
  interface CommandMap {
    sleep: NoPayload;
    /** Sleep out in the forest (at the abandoned camp): the next day starts there and the game is not saved. */
    sleepOutside: NoPayload;
    debugAdvanceTime: { minutes: number };
    debugNextDay: NoPayload;
    setTimeScale: { scale: number };
  }
  interface EventMap {
    timeTick: { day: number; minute: number };
    dayEnded: { day: number; cause: DayChangeCause };
    dayStarted: { day: number; cause: DayChangeCause };
    timeScaleChanged: { scale: number };
  }
}

/** Clock and calendar: ticks, day rollover, sleep and passing out. */
export function createTimeSystem(): System {
  let ctx: SimContext;

  const cfg = () => ctx.content.balance.time;

  function endDay(cause: DayChangeCause): void {
    const t = ctx.state.time;
    ctx.events.emit('dayEnded', { day: t.day, cause });
    t.day += 1;
    t.minute = cfg().dayStartMinute;
    t.tickProgress = 0;
    ctx.events.emit('dayStarted', { day: t.day, cause });
  }

  /** Advances the clock by one tick; passes out at the end of the day. */
  function tick(): void {
    const t = ctx.state.time;
    t.minute += cfg().minutesPerTick;
    ctx.events.emit('timeTick', { day: t.day, minute: t.minute });
    if (t.minute >= cfg().dayEndMinute) endDay('passOut');
  }

  return {
    id: 'time',
    init(c) {
      ctx = c;
      ctx.state.time = { day: 1, minute: cfg().dayStartMinute, tickProgress: 0, timeScale: 1 };

      ctx.commands.register('sleep', () => {
        if (!isPlayerNearZone(ctx, 'door')) return reject('notAtDoor');
        endDay('sleep');
        return OK;
      });
      // health ran out (a fight): the day ends as if the player passed out at midnight
      ctx.events.on('playerFainted', () => endDay('passOut'));
      ctx.commands.register('sleepOutside', () => {
        endDay('camp');
        return OK;
      });
      ctx.commands.register('debugAdvanceTime', ({ minutes }) => {
        if (!(minutes > 0)) return reject('invalidMinutes');
        const ticks = Math.ceil(minutes / cfg().minutesPerTick);
        const day = ctx.state.time.day;
        for (let i = 0; i < ticks && ctx.state.time.day === day; i++) tick();
        return OK;
      });
      ctx.commands.register('debugNextDay', () => {
        endDay('debug');
        return OK;
      });
      ctx.commands.register('setTimeScale', ({ scale }) => {
        if (!(scale > 0) || scale > 1000) return reject('invalidScale');
        ctx.state.time.timeScale = scale;
        ctx.events.emit('timeScaleChanged', { scale });
        return OK;
      });
    },
    step(c, dt) {
      const t = c.state.time;
      t.tickProgress += dt * t.timeScale;
      const per = cfg().secondsPerTick;
      while (t.tickProgress >= per - 1e-9) {
        t.tickProgress = Math.max(0, t.tickProgress - per);
        tick();
      }
    },
  };
}

export { calendarOf, formatClock, type CalendarDate } from './calendar';
