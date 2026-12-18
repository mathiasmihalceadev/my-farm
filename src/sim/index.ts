// Public entry point of the simulation. Nothing in src/sim may import Phaser or touch the DOM.
import type { Content } from '../content/schema';
import { Simulation } from './core/simulation';
import type { System } from './core/system';
import type { MapSource } from './systems/map/map';
import { createClearingSystem } from './systems/clearing';
import { createEconomySystem } from './systems/economy';
import { createEnergySystem } from './systems/energy';
import { createFarmingSystem } from './systems/farming';
import { createInventorySystem } from './systems/inventory';
import { createPlayerSystem } from './systems/player';
import { createTimeSystem } from './systems/time';
import { createToolsSystem } from './systems/tools';
import { createTreesSystem } from './systems/trees';
import { createWeatherSystem } from './systems/weather';
import { createWorldSystem } from './systems/world';

export { Simulation, SAVE_VERSION, STEP_MS } from './core/simulation';
export type { SimContext, System } from './core/system';
export * from './core/types';
export * from './systems/map/map';
export { calendarOf, formatClock, type CalendarDate, type DayChangeCause } from './systems/time';
export { targetTile, playerTile, frontTile, isAdjacent } from './systems/player';
export { objectAt, objectsOf, objectTile, isFreeGround, type WorldObject, type WorldState } from './systems/world';
export { countOf, type ItemStack, type GroundItem, type InventoryState } from './systems/inventory';
export { isSwinging, type ActionOutcome, type ToolAction } from './systems/tools';
export {
  cropStage,
  cropStageCount,
  isReady,
  rebuildSoil,
  soilAt,
  soilOf,
  tileKey,
  toolCharge,
  type CropState,
  type FarmingState,
  type SoilTile,
} from './systems/farming';
export { isWet, WEATHERS, type Weather, type WeatherState } from './systems/weather';

/** The systems of the game, in step order. New systems are appended here. */
export function defaultSystems(): System[] {
  return [
    createWorldSystem(),
    createPlayerSystem(),
    createTimeSystem(),
    createInventorySystem(),
    createToolsSystem(),
    createEnergySystem(),
    createEconomySystem(),
    createClearingSystem(),
    createTreesSystem(),
    createFarmingSystem(),
    createWeatherSystem(),
  ];
}

export function createSimulation(content: Content, maps: readonly MapSource[], seed?: number): Simulation {
  return new Simulation({ content, maps, systems: defaultSystems(), ...(seed === undefined ? {} : { seed }) });
}
