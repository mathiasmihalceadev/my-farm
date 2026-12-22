import type { Balance } from '../../../content/schema';

/**
 * Darkness 0..1 for a time of day: 0 until dusk (~18:00), rising to 1 at full
 * night (~21:00) and staying dark until the day ends; a new day starts light at 6:00.
 * The simulation's light and the night tint both use it.
 */
export function nightFactor(minute: number, cfg: Balance['dayNight']): number {
  if (minute <= cfg.duskStartMinute) return 0;
  if (minute >= cfg.nightFullMinute) return 1;
  const t = (minute - cfg.duskStartMinute) / (cfg.nightFullMinute - cfg.duskStartMinute);
  return t * t * (3 - 2 * t);
}
