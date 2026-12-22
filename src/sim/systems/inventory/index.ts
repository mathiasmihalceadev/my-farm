import { maxStackOf, type Content } from '../../../content';
import type { SimContext, System } from '../../core/system';
import { OK, reject, type Vec2 } from '../../core/types';

export interface ItemStack {
  /** Item content ID (item.wood, tool.axe, food.apple, ...). */
  item: string;
  count: number;
  /**
   * Per-instance values of a non-stacking item (the watering can's water). Plain data,
   * owned by the system that uses the item; it moves with the stack.
   */
  data?: Record<string, number>;
}

/** An item lying on a map, waiting to be picked up. */
export interface GroundItem {
  id: number;
  mapId: string;
  item: string;
  count: number;
  /** Per-instance values of a non-stacking item (the watering can's water); survive drop and pick-up. */
  data?: Record<string, number>;
  /** Position in px. */
  x: number;
  y: number;
}

export interface InventoryState {
  /** Slot 0..hotbarSlots-1 is the hotbar, the rest the backpack. */
  slots: (ItemStack | null)[];
  /** Selected hotbar slot. */
  selected: number;
  ground: GroundItem[];
  nextGroundId: number;
}

declare module '../../core/types' {
  interface GameState {
    inventory: InventoryState;
  }
  interface CommandMap {
    selectSlot: { index: number };
    /** Drag and drop: merge into a stack of the same item, otherwise swap. */
    moveItem: { from: number; to: number };
    /** Shift-click: move a stack between hotbar and backpack. */
    quickMove: { slot: number };
    trashItem: { slot: number };
    /** Developer menu: gives the given items, or the debug kit from balance.json. */
    debugGiveItems: { items?: { item: string; count: number }[] };
  }
  interface EventMap {
    inventoryChanged: NoPayload;
    selectionChanged: { index: number };
    itemsGained: { item: string; count: number };
    itemDropped: { id: number; mapId: string; item: string; count: number; x: number; y: number };
    itemPickedUp: { id: number; item: string; count: number };
    /** Something used up on touch (a heart on the ground): it never enters the inventory. */
    /** Used up on touch (a heart) or given (a journal page, id -1): it never goes into a slot. */
    pickupCollected: { id: number; item: string; count: number };
    groundItemRemoved: { id: number };
    itemTrashed: { item: string; count: number };
  }
}

// ------------------------------------------------------------------ pure rules

/** How many of `count` would fit into the slots. */
export function spaceFor(content: Content, slots: readonly (ItemStack | null)[], item: string, count: number): number {
  const max = maxStackOf(content, item);
  if (max <= 0) return 0;
  let space = 0;
  for (const s of slots) {
    if (!s) space += max;
    else if (s.item === item) space += Math.max(0, max - s.count);
    if (space >= count) return count;
  }
  return space;
}

/**
 * Adds items: first tops up stacks of the same item, then fills empty slots,
 * both in slot order (hotbar first). Returns the count that did not fit.
 */
export function addToSlots(content: Content, slots: (ItemStack | null)[], item: string, count: number, data?: Record<string, number>): number {
  const max = maxStackOf(content, item);
  if (max <= 0) throw new Error(`unknown item ${item}`);
  let left = count;
  for (const s of slots) {
    if (left <= 0) break;
    // Items with per-instance data never merge into another stack.
    if (s && s.item === item && s.count < max && !data && !s.data) {
      const n = Math.min(max - s.count, left);
      s.count += n;
      left -= n;
    }
  }
  for (let i = 0; i < slots.length && left > 0; i++) {
    if (slots[i]) continue;
    const n = Math.min(max, left);
    slots[i] = data ? { item, count: n, data: { ...data } } : { item, count: n };
    left -= n;
  }
  return left;
}

/** Drag and drop between two slots. Returns false if nothing changed. */
export function moveBetween(content: Content, slots: (ItemStack | null)[], from: number, to: number): boolean {
  const a = slots[from];
  if (!a || from === to) return false;
  const b = slots[to] ?? null;
  if (b && b.item === a.item) {
    const max = maxStackOf(content, a.item);
    const n = Math.min(max - b.count, a.count);
    if (n <= 0) {
      // Both full: swap (no-op for identical stacks).
      return false;
    }
    b.count += n;
    a.count -= n;
    if (a.count === 0) slots[from] = null;
    return true;
  }
  slots[to] = a;
  slots[from] = b;
  return true;
}

/** Moves a stack into the range [start, end): merges first, then the first empty slot. */
export function moveIntoRange(content: Content, slots: (ItemStack | null)[], from: number, start: number, end: number): boolean {
  const a = slots[from];
  if (!a) return false;
  const max = maxStackOf(content, a.item);
  const before = a.count;
  for (let i = start; i < end && a.count > 0; i++) {
    const s = slots[i];
    if (i === from || !s || s.item !== a.item || s.count >= max) continue;
    const n = Math.min(max - s.count, a.count);
    s.count += n;
    a.count -= n;
  }
  for (let i = start; i < end && a.count > 0; i++) {
    if (i === from || slots[i]) continue;
    slots[i] = { ...a };
    a.count = 0;
  }
  if (a.count === 0) slots[from] = null;
  return a.count !== before;
}

