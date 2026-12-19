import type { Content, CropDef } from '../../../content';
import type { SimContext, System } from '../../core/system';
import { OK, type TilePos } from '../../core/types';
import { inBounds, isWater } from '../map/map';
import { giveItems, takeFromSlot, type ItemStack } from '../inventory';
import { isFreeGround, objectAt } from '../world';

/** A crop growing on a tilled tile. */
export interface CropState {
  /** Crop content ID (crops.json). */
  id: string;
  /** Watered days grown so far (capped at the crop's `days`). */
  age: number;
  /** Times harvested (regrowing crops). */
  harvests: number;
}

/** One tilled tile. */
export interface SoilTile {
  x: number;
  y: number;
  /** Watered today (by the can or by rain). Dries overnight. */
  wet: boolean;
  /** Nights in a row without a crop; the tile turns back into grass after balance.farming.soilRevertDays. */
  idleDays: number;
  crop: CropState | null;
}

export interface FarmingState {
  /** Tilled tiles per map ID, keyed by `x,y`. */
  maps: Record<string, { soil: Record<string, SoilTile> }>;
  /** Bumped on every change, so renderers can skip unchanged frames. */
  rev: number;
}

declare module '../../core/types' {
  interface GameState {
    farming: FarmingState;
  }
  interface CommandMap {
    /** Developer menu: every crop grows one day, watered or not. */
    debugGrowCrops: NoPayload;
  }
  interface EventMap {
    soilTilled: { mapId: string; tile: TilePos };
    soilReverted: { mapId: string; tiles: TilePos[] };
    tileWatered: { mapId: string; tile: TilePos };
    /** The water left in a watering can changed (watering, refill). */
    toolChargeChanged: { slot: number; item: string; left: number; capacity: number };
    wateringCanRefilled: { slot: number; tile: TilePos };
    wateringCanEmpty: { slot: number };
    cropPlanted: { mapId: string; tile: TilePos; crop: string };
    cropGrew: { mapId: string; tile: TilePos; crop: string; age: number; stage: number; ready: boolean };
    cropHarvested: { mapId: string; tile: TilePos; crop: string; items: ItemStack[]; regrows: boolean };
  }
}

// ------------------------------------------------------------------ pure rules

export function tileKey(tile: TilePos): string {
  return `${tile.x},${tile.y}`;
}

/** Number of visual stages (sheet frames) of a crop: one per stage start plus the ready stage. */
export function cropStageCount(def: CropDef): number {
  return def.stageStarts.length + 1;
}

/** Visual stage (sheet frame) for a crop's age: the last one means ready to harvest. */
export function cropStage(def: CropDef, age: number): number {
  if (age >= def.days) return def.stageStarts.length;
  let stage = 0;
  def.stageStarts.forEach((start, i) => {
    if (age >= start) stage = i;
  });
  return stage;
}

export function isReady(def: CropDef, crop: CropState): boolean {
  return crop.age >= def.days;
}

/** Water left in a watering can stack, or null if the item holds no water. A new can is full. */
export function toolCharge(content: Content, stack: ItemStack | null | undefined): { left: number; capacity: number } | null {
  if (!stack) return null;
  const capacity = content.items.get(stack.item)?.tool?.capacity;
  if (!capacity) return null;
  return { left: Math.max(0, Math.min(capacity, stack.data?.water ?? capacity)), capacity };
}

/** The crop that grows from a seed item. */
export function cropForSeed(content: Content, seed: string): CropDef | undefined {
  for (const c of content.crops.values()) if (c.seed === seed) return c;
  return undefined;
}

// ------------------------------------------------------------------ public interface for other systems

export function soilOf(ctx: SimContext, mapId: string): Record<string, SoilTile> {
  return ctx.state.farming.maps[mapId]?.soil ?? {};
}

export function soilAt(ctx: SimContext, mapId: string, tile: TilePos): SoilTile | undefined {
  return soilOf(ctx, mapId)[tileKey(tile)];
}

/** Recomputes the map's ground cover for tilled soil from state (also after loading a save). */
export function rebuildSoil(ctx: SimContext, mapId: string): void {
  const map = ctx.maps.get(mapId);
  map.cover.fill(0);
  for (const s of Object.values(soilOf(ctx, mapId))) if (inBounds(map, s.x, s.y)) map.cover[s.y * map.width + s.x] = 1;
}

