import type Phaser from 'phaser';
import { isEdible, type Content } from '../../content';
import type { I18n, I18nKey } from '../../i18n';
import { toolCharge, type Simulation } from '../../sim';
import { playSfx } from '../audio';
import { textureKey } from '../assets';
import { GAME_HEIGHT, GAME_WIDTH } from '../config';

/** What the view needs from the UI scene: its paper-style text and panel helpers. */
export interface UiKit {
  scene: Phaser.Scene;
  text(x: number, y: number, value: string, size: number, color?: string): Phaser.GameObjects.Text;
  panel(x: number, y: number, w: number, h: number): Phaser.GameObjects.Graphics;
}

interface SlotView {
  index: number;
  x: number;
  y: number;
  icon: Phaser.GameObjects.Image;
  count: Phaser.GameObjects.Text;
  /** Water left in a watering can. */
  bar: Phaser.GameObjects.Graphics;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const S = 18; // slot size
const GAP = 1;
const COLS = 12;
const INVENTORY_PAUSE = 'menu.inventory';
const SLOT_FILL = 0xd9d1bf;
const SLOT_EDGE = 0x8a7a64;
const HIGHLIGHT = 0xe09a40;

const inside = (r: Rect, x: number, y: number) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;

/** Hotbar (always visible) and the inventory panel (E): selection, drag and drop, shift-click, trash, eating. */
export class InventoryView {
  private readonly scene: Phaser.Scene;
  private hotbar!: Phaser.GameObjects.Container;
  private hotbarSlots: SlotView[] = [];
  private hotbarRect!: Rect;
  private selection!: Phaser.GameObjects.Graphics;
  private panel!: Phaser.GameObjects.Container;
  private panelRect!: Rect;
  private panelSlots: SlotView[] = [];
  private trashRect!: Rect;
  private trashGfx!: Phaser.GameObjects.Graphics;
  private tooltip!: Phaser.GameObjects.Text;
  private drag: { from: number; icon: Phaser.GameObjects.Image } | null = null;

  constructor(
    private readonly kit: UiKit,
    private readonly sim: Simulation,
    private readonly i18n: I18n,
    private readonly content: Content,
  ) {
    this.scene = kit.scene;
    this.buildHotbar();
    this.buildPanel();
    const offs = [
      this.sim.events.on('inventoryChanged', () => this.refresh()),
      this.sim.events.on('selectionChanged', () => this.refresh()),
      this.sim.events.on('toolChargeChanged', () => this.refresh()),
    ];
    this.scene.events.once('shutdown', () => offs.forEach((off) => off()));
    this.refresh();
  }

  get isOpen(): boolean {
    return this.panel.visible;
  }

  private get hotbarCount(): number {
    return this.content.balance.inventory.hotbarSlots;
  }

  // ------------------------------------------------------------------ building

  private slotView(container: Phaser.GameObjects.Container, g: Phaser.GameObjects.Graphics, index: number, x: number, y: number): SlotView {
    g.fillStyle(SLOT_EDGE, 1).fillRect(x, y, S, S);
    g.fillStyle(SLOT_FILL, 1).fillRect(x + 1, y + 1, S - 2, S - 2);
    g.fillStyle(0xc6bca8, 1).fillRect(x + 1, y + 1, S - 2, 1).fillRect(x + 1, y + 1, 1, S - 2);
    const icon = this.scene.add.image(x + S / 2, y + S / 2, '__DEFAULT').setVisible(false);
    const count = this.kit
      .text(x + S, y + S + 1, '', 7, '#faf8f0')
      .setOrigin(1, 1)
      .setStroke('#20150d', 2);
    const bar = this.scene.add.graphics();
    container.add([icon, bar, count]);
    return { index, x, y, icon, count, bar };
  }

  private buildHotbar(): void {
    const w = COLS * S + (COLS - 1) * GAP + 6;
    const h = S + 6;
    const x = Math.floor((GAME_WIDTH - w) / 2);
    const y = GAME_HEIGHT - h - 2;
    this.hotbarRect = { x, y, w, h };
    const bg = this.kit.panel(x, y, w, h);
    const slotsGfx = this.scene.add.graphics();
    this.hotbar = this.scene.add.container(0, 0, [bg, slotsGfx]).setDepth(50);
    for (let i = 0; i < this.hotbarCount; i++) this.hotbarSlots.push(this.slotView(this.hotbar, slotsGfx, i, x + 3 + i * (S + GAP), y + 3));
    this.selection = this.scene.add.graphics();
    this.hotbar.add(this.selection);
  }

