/** Fixed logical resolution: 32x18 tiles of 16 px. */
export const GAME_WIDTH = 512;
export const GAME_HEIGHT = 288;
export const TILE = 16;

/** Registry keys shared by the scenes. */
export const REG = {
  sim: 'sim',
  i18n: 'i18n',
  content: 'content',
  zoom: 'zoom',
  /** Map files with their tilesets, to build a new simulation (new game, continue). */
  mapSources: 'mapSources',
  /** Maps generated for the running game (regions from the world seed), same shape as mapSources. */
  worldMaps: 'worldMaps',
  settings: 'settings',
  audio: 'audio',
  saves: 'saves',
  /** Day of the last save written in this session (null before the first). */
  lastSavedDay: 'save.lastDay',
  showGrid: 'debug.grid',
  showCollision: 'debug.collision',
} as const;

/** Depth bands. Y-sorted world objects use DEPTH.objects + their anchor y. */
export const DEPTH = {
  ground: 0,
  /** Tilled and wet soil, drawn from simulation state over the ground layer. */
  soil: 1,
  shadows: 5,
  /** Things lying flat on the ground (bridges, a camp's trodden ground): over shadows, under everyone. */
  flat: 5.5,
  target: 6,
  objects: 10,
  /** Rain tint and drops, under the night tint. */
  rain: 9_990,
  night: 10_000,
  lights: 10_001,
  debug: 20_000,
} as const;
