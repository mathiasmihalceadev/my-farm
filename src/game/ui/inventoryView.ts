import type Phaser from 'phaser';
import { isEdible, type Content } from '../../content';
import type { I18n, I18nKey } from '../../i18n';
import { isPlaceable, toolCharge, treeForSeed, type Simulation } from '../../sim';
import { playSfx } from '../audio';
import { textureKey } from '../assets';
import { GAME_HEIGHT, GAME_WIDTH } from '../config';
import { RecipeList } from './recipeList';
import {
  centre,
  COLS,
  GAP,
  gridSize,
  HIGHLIGHT,
  inside,
  makeGrid,
  makeSlot,
  makeTab,
  S,
  showStack,
  slotAt,
  SLOT_EDGE,
  SLOT_FILL,
  type Panel,
  type Rect,
  type SlotView,
  type UiKit,
} from './slotGrid';

const INVENTORY_PAUSE = 'menu.inventory';
type Tab = 'items' | 'crafting';


/** Hotbar (always visible) and the inventory panel (E): items tab (drag and drop, shift-click, trash, eating) and crafting tab. */
export class InventoryView implements Panel {
  private readonly scene: Phaser.Scene;
  private hotbar!: Phaser.GameObjects.Container;
  private hotbarSlots: SlotView[] = [];
  private hotbarRect!: Rect;
  /** Name of the item under the pointer, shown above the hotbar while the panel is closed. */
  private hotbarLabel!: { box: Phaser.GameObjects.Graphics; text: Phaser.GameObjects.Text; layer: Phaser.GameObjects.Container };
  private hoverSlot: number | null = null;
  private lastPointer = { x: -1, y: -1 };
  private selection!: Phaser.GameObjects.Graphics;
  private panel!: Phaser.GameObjects.Container;
  private panelRect!: Rect;
  private itemsLayer!: Phaser.GameObjects.Container;
  private craftLayer!: Phaser.GameObjects.Container;
  private panelSlots: SlotView[] = [];
  private trashRect!: Rect;
  private trashGfx!: Phaser.GameObjects.Graphics;
  private tooltip!: Phaser.GameObjects.Text;
  private tabs!: Record<Tab, { rect: Rect; draw: (active: boolean) => void }>;
  private tab: Tab = 'items';
  private recipes!: RecipeList;
  private drag: { from: number; icon: Phaser.GameObjects.Image } | null = null;
  private hotbarHidden = false;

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

  private buildHotbar(): void {
    const w = COLS * S + (COLS - 1) * GAP + 6;
    const h = S + 6;
    const x = Math.floor((GAME_WIDTH - w) / 2);
    const y = GAME_HEIGHT - h - 2;
    this.hotbarRect = { x, y, w, h };
    const bg = this.kit.panel(x, y, w, h);
    const slotsGfx = this.scene.add.graphics();
    this.hotbar = this.scene.add.container(0, 0, [bg, slotsGfx]).setDepth(50);
    for (let i = 0; i < this.hotbarCount; i++) this.hotbarSlots.push(makeSlot(this.kit, this.hotbar, slotsGfx, i, x + 3 + i * (S + GAP), y + 3));
    this.selection = this.scene.add.graphics();
    this.hotbar.add(this.selection);
    this.hotbarSlots.forEach((v) => this.kit.target(`hotbar.${v.index}`, () => (this.hotbar.visible ? { x: v.x, y: v.y, w: S, h: S } : null)));
    const box = this.scene.add.graphics();
    const text = this.kit.text(0, 0, '', 7).setOrigin(0.5, 0.5);
    this.hotbarLabel = { box, text, layer: this.scene.add.container(0, 0, [box, text]).setDepth(55).setVisible(false) };
    this.kit.target('hotbar.label', () => (this.hotbarLabel.layer.visible ? { x: text.x - text.width / 2, y: text.y - 4, w: text.width, h: 8 } : null));
  }

