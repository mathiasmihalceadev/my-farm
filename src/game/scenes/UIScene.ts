import Phaser from 'phaser';
import type { Content } from '../../content';
import type { I18n, I18nKey } from '../../i18n';
import { calendarOf, formatClock, type Simulation } from '../../sim';
import { playSfx } from '../audio';
import { textureKey } from '../assets';
import { GAME_HEIGHT, GAME_WIDTH, REG } from '../config';
import { ChestView } from '../ui/chestView';
import { InventoryView } from '../ui/inventoryView';
import { ShopView } from '../ui/shopView';
import { centre, type Panel, type Rect, type UiKit } from '../ui/slotGrid';
import { followZoom } from '../scaling';
import { exposeHook } from '../testHook';

const FONT = '"Trebuchet MS", Verdana, sans-serif';
const INK = '#2b1a10';
const PAPER = 0xece8dc;
const PAPER_DARK = 0xbdb6aa;
const FRAME = 0x4b2e1a;
const SLEEP_PAUSE = 'dialog.sleep';
/** Keys of the F3 menu items, in order: the hotbar keys, then Shift + the same keys. */
const HOTBAR_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '='];
const DEBUG_KEYS = [...HOTBAR_KEYS, ...HOTBAR_KEYS.map((k) => `⇧${k}`)];
/** Reasons for a rejected command that get a notice. */
const REJECT_NOTICES: Record<string, I18nKey> = {
  notEnoughMoney: 'notice.notEnoughMoney',
  noRoom: 'notice.noRoom',
};

interface DebugItem {
  text: Phaser.GameObjects.Text;
  label: () => string;
  run: () => void;
}

/** HUD overlay, sleep dialog, notices and the F3 developer menu. */
export class UIScene extends Phaser.Scene {
  private sim!: Simulation;
  private i18n!: I18n;
  private content!: Content;
  private texts: Phaser.GameObjects.Text[] = [];
  private clockText!: Phaser.GameObjects.Text;
  private dayText!: Phaser.GameObjects.Text;
  private energyLabel!: Phaser.GameObjects.Text;
  private energyBar!: Phaser.GameObjects.Graphics;
  private weatherIcon!: Phaser.GameObjects.Graphics;
  private shownWeather = '';
  private dialog!: Phaser.GameObjects.Container;
  private debugMenu!: Phaser.GameObjects.Container;
  private debugItems: DebugItem[] = [];
  private notice!: Phaser.GameObjects.Container;
  private noticeText!: Phaser.GameObjects.Text;
  private noticeTimer?: Phaser.Time.TimerEvent;
  private sleeping = false;
  private passOutLoss = 0;
  private inventory!: InventoryView;
  private shop!: ShopView;
  private chest!: ChestView;
  private moneyText!: Phaser.GameObjects.Text;
  private targets = new Map<string, () => Rect | null>();
  private debugRect = { x: 0, y: 0, w: 0, h: 0 };
  private lastNoEnergy = -Infinity;

  constructor() {
    super('UI');
  }

