import type Phaser from 'phaser';
import type { Content, ShopDef } from '../../content';
import type { I18n, I18nKey } from '../../i18n';
import { buyPriceOf, sellPriceOf, type Simulation } from '../../sim';
import { playSfx } from '../audio';
import { textureKey } from '../assets';
import { GAME_HEIGHT, GAME_WIDTH } from '../config';
import {
  BAD_INK,
  FONT_INK,
  gridSize,
  HIGHLIGHT,
  inside,
  makeCoins,
  makeGrid,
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

type Tab = 'buy' | 'sell';

interface StockRow {
  item: string;
  price: number;
  rect: Rect;
  bg: Phaser.GameObjects.Graphics;
  priceText: Phaser.GameObjects.Text;
}

/** The cart window: buy tab (stock list) and sell tab (the inventory). Opened and closed by the simulation's shop state. */
export class ShopView implements Panel {
  private readonly scene: Phaser.Scene;
  private container!: Phaser.GameObjects.Container;
  private rect!: Rect;
  private buyLayer!: Phaser.GameObjects.Container;
  private sellLayer!: Phaser.GameObjects.Container;
  private tabs!: Record<Tab, { rect: Rect; draw: (active: boolean) => void }>;
  private closeRect!: Rect;
  private tab: Tab = 'buy';
  private rows: StockRow[] = [];
  private slots: SlotView[] = [];
  private hint!: Phaser.GameObjects.Text;
  private tooltip!: Phaser.GameObjects.Text;
  private setMoney!: (amount: number) => void;
  private shop: ShopDef | null = null;
  private hoverRow: StockRow | null = null;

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
      this.sim.events.on('shopOpened', (e) => this.show(e.shop)),
      this.sim.events.on('shopClosed', () => this.hide()),
      this.sim.events.on('inventoryChanged', () => this.refresh()),
      this.sim.events.on('moneyChanged', () => this.refresh()),
      this.sim.events.on('itemBought', () => playSfx(this.scene, 'sfx_coins')),
      this.sim.events.on('itemSold', () => playSfx(this.scene, 'sfx_coins')),
    ];
    this.scene.events.once('shutdown', () => offs.forEach((off) => off()));
  }

  get isOpen(): boolean {
    return this.container.visible;
  }

  private build(): void {
    const total = this.content.balance.inventory.slots;
    const grid = gridSize(total, 4);
    const w = grid.w + 16;
    const h = 196;
    const x = Math.floor((GAME_WIDTH - w) / 2);
    const y = Math.floor((GAME_HEIGHT - h) / 2) - 12;
    this.rect = { x, y, w, h };
    const bg = this.kit.panel(x, y, w, h);
    const title = this.kit.text(x + 8, y + 4, this.i18n.t('shop.title'), 9);
    this.container = this.scene.add.container(0, 0, [bg, title]).setDepth(60).setVisible(false);
    this.setMoney = makeCoins(this.kit, this.container, x + 8, y + 24, 8);

    // Close button (top right).
    this.closeRect = { x: x + w - 18, y: y + 4, w: 12, h: 12 };
    const close = this.scene.add.graphics();
    close.fillStyle(0xb47b48, 1).fillRect(this.closeRect.x, this.closeRect.y, 12, 12);
    close.lineStyle(1, 0x20150d, 1).strokeRect(this.closeRect.x + 0.5, this.closeRect.y + 0.5, 11, 11);
    close.lineStyle(1, 0xfaf8f0, 1).lineBetween(this.closeRect.x + 3, this.closeRect.y + 3, this.closeRect.x + 9, this.closeRect.y + 9);
    close.lineBetween(this.closeRect.x + 9, this.closeRect.y + 3, this.closeRect.x + 3, this.closeRect.y + 9);
    this.container.add(close);
    this.kit.target('shop.close', () => (this.isOpen ? this.closeRect : null));

    const tabW = 56;
    const tabRect = (i: number): Rect => ({ x: x + w - 24 - (2 - i) * (tabW + 2), y: y + 18, w: tabW, h: 12 });
    this.tabs = {
      buy: { rect: tabRect(0), draw: makeTab(this.kit, this.container, tabRect(0), this.i18n.t('shop.tab.buy')) },
      sell: { rect: tabRect(1), draw: makeTab(this.kit, this.container, tabRect(1), this.i18n.t('shop.tab.sell')) },
    };
    for (const t of ['buy', 'sell'] as const) this.kit.target(`shop.tab.${t}`, () => (this.isOpen ? this.tabs[t].rect : null));

    this.buyLayer = this.scene.add.container(0, 0);
    this.sellLayer = this.scene.add.container(0, 0);
    this.container.add([this.buyLayer, this.sellLayer]);
    this.slots = makeGrid(this.kit, this.sellLayer, total, x + 8, y + 40, 4);
    this.slots.forEach((v) => this.kit.target(`shop.slot.${v.index}`, () => (this.isOpen && this.tab === 'sell' ? { x: v.x, y: v.y, w: S, h: S } : null)));
    this.tooltip = this.kit.text(x + 8, y + 40 + grid.h + 8, '', 7);
    this.sellLayer.add(this.tooltip);
    this.hint = this.kit.text(x + 8, y + h - 14, '', 6, '#6e5a44');
    this.container.add(this.hint);
  }

  /** One row per stock item: icon, name, price; two columns. */
  private buildRows(shop: ShopDef): void {
    this.buyLayer.removeAll(true);
    const { x, y, w } = this.rect;
    const colW = Math.floor((w - 19) / 2);
    const rowH = 20;
    this.rows = shop.stock.map((item, i) => {
      const rect = { x: x + 8 + (i % 2) * (colW + 3), y: y + 40 + Math.floor(i / 2) * (rowH + 3), w: colW, h: rowH };
      const price = buyPriceOf(this.content, shop, item) ?? 0;
      const bg = this.scene.add.graphics();
      const icon = this.scene.add.image(rect.x + 11, rect.y + rowH / 2, textureKey.item(item));
      const name = this.kit.text(rect.x + 22, rect.y + rowH / 2, this.i18n.t(`items.${item}` as I18nKey), 7).setOrigin(0, 0.5);
      const coin = this.scene.add.image(rect.x + rect.w - 4, rect.y + rowH / 2, textureKey.ui('coin')).setOrigin(1, 0.5);
      const priceText = this.kit.text(coin.x - coin.width - 2, rect.y + rowH / 2, String(price), 7).setOrigin(1, 0.5);
      this.buyLayer.add([bg, icon, name, coin, priceText]);
      this.kit.target(`shop.buy.${item}`, () => (this.isOpen && this.tab === 'buy' ? rect : null));
      return { item, price, rect, bg, priceText };
    });
  }

  private showTab(tab: Tab): void {
    this.tab = tab;
    this.buyLayer.setVisible(tab === 'buy');
    this.sellLayer.setVisible(tab === 'sell');
    this.tabs.buy.draw(tab === 'buy');
    this.tabs.sell.draw(tab === 'sell');
    this.hint.setText(this.i18n.t(tab === 'buy' ? 'shop.buyHint' : 'shop.sellHint'));
    this.tooltip.setText('');
    this.refresh();
  }

  refresh(): void {
    if (!this.isOpen) return;
    const money = this.sim.state.economy.money;
    this.setMoney(money);
    for (const row of this.rows) {
      const { x, y, w, h } = row.rect;
      const hover = row === this.hoverRow;
      row.bg.clear();
      row.bg.fillStyle(hover ? 0xe8d8b8 : SLOT_FILL, 1).fillRect(x, y, w, h);
      row.bg.lineStyle(1, hover ? HIGHLIGHT : SLOT_EDGE, 1).strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
      row.priceText.setColor(money >= row.price ? FONT_INK : BAD_INK);
    }
    const inv = this.sim.state.inventory.slots;
    for (const v of this.slots) {
      const stack = inv[v.index];
      showStack(this.content, v, stack, false, !!stack && sellPriceOf(this.content, stack.item) === null);
    }
  }

  private show(shopId: string): void {
    const shop = this.content.shops.get(shopId);
    if (!shop) return;
    if (this.shop !== shop) {
      this.shop = shop;
      this.buildRows(shop);
    }
    this.container.setVisible(true);
    this.onVisible(true);
    this.showTab('buy');
    playSfx(this.scene, 'sfx_click', 0.3);
  }

  private hide(): void {
    if (!this.isOpen) return;
    this.container.setVisible(false);
    this.hoverRow = null;
    this.onVisible(false);
  }

  close(): void {
    if (this.isOpen) this.sim.dispatch({ type: 'closeShop' });
  }

  covers(x: number, y: number): boolean {
    return this.isOpen && inside(this.rect, x, y);
  }

  pointerDown(x: number, y: number, button: 'left' | 'right', shift: boolean): void {
    if (!this.isOpen) return;
    if (button === 'left' && inside(this.closeRect, x, y)) {
      this.close();
      return;
    }
    const tab = (['buy', 'sell'] as const).find((t) => inside(this.tabs[t].rect, x, y));
    if (tab && button === 'left') {
      if (tab !== this.tab) playSfx(this.scene, 'sfx_click', 0.3);
      this.showTab(tab);
      return;
    }
    if (this.tab === 'buy') {
      const row = this.rows.find((r) => inside(r.rect, x, y));
      if (row && button === 'left') this.sim.dispatch({ type: 'buy', item: row.item, count: shift ? 5 : 1 });
      return;
    }
    const slot = slotAt(this.slots, x, y);
    if (!slot || !this.sim.state.inventory.slots[slot.index]) return;
    this.sim.dispatch({ type: 'sell', slot: slot.index, ...(button === 'right' ? { count: 1 } : {}) });
    this.pointerMove(x, y);
  }

  pointerMove(x: number, y: number): void {
    if (!this.isOpen) return;
    if (this.tab === 'buy') {
      const row = this.rows.find((r) => inside(r.rect, x, y)) ?? null;
      if (row !== this.hoverRow) {
        this.hoverRow = row;
        this.refresh();
      }
      return;
    }
    const slot = slotAt(this.slots, x, y);
    const stack = slot ? this.sim.state.inventory.slots[slot.index] : null;
    let text = '';
    if (stack) {
      const name = this.i18n.t(`items.${stack.item}` as I18nKey);
      const price = sellPriceOf(this.content, stack.item);
      text = price === null ? this.i18n.t('shop.notSellable', { name }) : this.i18n.t('shop.sellPrice', { name, price });
    }
    if (this.tooltip.text !== text) this.tooltip.setText(text);
  }

  pointerUp(): void {}
}
