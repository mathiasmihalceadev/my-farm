/// <reference lib="webworker" />
// Builds the generated regions of a world off the main thread (see src/game/worldMaps.ts).
import { loadContent } from '../content';
import { generateRegions, type TilesetJson } from '../sim/systems/worldgen';

self.onmessage = (e: MessageEvent<{ seed: number; tileset: TilesetJson; source: string }>) => {
  try {
    const { seed, tileset, source } = e.data;
    postMessage({ ok: true, maps: generateRegions(loadContent(), seed, tileset, source) });
  } catch (err) {
    postMessage({ ok: false, error: String(err) });
  }
};