  /** Shows the name of the hotbar item under the pointer (panel closed), or hides the label. */
  private hoverHotbar(x: number, y: number): void {
    this.lastPointer = { x, y };
    const view = this.hotbar.visible && !this.isOpen ? this.hotbarSlots.find((v) => x >= v.x && x < v.x + S && y >= v.y && y < v.y + S) : undefined;
    const stack = view ? this.sim.state.inventory.slots[view.index] : null;
    const label = this.hotbarLabel;
    if (!view || !stack) {
      this.hoverSlot = null;
      label.layer.setVisible(false);
      return;
    }
    const name = this.itemName(stack.item);
    if (this.hoverSlot === view.index && label.text.text === name && label.layer.visible) return;
    this.hoverSlot = view.index;
    label.text.setText(name);
    const w = Math.ceil(label.text.width) + 8;
    const h = 12;
    const cx = Math.min(GAME_WIDTH - 2 - w / 2, Math.max(2 + w / 2, view.x + S / 2));
    const top = this.hotbarRect.y - h - 2;
    label.box.clear();
    label.box.fillStyle(0xfaf8f0, 1).fillRect(Math.round(cx - w / 2), top, w, h);
    label.box.lineStyle(1, 0x20150d, 1).strokeRect(Math.round(cx - w / 2) + 0.5, top + 0.5, w - 1, h - 1);
    label.text.setPosition(Math.round(cx), top + h / 2);
    label.layer.setVisible(true);
  }

  private buildPanel(): void {
    const total = this.content.balance.inventory.slots;
    const grid = gridSize(total, 4); // 4 px between hotbar row and backpack
    const w = grid.w + S + 6 + 16;
    const h = 18 + grid.h + 20;
    const x = Math.floor((GAME_WIDTH - w) / 2);
    const y = Math.floor((GAME_HEIGHT - h) / 2) - 10;
    this.panelRect = { x, y, w, h };
    const bg = this.kit.panel(x, y, w, h);
    const title = this.kit.text(x + 8, y + 4, this.i18n.t('inventory.title'), 9);
    this.itemsLayer = this.scene.add.container(0, 0);
    this.craftLayer = this.scene.add.container(0, 0).setVisible(false);
    this.panel = this.scene.add.container(0, 0, [bg, title, this.itemsLayer, this.craftLayer]).setDepth(60).setVisible(false);

    const tabW = 50;
    const tabRect = (i: number): Rect => ({ x: x + w - 8 - (2 - i) * (tabW + 2) + 2, y: y + 4, w: tabW, h: 11 });
    this.tabs = {
      items: { rect: tabRect(0), draw: makeTab(this.kit, this.panel, tabRect(0), this.i18n.t('inventory.tab.items')) },
      crafting: { rect: tabRect(1), draw: makeTab(this.kit, this.panel, tabRect(1), this.i18n.t('inventory.tab.crafting')) },
    };
    for (const t of ['items', 'crafting'] as const) this.kit.target(`inventory.tab.${t}`, () => (this.isOpen ? this.tabs[t].rect : null));

    const gx = x + 8;
    const gy = y + 18;
    this.panelSlots = makeGrid(this.kit, this.itemsLayer, total, gx, gy, 4);
    this.panelSlots.forEach((v) => this.kit.target(`inventory.${v.index}`, () => (this.isOpen && this.tab === 'items' ? { x: v.x, y: v.y, w: S, h: S } : null)));
    this.trashRect = { x: gx + grid.w + 6, y: gy + grid.h - S, w: S, h: S };
    this.trashGfx = this.scene.add.graphics();
    this.itemsLayer.add(this.trashGfx);
    this.drawTrash(false);
    this.tooltip = this.kit.text(x + 8, y + h - 15, '', 7);
    this.panel.add(this.tooltip);
    this.buildCrafting(gx, gy, w - 16, grid.h, y + h - 14);
    this.showTab('items');
  }

  /** Crafting tab: the recipes made by hand (station recipes are cooked at a campfire or oven). */
  private buildCrafting(x: number, y: number, w: number, h: number, pagerY: number): void {
    this.recipes = new RecipeList({
      scene: this.scene,
      kit: this.kit,
      i18n: this.i18n,
      content: this.content,
      sim: this.sim,
      layer: this.craftLayer,
      area: { x, y, w, h },
      pagerY,
      recipes: [...this.content.recipes.values()].filter((r) => !r.station),
      targetPrefix: 'craft',
      shown: () => this.isOpen && this.tab === 'crafting',
      make: (recipe) => this.sim.dispatch({ type: 'craft', recipe: recipe.id }).ok,
      tooltip: this.tooltip,
    });
  }

  /** Mouse wheel over the open inventory: pages of the crafting tab. Returns false when it did nothing. */
  wheel(dy: number): boolean {
    if (!this.isOpen || this.tab !== 'crafting') return false;
    return this.recipes.wheel(dy);
  }

