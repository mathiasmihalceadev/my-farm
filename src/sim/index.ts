// Public entry point of the simulation. Nothing in src/sim may import Phaser or touch the DOM.
import type { Content } from '../content/schema';
import { Simulation } from './core/simulation';
import type { System } from './core/system';
import type { MapSource } from './systems/map/map';
import { createEconomySystem } from './systems/economy';
import { createEnergySystem } from './systems/energy';
import { createPlayerSystem } from './systems/player';
import { createTimeSystem } from './systems/time';

export { Simulation, SAVE_VERSION, STEP_MS } from './core/simulation';
export type { SimContext, System } from './core/system';
export * from './core/types';
export * from './systems/map/map';
export { calendarOf, formatClock, type CalendarDate, type DayChangeCause } from './systems/time';
export { targetTile, playerTile, frontTile } from './systems/player';

/** The systems of the game, in step order. New systems are appended here. */
export function defaultSystems(): System[] {
  return [createPlayerSystem(), createTimeSystem(), createEnergySystem(), createEconomySystem()];
}

export function createSimulation(content: Content, maps: readonly MapSource[], seed?: number): Simulation {
  return new Simulation({ content, maps, systems: defaultSystems(), ...(seed === undefined ? {} : { seed }) });
}
