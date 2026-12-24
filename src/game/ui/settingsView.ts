import type Phaser from 'phaser';
import type { I18n, Lang } from '../../i18n';
import { GAME_HEIGHT, GAME_WIDTH } from '../config';
import { VOLUME_STEP, type Settings, type SettingsStore, type TouchSetting } from '../settings';
import type { Button, Widgets } from './widgets';

const W = 240;
const H = 194;

/**
 * Settings panel (title screen and pause menu): music and effects volume, fullscreen,
 * language. Changes apply and are stored at once; a language change asks the host scene
 * to rebuild its texts.
 */
export class SettingsView {
  readonly container: Phaser.GameObjects.Container;
  private musicBar: Phaser.GameObjects.Graphics;
  private sfxBar: Phaser.GameObjects.Graphics;
  private musicValue: Phaser.GameObjects.Text;
  private sfxValue: Phaser.GameObjects.Text;
  private fullscreen: Button;
  private langs: Record<Lang, Button>;
  private tips: Button;
  private touch: Button;
  private unsubscribe: () => void;

  constructor(
    private readonly w: Widgets,
    private readonly i18n: I18n,
    private readonly settings: SettingsStore,
    /** `onResetTutorials`: in a game, the button that lets the tutorials be taught again (none on the title screen). */
    private readonly hooks: { onClose: () => void; onLanguage: (lang: Lang) => void; toggleFullscreen: () => void; onResetTutorials?: () => void },
    depth = 110,
  ) {
    const x = (GAME_WIDTH - W) / 2;
    const y = (GAME_HEIGHT - H) / 2;
    const t = (k: Parameters<I18n['t']>[0]) => i18n.t(k);
    const children: Phaser.GameObjects.GameObject[] = [w.panel(x, y, W, H), w.text(GAME_WIDTH / 2, y + 7, t('settings.title'), 11).setOrigin(0.5, 0)];
    const labelX = x + 12;
    const row = (i: number) => y + 36 + i * 22;

    const volumeRow = (i: number, key: 'music' | 'sfx', label: string) => {
      const cy = row(i);
      children.push(w.text(labelX, cy, label, 8).setOrigin(0, 0.5));
      const down = w.button(x + 118, cy, '−', () => this.step(key, -1), { w: 14, h: 13, name: `settings.${key}.down` });
      const up = w.button(x + 196, cy, '+', () => this.step(key, 1), { w: 14, h: 13, name: `settings.${key}.up` });
      const bar = w.scene.add.graphics();
      const value = w.text(x + W - 10, cy, '', 7).setOrigin(1, 0.5);
      children.push(...down.objects, ...up.objects, bar, value);
      return { bar, value };
    };
    const music = volumeRow(0, 'music', t('settings.music'));
    this.musicBar = music.bar;
    this.musicValue = music.value;
    const sfx = volumeRow(1, 'sfx', t('settings.sfx'));
    this.sfxBar = sfx.bar;
    this.sfxValue = sfx.value;

    children.push(w.text(labelX, row(2), t('settings.fullscreen'), 8).setOrigin(0, 0.5));
    this.fullscreen = w.button(x + 157, row(2), '', () => hooks.toggleFullscreen(), { w: 60, h: 13, size: 7, name: 'settings.fullscreen' });
    children.push(...this.fullscreen.objects);

    children.push(w.text(labelX, row(3), t('settings.language'), 8).setOrigin(0, 0.5));
    const lang = (l: Lang, cx: number) => w.button(cx, row(3), i18n.t(`settings.lang.${l}`), () => this.setLanguage(l), { w: 50, h: 13, size: 7, name: `settings.lang.${l}` });
    this.langs = { ro: lang('ro', x + 132), en: lang('en', x + 186) };
    children.push(...this.langs.ro.objects, ...this.langs.en.objects);

    // v0.4 onboarding: tips on or off, and (in a game) the tutorials taught again
    children.push(w.text(labelX, row(4), t('settings.tips'), 8).setOrigin(0, 0.5));
    this.tips = w.button(x + 104, row(4), '', () => this.settings.update({ tips: !this.settings.value.tips }), { w: 40, h: 13, size: 7, name: 'settings.tips' });
    children.push(...this.tips.objects);
    if (hooks.onResetTutorials) {
      const reset = w.button(x + 176, row(4), t('settings.resetTips'), () => hooks.onResetTutorials?.(), { w: 92, h: 13, size: 7, name: 'settings.resetTips' });
      children.push(...reset.objects);
    }

    // on-screen touch controls: auto (touch screens), always or never
    children.push(w.text(labelX, row(5), t('settings.touch'), 8).setOrigin(0, 0.5));
    this.touch = w.button(x + 157, row(5), '', () => this.cycleTouch(), { w: 60, h: 13, size: 7, name: 'settings.touch' });
    children.push(...this.touch.objects);

    const back = w.button(GAME_WIDTH / 2, y + H - 15, t('settings.back'), () => hooks.onClose(), { w: 70, name: 'settings.back' });
    children.push(...back.objects);
    this.container = w.scene.add.container(0, 0, children).setDepth(depth).setVisible(false);
    this.unsubscribe = settings.onChange(() => this.refresh());
    w.scene.events.once('shutdown', () => this.unsubscribe());
    this.refresh();
  }

