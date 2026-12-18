import type { SimContext, System } from '../../core/system';
import { OK, reject } from '../../core/types';
import { moveAcross, transferStack, type ItemStack } from '../inventory';
import { objectAt, objectById, objectTile, type WorldObject } from '../world';

declare module '../world' {
  interface WorldObject {
    /** Contents of a chest. Absent until first opened (= empty). */
    items?: (ItemStack | null)[];
  }
}

/** A slot in the player's inventory or in the open chest. */
export interface SlotRef {
  in: 'inventory' | 'chest';
  slot: number;
}

export interface StorageState {
  /** The chest whose window is open (time is paused meanwhile), or null. */
  open: { mapId: string; objectId: number } | null;
}

declare module '../../core/types' {
  interface GameState {
    storage: StorageState;
  }
  interface CommandMap {
    closeChest: NoPayload;
    /** Drag and drop between the inventory and the open chest (or within one of them). */
    chestMove: { from: SlotRef; to: SlotRef };
    /** Shift-click: move a stack to the other side (inventory <-> open chest). */
    chestQuickMove: { from: SlotRef };
  }
  interface EventMap {
    chestOpened: { mapId: string; objectId: number };
    chestClosed: { mapId: string; objectId: number };
    chestChanged: { mapId: string; objectId: number };
    /** A tool hit a chest that still holds items: it stays. */
    chestNotEmpty: { mapId: string; objectId: number; tile: TilePos };
  }
}

export const CHEST_PAUSE = 'menu.chest';

/** Slot count if the object type is a chest. */
export function chestSlotsOf(ctx: SimContext, type: string): number | null {
  return ctx.content.building.chests.find((c) => c.object === type)?.slots ?? null;
}

export function isChestEmpty(object: WorldObject): boolean {
  return !object.items || object.items.every((s) => !s);
}

/** The open chest object, if any. */
export function openChest(ctx: SimContext): WorldObject | undefined {
  const open = ctx.state.storage.open;
  return open ? objectById(ctx, open.mapId, open.objectId) : undefined;
}

/** Chest contents, creating the empty slot list on first use. */
export function chestItems(ctx: SimContext, object: WorldObject): (ItemStack | null)[] {
  const n = chestSlotsOf(ctx, object.type) ?? 0;
  if (!object.items || object.items.length !== n) {
    const items = new Array<ItemStack | null>(n).fill(null);
    object.items?.forEach((s, i) => {
      if (i < n) items[i] = s;
    });
    object.items = items;
  }
  return object.items;
}

/** Chests: open with right click (time pauses), move items in and out, cannot be picked up while not empty. */
export function createStorageSystem(): System {
  let ctx: SimContext;

  function close(): boolean {
    const open = ctx.state.storage.open;
    if (!open) return false;
    ctx.state.storage.open = null;
    ctx.commands.dispatch({ type: 'resume', reason: CHEST_PAUSE });
    ctx.events.emit('chestClosed', open);
    return true;
  }

  function list(ref: SlotRef, chest: WorldObject): (ItemStack | null)[] | null {
    const l = ref.in === 'chest' ? chestItems(ctx, chest) : ref.in === 'inventory' ? ctx.state.inventory.slots : null;
    if (!l || !Number.isInteger(ref.slot) || ref.slot < 0 || ref.slot >= l.length) return null;
    return l;
  }

  function changed(chest: WorldObject): void {
    const open = ctx.state.storage.open!;
    ctx.events.emit('chestChanged', { mapId: open.mapId, objectId: chest.id });
    ctx.events.emit('inventoryChanged', {});
  }

  return {
    id: 'storage',
    init(c) {
      ctx = c;
      ctx.state.storage = { open: null };

      ctx.events.on('tileInteracted', ({ mapId, tile, outcome }) => {
        if (outcome.handled || ctx.state.storage.open) return;
        const object = objectAt(ctx, mapId, tile);
        if (!object || chestSlotsOf(ctx, object.type) === null) return;
        outcome.handled = true;
        chestItems(ctx, object);
        ctx.state.storage.open = { mapId, objectId: object.id };
        ctx.commands.dispatch({ type: 'pause', reason: CHEST_PAUSE });
        ctx.events.emit('chestOpened', { mapId, objectId: object.id });
      });

      // Registered before the building system: a chest with items in it resists pick-up.
      ctx.events.on('toolUsed', ({ tool, tile, mapId, outcome }) => {
        if (outcome.handled || !ctx.content.building.pickupTools.includes(tool)) return;
        const object = objectAt(ctx, mapId, tile);
        if (!object || chestSlotsOf(ctx, object.type) === null || isChestEmpty(object)) return;
        outcome.handled = true;
        ctx.events.emit('chestNotEmpty', { mapId, objectId: object.id, tile: objectTile(ctx, mapId, object) });
      });

      ctx.commands.register('closeChest', () => (close() ? OK : reject('chestNotOpen')));

      ctx.commands.register('chestMove', ({ from, to }) => {
        const chest = openChest(ctx);
        if (!chest) return reject('chestNotOpen');
        const a = list(from, chest);
        const b = list(to, chest);
        if (!a || !b) return reject('invalidSlot');
        if (!moveAcross(ctx.content, a, from.slot, b, to.slot)) return reject('nothingToMove');
        changed(chest);
        return OK;
      });

      ctx.commands.register('chestQuickMove', ({ from }) => {
        const chest = openChest(ctx);
        if (!chest) return reject('chestNotOpen');
        const src = list(from, chest);
        if (!src) return reject('invalidSlot');
        const dst = from.in === 'chest' ? ctx.state.inventory.slots : chestItems(ctx, chest);
        if (!transferStack(ctx.content, src, from.slot, dst)) return reject('noRoom');
        changed(chest);
        return OK;
      });

      ctx.events.on('objectRemoved', ({ mapId, object }) => {
        const open = ctx.state.storage.open;
        if (open && open.mapId === mapId && open.objectId === object.id) close();
      });
      ctx.events.on('dayStarted', close);
    },
  };
}