/** Tilling, planting, watering, growth on day change, harvest, rain and soil that goes back to grass. */
export function createFarmingSystem(): System {
  let ctx: SimContext;
  const changed = () => ctx.state.farming.rev++;

  function setCover(mapId: string, tile: TilePos, on: boolean): void {
    const map = ctx.maps.get(mapId);
    if (inBounds(map, tile.x, tile.y)) map.cover[tile.y * map.width + tile.x] = on ? 1 : 0;
  }

  function till(mapId: string, tile: TilePos): boolean {
    if (soilAt(ctx, mapId, tile) || !isFreeGround(ctx, mapId, tile)) return false;
    const slot = (ctx.state.farming.maps[mapId] ??= { soil: {} });
    slot.soil[tileKey(tile)] = { x: tile.x, y: tile.y, wet: false, idleDays: 0, crop: null };
    setCover(mapId, tile, true);
    changed();
    ctx.events.emit('soilTilled', { mapId, tile: { x: tile.x, y: tile.y } });
    return true;
  }

  function water(mapId: string, tile: TilePos, slot: number, tool: string): void {
    const stack = ctx.state.inventory.slots[slot];
    const charge = toolCharge(ctx.content, stack);
    if (!stack || stack.item !== tool || !charge) return;
    const emitCharge = (left: number) => ctx.events.emit('toolChargeChanged', { slot, item: stack.item, left, capacity: charge.capacity });
    const source = objectAt(ctx, mapId, tile);
    if (isWater(ctx.maps.get(mapId), tile.x, tile.y) || (source && ctx.content.objects.get(source.type)?.waterSource)) {
      stack.data = { ...stack.data, water: charge.capacity };
      ctx.events.emit('wateringCanRefilled', { slot, tile: { x: tile.x, y: tile.y } });
      emitCharge(charge.capacity);
      return;
    }
    if (charge.left <= 0) {
      ctx.events.emit('wateringCanEmpty', { slot });
      return;
    }
    // Water is only spent on tilled soil.
    const soil = soilAt(ctx, mapId, tile);
    if (!soil) return;
    stack.data = { ...stack.data, water: charge.left - 1 };
    soil.wet = true;
    changed();
    ctx.events.emit('tileWatered', { mapId, tile: { x: tile.x, y: tile.y } });
    emitCharge(charge.left - 1);
  }

  function grow(mapId: string, soil: SoilTile, def: CropDef, crop: CropState): void {
    crop.age = Math.min(def.days, crop.age + 1);
    ctx.events.emit('cropGrew', { mapId, tile: { x: soil.x, y: soil.y }, crop: crop.id, age: crop.age, stage: cropStage(def, crop.age), ready: isReady(def, crop) });
  }

  /** Night: watered crops grow one day, soil dries, empty soil ages and may go back to grass. */
  function overnight(): void {
    const revertDays = ctx.content.balance.farming.soilRevertDays;
    for (const [mapId, { soil }] of Object.entries(ctx.state.farming.maps)) {
      const reverted: TilePos[] = [];
      for (const [key, s] of Object.entries(soil)) {
        const def = s.crop ? ctx.content.crops.get(s.crop.id) : undefined;
        if (s.crop && def) {
          if (s.wet && !isReady(def, s.crop)) grow(mapId, s, def, s.crop);
          s.idleDays = 0;
        } else if (++s.idleDays >= revertDays) {
          delete soil[key];
          setCover(mapId, s, false);
          reverted.push({ x: s.x, y: s.y });
        }
        s.wet = false;
      }
      if (reverted.length) ctx.events.emit('soilReverted', { mapId, tiles: reverted });
    }
    changed();
  }

  return {
    id: 'farming',
    init(c) {
      ctx = c;
      ctx.state.farming = { maps: {}, rev: 0 };
      for (const mapId of ctx.maps.ids()) ctx.state.farming.maps[mapId] = { soil: {} };
      ctx.events.on('stateLoaded', () => {
        for (const mapId of ctx.maps.ids()) {
          ctx.state.farming.maps[mapId] ??= { soil: {} };
          rebuildSoil(ctx, mapId);
        }
        ctx.state.farming.rev++;
      });

      ctx.events.on('toolUsed', ({ tool, item, slot, tile, mapId, outcome }) => {
        if (outcome.handled) return;
        const action = ctx.content.items.get(tool)?.tool?.action;
        if (action === 'till') {
          if (till(mapId, tile)) outcome.handled = true;
        } else if (action === 'water') {
          water(mapId, tile, slot, item);
          outcome.handled = true;
        }
      });

      ctx.events.on('itemUsed', (e) => {
        if (e.outcome.handled) return;
        const def = cropForSeed(ctx.content, e.item);
        const soil = def && soilAt(ctx, e.mapId, e.tile);
        if (!def || !soil || soil.crop) return;
        if (!takeFromSlot(ctx, e.slot, 1)) return;
        soil.crop = { id: def.id, age: 0, harvests: 0 };
        soil.idleDays = 0;
        e.outcome.handled = true;
        changed();
        ctx.events.emit('cropPlanted', { mapId: e.mapId, tile: { x: e.tile.x, y: e.tile.y }, crop: def.id });
      });

      ctx.events.on('tileInteracted', ({ mapId, tile, outcome }) => {
        if (outcome.handled) return;
        const soil = soilAt(ctx, mapId, tile);
        const crop = soil?.crop;
        const def = crop && ctx.content.crops.get(crop.id);
        if (!soil || !crop || !def || !isReady(def, crop)) return;
        outcome.handled = true;
        const regrows = def.regrowDays !== undefined;
        if (regrows) {
          crop.age = def.days - def.regrowDays!;
          crop.harvests += 1;
        } else soil.crop = null;
        changed();
        const items = def.harvest.map((h) => ({ item: h.item, count: h.count }));
        ctx.events.emit('cropHarvested', { mapId, tile: { x: tile.x, y: tile.y }, crop: def.id, items, regrows });
        giveItems(ctx, items);
      });

      ctx.events.on('dayEnded', overnight);

      ctx.events.on('weatherChanged', ({ wet }) => {
        if (!wet) return;
        for (const { soil } of Object.values(ctx.state.farming.maps)) for (const s of Object.values(soil)) s.wet = true;
        changed();
      });

      ctx.commands.register('debugGrowCrops', () => {
        for (const [mapId, { soil }] of Object.entries(ctx.state.farming.maps))
          for (const s of Object.values(soil)) {
            const def = s.crop && ctx.content.crops.get(s.crop.id);
            if (s.crop && def && !isReady(def, s.crop)) grow(mapId, s, def, s.crop);
          }
        changed();
        return OK;
      });
    },
  };
}
