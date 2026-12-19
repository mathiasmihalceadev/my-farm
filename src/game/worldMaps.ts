import type { Content } from '../content';
import { generateRegions, type MapSource, type TilesetJson } from '../sim';

/** How generated maps refer to the ground tileset (the same file the farm map uses). */
const TILESET_SOURCE = '../tilesets/ground.json';
const WORKER_TIMEOUT_MS = 20_000;

/** The ground tileset JSON, taken from the drawn maps (every map shares it). */
export function groundTileset(maps: readonly MapSource[]): TilesetJson {
  for (const m of maps) {
    const ts = m.tilesets?.[TILESET_SOURCE];
    if (ts) return ts as TilesetJson;
  }
  throw new Error('no map uses the ground tileset');
}

/**
 * The generated regions of a world, built in a Web Worker so the screen stays responsive; if workers are
 * not available (or fail), built here instead. Same seed, same maps, either way.
 */
export async function buildWorldMaps(content: Content, maps: readonly MapSource[], seed: number): Promise<MapSource[]> {
  if (content.regions.size === 0) return [];
  const tileset = groundTileset(maps);
  try {
    if (typeof Worker === 'undefined') throw new Error('no workers');
    const worker = new Worker(new URL('./worldgen.worker.ts', import.meta.url), { type: 'module' });
    try {
      return await new Promise<MapSource[]>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('world generation timed out')), WORKER_TIMEOUT_MS);
        worker.onmessage = (e: MessageEvent<{ ok: boolean; maps?: MapSource[]; error?: string }>) => {
          clearTimeout(timer);
          if (e.data.ok && e.data.maps) resolve(e.data.maps);
          else reject(new Error(e.data.error ?? 'world generation failed'));
        };
        worker.onerror = (e) => {
          clearTimeout(timer);
          reject(new Error(e.message || 'world worker failed'));
        };
        worker.postMessage({ seed, tileset, source: TILESET_SOURCE });
      });
    } finally {
      worker.terminate();
    }
  } catch (e) {
    console.warn('[my-farm] generating the world on the main thread:', e);
    return generateRegions(content, seed, tileset, TILESET_SOURCE);
  }
}
