import Phaser from 'phaser';
import type { Content } from '../../content';
import type { I18n, I18nKey } from '../../i18n';
import { calendarOf, formatClock, type Simulation } from '../../sim';
import { GAME_HEIGHT, GAME_WIDTH, REG } from '../config';
import { followZoom } from '../scaling';
import { exposeHook } from '../testHook';

const FONT = '"Trebuchet MS", Verdana, sans-serif';
const INK = '#2b1a10';
const PAPER = 0xece8dc;
const PAPER_DARK = 0xbdb6aa;
const FRAME = 0x4b2e1a;
const SLEEP_PAUSE = 'dialog.sleep';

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
  private dialog!: Phaser.GameObjects.Container;
  private debugMenu!: Phaser.GameObjects.Container;
  private debugItems: DebugItem[] = [];
  private notice!: Phaser.GameObjects.Container;
  private noticeText!: Phaser.GameObjects.Text;
  private noticeTimer?: Phaser.Time.TimerEvent;
  private sleeping = false;
  private passOutLoss = 0;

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
    followZoom(this, (zoom) => this.texts.forEach((t) => t.setResolution(zoom)));

    const kb = this.input.keyboard!;
    const K = Phaser.Input.Keyboard.KeyCodes;
    kb.addKey(K.F3).on('down', () => this.toggleDebug());
    kb.addKey(K.ENTER).on('down', () => this.dialog.visible && this.confirmSleep());
    kb.addKey(K.Y).on('down', () => this.dialog.visible && this.confirmSleep());
    kb.addKey(K.ESC).on('down', () => this.dialog.visible && this.closeDialog());
    kb.addKey(K.N).on('down', () => this.dialog.visible && this.closeDialog());
    [K.ONE, K.TWO, K.THREE, K.FOUR, K.FIVE].forEach((code, i) =>
      kb.addKey(code, false).on('down', () => {
        if (this.debugMenu.visible) this.debugItems[i]?.run();
      }),
    );

    const subs = [
      this.sim.events.on('doorInteracted', () => this.openDialog()),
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
      hud: () => ({ clock: this.clockText.text, day: this.dayText.text }),
      dialogOpen: () => this.dialog.visible,
    });
  }

  private text(x: number, y: number, value: string, size: number, color = INK): Phaser.GameObjects.Text {
    const t = this.add.text(x, y, value, { fontFamily: FONT, fontSize: `${size}px`, color });
    t.setResolution((this.registry.get(REG.zoom) as number | undefined) ?? 1);
    this.texts.push(t);
    return t;
  }

  private panel(x: number, y: number, w: number, h: number): Phaser.GameObjects.Graphics {
    const g = this.add.graphics();
    g.fillStyle(0x20150d, 0.35).fillRect(x + 1, y + 1, w, h);
    g.fillStyle(PAPER, 1).fillRect(x, y, w, h);
    g.fillStyle(PAPER_DARK, 1).fillRect(x, y + h - 2, w, 2).fillRect(x + w - 2, y, 2, h);
    g.lineStyle(1, FRAME, 1).strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    return g;
  }

  // ------------------------------------------------------------------ HUD
  private buildHud(): void {
    const w = 104;
    const x = GAME_WIDTH - w - 6;
    const y = 6;
    this.panel(x, y, w, 48);
    this.clockText = this.text(x + w / 2, y + 3, '', 12).setOrigin(0.5, 0);
    this.dayText = this.text(x + w / 2, y + 19, '', 7).setOrigin(0.5, 0);
    this.energyLabel = this.text(x + 6, y + 32, this.i18n.t('hud.energy'), 6);
    this.energyBar = this.add.graphics();
    this.refreshHud();
  }

  private refreshHud(): void {
    const s = this.sim.state;
    const clock = formatClock(s.time.minute);
    if (this.clockText.text !== clock) this.clockText.setText(clock);
    const cal = calendarOf(s.time.day, this.content.balance.time);
    const day = this.i18n.t('hud.day', { weekday: this.i18n.t(`weekday.${cal.weekday}` as I18nKey), day: cal.day });
    if (this.dayText.text !== day) this.dayText.setText(day);

    const g = this.energyBar;
    const bx = this.energyLabel.x + 34;
    const by = this.energyLabel.y + 2;
    const bw = 56;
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
    const y = GAME_HEIGHT - 44;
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
    ];
    const x = 6;
    const y = 6;
    const w = 150;
    const h = 20 + items.length * 13;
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
    this.debugItems.forEach((item, i) => item.text.setText(`${i + 1}  ${item.label()}`));
  }

  private toggleDebug(): void {
    this.debugMenu.setVisible(!this.debugMenu.visible);
    this.refreshDebug();
  }

  override update(): void {
    this.refreshHud();
  }
}
