import Phaser from 'phaser';
import type { I18n, I18nKey } from '../../i18n';
import { loadSavedGame, SaveError } from '../../sim';
import { playSfx } from '../audio';
import { textureKey } from '../assets';
import { GAME_HEIGHT, GAME_WIDTH, REG } from '../config';
import { followZoom } from '../scaling';
import { continueGame, exportSave, pickSaveFile, services, startNewGame, toggleFullscreen } from '../session';
import { exposeHook } from '../testHook';
import { SettingsView } from '../ui/settingsView';
import { centre } from '../ui/slotGrid';
import { ConfirmDialog, Widgets, type Button } from '../ui/widgets';

const BG_COLOR = 0x5d6b3a;

/** Title screen: Continue (when a save exists), New game, Settings, export and import of the save file. */
export class TitleScene extends Phaser.Scene {
  private w!: Widgets;
  private i18n!: I18n;
  private menu!: Phaser.GameObjects.Container;
  private continueButton!: Button;
  private exportButton!: Button;
  private settingsView!: SettingsView;
  private confirm!: ConfirmDialog;
  private notice!: Phaser.GameObjects.Text;
  private noticeTimer?: Phaser.Time.TimerEvent;
  private saveText: string | null = null;
  private busy = false;

  constructor() {
    super('Title');
  }

  create(data: { settings?: boolean } = {}): void {
    this.w = new Widgets(this);
    this.i18n = this.registry.get(REG.i18n) as I18n;
    this.saveText = null;
    this.busy = false;
    followZoom(this, (zoom) => this.w.setResolution(zoom));
    const t = (k: I18nKey) => this.i18n.t(k);

    if (this.textures.exists(textureKey.ui('title'))) this.add.image(0, 0, textureKey.ui('title')).setOrigin(0).setDisplaySize(GAME_WIDTH, GAME_HEIGHT);
    else this.add.rectangle(0, 0, GAME_WIDTH, GAME_HEIGHT, BG_COLOR).setOrigin(0);
    const logo = this.textures.exists(textureKey.ui('logo'))
      ? this.add.image(GAME_WIDTH / 2, 62, textureKey.ui('logo')).setOrigin(0.5)
      : this.w
          .text(GAME_WIDTH / 2, 62, t('app.title'), 30, '#faf3dc')
          .setOrigin(0.5)
          .setStroke('#3a2414', 4);

    const cx = GAME_WIDTH / 2;
    const bw = 104;
    this.continueButton = this.w.button(cx, 136, t('title.continue'), () => this.onContinue(), { w: bw, h: 17, size: 9, name: 'title.continue' });
    const newGame = this.w.button(cx, 158, t('title.newGame'), () => this.onNewGame(), { w: bw, h: 17, size: 9, name: 'title.new' });
    const settings = this.w.button(cx, 180, t('title.settings'), () => this.openSettings(), { w: bw, h: 17, size: 9, name: 'title.settings' });
    this.exportButton = this.w.button(cx - 40, 214, t('title.export'), () => void this.onExport(), { w: 76, h: 13, size: 7, name: 'title.export' });
    const importB = this.w.button(cx + 40, 214, t('title.import'), () => void this.onImport(), { w: 76, h: 13, size: 7, name: 'title.import' });
    const version = this.w.text(GAME_WIDTH - 6, GAME_HEIGHT - 4, t('title.version'), 6, '#f4ecd8').setOrigin(1, 1);
    this.menu = this.add.container(0, 0, [
      logo,
      ...this.continueButton.objects,
      ...newGame.objects,
      ...settings.objects,
      ...this.exportButton.objects,
      ...importB.objects,
      version,
    ]);
    this.continueButton.objects.forEach((o) => (o as unknown as { setVisible(v: boolean): void }).setVisible(false));
    this.exportButton.setEnabled(false);

    this.notice = this.w
      .text(cx, 246, '', 7, '#faf3dc')
      .setOrigin(0.5)
      .setStroke('#3a2414', 3)
      .setAlign('center')
      .setWordWrapWidth(GAME_WIDTH - 60);

    this.confirm = new ConfirmDialog(this.w, 'confirm', t('dialog.yes'), t('dialog.no'));
    this.settingsView = new SettingsView(this.w, this.i18n, services(this).settings, {
      onClose: () => this.closeSettings(),
      onLanguage: (lang) => {
        this.i18n.lang = lang;
        document.documentElement.lang = lang;
        document.title = this.i18n.t('app.title');
        this.scene.restart({ settings: true });
      },
      toggleFullscreen: () => toggleFullscreen(this),
    });
    const onFullscreen = () => this.settingsView.setFullscreenState(this.scale.isFullscreen);
    this.scale.on(Phaser.Scale.Events.ENTER_FULLSCREEN, onFullscreen);
    this.scale.on(Phaser.Scale.Events.LEAVE_FULLSCREEN, onFullscreen);
    this.events.once('shutdown', () => {
      this.scale.off(Phaser.Scale.Events.ENTER_FULLSCREEN, onFullscreen);
      this.scale.off(Phaser.Scale.Events.LEAVE_FULLSCREEN, onFullscreen);
    });

    const kb = this.input.keyboard!;
    kb.on('keydown-ESC', () => {
      if (this.confirm.isOpen) this.confirm.answer(false);
      else if (this.settingsView.isOpen) this.closeSettings();
    });
    kb.on('keydown-ENTER', () => {
      if (this.confirm.isOpen) this.confirm.answer(true);
    });

    services(this).audio.setMode('title');
    this.exposeTitleHook();
    void this.refreshSave();
    if (data.settings) this.openSettings();
  }