  private buildPanel(): void {
    const total = this.content.balance.inventory.slots;
    const rows = Math.ceil(total / COLS);
    const gridW = COLS * S + (COLS - 1) * GAP;
    const gridH = rows * S + (rows - 1) * GAP + 4; // 4 px between hotbar row and backpack
    const w = gridW + S + 6 + 16;
    const h = 18 + gridH + 20;
    const x = Math.floor((GAME_WIDTH - w) / 2);
    const y = Math.floor((GAME_HEIGHT - h) / 2) - 10;
    this.panelRect = { x, y, w, h };
    const bg = this.kit.panel(x, y, w, h);
    const title = this.kit.text(x + 8, y + 4, this.i18n.t('inventory.title'), 9);
    const g = this.scene.add.graphics();
    this.panel = this.scene.add.container(0, 0, [bg, title, g]).setDepth(60).setVisible(false);
    const gx = x + 8;
    const gy = y + 18;
    for (let i = 0; i < total; i++) {
      const row = Math.floor(i / COLS);
      const col = i % COLS;
      this.panelSlots.push(this.slotView(this.panel, g, i, gx + col * (S + GAP), gy + row * (S + GAP) + (row > 0 ? 4 : 0)));
    }
    this.trashRect = { x: gx + gridW + 6, y: gy + gridH - S, w: S, h: S };
    this.trashGfx = this.scene.add.graphics();
    this.panel.add(this.trashGfx);
    this.drawTrash(false);
    this.tooltip = this.kit.text(x + 8, y + h - 15, '', 7);
    this.panel.add(this.tooltip);
  }

  private drawTrash(hot: boolean): void {
    const { x, y } = this.trashRect;
    const g = this.trashGfx;
    g.clear();
    g.fillStyle(hot ? 0xd36a43 : SLOT_EDGE, 1).fillRect(x, y, S, S);
    g.fillStyle(hot ? 0xe8a080 : SLOT_FILL, 1).fillRect(x + 1, y + 1, S - 2, S - 2);
    // A small bin with a lid.
    g.fillStyle(0x766c62, 1).fillRect(x + 5, y + 6, 8, 9);
    g.fillStyle(0x988b7e, 1).fillRect(x + 4, y + 4, 10, 2).fillRect(x + 7, y + 3, 4, 1);
    g.fillStyle(0x58504a, 1).fillRect(x + 7, y + 8, 1, 6).fillRect(x + 10, y + 8, 1, 6);
  }

  // ------------------------------------------------------------------ state -> view

  refresh(): void {
    const inv = this.sim.state.inventory;
    const show = (view: SlotView) => {
      const stack = inv.slots[view.index] ?? null;
      const dragged = this.drag?.from === view.index;
      if (stack && !dragged) view.icon.setTexture(textureKey.item(stack.item)).setVisible(true);
      else view.icon.setVisible(false);
      view.count.setText(stack && stack.count > 1 && !dragged ? String(stack.count) : '');
      view.bar.clear();
      const charge = dragged ? null : toolCharge(this.content, stack);
      if (charge) {
        const w = S - 6;
        const fill = Math.round(w * (charge.left / charge.capacity));
        view.bar.fillStyle(0x20150d, 0.85).fillRect(view.x + 2, view.y + S - 5, w + 2, 4);
        if (fill > 0) view.bar.fillStyle(0x76a0c4, 1).fillRect(view.x + 3, view.y + S - 4, fill, 2);
      }
    };
    this.hotbarSlots.forEach(show);
    this.panelSlots.forEach(show);
    const sel = this.hotbarSlots[inv.selected];
    this.selection.clear();
    if (sel) {
      this.selection.lineStyle(2, HIGHLIGHT, 1).strokeRect(sel.x - 0.5, sel.y - 0.5, S + 1, S + 1);
      this.selection.lineStyle(1, 0x20150d, 0.8).strokeRect(sel.x - 2, sel.y - 2, S + 4, S + 4);
    }
  }

  private itemName(item: string): string {
    return this.i18n.t(`items.${item}` as I18nKey);
  }