/**
 * Moves a stack from `src[from]` into another slot list (a chest): merges into stacks
 * of the same item in [start, end), then fills the first empty slot. Returns true if anything moved.
 */
export function transferStack(
  content: Content,
  src: (ItemStack | null)[],
  from: number,
  dst: (ItemStack | null)[],
  start = 0,
  end = dst.length,
): boolean {
  const a = src[from];
  if (!a) return false;
  const max = maxStackOf(content, a.item);
  const before = a.count;
  for (let i = start; i < end && a.count > 0; i++) {
    const s = dst[i];
    if (!s || s.item !== a.item || s.count >= max) continue;
    const n = Math.min(max - s.count, a.count);
    s.count += n;
    a.count -= n;
  }
  for (let i = start; i < end && a.count > 0; i++) {
    if (dst[i]) continue;
    dst[i] = { ...a };
    a.count = 0;
  }
  if (a.count === 0) src[from] = null;
  return a.count !== before;
}

/** Drag and drop between two slot lists: merge into the same item, otherwise swap. */
export function moveAcross(content: Content, a: (ItemStack | null)[], i: number, b: (ItemStack | null)[], j: number): boolean {
  if (a === b) return moveBetween(content, a, i, j);
  const from = a[i];
  if (!from) return false;
  const to = b[j] ?? null;
  if (to && to.item === from.item) {
    const n = Math.min(maxStackOf(content, from.item) - to.count, from.count);
    if (n <= 0) return false;
    to.count += n;
    from.count -= n;
    if (from.count === 0) a[i] = null;
    return true;
  }
  b[j] = from;
  a[i] = to;
  return true;
}

/** Removes `count` of an item, last slots first (the backpack before the hotbar). Returns false and changes nothing if there are fewer. */
export function removeFromSlots(slots: (ItemStack | null)[], item: string, count: number): boolean {
  if (countOf(slots, item) < count) return false;
  let left = count;
  for (let i = slots.length - 1; i >= 0 && left > 0; i--) {
    const s = slots[i];
    if (!s || s.item !== item) continue;
    const n = Math.min(s.count, left);
    s.count -= n;
    left -= n;
    if (s.count === 0) slots[i] = null;
  }
  return true;
}

/** True if all `items` fit into the slots together (checked on a copy). */
export function fitsAll(content: Content, slots: readonly (ItemStack | null)[], items: readonly { item: string; count: number }[]): boolean {
  const copy = slots.map((s) => (s ? { ...s } : null));
  return items.every(({ item, count }) => addToSlots(content, copy, item, count) === 0);
}

export function countOf(slots: readonly (ItemStack | null)[], item: string): number {
  return slots.reduce((n, s) => n + (s && s.item === item ? s.count : 0), 0);
}

// ------------------------------------------------------------------ public interface for other systems

/** The stack in the selected hotbar slot. */
export function selectedStack(ctx: SimContext): ItemStack | null {
  const inv = ctx.state.inventory;
  return inv.slots[inv.selected] ?? null;
}

/**
 * Gives items to the player. What does not fit drops on the ground at `dropAt`
 * (default: the player's feet). Returns the count that was dropped.
 */
export function giveItems(ctx: SimContext, items: readonly ItemStack[], dropAt?: Vec2): number {
  const inv = ctx.state.inventory;
  let dropped = 0;
  let changed = false;
  for (const { item, count, data } of items) {
    if (count <= 0) continue;
    // a journal page or a letter goes into the journal, a heart is used at once: none takes a slot
    const cat = ctx.content.items.get(item)?.category;
    if (cat === 'page' || cat === 'letter' || cat === 'pickup') {
      ctx.events.emit('pickupCollected', { id: -1, item, count });
      continue;
    }
    const left = addToSlots(ctx.content, inv.slots, item, count, data);
    if (left < count) {
      changed = true;
      ctx.events.emit('itemsGained', { item, count: count - left });
    }
    if (left > 0) {
      dropped += left;
      dropOnGround(ctx, item, left, dropAt, data);
    }
  }
  if (changed) ctx.events.emit('inventoryChanged', {});
  return dropped;
}

/** Removes `count` items from a slot. Returns false (and changes nothing) if the slot has fewer. */
export function takeFromSlot(ctx: SimContext, slot: number, count = 1): boolean {
  const inv = ctx.state.inventory;
  const s = inv.slots[slot];
  if (!s || s.count < count || count <= 0) return false;
  s.count -= count;
  if (s.count === 0) inv.slots[slot] = null;
  ctx.events.emit('inventoryChanged', {});
  return true;
}

