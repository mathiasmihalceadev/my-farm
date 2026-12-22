import type { Content } from '../../../content';
import type { Vec2 } from '../../core/types';

export type HuntingRules = NonNullable<Content['wildlife']['rules']['hunting']>;

/** How the farmer moves, loudest first. */
export type Gait = 'run' | 'walk' | 'sneak';
/** Where the farmer stands against the wind, seen from the animal. */
export type WindRelation = 'upwind' | 'downwind' | 'across';

/** The eight directions the wind can blow FROM, clockwise from north (index = `HuntingState.wind`). */
export const WIND_DIRS = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'] as const;

/** Unit vector pointing to where the wind comes from (screen axes: north is -y). */
export function windFromVector(dir: number): Vec2 {
  const a = (((dir % 8) + 8) % 8) * (Math.PI / 4);
  return { x: Math.sin(a), y: -Math.cos(a) };
}

/**
 * Upwind when the wind blows from the farmer toward the animal (it smells him), downwind when it
 * blows from the animal toward him, across otherwise. `cone`: cosine of the widest angle counted.
 */
export function windRelation(windFrom: number, farmer: Vec2, animal: Vec2, cone: number): WindRelation {
  const vx = animal.x - farmer.x;
  const vy = animal.y - farmer.y;
  const len = Math.hypot(vx, vy);
  if (len < 1e-6) return 'across';
  const from = windFromVector(windFrom);
  // the wind blows toward -from; how much the line farmer→animal goes with it
  const along = -(from.x * vx + from.y * vy) / len;
  if (along >= cone - 1e-9) return 'upwind';
  if (along <= -cone + 1e-9) return 'downwind';
  return 'across';
}

/** Night for the animals' eyes: from `nightFrom` past midnight to `nightTo`. */
export function isHuntNight(minute: number, d: HuntingRules['detect']): boolean {
  const m = ((minute % 1440) + 1440) % 1440;
  return d.nightFrom > d.nightTo ? m >= d.nightFrom || m < d.nightTo : m >= d.nightFrom && m < d.nightTo;
}

/** Tiles within which an animal notices the farmer: base × gait × wind × (night). */
export function noticeRadius(base: number, d: HuntingRules['detect'], o: { gait: Gait; wind: WindRelation; night: boolean }): number {
  return base * d[o.gait] * d[o.wind] * (o.night ? d.night : 1);
}
