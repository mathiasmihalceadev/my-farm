import type { CookingDef } from '../../../content';
import type { SimContext, System } from '../../core/system';
import { OK, reject } from '../../core/types';
import { isRecipeKnown, makeRecipe } from '../crafting';
import { objectAt, objectById, objectTile, objectsOf, replaceObject } from '../world';

type Station = CookingDef['stations'][number];

export interface CookingState {
  /** The station whose recipes are open (time is paused meanwhile), or null. */
  open: { mapId: string; objectId: number; station: string } | null;
}

declare module '../../core/types' {
  interface GameState {
    cooking: CookingState;
  }
  interface CommandMap {
    /** Cook one of the open station's recipes. */
    cook: { recipe: string };
    closeStation: NoPayload;
  }
  interface EventMap {
    /** A campfire or oven was lit (it burns until the next morning). */
    fireLit: { mapId: string; objectId: number; station: string; tile: TilePos };
    stationOpened: { mapId: string; objectId: number; station: string };
    stationClosed: { station: string };
    dishCooked: { recipe: string; item: string; count: number; station: string };
  }
}

export const COOKING_PAUSE = 'menu.cooking';

/** The station an object belongs to (unlit or lit), if any. */
export function stationOfObject(ctx: SimContext, type: string): { station: Station; lit: boolean } | null {
  for (const station of ctx.content.stations.values()) {
    if (station.object === type) return { station, lit: false };
    if (station.lit && station.lit === type) return { station, lit: true };
  }
  return null;
}

/** Cooking: right click lights a campfire or oven (until morning) and opens its recipes. */
export function createCookingSystem(): System {
  let ctx: SimContext;

  function close(): boolean {
    const open = ctx.state.cooking.open;
    if (!open) return false;
    ctx.state.cooking.open = null;
    ctx.commands.dispatch({ type: 'resume', reason: COOKING_PAUSE });
    ctx.events.emit('stationClosed', { station: open.station });
    return true;
  }

  /** Every lit fire goes out overnight. */
  function putOutFires(): void {
    for (const mapId of Object.keys(ctx.state.world.maps)) {
      for (const object of [...objectsOf(ctx, mapId)]) {
        const s = stationOfObject(ctx, object.type);
        if (s?.lit) replaceObject(ctx, mapId, object.id, s.station.object);
      }
    }
  }

  return {
    id: 'cooking',
    init(c) {
      ctx = c;
      ctx.state.cooking = { open: null };

      ctx.events.on('tileInteracted', ({ mapId, tile, outcome }) => {
        if (outcome.handled || ctx.state.cooking.open) return;
        const object = objectAt(ctx, mapId, tile);
        const s = object && stationOfObject(ctx, object.type);
        if (!object || !s) return;
        outcome.handled = true;
        if (!s.lit && s.station.lit) {
          replaceObject(ctx, mapId, object.id, s.station.lit);
          ctx.events.emit('fireLit', { mapId, objectId: object.id, station: s.station.id, tile: objectTile(ctx, mapId, object) });
        }
        ctx.state.cooking.open = { mapId, objectId: object.id, station: s.station.id };
        ctx.commands.dispatch({ type: 'pause', reason: COOKING_PAUSE });
        ctx.events.emit('stationOpened', { mapId, objectId: object.id, station: s.station.id });
      });

      ctx.events.on('dayStarted', () => {
        close();
        putOutFires();
      });

      ctx.commands.register('closeStation', () => (close() ? OK : reject('stationNotOpen')));
      ctx.commands.register('cook', ({ recipe: id }) => {
        const open = ctx.state.cooking.open;
        if (!open) return reject('stationNotOpen');
        const recipe = ctx.content.recipes.get(id);
        if (!recipe) return reject('unknownRecipe');
        if (recipe.station !== open.station) return reject('wrongStation');
        if (!isRecipeKnown(ctx, recipe)) return reject('notLearned');
        // the fire may have been picked up meanwhile (it cannot while the window is open, but saves can be edited)
        if (!objectById(ctx, open.mapId, open.objectId)) return reject('stationGone');
        const problem = makeRecipe(ctx, recipe);
        if (problem) return reject(problem);
        ctx.events.emit('dishCooked', { recipe: id, item: recipe.output.item, count: recipe.output.count, station: open.station });
        return OK;
      });
    },
  };
}