  private showTab(tab: Tab): void {
    this.tab = tab;
    this.cancelDrag();
    this.itemsLayer.setVisible(tab === 'items');
    this.craftLayer.setVisible(tab === 'crafting');
    this.tabs.items.draw(tab === 'items');
    this.tabs.crafting.draw(tab === 'crafting');
    this.tooltip.setText('');
    this.recipes.reset();
    this.refresh();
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
    const show = (view: SlotView) => showStack(this.content, view, inv.slots[view.index], this.drag?.from === view.index);
    this.hotbarSlots.forEach(show);
    this.panelSlots.forEach(show);
    // the hovered item may have been used up or swapped
    if (this.hoverSlot !== null) this.hoverHotbar(this.lastPointer.x, this.lastPointer.y);
    const sel = this.hotbarSlots[inv.selected];
    this.selection.clear();
    if (sel) {
      this.selection.lineStyle(2, HIGHLIGHT, 1).strokeRect(sel.x - 0.5, sel.y - 0.5, S + 1, S + 1);
      this.selection.lineStyle(1, 0x20150d, 0.8).strokeRect(sel.x - 2, sel.y - 2, S + 4, S + 4);
    }
    if (this.isOpen && this.tab === 'crafting') this.recipes.draw();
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
    if (isPlaceable(this.content, stack.item)) return `${name} — ${this.i18n.t('inventory.placeHint')}`;
    if (treeForSeed(this.sim, stack.item)) return `${name} — ${this.i18n.t('inventory.plantHint')}`;
    return def?.energy ? `${name} — ${this.i18n.t('inventory.eatHint', { energy: def.energy })}` : name;
  }

  // ------------------------------------------------------------------ input (UI coordinates)

  /** Centre of a slot in UI pixels (panel slots when open, hotbar otherwise). */
  slotCenter(index: number): { x: number; y: number } | null {
    const v = (this.isOpen ? this.panelSlots : this.hotbarSlots)[index];
    return v ? centre({ x: v.x, y: v.y, w: S, h: S }) : null;
  }

  /** True if the point is on the hotbar or the open panel (the world must ignore the click). */
  covers(x: number, y: number): boolean {
    return (this.hotbar.visible && inside(this.hotbarRect, x, y)) || (this.isOpen && inside(this.panelRect, x, y));
  }

  /** Slot index under the point, -1 for the trash, null for nothing. */
  private hit(x: number, y: number): number | null {
    if (this.isOpen) {
      if (this.tab !== 'items') return null;
      if (inside(this.trashRect, x, y)) return -1;
      return slotAt(this.panelSlots, x, y)?.index ?? null;
    }
    if (!this.hotbar.visible) return null;
    return slotAt(this.hotbarSlots, x, y)?.index ?? null;
  }

  pointerDown(x: number, y: number, button: 'left' | 'right', shift: boolean): void {
    if (this.isOpen && button === 'left') {
      const tab = (['items', 'crafting'] as const).find((t) => inside(this.tabs[t].rect, x, y));
      if (tab) {
        if (tab !== this.tab) playSfx(this.scene, 'sfx_click', 0.3);
        this.showTab(tab);
        return;
      }
      if (this.tab === 'crafting') {
        this.recipes.pointerDown(x, y);
        return;
      }
    }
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
    this.hoverHotbar(x, y);
    if (!this.isOpen) return;
    if (this.tab === 'crafting') {
      this.recipes.pointerMove(x, y);
      return;
    }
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

  /** Other panels (shop, chest) hide the hotbar while they show the inventory themselves. */
  setHotbarHidden(hidden: boolean): void {
    this.hotbarHidden = hidden;
    this.hotbar.setVisible(!hidden && !this.isOpen);
    if (hidden) this.hoverHotbar(-1, -1);
  }

  open(): void {
    if (this.isOpen) return;
    this.sim.dispatch({ type: 'pause', reason: INVENTORY_PAUSE });
    this.panel.setVisible(true);
    this.hotbar.setVisible(false);
    this.hoverHotbar(-1, -1);
    this.showTab(this.tab);
    playSfx(this.scene, 'sfx_click', 0.3);
  }

  close(): void {
    if (!this.isOpen) return;
    this.cancelDrag();
    this.panel.setVisible(false);
    this.hotbar.setVisible(!this.hotbarHidden);
    this.sim.dispatch({ type: 'resume', reason: INVENTORY_PAUSE });
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }
}
