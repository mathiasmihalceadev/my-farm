import Phaser from 'phaser';
import type { Content } from '../content';
import { createSimulation, loadSavedGame, serializeGame, type MapSource, type SaveData, type Simulation } from '../sim';
import type { AudioDirector } from './audio';
import { REG } from './config';
import { buildWorldMaps } from './worldMaps';
import type { SaveStore } from './saveStore';
import type { SettingsStore } from './settings';

/** Shared services, created once by the Boot scene and kept in the game registry. */
export function services(scene: Phaser.Scene) {
  const r = scene.registry;
  return {
    content: r.get(REG.content) as Content,
    maps: r.get(REG.mapSources) as MapSource[],
    settings: r.get(REG.settings) as SettingsStore,
    audio: r.get(REG.audio) as AudioDirector,
    saves: r.get(REG.saves) as SaveStore,
  };
}

/** `?seed=<n>` fixes the RNG seed of a new game (reproducible bugs and tests). */
function seedFromUrl(): number | undefined {
  const n = Number(new URLSearchParams(location.search).get('seed'));
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

/** Writes the game to the save slot. Resolves to the saved day, or rejects if no storage worked. */
export async function saveGame(scene: Phaser.Scene, sim: Simulation): Promise<number> {
  const data: SaveData = serializeGame(sim, new Date().toISOString());
  await services(scene).saves.write(JSON.stringify(data));
  scene.registry.set(REG.lastSavedDay, data.global.time?.day ?? sim.state.time.day);
  return sim.state.time.day;
}

/** Starts World and UI on a simulation; autosaves after sleeping and passing out. */
function enter(scene: Phaser.Scene, sim: Simulation, isNew: boolean): void {
  scene.registry.set(REG.sim, sim);
  scene.registry.set(REG.lastSavedDay, null);
  // Saving only needs the game-wide registry, so the scene that started the game may be gone by then.
  sim.events.on('autosaveDue', () => {
    saveGame(scene, sim).catch((e: unknown) => console.error('[my-farm] autosave failed', e));
  });
  services(scene).audio.setMode('game');
  scene.scene.start('World');
  scene.scene.launch('UI', { newGame: isNew });
}

/** A new world seed: from the URL, else random (a non-negative 31-bit integer, as saves store it). */
function newSeed(): number {
  return seedFromUrl() ?? Math.floor(Math.random() * 0x7fffffff);
}

/** Generates the world's regions for the seed, remembers them for the scenes, and returns every map. */
async function worldFor(scene: Phaser.Scene, seed: number): Promise<MapSource[]> {
  const { content, maps } = services(scene);
  const generated = await buildWorldMaps(content, maps, seed);
  scene.registry.set(REG.worldMaps, generated);
  return [...maps, ...generated];
}

export async function startNewGame(scene: Phaser.Scene): Promise<void> {
  const { content } = services(scene);
  const seed = newSeed();
  const maps = await worldFor(scene, seed);
  enter(scene, createSimulation(content, maps, seed), true);
}

/** The world seed a save was made with, or null if the text is not a save. */
function seedOfSave(saveText: string): number | null {
  try {
    const seed = (JSON.parse(saveText) as { seed?: unknown }).seed;
    return Number.isInteger(seed) && (seed as number) >= 0 ? (seed as number) : null;
  } catch {
    return null;
  }
}

/** Loads the save text and enters the game. Rejects with SaveError if the save cannot be used. */
export async function continueGame(scene: Phaser.Scene, saveText: string): Promise<void> {
  const { content, maps: drawn } = services(scene);
  const seed = seedOfSave(saveText);
  // Rebuild the generated maps from the save's seed before its changes are applied to them.
  const maps = seed === null ? drawn : await worldFor(scene, seed);
  const { sim, warnings } = loadSavedGame(content, maps, saveText);
  if (warnings.length) console.warn('[my-farm] save loaded with changes:', warnings);
  enter(scene, sim, false);
}

/** Back to the title screen (call from the UI scene); the day since the last sleep is lost. */
export function quitToTitle(scene: Phaser.Scene): void {
  services(scene).audio.setMode('title');
  scene.registry.set(REG.sim, null);
  scene.scene.stop('World');
  scene.scene.start('Title');
}

/** Offers the saved game as a file download. Returns false if there is no save. */
export async function exportSave(scene: Phaser.Scene): Promise<boolean> {
  const text = await services(scene).saves.read();
  if (!text) return false;
  let day = 0;
  try {
    day = Number((JSON.parse(text) as SaveData).global.time?.day ?? 0);
  } catch {
    // name without the day
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = day > 0 ? `my-farm-day-${day}.json` : 'my-farm-save.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

/** Lets the player pick a save file; resolves to its text, or null if cancelled. */
export function pickSaveFile(): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.style.display = 'none';
    input.dataset.myFarm = 'import';
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      input.remove();
      if (!file) return resolve(null);
      file.text().then(resolve, () => resolve(null));
    });
    input.addEventListener('cancel', () => {
      input.remove();
      resolve(null);
    });
    document.body.appendChild(input);
    input.click();
  });
}

/** Toggles fullscreen and remembers the choice. */
export function toggleFullscreen(scene: Phaser.Scene): void {
  const settings = services(scene).settings;
  if (scene.scale.isFullscreen) {
    scene.scale.stopFullscreen();
    settings.update({ fullscreen: false });
  } else {
    scene.scale.startFullscreen();
    settings.update({ fullscreen: true });
  }
}

/**
 * Game-wide hooks installed once: remembered fullscreen is entered on the first click
 * (browsers refuse it without a user gesture); leaving fullscreen by the browser's own
 * means is remembered too.
 */
export function installFullscreenPreference(game: Phaser.Game, settings: SettingsStore): void {
  const onFirstClick = () => {
    if (settings.value.fullscreen && !game.scale.isFullscreen) game.scale.startFullscreen();
  };
  game.canvas.addEventListener('pointerup', onFirstClick, { once: true });
  game.scale.on(Phaser.Scale.Events.ENTER_FULLSCREEN, () => lockEscape(true));
  game.scale.on(Phaser.Scale.Events.LEAVE_FULLSCREEN, () => {
    lockEscape(false);
    settings.update({ fullscreen: false });
  });
}

/** The Keyboard Lock API (Chromium browsers); absent elsewhere. */
type KeyboardLock = { lock?: (keys?: string[]) => Promise<void>; unlock?: () => void };

/**
 * In fullscreen, asks the browser to hand Esc to the game (it then closes the map or a book instead of
 * leaving fullscreen; holding Esc still leaves). Only Chromium browsers offer it, and only when the game
 * is the top page, not inside a frame: elsewhere the request fails quietly and Backspace does Esc's job.
 */
function lockEscape(on: boolean): void {
  const kb = (navigator as Navigator & { keyboard?: KeyboardLock }).keyboard;
  try {
    if (on) kb?.lock?.(['Escape'])?.catch(() => undefined);
    else kb?.unlock?.();
  } catch {
    // not offered here
  }
}
