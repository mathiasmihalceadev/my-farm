// Public entry point of the simulation. Nothing in src/sim may import Phaser or touch the DOM.
import type { Content } from '../content/schema';
import { Simulation } from './core/simulation';
import type { System } from './core/system';
import type { MapSource } from './systems/map/map';
import { createBuildingSystem } from './systems/building';
import { createClearingSystem } from './systems/clearing';
import { createCraftingSystem } from './systems/crafting';
import { createEconomySystem } from './systems/economy';
import { createEnergySystem } from './systems/energy';
import { createFarmingSystem } from './systems/farming';
import { createInventorySystem } from './systems/inventory';
import { createPlayerSystem } from './systems/player';
import { createAnimalsSystem } from './systems/animals';
import { createTravelSystem } from './systems/travel';
import { createSaveSystem, loadGame, type LoadResult } from './systems/save';
import { createShopSystem } from './systems/shop';
import { createStorageSystem } from './systems/storage';
import { createTasksSystem } from './systems/tasks';
import { createTimeSystem } from './systems/time';
import { createToolsSystem } from './systems/tools';
import { createTreesSystem } from './systems/trees';
import { createForageSystem } from './systems/forage';
import { createHazardsSystem } from './systems/hazards';
import { createExplorationSystem } from './systems/exploration';
import { createWeatherSystem } from './systems/weather';
import { createWorldSystem } from './systems/world';
import { createFishingSystem } from './systems/fishing';
import { createCookingSystem } from './systems/cooking';
import { createNpcsSystem } from './systems/npcs';
import { createPlacesSystem } from './systems/places';
import { createBeesSystem } from './systems/bees';
import { createSurprisesSystem } from './systems/surprises';
import { createWildlifeSystem } from './systems/wildlife';
import { createEncyclopediaSystem } from './systems/encyclopedia';
import { createFindsSystem } from './systems/finds';
import { createHealthSystem } from './systems/health';
import { createCombatSystem } from './systems/combat';
import { createEnemiesSystem } from './systems/enemies';
import { createHuntingSystem } from './systems/hunting';
import { createStorySystem } from './systems/story';
import { createSpotsSystem } from './systems/spots';
import { createQuestsSystem } from './systems/quests';
import { createRequestsSystem } from './systems/requests';
import { createPerksSystem } from './systems/perks';
import { createLightSystem } from './systems/light';
import { createFolkloreSystem } from './systems/folklore';
import { createHeartSystem } from './systems/heart';
import { createUndergroundSystem } from './systems/underground';
import { createOnboardingSystem } from './systems/onboarding';

export { Simulation, SAVE_VERSION, STEP_MS } from './core/simulation';
export type { SimContext, System } from './core/system';
export * from './core/types';
export * from './systems/map/map';
export { calendarOf, formatClock, moonPhase, moonPhaseOf, MOON_PHASES, type CalendarDate, type DayChangeCause, type MoonPhase } from './systems/time';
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
export { changeMoney, moneyOf } from './systems/economy';
export { fruitPlantOf, plantingProblem, treeForSeed } from './systems/trees';
export { forageFits, type ForageState } from './systems/forage';
export { fogGrid, isExplored, isFogged, type ExplorationState, type FogGrid } from './systems/exploration';
export { buyPriceFor, buyPriceOf, isShopOpenAt, sellPriceOf, shopAt, type ShopState } from './systems/shop';
export {
  animalAt,
  animalsOf,
  homeDoor,
  homeInfo,
  productOf,
  spriteOf,
  type Animal,
  type AnimalActivity,
  type AnimalsState,
  type HomeInfo,
} from './systems/animals';
export {
  CHUNK,
  GENERATOR_VERSION,
  areaAt,
  regionShape,
  generateRegion,
  generateRegions,
  type TilesetJson,
} from './systems/worldgen';
export { craftProblem, hasTag, inputCount, isRecipeKnown, resolveInputs, resolveItems, type CraftProblem, type CraftingState } from './systems/crafting';
export {
  heartsOf,
  isNpcNear,
  npcAt,
  scheduledNow,
  TALK_PAUSE,
  type Dialogue,
  type DialogueOption,
  type Line,
  type Mood,
  type NpcActor,
  type NpcsState,
} from './systems/npcs';
export { placeOfObject, placePosition, type PlaceQuestion, type PlacesState } from './systems/places';
export { revealArea } from './systems/exploration';
export { honeyAt } from './systems/bees';
export { type SurprisesState } from './systems/surprises';
export { wildAbout, startleWild, type WildActor, type WildMode, type WildlifeState } from './systems/wildlife';
export { WIND_DIRS, isHuntNight, noticeRadius, windFromVector, windRelation, type Gait, type HuntKill, type HuntingRules, type HuntingState, type WindRelation } from './systems/hunting';
export { categoryOf, type EncyclopediaState } from './systems/encyclopedia';
export { type FindsState } from './systems/finds';
export { healPlayer, hurtPlayer, isInvulnerable, type HealthState } from './systems/health';
export { drawPower, heldWeapon, isDrawing, isFighting, type CombatState, type Draw, type Projectile, type Swing } from './systems/combat';
export { hasPage, bossBeaten, currentChapter, recordBoss, type StoryState } from './systems/story';
export { canWade } from './systems/player';
export { spotOf, type SpotsState } from './systems/spots';
export { enemyAbout, enemyDefOf, enemyForm, enemyLook, rootMarks, type Enemy, type EnemyMode, type EnemiesState, type FallingRock } from './systems/enemies';
export { ieleNight, ieleRing, type HeartDebug, type HeartState, type Iele } from './systems/heart';
export {
  isRequestOfferable,
  isRequestReady,
  requestDaysLeft,
  requestMarker,
  requestProgress,
  type RequestEntry,
  type RequestStatus,
  type RequestsState,
} from './systems/requests';
export { perkKey, shopDiscount, type PerksState } from './systems/perks';
export { routineNow } from './systems/npcs';
export { isQuestActive, isQuestAvailable, isQuestReady, questMarker, questProgress, turnInNpc, type QuestProgress, type QuestsState } from './systems/quests';
export { COOKING_PAUSE, stationOfObject, type CookingState } from './systems/cooking';
export {
  castTarget,
  fishTable,
  isFishing,
  junkTable,
  rodOf,
  waterKindAt,
  type FishingAction,
  type FishingPhase,
  type FishingState,
  type FishRecord,
  type ReelState,
} from './systems/fishing';
export { chestItems, chestSlotsOf, isChestEmpty, openChest, type SlotRef, type StorageState } from './systems/storage';
export {
  connectionMask,
  gateOf,
  isGateVertical,
  isPlaceable,
  neighbourMask,
  pathAt,
  pathDefOf,
  pathsOf,
  placementFootprint,
  placementProblem,
  rebuildFloor,
  type BuildingState,
  type PlacementProblem,
} from './systems/building';
export { taskAmount, taskProgress, type TasksState } from './systems/tasks';
export {
  applySave,
  CHUNK_SIZE,
  chunkKey,
  mapDiff,
  FARM_V1_OFFSET,
  MIGRATIONS,
  migrateSave,
  parseSave,
  SAVE_FORMAT,
  SaveError,
  serializeGame,
  type ChunkSave,
  type LoadResult,
  type MapSave,
  type Migration,
  type SaveData,
} from './systems/save';

