import type { SimContext, System } from '../../core/system';
import { OK, reject } from '../../core/types';

export const WEATHERS = ['sunny', 'rain'] as const;
export type Weather = (typeof WEATHERS)[number];

export interface WeatherState {
  /** Weather of the current day. */
  today: Weather;
}

declare module '../../core/types' {
  interface GameState {
    weather: WeatherState;
  }
  interface CommandMap {
    /** Developer menu: force today's weather. */
    debugSetWeather: { weather: Weather };
  }
  interface EventMap {
    /** Today's weather was decided (day start) or forced (debug). `wet`: the sky waters the soil. */
    weatherChanged: { day: number; weather: Weather; wet: boolean; cause: 'dayStart' | 'debug' };
  }
}

/** True if this weather waters every tilled tile. */
export function isWet(weather: Weather): boolean {
  return weather === 'rain';
}

/** Weather: sunny or rain, rolled with the seeded RNG at the start of each day. */
export function createWeatherSystem(): System {
  let ctx: SimContext;

  function set(weather: Weather, cause: 'dayStart' | 'debug'): void {
    ctx.state.weather.today = weather;
    ctx.events.emit('weatherChanged', { day: ctx.state.time.day, weather, wet: isWet(weather), cause });
  }

  return {
    id: 'weather',
    init(c) {
      ctx = c;
      const cfg = ctx.content.balance.weather;
      ctx.state.weather = { today: cfg.firstDayWeather };
      ctx.events.on('dayStarted', () => set(ctx.rng.chance(cfg.rainChance) ? 'rain' : 'sunny', 'dayStart'));
      ctx.commands.register('debugSetWeather', ({ weather }) => {
        if (!WEATHERS.includes(weather)) return reject('unknownWeather');
        set(weather, 'debug');
        return OK;
      });
    },
  };
}
