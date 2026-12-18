import type { System } from '../../core/system';
import type { DayChangeCause } from '../time';

declare module '../../core/types' {
  interface EventMap {
    /**
     * A new day started after sleeping or passing out and every system has handled it:
     * the presentation serializes the game now (serializeGame) and stores it.
     */
    autosaveDue: { day: number; cause: DayChangeCause };
  }
}

/** Decides when the game is saved: after sleep and after passing out (never mid-day). Append it last. */
export function createSaveSystem(): System {
  return {
    id: 'save',
    init(ctx) {
      ctx.events.on('dayStarted', ({ day, cause }) => {
        if (cause === 'sleep' || cause === 'passOut') ctx.events.emit('autosaveDue', { day, cause });
      });
    },
  };
}

export { applySave, CHUNK_SIZE, chunkKey, loadGame, mapDiff, parseSave, serializeGame, SaveDataSchema, type ChunkSave, type LoadResult, type MapSave, type SaveData } from './format';
export { MAP_LAYERS, type MapLayer, type SaveContext } from './layers';
export { FARM_V1_OFFSET, MIGRATIONS, migrateSave, SAVE_FORMAT, SaveError, type Migration, type RawSave } from './migrations';