  get isOpen(): boolean {
    return this.container.visible;
  }

  open(): void {
    this.refresh();
    this.container.setVisible(true);
  }

  close(): void {
    this.container.setVisible(false);
  }

  private step(key: 'music' | 'sfx', dir: number): void {
    this.settings.update({ [key]: this.settings.value[key] + dir * VOLUME_STEP } as Partial<Settings>);
  }

  private cycleTouch(): void {
    const order: TouchSetting[] = ['auto', 'on', 'off'];
    this.settings.update({ touch: order[(order.indexOf(this.settings.value.touch) + 1) % order.length] ?? 'auto' });
  }

  private setLanguage(lang: Lang): void {
    if (lang === this.i18n.lang) return;
    this.settings.update({ lang });
    this.hooks.onLanguage(lang);
  }

  /** Shows the fullscreen state (the browser may leave fullscreen on its own, e.g. with Esc). */
  setFullscreenState(on: boolean): void {
    this.fullscreen.label.setText(this.i18n.t(on ? 'settings.on' : 'settings.off'));
    this.fullscreen.setSelected(on);
  }

  refresh(): void {
    const s = this.settings.value;
    const x = (GAME_WIDTH - W) / 2;
    const drawBar = (g: Phaser.GameObjects.Graphics, text: Phaser.GameObjects.Text, value: number, cy: number) => {
      const bx = x + 128;
      const bw = 58;
      g.clear();
      g.fillStyle(0x4a2f1c, 1).fillRect(bx, cy - 3, bw, 6);
      g.fillStyle(0xc89a3a, 1).fillRect(bx + 1, cy - 2, Math.round((bw - 2) * value), 4);
      text.setText(`${Math.round(value * 100)}%`);
    };
    const y = (GAME_HEIGHT - H) / 2;
    drawBar(this.musicBar, this.musicValue, s.music, y + 36);
    drawBar(this.sfxBar, this.sfxValue, s.sfx, y + 58);
    this.setFullscreenState(this.w.scene.scale.isFullscreen);
    this.langs.ro.setSelected(this.i18n.lang === 'ro');
    this.langs.en.setSelected(this.i18n.lang === 'en');
    this.tips.label.setText(this.i18n.t(s.tips ? 'settings.on' : 'settings.off'));
    this.tips.setSelected(s.tips);
    this.touch.label.setText(this.i18n.t(`settings.touch.${s.touch}`));
    this.touch.setSelected(s.touch !== 'off');
  }
}
