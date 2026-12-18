import type Phaser from 'phaser';
import type { Content } from '../../content';
import { toolCharge, type ItemStack } from '../../sim';
import { textureKey } from '../assets';

/** What a view needs from the UI scene: its paper-style text and panel helpers, and a place to register click targets. */
export interface UiKit {
  scene: Phaser.Scene;
  text(x: number, y: number, value: string, size: number, color?: string): Phaser.GameObjects.Text;
  panel(x: number, y: number, w: number, h: number): Phaser.GameObjects.Graphics;
  /** Registers a named clickable area (browser tests read its centre). */
  target(name: string, rect: () => Rect | null): void;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Shared by the inventory, shop and chest panels. */
export interface Panel {
  readonly isOpen: boolean;
  covers(x: number, y: number): boolean;
  pointerDown(x: number, y: number, button: 'left' | 'right', shift: boolean): void;
  pointerMove(x: number, y: number): void;
  pointerUp(x: number, y: number): void;
  close(): void;
}

export interface SlotView {
  index: number;
  x: number;
  y: number;
  icon: Phaser.GameObjects.Image;
  count: Phaser.GameObjects.Text;
  /** Water left in a watering can. */
  bar: Phaser.GameObjects.Graphics;
}

export const S = 18; // slot size
export const GAP = 1;
export const COLS = 12;
export const SLOT_FILL = 0xd9d1bf;
export const SLOT_EDGE = 0x8a7a64;
export const HIGHLIGHT = 0xe09a40;
export const FONT_INK = '#2b1a10';
export const BAD_INK = '#a8402c';

export const inside = (r: Rect, x: number, y: number) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
export const centre = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/** Draws an empty slot and creates its icon, count and charge bar inside the container. */
export function makeSlot(kit: UiKit, container: Phaser.GameObjects.Container, g: Phaser.GameObjects.Graphics, index: number, x: number, y: number): SlotView {
  g.fillStyle(SLOT_EDGE, 1).fillRect(x, y, S, S);
  g.fillStyle(SLOT_FILL, 1).fillRect(x + 1, y + 1, S - 2, S - 2);
  g.fillStyle(0xc6bca8, 1).fillRect(x + 1, y + 1, S - 2, 1).fillRect(x + 1, y + 1, 1, S - 2);
  const icon = kit.scene.add.image(x + S / 2, y + S / 2, '__DEFAULT').setVisible(false);
  const count = kit
    .text(x + S, y + S + 1, '', 7, '#faf8f0')
    .setOrigin(1, 1)
    .setStroke('#20150d', 2);
  const bar = kit.scene.add.graphics();
  container.add([icon, bar, count]);
  return { index, x, y, icon, count, bar };
}

/** A grid of slots, `COLS` per row, starting at (x, y); `rowGap` adds space after the first row. */
export function makeGrid(kit: UiKit, container: Phaser.GameObjects.Container, count: number, x: number, y: number, rowGap = 0): SlotView[] {
  const g = kit.scene.add.graphics();
  container.add(g);
  const out: SlotView[] = [];
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / COLS);
    const col = i % COLS;
    out.push(makeSlot(kit, container, g, i, x + col * (S + GAP), y + row * (S + GAP) + (row > 0 ? rowGap : 0)));
  }
  return out;
}

export function gridSize(count: number, rowGap = 0): { w: number; h: number } {
  const rows = Math.ceil(count / COLS);
  return { w: COLS * S + (COLS - 1) * GAP, h: rows * S + (rows - 1) * GAP + (rows > 1 ? rowGap : 0) };
}

/** Shows a stack (or nothing) in a slot; `dim` fades items that cannot be used here. */
export function showStack(content: Content, view: SlotView, stack: ItemStack | null | undefined, hidden = false, dim = false): void {
  if (stack && !hidden) view.icon.setTexture(textureKey.item(stack.item)).setVisible(true).setAlpha(dim ? 0.35 : 1);
  else view.icon.setVisible(false);
  view.count.setText(stack && stack.count > 1 && !hidden ? String(stack.count) : '').setAlpha(dim ? 0.5 : 1);
  view.bar.clear();
  const charge = hidden ? null : toolCharge(content, stack);
  if (charge) {
    const w = S - 6;
    const fill = Math.round(w * (charge.left / charge.capacity));
    view.bar.fillStyle(0x20150d, 0.85).fillRect(view.x + 2, view.y + S - 5, w + 2, 4);
    if (fill > 0) view.bar.fillStyle(0x76a0c4, 1).fillRect(view.x + 3, view.y + S - 4, fill, 2);
  }
}

export function slotAt(views: readonly SlotView[], x: number, y: number): SlotView | undefined {
  return views.find((v) => inside({ x: v.x, y: v.y, w: S, h: S }, x, y));
}

/** A small tab button; returns a redraw function taking the active state. */
export function makeTab(kit: UiKit, container: Phaser.GameObjects.Container, rect: Rect, label: string): (active: boolean) => void {
  const g = kit.scene.add.graphics();
  const t = kit.text(rect.x + rect.w / 2, rect.y + rect.h / 2, label, 7).setOrigin(0.5);
  container.add([g, t]);
  return (active) => {
    g.clear();
    g.fillStyle(active ? 0xd29f6a : SLOT_FILL, 1).fillRect(rect.x, rect.y, rect.w, rect.h);
    g.lineStyle(1, active ? 0x6e4526 : SLOT_EDGE, 1).strokeRect(rect.x + 0.5, rect.y + 0.5, rect.w - 1, rect.h - 1);
    t.setColor(active ? '#faf8f0' : FONT_INK);
  };
}

/** Small coin icon followed by an amount; returns the setter. */
export function makeCoins(kit: UiKit, container: Phaser.GameObjects.Container, x: number, y: number, size = 8): (amount: number) => void {
  const icon = kit.scene.add.image(x, y, textureKey.ui('coin')).setOrigin(0, 0.5);
  const t = kit.text(x + icon.width + 2, y, '', size).setOrigin(0, 0.5);
  container.add([icon, t]);
  return (amount) => {
    const s = String(amount);
    if (t.text !== s) t.setText(s);
  };
}