/** Removes items from the player's inventory wherever they are. Returns false (nothing removed) if there are fewer. */
export function takeItems(ctx: SimContext, items: readonly { item: string; count: number }[]): boolean {
  const slots = ctx.state.inventory.slots;
  if (items.some(({ item, count }) => countOf(slots, item) < count)) return false;
  for (const { item, count } of items) removeFromSlots(slots, item, count);
  ctx.events.emit('inventoryChanged', {});
  return true;
}

export function dropOnGround(ctx: SimContext, item: string, count: number, at?: Vec2, data?: Record<string, number>): GroundItem {
  const inv = ctx.state.inventory;
  const p = ctx.state.player;
  const g: GroundItem = { id: inv.nextGroundId++, mapId: p.mapId, item, count, x: at?.x ?? p.x, y: at?.y ?? p.y - 2 };
  if (data) g.data = { ...data };
  inv.ground.push(g);
  ctx.events.emit('itemDropped', { id: g.id, mapId: g.mapId, item, count, x: g.x, y: g.y });
  return g;
}

/** 36 slots (hotbar + backpack), stacks, tools that do not stack, trash, items on the ground. */
export function createInventorySystem(): System {
  let ctx: SimContext;
  const cfg = () => ctx.content.balance.inventory;
  const validSlot = (i: number) => Number.isInteger(i) && i >= 0 && i < ctx.state.inventory.slots.length;

  return {
    id: 'inventory',
    init(c) {
      ctx = c;
      const slots: (ItemStack | null)[] = new Array<ItemStack | null>(cfg().slots).fill(null);
      for (const s of cfg().start) addToSlots(ctx.content, slots, s.item, s.count);
      ctx.state.inventory = { slots, selected: 0, ground: [], nextGroundId: 1 };

      ctx.commands.register('selectSlot', ({ index }) => {
        if (!Number.isInteger(index) || index < 0 || index >= cfg().hotbarSlots) return reject('invalidSlot');
        if (ctx.state.inventory.selected !== index) {
          ctx.state.inventory.selected = index;
          ctx.events.emit('selectionChanged', { index });
        }
        return OK;
      });
      ctx.commands.register('moveItem', ({ from, to }) => {
        if (!validSlot(from) || !validSlot(to)) return reject('invalidSlot');
        if (!moveBetween(ctx.content, ctx.state.inventory.slots, from, to)) return reject('nothingToMove');
        ctx.events.emit('inventoryChanged', {});
        return OK;
      });
      ctx.commands.register('quickMove', ({ slot }) => {
        if (!validSlot(slot)) return reject('invalidSlot');
        const hot = cfg().hotbarSlots;
        const slots = ctx.state.inventory.slots;
        const moved = slot < hot ? moveIntoRange(ctx.content, slots, slot, hot, slots.length) : moveIntoRange(ctx.content, slots, slot, 0, hot);
        if (!moved) return reject('noRoom');
        ctx.events.emit('inventoryChanged', {});
        return OK;
      });
      ctx.commands.register('trashItem', ({ slot }) => {
        if (!validSlot(slot)) return reject('invalidSlot');
        const s = ctx.state.inventory.slots[slot];
        if (!s) return reject('emptySlot');
        ctx.state.inventory.slots[slot] = null;
        ctx.events.emit('itemTrashed', { item: s.item, count: s.count });
        ctx.events.emit('inventoryChanged', {});
        return OK;
      });
      ctx.commands.register('debugGiveItems', ({ items }) => {
        const list = items ?? ctx.content.balance.debug.itemKit;
        if (list.some((s) => !ctx.content.items.has(s.item) || !(s.count > 0))) return reject('unknownItem');
        giveItems(ctx, list);
        return OK;
      });
    },
    step(c) {
      const inv = c.state.inventory;
      if (inv.ground.length === 0) return;
      const p = c.state.player;
      const r2 = cfg().pickupRadius ** 2;
      for (const g of [...inv.ground]) {
        if (g.mapId !== p.mapId || (g.x - p.x) ** 2 + (g.y - p.y) ** 2 > r2) continue;
        const cat = c.content.items.get(g.item)?.category;
        if (cat === 'pickup' || cat === 'page' || cat === 'letter') {
          inv.ground.splice(inv.ground.indexOf(g), 1);
          c.events.emit('pickupCollected', { id: g.id, item: g.item, count: g.count });
          c.events.emit('groundItemRemoved', { id: g.id });
          continue;
        }
        const fit = g.data ? (inv.slots.includes(null) ? Math.min(g.count, maxStackOf(c.content, g.item)) : 0) : spaceFor(c.content, inv.slots, g.item, g.count);
        if (fit <= 0) continue;
        addToSlots(c.content, inv.slots, g.item, fit, g.data);
        g.count -= fit;
        c.events.emit('itemPickedUp', { id: g.id, item: g.item, count: fit });
        c.events.emit('itemsGained', { item: g.item, count: fit });
        if (g.count === 0) {
          inv.ground.splice(inv.ground.indexOf(g), 1);
          c.events.emit('groundItemRemoved', { id: g.id });
        }
        c.events.emit('inventoryChanged', {});
      }
    },
  };
}
