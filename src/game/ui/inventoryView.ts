import type Phaser from 'phaser';
import { isEdible, type Content, type RecipeDef } from '../../content';
import type { I18n, I18nKey } from '../../i18n';
import { countOf, craftProblem, isPlaceable, toolCharge, treeForSeed, type Simulation } from '../../sim';
import { playSfx } from '../audio';
import { textureKey } from '../assets';
import { GAME_HEIGHT, GAME_WIDTH } from '../config';
import { fitText } from './widgets';
import {
  BAD_INK,
  centre,
  COLS,
  FONT_INK,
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

interface RecipeCard {
  recipe: RecipeDef;
  /** Page of the crafting tab the card is on. */
  page: number;
  /** Display objects of the card, shown only on its page. */
  parts: Phaser.GameObjects.GameObject[];
  rect: Rect;
  bg: Phaser.GameObjects.Graphics;
  icon: Phaser.GameObjects.Image;
  inputs: Phaser.GameObjects.Text[];
}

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
  private cards: RecipeCard[] = [];
  private hoverCard: RecipeCard | null = null;
  /** Crafting tab paging: more recipes than fit show as pages (arrows or mouse wheel). */
  private craftPage = 0;
  private craftPages = 1;
  private craftPager!: { prev: Rect; next: Rect; label: Phaser.GameObjects.Text; layer: Phaser.GameObjects.Container };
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

  /** Recipe cards in three columns, as many pages as needed; the pager sits on the panel's bottom line at `pagerY`. */
  private buildCrafting(x: number, y: number, w: number, h: number, pagerY: number): void {
    const recipes = [...this.content.recipes.values()];
    const cols = 3;
    const cw = Math.floor((w - (cols - 1) * 3) / cols);
    const ch = 19;
    // cards may use the whole panel down to the bottom line (tooltip and pager)
    const rows = Math.max(1, Math.floor((Math.max(h, pagerY - 3 - y) + 2) / (ch + 2)));
    const perPage = rows * cols;
    this.craftPages = Math.max(1, Math.ceil(recipes.length / perPage));
    this.cards = recipes.map((recipe, n) => {
      const page = Math.floor(n / perPage);
      const i = n % perPage;
      const rect = { x: x + (i % cols) * (cw + 3), y: y + Math.floor(i / cols) * (ch + 2), w: cw, h: ch };
      const bg = this.scene.add.graphics();
      const icon = this.scene.add.image(rect.x + 10, rect.y + ch / 2, textureKey.item(recipe.output.item));
      const name = this.kit.text(rect.x + 19, rect.y, this.itemName(recipe.output.item), 7);
      fitText(name, rect.w - 21);
      const parts: Phaser.GameObjects.GameObject[] = [bg, icon, name];
      const step = Math.min(34, Math.floor((cw - 20) / Math.max(1, recipe.inputs.length)));
      const inputs = recipe.inputs.map((input, j) => {
        const ix = rect.x + 19 + j * step;
        const small = this.scene.add.image(ix + 4, rect.y + ch - 4, textureKey.item(input.item)).setScale(0.5);
        const t = this.kit.text(ix + 10, rect.y + ch - 4, '', 6).setOrigin(0, 0.5);
        parts.push(small, t);
        return t;
      });
      this.craftLayer.add(parts);
      this.kit.target(`craft.${recipe.id}`, () => (this.isOpen && this.tab === 'crafting' && this.craftPage === page ? rect : null));
      return { recipe, page, parts, rect, bg, icon, inputs };
    });
    // Pager: ‹ 1/3 › on the panel's bottom line, right-aligned (the tooltip uses the left).
    const py = pagerY - 2;
    const next: Rect = { x: x + w - 12, y: py, w: 11, h: 11 };
    const prev: Rect = { x: next.x - 38, y: py, w: 11, h: 11 };
    const g = this.scene.add.graphics();
    for (const [r, dir] of [[prev, -1], [next, 1]] as const) {
      g.fillStyle(0xb47b48, 1).fillRect(r.x, r.y, r.w, r.h);
      g.lineStyle(1, 0x20150d, 1).strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
      const cx = r.x + r.w / 2;
      const cy = r.y + r.h / 2;
      g.fillStyle(0xfaf8f0, 1).fillTriangle(cx + dir * 3, cy, cx - dir * 2, cy - 3, cx - dir * 2, cy + 3);
    }
    const label = this.kit.text((prev.x + prev.w + next.x) / 2, py + 6, '', 7).setOrigin(0.5);
    const layer = this.scene.add.container(0, 0, [g, label]).setVisible(this.craftPages > 1);
    this.craftLayer.add(layer);
    this.craftPager = { prev, next, label, layer };
    this.kit.target('craft.page.next', () => (this.isOpen && this.tab === 'crafting' && this.craftPages > 1 ? next : null));
    this.kit.target('craft.page.prev', () => (this.isOpen && this.tab === 'crafting' && this.craftPages > 1 ? prev : null));
    this.showCraftPage(0);
  }

  /** Shows a page of the crafting tab (wraps around). */
  private showCraftPage(page: number): void {
    this.craftPage = ((page % this.craftPages) + this.craftPages) % this.craftPages;
    for (const card of this.cards) for (const part of card.parts) (part as unknown as Phaser.GameObjects.Components.Visible).setVisible(card.page === this.craftPage);
    this.craftPager.label.setText(`${this.craftPage + 1}/${this.craftPages}`);
    this.hoverCard = null;
    if (this.isOpen && this.tab === 'crafting') this.drawCards();
  }

  /** Mouse wheel over the open inventory: pages of the crafting tab. Returns false when it did nothing. */
  wheel(dy: number): boolean {
    if (!this.isOpen || this.tab !== 'crafting' || this.craftPages < 2 || dy === 0) return false;
    this.showCraftPage(this.craftPage + Math.sign(dy));
    return true;
  }

  private drawCards(): void {
    const slots = this.sim.state.inventory.slots;
    for (const card of this.cards) {
      if (card.page !== this.craftPage) continue;
      const ok = craftProblem(this.content, slots, card.recipe) === null;
      const { x, y, w, h } = card.rect;
      const hover = this.hoverCard === card;
      card.bg.clear();
      card.bg.fillStyle(hover && ok ? 0xe8d8b8 : SLOT_FILL, 1).fillRect(x, y, w, h);
      card.bg.lineStyle(1, hover ? HIGHLIGHT : SLOT_EDGE, 1).strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
      card.icon.setAlpha(ok ? 1 : 0.45);
      card.recipe.inputs.forEach((input, j) => {
        const have = countOf(slots, input.item);
        card.inputs[j]!.setText(`${Math.min(have, 999)}/${input.count}`).setColor(have >= input.count ? FONT_INK : BAD_INK);
      });
    }
  }

  private showTab(tab: Tab): void {
    this.tab = tab;
    this.cancelDrag();
    this.itemsLayer.setVisible(tab === 'items');
    this.craftLayer.setVisible(tab === 'crafting');
    this.tabs.items.draw(tab === 'items');
    this.tabs.crafting.draw(tab === 'crafting');
    this.tooltip.setText('');
    this.hoverCard = null;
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
    if (this.isOpen && this.tab === 'crafting') this.drawCards();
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

  private describeCard(card: RecipeCard | null): string {
    if (!card) return '';
    const name = this.itemName(card.recipe.output.item);
    const problem = craftProblem(this.content, this.sim.state.inventory.slots, card.recipe);
    const hint = problem === 'missingInputs' ? 'craft.missing' : problem === 'noRoom' ? 'craft.noRoom' : 'craft.hint';
    return `${name} — ${this.i18n.t(hint)}`;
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
        if (this.craftPages > 1 && inside(this.craftPager.prev, x, y)) return this.showCraftPage(this.craftPage - 1);
        if (this.craftPages > 1 && inside(this.craftPager.next, x, y)) return this.showCraftPage(this.craftPage + 1);
        const card = this.cards.find((c) => c.page === this.craftPage && inside(c.rect, x, y));
        if (card && this.sim.dispatch({ type: 'craft', recipe: card.recipe.id }).ok) playSfx(this.scene, 'sfx_click', 0.4);
        if (card) this.tooltip.setText(this.describeCard(card));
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
      const card = this.cards.find((c) => c.page === this.craftPage && inside(c.rect, x, y)) ?? null;
      if (card !== this.hoverCard) {
        this.hoverCard = card;
        this.drawCards();
        this.tooltip.setText(this.describeCard(card));
      }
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
