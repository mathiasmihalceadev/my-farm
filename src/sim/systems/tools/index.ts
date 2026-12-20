import type { SimContext, System } from '../../core/system';
import { OK, reject, type TilePos } from '../../core/types';
import { selectedStack } from '../inventory';
import { isAdjacent, playerTile } from '../player/targeting';

/**
 * Passed along with `toolUsed` / `itemUsed`. The first system that acts on the
 * tile sets `handled`, so later listeners leave the tile alone (a hoe that cuts
 * a weed does not also till the ground under it).
 */
export interface ActionOutcome {
  handled: boolean;
}

/** A tool swing in progress. */
export interface ToolAction {
  tool: string;
  /** Inventory slot the tool was used from. */
  slot: number;
  tile: TilePos;
  mapId: string;
  elapsed: number;
  impacted: boolean;
}

export interface ToolsState {
  action: ToolAction | null;
}

declare module '../../core/types' {
  interface GameState {
    tools: ToolsState;
  }
  interface CommandMap {
    /** Left click / Space: use the selected hotbar item on a tile next to the player. */
    useItem: { tile: TilePos };
  }
  interface EventMap {
    /** A swing starts (animation, facing). */
    toolSwung: { tool: string; tile: TilePos; mapId: string };
    /**
     * The moment of impact, once per tile the swing works (`area`). `tool` is the basic tool it counts as
     * (a copper axe is an axe), `item` the tool itself; `power` hits for trees and rocks. Energy is spent once.
     */
    toolUsed: { tool: string; item: string; slot: number; tile: TilePos; mapId: string; energyCost: number; power: number; outcome: ActionOutcome };
    /** A non-tool item is used on a tile (seeds; later placeables). */
    itemUsed: { item: string; slot: number; tile: TilePos; mapId: string; outcome: ActionOutcome };
  }
}

/** True while a tool swing is in progress (the player cannot move). */
export function isSwinging(ctx: SimContext): boolean {
  return !!ctx.state.tools?.action;
}

/** Using the selected item: tool swings with energy cost and impact timing, or item use. */
export function createToolsSystem(): System {
  let ctx: SimContext;
  const cfg = () => ctx.content.balance.tools;

  return {
    id: 'tools',
    init(c) {
      ctx = c;
      ctx.state.tools = { action: null };

      ctx.commands.register('useItem', ({ tile }) => {
        if (ctx.state.pause.length > 0) return reject('paused');
        if (ctx.state.tools.action || ctx.state.fishing?.action || ctx.state.combat?.swing || ctx.state.combat?.dodge) return reject('busy');
        if (!tile || !Number.isInteger(tile.x) || !Number.isInteger(tile.y)) return reject('invalidTile');
        const p = ctx.state.player;
        const map = ctx.maps.get(p.mapId);
        if (!isAdjacent(playerTile(p, map.tileSize), tile)) return reject('outOfReach');
        const stack = selectedStack(ctx);
        if (!stack) return reject('noItem');
        const def = ctx.content.items.get(stack.item);
        if (!def) return reject('unknownItem');

        // rods have their own command (cast, strike, reel in)
        if (def.tool?.action === 'fish') return reject('useFishCommand');
        if (def.category === 'tool') {
          if (ctx.state.energy.current <= 0) return reject('noEnergy');
          ctx.state.tools.action = { tool: stack.item, slot: ctx.state.inventory.selected, tile: { x: tile.x, y: tile.y }, mapId: p.mapId, elapsed: 0, impacted: false };
          ctx.events.emit('toolSwung', { tool: stack.item, tile: { x: tile.x, y: tile.y }, mapId: p.mapId });
          return OK;
        }
        const outcome: ActionOutcome = { handled: false };
        ctx.events.emit('itemUsed', { item: stack.item, slot: ctx.state.inventory.selected, tile: { x: tile.x, y: tile.y }, mapId: p.mapId, outcome });
        return outcome.handled ? OK : reject('cannotUse');
      });

      ctx.events.on('dayStarted', () => {
        ctx.state.tools.action = null;
      });
    },
    step(c, dt) {
      const a = c.state.tools.action;
      if (!a) return;
      a.elapsed += dt;
      if (!a.impacted && a.elapsed >= cfg().impactSeconds - 1e-9) {
        a.impacted = true;
        const def = c.content.items.get(a.tool)?.tool;
        const kind = def?.base ?? a.tool;
        const energyCost = cfg().energyCost[a.tool] ?? 0;
        // better tools work the next tiles in the same direction too
        const p = c.state.player;
        const here = playerTile(p, c.maps.get(a.mapId).tileSize);
        const dx = Math.sign(a.tile.x - here.x);
        const dy = Math.sign(a.tile.y - here.y);
        for (let k = 0; k < (def?.area ?? 1); k++) {
          const tile = { x: a.tile.x + dx * k, y: a.tile.y + dy * k };
          c.events.emit('toolUsed', { tool: kind, item: a.tool, slot: a.slot, tile, mapId: a.mapId, energyCost: k === 0 ? energyCost : 0, power: def?.power ?? 1, outcome: { handled: false } });
        }
      }
      if (a.elapsed >= cfg().swingSeconds - 1e-9) c.state.tools.action = null;
    },
  };
}