  private exposeTitleHook(): void {
    const target = (name: string) => {
      const rect = this.w.targets.get(name)?.();
      return rect ? centre(rect) : null;
    };
    const no = () => false;
    exposeHook({
      screen: 'title',
      ready: false,
      get sim(): never {
        throw new Error('no game is running (title screen)');
      },
      lang: () => this.i18n.lang,
      hud: () => ({ clock: '', day: '', weather: '' }),
      wind: () => null,
      dialogOpen: () => this.confirm.isOpen,
      inventoryOpen: no,
      shopOpen: no,
      chestOpen: no,
      pauseOpen: no,
      tasksOpen: no,
      mapOpen: no,
      bookOpen: no,
      journalPage: () => '',
      bossBar: () => null,
      requestRows: () => [],
      night: () => ({ moon: null, shield: false, garlic: false, held: null }),
      endingShown: () => false,
      introPanel: () => null,
      tutorialCard: () => null,
      guideTopic: () => null,
      cookingOpen: no,
      talkOpen: no,
      talkText: () => '',
      fishingPhase: () => null,
      reelShown: no,
      money: () => '',
      uiTarget: target,
      uiText: (name) => this.w.labels.get(name)?.() ?? null,
      notice: () => this.notice.text,
      slotCenter: () => null,
      worldToScreen: () => null,
      lastSavedDay: () => (this.registry.get(REG.lastSavedDay) as number | null | undefined) ?? null,
    });
  }

  /** Checks the save slot: shows Continue and enables Export when a usable save exists. */
  private async refreshSave(): Promise<void> {
    let text: string | null = null;
    try {
      text = await services(this).saves.read();
    } catch (e) {
      console.warn('[my-farm] cannot read the save', e);
    }
    if (!this.sys.isActive()) return;
    this.saveText = text;
    const exists = text !== null;
    this.continueButton.objects.forEach((o) => (o as unknown as { setVisible(v: boolean): void }).setVisible(exists));
    this.exportButton.setEnabled(exists);
  }

  private showNotice(key: I18nKey): void {
    this.notice.setText(this.i18n.t(key));
    this.noticeTimer?.remove();
    this.noticeTimer = this.time.delayedCall(5000, () => this.notice.setText(''));
  }

  private blocked(): boolean {
    return this.busy || this.confirm.isOpen || this.settingsView.isOpen;
  }

  private onContinue(): void {
    if (this.blocked() || !this.saveText) return;
    playSfx(this, 'sfx_click', 0.4);
    this.busy = true;
    this.showNotice('title.preparing');
    continueGame(this, this.saveText).catch((e: unknown) => {
      this.busy = false;
      console.error(e);
      this.showNotice(e instanceof SaveError && e.code === 'newerVersion' ? 'title.saveTooNew' : 'title.saveBroken');
    });
  }

  private onNewGame(): void {
    if (this.blocked()) return;
    playSfx(this, 'sfx_click', 0.4);
    const start = () => {
      this.busy = true;
      this.showNotice('title.preparing');
      startNewGame(this).catch((e: unknown) => {
        this.busy = false;
        console.error(e);
        this.showNotice('title.saveBroken');
      });
    };
    if (this.saveText) this.confirm.ask(this.i18n.t('title.overwrite.title'), this.i18n.t('title.overwrite.body'), start);
    else start();
  }

  private openSettings(): void {
    if (this.confirm.isOpen) return;
    this.menu.setVisible(false);
    this.settingsView.open();
  }

  private closeSettings(): void {
    this.settingsView.close();
    this.menu.setVisible(true);
  }

  private async onExport(): Promise<void> {
    if (this.blocked()) return;
    if (!(await exportSave(this))) this.showNotice('title.noSave');
  }

  private async onImport(): Promise<void> {
    if (this.blocked()) return;
    const text = await pickSaveFile();
    if (text === null || !this.sys.isActive()) return;
    try {
      // A save is accepted only if this version can load it with the current content.
      const { content, maps } = services(this);
      loadSavedGame(content, maps, text);
    } catch (e) {
      console.error(e);
      this.showNotice(e instanceof SaveError && e.code === 'newerVersion' ? 'title.saveTooNew' : 'title.saveBroken');
      return;
    }
    const store = async () => {
      try {
        await services(this).saves.write(text);
        this.showNotice('title.imported');
      } catch (e) {
        console.error(e);
        this.showNotice('title.saveFailed');
      }
      await this.refreshSave();
    };
    if (this.saveText) this.confirm.ask(this.i18n.t('title.overwrite.title'), this.i18n.t('title.importOverwrite'), () => void store());
    else await store();
  }
}
