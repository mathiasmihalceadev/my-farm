import type Phaser from 'phaser';
import type { Content } from '../../content';
import type { I18n } from '../../i18n';
import { openChest, type Simulation, type SlotRef } from '../../sim';
import { playSfx } from '../audio';
import { textureKey } from '../assets';
import { GAME_HEIGHT, GAME_WIDTH } from '../config';
import { gridSize, inside, makeGrid, S, showStack, slotAt, type Panel, type Rect, type SlotView, type UiKit } from './slotGrid';

/** The chest window: chest slots above, the inventory below; drag and drop and shift-click between them. */
export class ChestView implements Panel {
  private readonly scene: Phaser.Scene;
  private container!: Phaser.GameObjects.Container;
  private rect!: Rect;
  private chestSlots: SlotView[] = [];
  private invSlots: SlotView[] = [];
  private drag: { from: SlotRef; icon: Phaser.GameObjects.Image } | null = null;

  constructor(
    private readonly kit: UiKit,
    private readonly sim: Simulation,
    private readonly i18n: I18n,
    private readonly content: Content,
    private readonly onVisible: (open: boolean) => void,
  ) {
    this.scene = kit.scene;
    this.build();
    const offs = [
      this.sim.events.on('chestOpened', () => this.show()),
      this.sim.events.on('chestClosed', () => this.hide()),
      this.sim.events.on('inventoryChanged', () => this.refresh()),
    ];
    this.scene.events.once('shutdown', () => offs.forEach((off) => off()));
  }

  get isOpen(): boolean {
    return this.container.visible;
  }

  private build(): void {
    const chestCount = Math.max(...this.content.building.chests.map((c) => c.slots), 1);
    const invCount = this.content.balance.inventory.slots;
    const cg = gridSize(chestCount);
    const ig = gridSize(invCount, 4);
    const w = Math.max(cg.w, ig.w) + 16;
    const h = 18 + cg.h + 16 + ig.h + 18;
    const x = Math.floor((GAME_WIDTH - w) / 2);
    const y = Math.floor((GAME_HEIGHT - h) / 2) - 12;
    this.rect = { x, y, w, h };
    const bg = this.kit.panel(x, y, w, h);
    const title = this.kit.text(x + 8, y + 4, this.i18n.t('chest.title'), 9);
    const invTitle = this.kit.text(x + 8, y + 18 + cg.h + 4, this.i18n.t('inventory.title'), 7);
    const hint = this.kit.text(x + 8, y + h - 14, this.i18n.t('chest.hint'), 6, '#6e5a44');
    this.container = this.scene.add.container(0, 0, [bg, title, invTitle, hint]).setDepth(60).setVisible(false);
    this.chestSlots = makeGrid(this.kit, this.container, chestCount, x + 8, y + 18);
    this.invSlots = makeGrid(this.kit, this.container, invCount, x + 8, y + 18 + cg.h + 16, 4);
    const rect = (v: SlotView) => (this.isOpen ? { x: v.x, y: v.y, w: S, h: S } : null);
    this.chestSlots.forEach((v) => this.kit.target(`chest.${v.index}`, () => rect(v)));
    this.invSlots.forEach((v) => this.kit.target(`chest.inventory.${v.index}`, () => rect(v)));
  }

  refresh(): void {
    if (!this.isOpen) return;
    const chest = openChest(this.sim);
    const items = chest?.items ?? [];
    const inv = this.sim.state.inventory.slots;
    const hidden = (ref: SlotRef) => this.drag?.from.in === ref.in && this.drag.from.slot === ref.slot;
    for (const v of this.chestSlots) showStack(this.content, v, items[v.index], hidden({ in: 'chest', slot: v.index }));
    for (const v of this.invSlots) showStack(this.content, v, inv[v.index], hidden({ in: 'inventory', slot: v.index }));
  }

  private show(): void {
    this.container.setVisible(true);
    this.onVisible(true);
    this.refresh();
  }

  private hide(): void {
    if (!this.isOpen) return;
    this.cancelDrag();
    this.container.setVisible(false);
    this.onVisible(false);
  }

  close(): void {
    if (this.isOpen) this.sim.dispatch({ type: 'closeChest' });
  }

  covers(x: number, y: number): boolean {
    return this.isOpen && inside(this.rect, x, y);
  }

  private hit(x: number, y: number): SlotRef | null {
    const c = slotAt(this.chestSlots, x, y);
    if (c) return { in: 'chest', slot: c.index };
    const i = slotAt(this.invSlots, x, y);
    return i ? { in: 'inventory', slot: i.index } : null;
  }

  private stackAt(ref: SlotRef) {
    return ref.in === 'chest' ? openChest(this.sim)?.items?.[ref.slot] : this.sim.state.inventory.slots[ref.slot];
  }

  pointerDown(x: number, y: number, button: 'left' | 'right', shift: boolean): void {
    if (!this.isOpen || button !== 'left') return;
    const ref = this.hit(x, y);
    const stack = ref && this.stackAt(ref);
    if (!ref || !stack) return;
    if (shift) {
      if (this.sim.dispatch({ type: 'chestQuickMove', from: ref }).ok) playSfx(this.scene, 'sfx_click', 0.3);
      return;
    }
    this.drag = { from: ref, icon: this.scene.add.image(x, y, textureKey.item(stack.item)).setDepth(70) };
    this.refresh();
  }

  pointerMove(x: number, y: number): void {
    this.drag?.icon.setPosition(Math.round(x), Math.round(y));
  }

  pointerUp(x: number, y: number): void {
    if (!this.drag) return;
    const from = this.drag.from;
    const to = this.hit(x, y);
    this.cancelDrag();
    if (to && (to.in !== from.in || to.slot !== from.slot) && this.sim.dispatch({ type: 'chestMove', from, to }).ok) playSfx(this.scene, 'sfx_click', 0.3);
  }

  private cancelDrag(): void {
    this.drag?.icon.destroy();
    this.drag = null;
    this.refresh();
  }
}