  create(): void {
    this.sim = this.registry.get(REG.sim) as Simulation;
    this.i18n = this.registry.get(REG.i18n) as I18n;
    this.content = this.registry.get(REG.content) as Content;

    this.buildHud();
    this.buildDialog();
    this.buildDebugMenu();
    this.buildNotice();
    const kit: UiKit = {
      scene: this,
      text: (x, y, v, size, color) => this.text(x, y, v, size, color),
      panel: (x, y, w, h) => this.panel(x, y, w, h),
      target: (name, rect) => this.targets.set(name, rect),
    };
    this.inventory = new InventoryView(kit, this.sim, this.i18n, this.content);
    const hideHotbar = (open: boolean) => this.inventory.setHotbarHidden(open);
    this.shop = new ShopView(kit, this.sim, this.i18n, this.content, hideHotbar);
    this.chest = new ChestView(kit, this.sim, this.i18n, this.content, hideHotbar);
    followZoom(this, (zoom) => this.texts.forEach((t) => t.setResolution(zoom)));

    const kb = this.input.keyboard!;
    const K = Phaser.Input.Keyboard.KeyCodes;
    kb.addKey(K.F3).on('down', () => this.toggleDebug());
    kb.addKey(K.ENTER).on('down', () => this.dialog.visible && this.confirmSleep());
    kb.addKey(K.Y).on('down', () => this.dialog.visible && this.confirmSleep());
    kb.addKey(K.ESC).on('down', () => {
      const panel = this.openPanel();
      if (panel) panel.close();
      else if (this.dialog.visible) this.closeDialog();
    });
    kb.addKey(K.N).on('down', () => this.dialog.visible && this.closeDialog());
    kb.addKey(K.E).on('down', () => {
      if (this.shop.isOpen || this.chest.isOpen) this.openPanel()?.close();
      else if (!this.dialog.visible && !this.sleeping) this.inventory.toggle();
    });
    // 1-9, 0, -, = select hotbar slots; while the F3 menu is open the digits run its items.
    const slotKeys: number[][] = [[K.ONE], [K.TWO], [K.THREE], [K.FOUR], [K.FIVE], [K.SIX], [K.SEVEN], [K.EIGHT], [K.NINE], [K.ZERO], [K.MINUS, 173], [K.PLUS, 61]];
    slotKeys.forEach((codes, i) =>
      codes.forEach((code) =>
        kb.addKey(code, false).on('down', (_key: Phaser.Input.Keyboard.Key, event?: KeyboardEvent) => {
          const item = this.debugItems[i + (event?.shiftKey ? HOTBAR_KEYS.length : 0)];
          if (this.debugMenu.visible && item) item.run();
          else if (!this.dialog.visible) this.inventory.select(i);
        }),
      ),
    );
    this.input.on('wheel', (_p: Phaser.Input.Pointer, _over: unknown, _dx: number, dy: number) => {
      if (!this.openPanel() && !this.dialog.visible && dy !== 0) this.inventory.cycle(Math.sign(dy));
    });
    // The open panel takes the pointer; with none open the inventory view handles hotbar clicks.
    const panel = (): Panel => this.openPanel() ?? this.inventory;
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      const { x, y } = this.uiPoint(p);
      const shift = (p.event as MouseEvent | undefined)?.shiftKey ?? false;
      panel().pointerDown(x, y, p.rightButtonDown() ? 'right' : 'left', shift);
    });
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      const { x, y } = this.uiPoint(p);
      panel().pointerMove(x, y);
    });
    this.input.on('pointerup', (p: Phaser.Input.Pointer) => {
      const { x, y } = this.uiPoint(p);
      panel().pointerUp(x, y);
    });

    const subs = [
      this.sim.events.on('doorInteracted', () => this.openDialog()),
      this.sim.events.on('commandRejected', (e) => {
        const notice = REJECT_NOTICES[e.reason];
        if (notice) this.showNotice(this.i18n.t(notice));
        if (e.reason !== 'noEnergy' || this.time.now - this.lastNoEnergy < 1500) return;
        this.lastNoEnergy = this.time.now;
        playSfx(this, 'sfx_no_energy');
        this.showNotice(this.i18n.t('notice.noEnergy'));
      }),
      this.sim.events.on('itemDropped', () => this.showNotice(this.i18n.t('notice.inventoryFull'))),
      this.sim.events.on('wateringCanEmpty', () => this.showNotice(this.i18n.t('notice.canEmpty'))),
      this.sim.events.on('shopClosedNotice', (e) =>
        this.showNotice(this.i18n.t('notice.shopClosed', { open: formatClock(e.openMinute), close: formatClock(e.closeMinute) })),
      ),
      this.sim.events.on('treeNeedsSpace', () => this.showNotice(this.i18n.t('notice.treeNeedsSpace'))),
      this.sim.events.on('chestNotEmpty', () => this.showNotice(this.i18n.t('notice.chestNotEmpty'))),
      this.sim.events.on('moneyChanged', (e) => {
        if (e.reason === 'passOut') this.passOutLoss = -e.delta;
      }),
      this.sim.events.on('dayStarted', (e) => {
        if (e.cause === 'passOut') {
          this.showNotice(this.passOutLoss > 0 ? this.i18n.t('notice.passOut', { amount: this.passOutLoss }) : this.i18n.t('notice.passOutNoMoney'));
          this.passOutLoss = 0;
        }
        if (e.cause !== 'sleep') this.scene.get('World').cameras.main.fadeIn(500);
      }),
    ];
    this.events.once('shutdown', () => subs.forEach((off) => off()));

    exposeHook({
      ready: true,
      sim: this.sim,
      hud: () => ({ clock: this.clockText.text, day: this.dayText.text, weather: this.weatherName() }),
      dialogOpen: () => this.dialog.visible,
      inventoryOpen: () => this.inventory.isOpen,
      shopOpen: () => this.shop.isOpen,
      chestOpen: () => this.chest.isOpen,
      money: () => this.moneyText.text,
      uiTarget: (name) => {
        const rect = this.targets.get(name)?.();
        return rect ? centre(rect) : null;
      },
      notice: () => (this.notice.visible ? this.noticeText.text : ''),
      slotCenter: (index) => this.inventory.slotCenter(index),
    });
  }

  /** UI coordinates (0..512, 0..288) of a pointer. */
  private uiPoint(p: Phaser.Input.Pointer): { x: number; y: number } {
    return this.cameras.main.getWorldPoint(p.x, p.y);
  }

  /** The open menu panel (shop, chest or inventory), if any. */
  private openPanel(): Panel | undefined {
    return [this.shop, this.chest, this.inventory].find((p) => p.isOpen);
  }

  /** True if the pointer is over UI that takes the click (the world then ignores it). */
  pointerOverUi(p: Phaser.Input.Pointer): boolean {
    const { x, y } = this.uiPoint(p);
    if (this.dialog.visible || this.openPanel()) return true;
    const d = this.debugRect;
    if (this.debugMenu.visible && x >= d.x && y >= d.y && x < d.x + d.w && y < d.y + d.h) return true;
    return this.inventory.covers(x, y);
  }

  text(x: number, y: number, value: string, size: number, color = INK): Phaser.GameObjects.Text {
    const t = this.add.text(x, y, value, { fontFamily: FONT, fontSize: `${size}px`, color });
    t.setResolution((this.registry.get(REG.zoom) as number | undefined) ?? 1);
    this.texts.push(t);
    return t;
  }

  panel(x: number, y: number, w: number, h: number): Phaser.GameObjects.Graphics {
    const g = this.add.graphics();
    g.fillStyle(0x20150d, 0.35).fillRect(x + 1, y + 1, w, h);
    g.fillStyle(PAPER, 1).fillRect(x, y, w, h);
    g.fillStyle(PAPER_DARK, 1).fillRect(x, y + h - 2, w, 2).fillRect(x + w - 2, y, 2, h);
    g.lineStyle(1, FRAME, 1).strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    return g;
  }

  // ------------------------------------------------------------------ HUD
  private buildHud(): void {
    const w = 84;
    const x = GAME_WIDTH - w - 4;
    const y = 4;
    this.panel(x, y, w, 38);
    this.clockText = this.text(x + w / 2, y + 2, '', 10).setOrigin(0.5, 0);
    this.dayText = this.text(x + w / 2, y + 15, '', 6).setOrigin(0.5, 0);
    this.energyLabel = this.text(x + 5, y + 26, this.i18n.t('hud.energy'), 6);
    this.energyBar = this.add.graphics();
    this.weatherIcon = this.add.graphics();
    // Money, under the clock.
    const my = y + 38 + 3;
    this.panel(x, my, w, 15);
    this.add.image(x + 6, my + 7, textureKey.ui('coin')).setOrigin(0, 0.5);
    this.moneyText = this.text(x + w - 6, my + 7, '', 8).setOrigin(1, 0.5);
    this.refreshHud();
  }

  private weatherName(): string {
    return this.i18n.t(`weather.${this.sim.state.weather.today}` as I18nKey);
  }

  /** Small sun or rain cloud left of the clock. */
  private drawWeather(x: number, y: number): void {
    const g = this.weatherIcon;
    g.clear();
    if (this.sim.state.weather.today === 'rain') {
      g.fillStyle(0x766c62, 1).fillEllipse(x + 5, y + 4, 10, 5).fillCircle(x + 4, y + 2, 2.5).fillCircle(x + 7, y + 2.5, 2);
      g.fillStyle(0x988b7e, 1).fillEllipse(x + 4, y + 3, 6, 2);
      g.fillStyle(0x5480a8, 1).fillRect(x + 2, y + 7, 1, 2).fillRect(x + 5, y + 8, 1, 2).fillRect(x + 8, y + 7, 1, 2);
    } else {
      g.lineStyle(1, 0xc89a3a, 1);
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        g.lineBetween(x + 5 + Math.cos(a) * 3.5, y + 5 + Math.sin(a) * 3.5, x + 5 + Math.cos(a) * 5, y + 5 + Math.sin(a) * 5);
      }
      g.fillStyle(0xe8c860, 1).fillCircle(x + 5, y + 5, 2.5);
    }
  }

  private refreshHud(): void {
    const s = this.sim.state;
    const money = String(s.economy.money);
    if (this.moneyText.text !== money) this.moneyText.setText(money);
    const clock = formatClock(s.time.minute);
    if (this.clockText.text !== clock) this.clockText.setText(clock);
    const cal = calendarOf(s.time.day, this.content.balance.time);
    const day = this.i18n.t('hud.day', { weekday: this.i18n.t(`weekday.${cal.weekday}` as I18nKey), day: cal.day });
    if (this.dayText.text !== day) this.dayText.setText(day);
    if (this.shownWeather !== s.weather.today) {
      this.shownWeather = s.weather.today;
      this.drawWeather(this.dayText.x - 38, this.clockText.y + 2);
    }

    const g = this.energyBar;
    const bx = this.energyLabel.x + 30;
    const by = this.energyLabel.y + 2;
    const bw = 44;
    const frac = s.energy.max > 0 ? Math.max(0, Math.min(1, s.energy.current / s.energy.max)) : 0;
    g.clear();
    g.fillStyle(0x4a2f1c, 1).fillRect(bx, by, bw, 6);
    g.fillStyle(frac > 0.3 ? 0x93a04f : 0xd36a43, 1).fillRect(bx + 1, by + 1, Math.round((bw - 2) * frac), 4);
    g.fillStyle(0xb3bb6c, 1).fillRect(bx + 1, by + 1, Math.round((bw - 2) * frac), 1);
  }

  // ------------------------------------------------------------------ sleep dialog
  private buildDialog(): void {
    const w = 232;
    const h = 92;
    const x = (GAME_WIDTH - w) / 2;
    const y = (GAME_HEIGHT - h) / 2;
    const bg = this.panel(x, y, w, h);
    const title = this.text(GAME_WIDTH / 2, y + 8, this.i18n.t('dialog.sleep.title'), 11).setOrigin(0.5, 0);
    const body = this.text(GAME_WIDTH / 2, y + 28, this.i18n.t('dialog.sleep.body'), 7).setOrigin(0.5, 0).setAlign('center').setWordWrapWidth(w - 24);
    const yes = this.button(GAME_WIDTH / 2 - 36, y + h - 20, this.i18n.t('dialog.yes'), () => this.confirmSleep());
    const no = this.button(GAME_WIDTH / 2 + 36, y + h - 20, this.i18n.t('dialog.no'), () => this.closeDialog());
    this.dialog = this.add.container(0, 0, [bg, title, body, ...yes, ...no]).setDepth(100).setVisible(false);
  }

  private button(cx: number, cy: number, label: string, onClick: () => void): Phaser.GameObjects.GameObject[] {
    const w = 56;
    const h = 15;
    const g = this.add.graphics();
    const draw = (hover: boolean) => {
      g.clear();
      g.fillStyle(hover ? 0xd29f6a : 0xb47b48, 1).fillRect(cx - w / 2, cy - h / 2, w, h);
      g.fillStyle(0x6e4526, 1).fillRect(cx - w / 2, cy + h / 2 - 2, w, 2);
      g.lineStyle(1, 0x20150d, 1).strokeRect(cx - w / 2 + 0.5, cy - h / 2 + 0.5, w - 1, h - 1);
    };
    draw(false);
    const t = this.text(cx, cy - 1, label, 8, '#faf8f0').setOrigin(0.5);
    const zone = this.add.zone(cx, cy, w, h).setInteractive({ useHandCursor: true });
    zone.on('pointerover', () => draw(true));
    zone.on('pointerout', () => draw(false));
    zone.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (p.leftButtonDown()) onClick();
    });
    return [g, t, zone];
  }

  private openDialog(): void {
    if (this.dialog.visible || this.sleeping) return;
    this.sim.dispatch({ type: 'pause', reason: SLEEP_PAUSE });
    this.dialog.setVisible(true);
  }

  private closeDialog(): void {
    this.dialog.setVisible(false);
    this.sim.dispatch({ type: 'resume', reason: SLEEP_PAUSE });
  }

  private confirmSleep(): void {
    if (this.sleeping) return;
    this.sleeping = true;
    this.dialog.setVisible(false);
    const cam = this.scene.get('World').cameras.main;
    cam.fadeOut(450, 0, 0, 0);
    cam.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => {
      this.sim.dispatch({ type: 'sleep' });
      this.refreshHud();
      this.time.delayedCall(250, () => {
        cam.fadeIn(600);
        this.sim.dispatch({ type: 'resume', reason: SLEEP_PAUSE });
        this.sleeping = false;
      });
    });
  }

  // ------------------------------------------------------------------ notices
  private buildNotice(): void {
    const w = 300;
    const x = (GAME_WIDTH - w) / 2;
    const y = GAME_HEIGHT - 70;
    const bg = this.panel(x, y, w, 34);
    this.noticeText = this.text(GAME_WIDTH / 2, y + 17, '', 7).setOrigin(0.5).setAlign('center').setWordWrapWidth(w - 16);
    this.notice = this.add.container(0, 0, [bg, this.noticeText]).setDepth(90).setVisible(false);
  }

  private showNotice(message: string): void {
    this.noticeText.setText(message);
    this.notice.setVisible(true);
    this.noticeTimer?.remove();
    this.noticeTimer = this.time.delayedCall(5000, () => this.notice.setVisible(false));
  }

  // ------------------------------------------------------------------ debug menu (F3)
  private buildDebugMenu(): void {
    const scales = this.content.balance.time.debugTimeScales;
    const onOff = (key: string) => this.i18n.t((this.registry.get(key) ? 'debug.on' : 'debug.off') as I18nKey);
    const items: { label: () => string; run: () => void }[] = [
      { label: () => this.i18n.t('debug.addHour'), run: () => this.sim.dispatch({ type: 'debugAdvanceTime', minutes: 60 }) },
      { label: () => this.i18n.t('debug.nextDay'), run: () => this.sim.dispatch({ type: 'debugNextDay' }) },
      {
        label: () => this.i18n.t('debug.speed', { scale: this.sim.state.time.timeScale }),
        run: () => {
          const i = scales.indexOf(this.sim.state.time.timeScale);
          this.sim.dispatch({ type: 'setTimeScale', scale: scales[(i + 1) % scales.length] ?? 1 });
        },
      },
      { label: () => this.i18n.t('debug.grid', { state: onOff(REG.showGrid) }), run: () => this.registry.toggle(REG.showGrid) },
      { label: () => this.i18n.t('debug.collision', { state: onOff(REG.showCollision) }), run: () => this.registry.toggle(REG.showCollision) },
      { label: () => this.i18n.t('debug.addItems'), run: () => this.sim.dispatch({ type: 'debugGiveItems' }) },
      {
        label: () => this.i18n.t(this.sim.state.energy.current > 0 ? 'debug.energyEmpty' : 'debug.energyFull'),
        run: () => {
          const e = this.sim.state.energy;
          this.sim.dispatch({ type: 'debugSetEnergy', value: e.current > 0 ? 0 : e.max });
        },
      },
      { label: () => this.i18n.t('debug.addSeeds'), run: () => this.sim.dispatch({ type: 'debugGiveItems', items: this.content.balance.debug.seedKit }) },
      { label: () => this.i18n.t('debug.rain'), run: () => this.sim.dispatch({ type: 'debugSetWeather', weather: 'rain' }) },
      { label: () => this.i18n.t('debug.sun'), run: () => this.sim.dispatch({ type: 'debugSetWeather', weather: 'sunny' }) },
      { label: () => this.i18n.t('debug.growCrops'), run: () => this.sim.dispatch({ type: 'debugGrowCrops' }) },
      { label: () => this.i18n.t('debug.addMoney', { amount: this.content.balance.debug.money }), run: () => this.sim.dispatch({ type: 'debugAddMoney' }) },
      {
        label: () => this.i18n.t('debug.addSaplings'),
        run: () => this.sim.dispatch({ type: 'debugGiveItems', items: this.content.balance.debug.saplingKit }),
      },
      {
        label: () => this.i18n.t('debug.addPlaceables'),
        run: () => this.sim.dispatch({ type: 'debugGiveItems', items: this.content.balance.debug.placeableKit }),
      },
      { label: () => this.i18n.t('debug.growTrees'), run: () => this.sim.dispatch({ type: 'debugGrowTrees' }) },
    ];
    const x = 6;
    const y = 6;
    const w = 170;
    const h = 20 + items.length * 13;
    this.debugRect = { x, y, w, h };
    const bg = this.panel(x, y, w, h);
    const title = this.text(x + 6, y + 4, this.i18n.t('debug.title'), 7);
    const children: Phaser.GameObjects.GameObject[] = [bg, title];
    this.debugItems = items.map((item, i) => {
      const t = this.text(x + 8, y + 17 + i * 13, '', 7).setInteractive({ useHandCursor: true });
      const wrapped: DebugItem = {
        text: t,
        label: item.label,
        run: () => {
          item.run();
          this.refreshDebug();
        },
      };
      t.on('pointerdown', () => wrapped.run());
      children.push(t);
      return wrapped;
    });
    this.debugMenu = this.add.container(0, 0, children).setDepth(80).setVisible(false);
    this.refreshDebug();
  }

  private refreshDebug(): void {
    this.debugItems.forEach((item, i) => item.text.setText(`${DEBUG_KEYS[i] ?? ''}  ${item.label()}`));
  }

  private toggleDebug(): void {
    this.debugMenu.setVisible(!this.debugMenu.visible);
    this.refreshDebug();
  }

  override update(): void {
    this.refreshHud();
  }
}