export { carriedLight, daylightOf, lightAt, type LightSample } from './systems/light';
export { gameMinute, isWarded, type FolkloreState } from './systems/folklore';
export { pitchDark, type UndergroundState } from './systems/underground';
export { currentStep, shownTutorial, type OnboardingState, type TutorialProgress } from './systems/onboarding';

/** The systems of the game, in step order. New systems are appended here. */
export function defaultSystems(): System[] {
  return [
    createWorldSystem(),
    createPlayerSystem(),
    // After the player moved: an exit under their feet takes them to the linked map.
    createTravelSystem(),
    createTimeSystem(),
    createInventorySystem(),
    createToolsSystem(),
    createEnergySystem(),
    createHealthSystem(),
    createEconomySystem(),
    // Before the player is sent home: passing out away from home loses part of the day's finds.
    createFindsSystem(),
    // Special places are set up before people choose where to stand.
    createPlacesSystem(),
    // The journal: after places (an old save gets the pages of the places it visited).
    createStorySystem(),
    // Spots to search fill the squares the special places left free.
    createSpotsSystem(),
    // People before everything that handles a right click: a person on a tile takes it.
    createNpcsSystem(),
    createQuestsSystem(),
    // Weekly requests and friendship perks (v0.4): after quests, so a quest offer comes first in a conversation.
    createRequestsSystem(),
    createPerksSystem(),
    // Before clearing, trees, farming and building: an animal on a tile takes the click, a home with animals resists pick-up.
    createAnimalsSystem(),
    // Before clearing and building: a hive full of honey is harvested, not picked up.
    createBeesSystem(),
    createClearingSystem(),
    createTreesSystem(),
    createForageSystem(),
    createHazardsSystem(),
    createWildlifeSystem(),
    // Light and folk protections (v0.4 stage 4): read by the enemies of the night.
    createLightSystem(),
    createFolkloreSystem(),
    // The deep cave (v0.4 stage 5): its pitch dark and webs; before the enemies, whose spit webs the farmer.
    createUndergroundSystem(),
    // After the player moved: swings, rolls and shots, then the enemies they hit.
    createCombatSystem(),
    createEnemiesSystem(),
    // Hunting: arrows that missed the enemies may strike game.
    createHuntingSystem(),
    // The heart of the Codru (v0.4 stage 6): the mist, the iele, the ending.
    createHeartSystem(),
    createExplorationSystem(),
    createFishingSystem(),
    createFarmingSystem(),
    createWeatherSystem(),
    // After the weather: a rainbow needs today's sun after yesterday's rain.
    createSurprisesSystem(),
    createShopSystem(),
    createCraftingSystem(),
    createCookingSystem(),
    // Storage before building: a chest with items vetoes the pick-up.
    createStorageSystem(),
    createBuildingSystem(),
    createEncyclopediaSystem(),
    createTasksSystem(),
    // Onboarding (v0.4): the opening story and the first-use tutorials, ticked by the other systems' events.
    createOnboardingSystem(),
    // Last: autosaveDue must come after every other system handled the new day.
    createSaveSystem(),
  ];
}

export function createSimulation(content: Content, maps: readonly MapSource[], seed?: number): Simulation {
  return new Simulation({ content, maps, systems: defaultSystems(), ...(seed === undefined ? {} : { seed }) });
}

/** Rebuilds a game from a save (JSON text or object) with the default systems. Throws SaveError. */
export function loadSavedGame(content: Content, maps: readonly MapSource[], save: unknown): LoadResult {
  return loadGame(content, maps, defaultSystems(), save);
}