  private describe(index: number | null): string {
    if (index === -1) return this.i18n.t('inventory.trash');
    if (index === null) return '';
    const stack = this.sim.state.inventory.slots[index];
    if (!stack) return '';
    const def = this.content.items.get(stack.item);
    const name = this.itemName(stack.item);
    const charge = toolCharge(this.content, stack);
    if (charge) return `${name} — ${this.i18n.t('inventory.waterLeft', charge)}`;
    return def?.energy ? `${name} — ${this.i18n.t('inventory.eatHint', { energy: def.energy })}` : name;
  }

  // ------------------------------------------------------------------ input (UI coordinates)

  /** Centre of a slot in UI pixels (panel slots when open, hotbar otherwise). */
  slotCenter(index: number): { x: number; y: number } | null {
    const v = (this.isOpen ? this.panelSlots : this.hotbarSlots)[index];
    return v ? { x: v.x + S / 2, y: v.y + S / 2 } : null;
  }

  /** True if the point is on the hotbar or the open panel (the world must ignore the click). */
  covers(x: number, y: number): boolean {
    return (this.hotbar.visible && inside(this.hotbarRect, x, y)) || (this.isOpen && inside(this.panelRect, x, y));
  }

  /** Slot index under the point, -1 for the trash, null for nothing. */
  private hit(x: number, y: number): number | null {
    if (this.isOpen) {
      if (inside(this.trashRect, x, y)) return -1;
      const s = this.panelSlots.find((v) => inside({ x: v.x, y: v.y, w: S, h: S }, x, y));
      return s ? s.index : null;
    }
    const s = this.hotbarSlots.find((v) => inside({ x: v.x, y: v.y, w: S, h: S }, x, y));
    return s ? s.index : null;
  }

  pointerDown(x: number, y: number, button: 'left' | 'right', shift: boolean): void {
    const index = this.hit(x, y);
    if (index === null || index < 0) return;
    if (!this.isOpen) {
      if (button === 'left') this.select(index);
      return;
    }
    const stack = this.sim.state.inventory.slots[index];
    if (!stack) return;
    if (button === 'right') {
      if (isEdible(this.content, stack.item)) this.sim.dispatch({ type: 'eat', slot: index });
      return;
    }
    if (shift) {
      if (this.sim.dispatch({ type: 'quickMove', slot: index }).ok) playSfx(this.scene, 'sfx_click', 0.3);
      return;
    }
    const icon = this.scene.add.image(x, y, textureKey.item(stack.item)).setDepth(70);
    this.drag = { from: index, icon };
    this.refresh();
  }

  pointerMove(x: number, y: number): void {
    if (!this.isOpen) return;
    const index = this.hit(x, y);
    this.drawTrash(!!this.drag && index === -1);
    if (this.drag) this.drag.icon.setPosition(Math.round(x), Math.round(y));
    const text = this.describe(this.drag ? (index === -1 ? -1 : this.drag.from) : index);
    if (this.tooltip.text !== text) this.tooltip.setText(text);
  }

  pointerUp(x: number, y: number): void {
    if (!this.drag) return;
    const from = this.drag.from;
    const to = this.hit(x, y);
    this.cancelDrag();
    if (to === -1) {
      if (this.sim.dispatch({ type: 'trashItem', slot: from }).ok) playSfx(this.scene, 'sfx_click', 0.3);
    } else if (to !== null && to !== from) {
      if (this.sim.dispatch({ type: 'moveItem', from, to }).ok) playSfx(this.scene, 'sfx_click', 0.3);
    }
    this.drawTrash(false);
  }

  private cancelDrag(): void {
    this.drag?.icon.destroy();
    this.drag = null;
    this.refresh();
  }

  select(index: number): void {
    this.sim.dispatch({ type: 'selectSlot', index });
  }

  /** Mouse wheel: next/previous hotbar slot, wrapping around. */
  cycle(step: number): void {
    const n = this.hotbarCount;
    this.select((((this.sim.state.inventory.selected + step) % n) + n) % n);
  }

  open(): void {
    if (this.isOpen) return;
    this.sim.dispatch({ type: 'pause', reason: INVENTORY_PAUSE });
    this.panel.setVisible(true);
    this.hotbar.setVisible(false);
    this.tooltip.setText('');
    this.refresh();
    playSfx(this.scene, 'sfx_click', 0.3);
  }

  close(): void {
    if (!this.isOpen) return;
    this.cancelDrag();
    this.panel.setVisible(false);
    this.hotbar.setVisible(true);
    this.sim.dispatch({ type: 'resume', reason: INVENTORY_PAUSE });
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }
}
