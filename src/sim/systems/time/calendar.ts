import type { Balance } from '../../../content/schema';

export interface CalendarDate {
  /** 1-based absolute day number. */
  day: number;
  /** 0-based weekday (0 = first day of the week, Monday). */
  weekday: number;
  /** 0-based season index (not shown in v0.1). */
  season: number;
  /** 1-based day within the season. */
  dayOfSeason: number;
  /** 1-based year. */
  year: number;
  /** v0.4: the moon's phase tonight. */
  moon: MoonPhase;
}

/** The moon's eight phases in order (v0.4 stage 4: the pricolici comes at full moon). */
export const MOON_PHASES = ['new', 'waxing-crescent', 'first-quarter', 'waxing-gibbous', 'full', 'waning-gibbous', 'last-quarter', 'waning-crescent'] as const;
export type MoonPhase = (typeof MOON_PHASES)[number];

/** The moon's phase on a day: one round every `moonDays` days, new on day 1 (`shift` days later with a shift). */
export function moonPhaseOf(day: number, time: Balance['time'], shift = 0): MoonPhase {
  const n = time.moonDays ?? 8;
  const i = ((((day - 1 + shift) % n) + n) % n) / n;
  return MOON_PHASES[Math.floor(i * MOON_PHASES.length)]!;
}

export function calendarOf(day: number, time: Balance['time'], moonShift = 0): CalendarDate {
  const index = Math.max(0, day - 1);
  const yearLength = time.seasons * time.daysPerSeason;
  return {
    day,
    weekday: index % time.weekdays,
    season: Math.floor(index / time.daysPerSeason) % time.seasons,
    dayOfSeason: (index % time.daysPerSeason) + 1,
    year: Math.floor(index / yearLength) + 1,
    moon: moonPhaseOf(day, time, moonShift),
  };
}

/** Minutes since midnight of the current day (may exceed 24h after midnight) to "HH:MM". */
export function formatClock(minute: number): string {
  const m = ((minute % 1440) + 1440) % 1440;
  const hh = Math.floor(m / 60);
  const mm = m % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}
