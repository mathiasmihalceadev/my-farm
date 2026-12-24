import Phaser from 'phaser';
import type { Content } from '../../content';
import type { I18n, I18nKey } from '../../i18n';
import { calendarOf, formatClock, heldWeapon, questProgress, requestDaysLeft, requestProgress, taskProgress, windFromVector, WIND_DIRS, type Simulation } from '../../sim';
import { daylightOf, isWarded, moonPhase } from '../../sim';
import { LANGUAGES } from '../../i18n';
import { playSfx } from '../audio';
import { textureKey } from '../assets';
import { getTouch, type MenuButton } from '../touch';
import { GAME_HEIGHT, GAME_WIDTH, REG } from '../config';
import { ChestView } from '../ui/chestView';
import { CookingView } from '../ui/cookingView';
import { DialogView } from '../ui/dialogView';
import { EndingOverlay } from '../ui/endingOverlay';
import { GuideView } from '../ui/guideView';
import { IntroView } from '../ui/introView';
import { TutorialCard } from '../ui/tutorialCard';
import { FishingView } from '../ui/fishingView';
import { MapView } from '../ui/mapView';
import { BookView } from '../ui/bookView';
import { JournalView } from '../ui/journalView';
import { InventoryView } from '../ui/inventoryView';
import { SettingsView } from '../ui/settingsView';
import { ShopView } from '../ui/shopView';
import { centre, type Panel, type Rect, type UiKit } from '../ui/slotGrid';
import { ConfirmDialog, INK, Widgets } from '../ui/widgets';
import { followZoom } from '../scaling';
import { quitToTitle, saveGame, services, toggleFullscreen } from '../session';
import { exposeHook } from '../testHook';

const SLEEP_PAUSE = 'dialog.sleep';
/** Pause menu, its settings and the quit question all hold the game with this reason. */
const MENU_PAUSE = 'menu.pause';
/** The opening story of a new game holds the game with this reason. */
const INTRO_PAUSE = 'intro';
/** Keys of the F3 menu items, in order: the hotbar keys, then Shift + the same keys. */
const HOTBAR_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '='];
const DEBUG_KEYS = [...HOTBAR_KEYS, ...HOTBAR_KEYS.map((k) => `⇧${k}`)];
/** Reasons for a rejected command that get a notice. */
const REJECT_NOTICES: Record<string, I18nKey> = {
  noAmmo: 'notice.noAmmo',
  tooTired: 'notice.tooTiredToRoll',
  notEnoughMoney: 'notice.notEnoughMoney',
  noRoom: 'notice.noRoom',
  'noHome.coop': 'notice.noHome.coop',
  'noHome.barn': 'notice.noHome.barn',
  'homeFull.coop': 'notice.homeFull.coop',
  'homeFull.barn': 'notice.homeFull.barn',
  noWater: 'notice.noWater',
  noFish: 'notice.noFish',
};

interface DebugItem {
  text: Phaser.GameObjects.Text;
  label: () => string;
  run: () => void;
}

/** HUD overlay, sleep dialog, pause menu and settings, tasks panel, notices and the F3 developer menu. */
export class UIScene extends Phaser.Scene {
  private sim!: Simulation;
  private i18n!: I18n;
  private content!: Content;
  private w!: Widgets;
  private clockText!: Phaser.GameObjects.Text;
  private dayText!: Phaser.GameObjects.Text;
  private energyLabel!: Phaser.GameObjects.Text;
  private energyBar!: Phaser.GameObjects.Graphics;
  /** Hearts under the money panel, one image per heart, and the status icons beside them. */
  private hearts: Phaser.GameObjects.Image[] = [];
  private heartsPanel!: Phaser.GameObjects.Graphics;
  private heartsAt = { x: 0, y: 0 };
  private poisonIcon!: Phaser.GameObjects.Image;
  /** v0.4 stage 4: the troiță's shield and garlic, beside the poison icon; the moon in the clock at night. */
  private wardIcons: { blessed: Phaser.GameObjects.Image; garlic: Phaser.GameObjects.Image; slowed: Phaser.GameObjects.Image } | null = null;
  private moonIcon!: Phaser.GameObjects.Graphics;
  private shownMoon = '';
  private shownNight = '';
  private shownHealth = '';
  private heartFlashUntil = 0;
  private weaponHintShown = false;
  /** Hunting: the wind vane left of the clock (in hunting regions only) and the sneaking hint. */
  private windVane!: Phaser.GameObjects.Container;
  private windArrow!: Phaser.GameObjects.Graphics;
  private windText!: Phaser.GameObjects.Text;
  private shownWind = '';
  private sneakHintShown = false;
  private weatherIcon!: Phaser.GameObjects.Graphics;
  private shownWeather = '';
  private dialog!: Phaser.GameObjects.Container;
  private debugMenu!: Phaser.GameObjects.Container;
  private debugItems: DebugItem[] = [];
  private debugBg: Phaser.GameObjects.Graphics | null = null;
  private notice!: Phaser.GameObjects.Container;
  private noticeText!: Phaser.GameObjects.Text;
  private noticeTimer: Phaser.Time.TimerEvent | undefined;
  private sleeping = false;
  private passOutLoss = 0;
  private inventory!: InventoryView;
  private shop!: ShopView;
  private chest!: ChestView;
  private map!: MapView;
  private book!: BookView;
  private diary!: JournalView;
  /** v0.4 stage 6: the words of the ending. */
  private endingOverlay!: EndingOverlay;
  /** v0.4 onboarding: the opening story, the tutorial card and the Guide (H). */
  private intro!: IntroView;
  private card!: TutorialCard;
  private guide!: GuideView;
  /** The boss's health bar across the top of the screen while a fight is on. */
  private bossBar: { id: number; enemy: string; root: Phaser.GameObjects.Container; fill: Phaser.GameObjects.Rectangle; lost: Phaser.GameObjects.Rectangle; width: number; shown: number } | null = null;
  /** The "press B" hint is shown once, at the first encyclopedia entry. */
  private bookHinted = false;
  private cooking!: CookingView;
  private talk!: DialogView;
  private journal!: Phaser.GameObjects.Container;
  private journalRect: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private fishing!: FishingView;
  private moneyText!: Phaser.GameObjects.Text;
  private targets = new Map<string, () => Rect | null>();
  private debugRect = { x: 0, y: 0, w: 0, h: 0 };
  private lastNoEnergy = -Infinity;
  private pauseMenu!: Phaser.GameObjects.Container;
  private settingsView!: SettingsView;
  private quitConfirm!: ConfirmDialog;
  private placeConfirm!: ConfirmDialog;
  private tasksPanel!: Phaser.GameObjects.Container;
  private taskRows: { id: string; check: Phaser.GameObjects.Graphics; name: Phaser.GameObjects.Text; progress: Phaser.GameObjects.Text; reward: Phaser.GameObjects.Text }[] = [];
  private tasksDirty = true;
  /** The player opened the tasks panel this session (no need for the hint). */
  private tasksSeen = false;
  private savedToast!: Phaser.GameObjects.Text;
  private tasksRect: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private menuShade!: Phaser.GameObjects.Rectangle;

  constructor() {
    super('UI');
  }

  create(data: { newGame?: boolean; reopen?: 'settings' } = {}): void {
    this.sim = this.registry.get(REG.sim) as Simulation;
    this.i18n = this.registry.get(REG.i18n) as I18n;
    this.content = this.registry.get(REG.content) as Content;
    // The scene object is reused when it restarts (language change, next game): reset its fields.
    this.w = new Widgets(this);
    this.targets = this.w.targets;
    this.debugItems = [];
    this.taskRows = [];
    this.tasksDirty = true;
    this.sleeping = false;
    this.passOutLoss = 0;
    this.lastNoEnergy = -Infinity;
    this.noticeTimer = undefined;

    this.buildHud();
    this.buildDialog();
    this.buildDebugMenu();
    this.buildNotice();
    this.buildTasksPanel();
    this.buildPauseMenu();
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
    this.map = new MapView(kit, this.sim, this.i18n, this.content);
    this.book = new BookView(kit, this.sim, this.i18n, this.content);
    this.diary = new JournalView(kit, this.sim, this.i18n, this.content);
    this.endingOverlay = new EndingOverlay(kit);
    this.intro = new IntroView(kit, this.i18n, this.content);
    this.card = new TutorialCard(kit, this.sim, this.i18n, this.content);
    this.guide = new GuideView(kit, this.sim, this.i18n, this.content, import.meta.env.DEV);
    this.cooking = new CookingView(kit, this.sim, this.i18n, this.content, hideHotbar);
    this.talk = new DialogView(kit, this.sim, this.i18n, this.content, hideHotbar);
    this.fishing = new FishingView(kit, this.sim, (x, y) => {
      const wv = this.scene.get('World').cameras.main.worldView;
      return { x: x - wv.x, y: y - wv.y };
    });
    followZoom(this, (zoom) => this.w.setResolution(zoom));

    const kb = this.input.keyboard!;
    const K = Phaser.Input.Keyboard.KeyCodes;
    kb.addKey(K.F3).on('down', () => this.toggleDebug());
    kb.addKey(K.ENTER).on('down', () => {
      if (this.quitConfirm.isOpen) this.quitConfirm.answer(true);
      else if (this.placeConfirm.isOpen) this.placeConfirm.answer(true);
      else if (this.dialog.visible) this.confirmSleep();
      else if (this.talk.isOpen) this.talk.advance();
    });
    kb.addKey(K.Y).on('down', () => this.dialog.visible && this.confirmSleep());
    kb.addKey(K.ESC).on('down', () => this.onEscape());
    // In fullscreen the browser keeps Esc for itself (it leaves fullscreen and the game never hears it),
    // so Backspace does the same: close what is open, else pause.
    kb.addKey(K.BACKSPACE).on('down', () => this.onEscape());
    kb.addKey(K.N).on('down', () => this.dialog.visible && this.closeDialog());
    kb.addKey(K.E).on('down', () => this.menuButton('inventory'));
    kb.addKey(K.T).on('down', () => this.menuButton('tasks'));
    kb.addKey(K.B).on('down', () => this.menuButton('book'));
    kb.addKey(K.J).on('down', () => this.menuButton('journal'));
    kb.addKey(K.H).on('down', () => this.menuButton('guide'));
    // the Guide's topics also turn with the arrow keys (the game is paused while it is open)
    kb.addKey(K.LEFT).on('down', () => this.guide.isOpen && this.guide.turn(-1));
    kb.addKey(K.RIGHT).on('down', () => this.guide.isOpen && this.guide.turn(1));
    kb.addKey(K.M).on('down', () => this.menuButton('map'));
    const touch = getTouch();
    if (touch) {
      const unbind = touch.bind({ menu: (b) => this.menuButton(b) });
      this.events.once('shutdown', () => {
        unbind();
        touch.setMode('off');
      });
    }
    // 1-9, 0, -, = select hotbar slots; while the F3 menu is open the digits run its items.
    const slotKeys: number[][] = [[K.ONE], [K.TWO], [K.THREE], [K.FOUR], [K.FIVE], [K.SIX], [K.SEVEN], [K.EIGHT], [K.NINE], [K.ZERO], [K.MINUS, 173], [K.PLUS, 61]];
    slotKeys.forEach((codes, i) =>
      codes.forEach((code) =>
        kb.addKey(code, false).on('down', (_key: Phaser.Input.Keyboard.Key, event?: KeyboardEvent) => {
          const item = this.debugItems[i + (event?.shiftKey ? HOTBAR_KEYS.length : 0)];
          if (this.debugMenu.visible && item) item.run();
          else if (!this.dialog.visible && !this.menuOpen) this.inventory.select(i);
        }),
      ),
    );
    this.input.on('wheel', (_p: Phaser.Input.Pointer, _over: unknown, _dx: number, dy: number) => {
      if (this.shop.isOpen) this.shop.wheel(dy);
      else if (this.cooking.wheel(dy)) return;
      else if (this.inventory.wheel(dy)) return;
      else if (!this.openPanel() && !this.dialog.visible && !this.menuOpen && dy !== 0) this.inventory.cycle(Math.sign(dy));
    });
    // The open panel takes the pointer; with none open the inventory view handles hotbar clicks.
    const panel = (): Panel => this.openPanel() ?? this.inventory;
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (this.menuOpen) return;
      const { x, y } = this.uiPoint(p);
      // the tutorial card takes a click only on its "Skip"
      if (!this.openPanel() && this.card.hit(x, y)) {
        this.w.lastClickDownTime = p.downTime;
        this.card.skip();
        return;
      }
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
      this.sim.events.on('playerHurt', () => (this.heartFlashUntil = this.time.now + 500)),
      this.sim.events.on('poisoned', () => this.showNotice(this.i18n.t('notice.poisoned'))),
      this.sim.events.on('curedOf', () => this.showNotice(this.i18n.t('notice.cured'))),
      this.sim.events.on('playerFainted', () => this.showNotice(this.i18n.t('notice.fainted'))),
      this.sim.events.on('nestStirred', () => this.showNotice(this.i18n.t('notice.nestStirred'))),
      // onboarding (v0.4): a step ticked on the card (the last one finishes the tutorial)
      this.sim.events.on('tutorialStep', (e) => this.card.stepped(e.next ? null : e.tutorial)),
      // the story (v0.4)
      // a page is usually found with something else (a place, a spot): its notice comes after that one
      this.sim.events.on('pageFound', (e) => {
        if (e.quiet) return;
        const title = this.i18n.t(`journal.page.${e.page.replace(/^page\./, '')}.title` as I18nKey);
        this.time.delayedCall(2400, () => this.showNotice(this.i18n.t('notice.pageFound', { title })));
      }),
      // the village (v0.4 stage 4): a letter comes with the house's own notice, after it
      this.sim.events.on('letterFound', (e) => {
        if (e.quiet) return;
        const title = this.i18n.t(`journal.letter.${e.letter.replace(/^letter\./, '')}.title` as I18nKey);
        this.time.delayedCall(2400, () => this.showNotice(this.i18n.t('notice.letterFound', { title })));
      }),
      this.sim.events.on('placeOpened', (e) => this.showNotice(this.i18n.t(`notice.opened.${e.place}` as I18nKey))),
      this.sim.events.on('chapterCompleted', (e) =>
        this.time.delayedCall(3200, () => this.showNotice(this.i18n.t('notice.chapterDone', { chapter: this.i18n.t(`journal.chapter.${e.chapter}` as I18nKey) }))),
      ),
      this.sim.events.on('swampBlocked', () => this.showNotice(this.i18n.t('notice.needBoots'))),
      this.sim.events.on('obstacleResisted', (e) => {
        const hint = this.content.obstacles.get(e.type)?.hint;
        if (hint) this.showNotice(this.i18n.t(hint as I18nKey));
      }),
      this.sim.events.on('spotSearched', (e) => {
        const spot = this.i18n.t(`spots.${e.kind}` as I18nKey);
        const things = e.items.filter((i) => this.content.items.get(i.item)?.category !== 'page').map((i) => `${i.count}× ${this.i18n.t(`items.${i.item}` as I18nKey)}`);
        if (e.money > 0) things.push(`${e.money}`);
        // (a page found there has its own notice, after this one)
        this.showNotice(things.length ? this.i18n.t('notice.spotFound', { spot, items: things.join(', ') }) : this.i18n.t('notice.spotNothing', { spot }));
      }),
      this.sim.events.on('spotEmpty', () => this.showNotice(this.i18n.t('notice.spotEmpty'))),
      this.sim.events.on('bossStarted', (e) => {
        this.showBossBar(e.id, e.enemy);
        this.showNotice(this.i18n.t('notice.bossStarted', { boss: this.i18n.t(`enemy.${e.enemy}` as I18nKey) }));
      }),
      this.sim.events.on('bossTired', () => this.showNotice(this.i18n.t('notice.bossTired'))),
      this.sim.events.on('bossEnded', (e) => {
        this.hideBossBar();
        // a boss that fades away (a ghost) has its own words
        const b = this.content.enemies.byId.get(e.enemy)?.boss;
        const beaten = b?.peace ? 'notice.bossPeace' : b?.fade ? 'notice.bossFaded' : 'notice.bossBeaten';
        if (e.beaten) this.showNotice(this.i18n.t(beaten, { boss: this.i18n.t(`enemy.${e.enemy}` as I18nKey) }));
        else if (e.retry) this.showNotice(this.i18n.t('notice.bossRetry'));
      }),
      // creatures of the night (v0.4 stage 4)
      this.sim.events.on('troitaBlessed', (e) => {
        const msg = this.i18n.t(e.lantern ? (e.shield ? 'notice.troitaBoth' : 'notice.troitaLantern') : 'notice.troitaShield');
        // the cross's own notice (first blessing) comes right after this event: say both
        const before = this.notice.visible ? this.noticeText.text : '';
        this.time.delayedCall(0, () => {
          const now = this.notice.visible ? this.noticeText.text : '';
          this.showNotice(now && now !== before ? `${now} ${msg}` : msg);
        });
      }),
      this.sim.events.on('shieldBroken', () => this.showNotice(this.i18n.t('notice.shieldBroken'))),
      this.sim.events.on('wardGained', () => this.showNotice(this.i18n.t('notice.garlic'))),
      this.sim.events.on('wardLost', () => this.showNotice(this.i18n.t('notice.garlicGone'))),
      this.sim.events.on('playerGrabbed', (e) => this.showNotice(this.i18n.t('notice.grabbed', { left: e.mashes }))),
      this.sim.events.on('grabStruggled', (e) => e.left > 0 && this.showNotice(this.i18n.t('notice.grabbed', { left: e.left }))),
      this.sim.events.on('grabReleased', (e) => this.showNotice(this.i18n.t(e.broken ? 'notice.grabBroken' : 'notice.grabLet'))),
      this.sim.events.on('lampLit', () => this.showNotice(this.i18n.t('notice.lampLit'))),
      this.sim.events.on('lampSnuffed', () => this.showNotice(this.i18n.t('notice.lampSnuffed'))),
      this.sim.events.on('lampNeedsLight', () => this.showNotice(this.i18n.t('notice.lampNeedsLight'))),
      this.sim.events.on('bossWarded', () => this.showNotice(this.i18n.t('notice.onlyInLight'))),
      this.sim.events.on('shotWarded', () => this.showNotice(this.i18n.t('notice.shotWarded'))),
      this.sim.events.on('bossCalled', (e) => e.count > 0 && this.showNotice(this.i18n.t('notice.batsCalled'))),
      // the deep cave (v0.4 stage 5)
      this.sim.events.on('darknessEntered', (e) => this.showNotice(this.i18n.t(e.lit ? 'notice.deepDarkLit' : 'notice.deepDark'))),
      this.sim.events.on('webTouched', () => this.showNotice(this.i18n.t('notice.webTouched'))),
      this.sim.events.on('webBurned', () => this.showNotice(this.i18n.t('notice.webBurned'))),
      this.sim.events.on('playerWebbed', () => this.showNotice(this.i18n.t('notice.webbed'))),
      this.sim.events.on('playerBlinded', () => this.showNotice(this.i18n.t('notice.blinded'))),
      this.sim.events.on('bossChanging', (e) => this.showNotice(this.i18n.t(`notice.changing.${e.enemy}` as I18nKey))),
      this.sim.events.on('moonChanged', (e) => this.showNotice(this.i18n.t('notice.moon', { moon: this.i18n.t(`moon.${e.phase}` as I18nKey) }))),
      // at dusk on a full moon: a warning
      this.sim.events.on('timeTick', (e) => {
        if (e.minute === this.content.balance.dayNight.duskStartMinute && moonPhase(this.sim) === 'full') this.showNotice(this.i18n.t('notice.fullMoon'));
      }),
      // wolves and the spiriduș (v0.4 stage 3)
      // the heart of the Codru (v0.4 stage 6)
      this.sim.events.on('mistTurned', () => this.showNotice(this.i18n.t('notice.mistTurned'))),
      this.sim.events.on('mistParted', () => this.showNotice(this.i18n.t('notice.mistParted'))),
      this.sim.events.on('candleBlessed', () => this.time.delayedCall(1800, () => this.showNotice(this.i18n.t('notice.candleBlessed')))),
      this.sim.events.on('ieleCaught', (e) => this.showNotice(this.i18n.t('notice.ieleCaught', { left: e.mashes }))),
      this.sim.events.on('ieleStruggled', (e) => e.left > 0 && this.showNotice(this.i18n.t('notice.ieleCaught', { left: e.left }))),
      this.sim.events.on('ieleReleased', (e) => this.showNotice(this.i18n.t(e.broken ? 'notice.ieleBroken' : 'notice.ieleLet'))),
      this.sim.events.on('ieleWarded', () => this.showNotice(this.i18n.t('notice.ieleWarded'))),
      this.sim.events.on('ieleBlessed', () => this.showNotice(this.i18n.t('notice.ieleBlessed'))),
      this.sim.events.on('bossPhase', (e) => this.showNotice(this.i18n.t(`notice.bossPhase.${e.enemy}.${e.phase}` as I18nKey))),
      this.sim.events.on('storyCompleted', () => this.time.delayedCall(1500, () => this.showNotice(this.i18n.t('notice.storyComplete')))),
      this.sim.events.on('packHowl', (e) => this.showNotice(this.i18n.t(e.formed ? 'notice.packHowl' : 'notice.packHurt'))),
      this.sim.events.on('packRouted', (e) => this.showNotice(this.i18n.t(e.fled > 0 ? 'notice.packRouted' : 'notice.packBeaten'))),
      this.sim.events.on('itemStolen', (e) => this.showNotice(this.i18n.t('notice.itemStolen', { item: this.stackText(e.item, e.count) }))),
      this.sim.events.on('thiefCaught', (e) => {
        const money = e.money > 0 ? [this.i18n.t('notice.thiefMoney', { money: e.money })] : [];
        const reward = [...money, ...e.items.map((i) => this.stackText(i.item, i.count))].join(', ');
        this.showNotice(e.item ? this.i18n.t('notice.thiefCaught', { item: this.stackText(e.item, e.count), reward }) : this.i18n.t('notice.thiefCaughtEmpty', { reward }));
      }),
      this.sim.events.on('thiefEscaped', (e) => e.item && this.showNotice(this.i18n.t('notice.thiefEscaped', { item: this.stackText(e.item, e.count) }))),
      // hunting (v0.4)
      this.sim.events.on('animalHunted', (e) => this.showNotice(this.i18n.t('notice.animalHunted', { animal: this.i18n.t(`wild.${e.species}` as I18nKey) }))),
      this.sim.events.on('overhunted', (e) => this.time.delayedCall(1800, () => this.showNotice(this.i18n.t('notice.overhunted', { npc: this.i18n.t(`npc.${e.npc}.name` as I18nKey) })))),
      this.sim.events.on('windChanged', (e) => {
        if (e.cause === 'shift' && this.huntingHere()) this.showNotice(this.i18n.t('notice.windTurned', { dir: this.i18n.t(`wind.${WIND_DIRS[e.from]}` as I18nKey) }));
      }),
      this.sim.events.on('wildStartled', (e) => {
        // the first animal scared off with the bow in hand: how to stalk
        if (this.sneakHintShown || this.sim.state.player.sneaking || heldWeapon(this.sim)?.kind !== 'ranged' || !this.content.wildlife.species.get(e.species)?.hunt) return;
        this.sneakHintShown = true;
        this.time.delayedCall(600, () => this.showNotice(this.i18n.t('notice.sneakHint')));
      }),
      this.sim.events.on('selectionChanged', ({ index }) => {
        // the first time a weapon is picked up in this session, how to use it
        const stack = this.sim.state.inventory.slots[index];
        if (this.weaponHintShown || !stack || this.content.items.get(stack.item)?.category !== 'weapon') return;
        this.weaponHintShown = true;
        this.showNotice(this.i18n.t('notice.weaponHint'));
      }),
      this.sim.events.on('commandRejected', (e) => {
        const notice = REJECT_NOTICES[e.reason];
        if (notice) this.showNotice(this.i18n.t(notice));
        if (e.reason !== 'noEnergy' || this.time.now - this.lastNoEnergy < 1500) return;
        this.lastNoEnergy = this.time.now;
        playSfx(this, 'sfx_no_energy');
        this.showNotice(this.i18n.t('notice.noEnergy'));
      }),
      this.sim.events.on('itemDropped', () => this.showNotice(this.i18n.t('notice.inventoryFull'))),
      this.sim.events.on('itemEaten', (e) => e.energy < 0 && this.showNotice(this.i18n.t('notice.poisoned'))),
      this.sim.events.on('playerStung', () => this.showNotice(this.i18n.t('notice.stung'))),
      // the first few times, how the mini-game works
      this.sim.events.on('fishHooked', () => {
        const caught = Object.values(this.sim.state.fishing.records).reduce((n, r) => n + r.caught, 0);
        if (caught < 3) this.showNotice(this.i18n.t('fishing.hint'));
      }),
      this.sim.events.on('fishEscaped', (e) => {
        if (e.reason !== 'cancelled') this.showNotice(this.i18n.t(e.reason === 'missed' ? 'notice.fishMissed' : 'notice.fishLost'));
      }),
      this.sim.events.on('fishCaught', (e) => {
        const name = this.i18n.t(`items.${e.item}` as I18nKey);
        if (e.junk) return this.showNotice(this.i18n.t('notice.junkCaught', { item: name }));
        if (this.content.fish.get(e.item)?.once) return this.showNotice(this.i18n.t('notice.legendaryCaught'));
        const key = e.first ? 'notice.fishFirst' : e.record ? 'notice.fishRecord' : 'notice.fishCaught';
        this.showNotice(this.i18n.t(key, { fish: name, size: e.size }));
      }),
      this.sim.events.on('questAccepted', (e) => {
        this.tasksDirty = true;
        this.showNotice(this.i18n.t('notice.questAccepted', { quest: this.i18n.t(`quests.${e.quest}.title` as I18nKey) }));
      }),
      this.sim.events.on('questProgressed', (e) => {
        this.tasksDirty = true;
        this.showNotice(this.i18n.t('notice.questProgress', { quest: this.i18n.t(`quests.${e.quest}.title` as I18nKey), progress: e.progress, goal: e.goal }));
      }),
      this.sim.events.on('questCompleted', (e) => {
        this.tasksDirty = true;
        playSfx(this, 'sfx_task', 0.6);
        const quest = this.i18n.t(`quests.${e.quest}.title` as I18nKey);
        this.showNotice(e.money > 0 ? this.i18n.t('notice.questCompletedMoney', { quest, money: e.money }) : this.i18n.t('notice.questCompleted', { quest }));
      }),
      this.sim.events.on('recipeLearned', (e) => {
        const r = this.content.recipes.get(e.recipe);
        if (r) this.time.delayedCall(1600, () => this.showNotice(this.i18n.t('notice.recipeLearned', { dish: this.i18n.t(`items.${r.output.item}` as I18nKey) })));
      }),
      this.sim.events.on('escortStarted', (e) => this.showNotice(this.i18n.t('notice.escortStarted', { name: this.i18n.t(`npc.${e.npc}.name` as I18nKey) }))),
      // weekly requests and friendship perks (v0.4 stage 3)
      ...this.peopleNotices(),
      this.sim.events.on('inventoryChanged', () => (this.tasksDirty = true)),
      this.sim.events.on('placeAsked', (e) => this.askPlace(e.place, e.question, e.cost)),
      this.sim.events.on('placeNotice', (e) => {
        // a place may have words of its own for it (v0.4 stage 5: Vâlva's shore is no bear's den)
        const own = `notice.place.${e.notice}.${e.place}`;
        this.showNotice(this.i18n.t((own in LANGUAGES.ro ? own : `notice.place.${e.notice}`) as I18nKey));
      }),
      this.sim.events.on('placeBlessed', () => this.showNotice(this.i18n.t('notice.blessed'))),
      this.sim.events.on('placeRepaired', (e) => this.showNotice(this.i18n.t(`notice.repaired.${e.place}` as I18nKey))),
      this.sim.events.on('placeFound', (e) => {
        const nightly = this.content.places.get(e.place)?.kind === 'night' && this.sim.state.places.visited.includes(e.place) && e.items.length === 1;
        const item = e.items[0] ? this.i18n.t(`items.${e.items[0].item}` as I18nKey) : '';
        this.showNotice(nightly ? this.i18n.t('notice.nightGift', { item }) : this.i18n.t(`notice.found.${e.place}` as I18nKey, { money: e.money }));
      }),
      this.sim.events.on('lookoutClimbed', () => this.showNotice(this.i18n.t('notice.lookout'))),
      this.sim.events.on('treasureRevealed', () => this.showNotice(this.i18n.t('notice.treasureRevealed'))),
      this.sim.events.on('relicsCompleted', (e) => this.time.delayedCall(2500, () => this.showNotice(this.i18n.t('notice.relicsCompleted', { money: e.money })))),
      this.sim.events.on('hiveChecked', (e) => this.showNotice(e.empty ? this.i18n.t('notice.hiveEmpty') : this.i18n.t('notice.hiveBusy', { days: e.days }))),
      this.sim.events.on('hiveColonized', () => this.showNotice(this.i18n.t('notice.hiveColonized'))),
      this.sim.events.on('honeyHarvested', (e) => {
        const honey = this.i18n.t(`items.${e.honey}` as I18nKey);
        this.showNotice(e.wax ? this.i18n.t('notice.honeyWax', { honey }) : this.i18n.t('notice.honeyHarvested', { honey }));
      }),
      this.sim.events.on('swarmCaught', () => this.showNotice(this.i18n.t('notice.swarmCaught'))),
      this.sim.events.on('wildHiveRobbed', (e) => this.showNotice(this.i18n.t(e.empty ? 'notice.wildHiveEmpty' : 'notice.wildHive'))),
      this.sim.events.on('surpriseAppeared', (e) => {
        // news of the storm and of the rainbow reaches the farm; the wild hive is found by chance
        const key = { 'surprise.fallen-tree': 'notice.surprise.fallen-tree', 'surprise.rainbow': 'notice.surprise.rainbow' }[e.surprise];
        if (key) this.time.delayedCall(1500, () => this.showNotice(this.i18n.t(key as I18nKey)));
      }),
      this.sim.events.on('surpriseFound', (e) => this.showNotice(this.i18n.t('notice.surpriseFound', { reward: this.rewardText(e.money, e.items) }))),
      this.sim.events.on('wildStartled', (e) => {
        if (e.drop) this.showNotice(this.i18n.t('notice.wildDrop', { item: this.i18n.t(`items.${e.drop}` as I18nKey) }));
      }),
      this.sim.events.on('encyclopediaEntry', (e) => {
        const prefix = e.entry.startsWith('wild.') ? 'wild' : e.entry.startsWith('enemy.') ? 'enemy' : 'items';
        const entry = this.i18n.t(`${prefix}.${e.entry}` as I18nKey);
        this.showNotice(this.i18n.t('notice.bookEntry', { entry, found: e.found, total: e.total }));
        if (!this.bookHinted) {
          this.bookHinted = true;
          this.time.delayedCall(2600, () => this.showNotice(this.i18n.t('notice.bookHint')));
        }
      }),
      this.sim.events.on('encyclopediaCompleted', (e) =>
        this.time.delayedCall(2000, () =>
          this.showNotice(this.i18n.t('notice.bookCompleted', { category: this.i18n.t(`book.${e.category}` as I18nKey), reward: this.rewardText(e.money, e.items) })),
        ),
      ),
      this.sim.events.on('findsLost', () => this.time.delayedCall(1200, () => this.showNotice(this.i18n.t('notice.findsLost')))),
      this.sim.events.on('dishCooked', (e) => this.showNotice(this.i18n.t('notice.dishCooked', { dish: this.i18n.t(`items.${e.item}` as I18nKey) }))),
      this.sim.events.on('wateringCanEmpty', () => this.showNotice(this.i18n.t('notice.canEmpty'))),
      this.sim.events.on('shopClosedNotice', (e) =>
        this.showNotice(this.i18n.t('notice.shopClosed', { open: formatClock(e.openMinute), close: formatClock(e.closeMinute) })),
      ),
      this.sim.events.on('treeNeedsSpace', () => this.showNotice(this.i18n.t('notice.treeNeedsSpace'))),
      this.sim.events.on('chestNotEmpty', () => this.showNotice(this.i18n.t('notice.chestNotEmpty'))),
      this.sim.events.on('homeInspected', (e) =>
        this.showNotice(this.i18n.t(`notice.home.${e.kind}` as I18nKey, { animals: e.animals, capacity: e.capacity, hay: e.hay, maxHay: e.maxHay })),
      ),
      this.sim.events.on('homeFed', (e) => this.showNotice(this.i18n.t('notice.homeFed', { count: e.count, hay: e.hay }))),
      this.sim.events.on('animalAdopted', (e) => this.showNotice(this.i18n.t('notice.animalAdopted', { name: this.i18n.t(`items.${e.type}` as I18nKey) }))),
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
      this.sim.events.on('taskProgressed', () => (this.tasksDirty = true)),
      this.sim.events.on('taskCompleted', (e) => {
        this.tasksDirty = true;
        playSfx(this, 'sfx_task', 0.6);
        this.showNotice(this.i18n.t('notice.taskDone', { task: this.i18n.t(`tasks.${e.task}` as I18nKey), reward: e.reward }));
      }),
    ];
    const onSaved = (_parent: unknown, key: string, value: unknown) => {
      if (key === REG.lastSavedDay && value !== null) this.flashSaved();
    };
    this.registry.events.on('changedata', onSaved);
    this.registry.events.on('setdata', onSaved);
    this.events.once('shutdown', () => {
      this.registry.events.off('changedata', onSaved);
      this.registry.events.off('setdata', onSaved);
    });
    this.events.once('shutdown', () => subs.forEach((off) => off()));

    exposeHook({
      screen: 'game',
      ready: true,
      sim: this.sim,
      lang: () => this.i18n.lang,
      hud: () => ({ clock: this.clockText.text, day: this.dayText.text, weather: this.weatherName() }),
      wind: () => (this.windVane.visible ? this.shownWind : null),
      dialogOpen: () => this.dialog.visible || this.quitConfirm.isOpen || this.placeConfirm.isOpen,
      inventoryOpen: () => this.inventory.isOpen,
      shopOpen: () => this.shop.isOpen,
      chestOpen: () => this.chest.isOpen,
      pauseOpen: () => this.menuOpen,
      tasksOpen: () => this.tasksPanel.visible,
      mapOpen: () => this.map.isOpen,
      bookOpen: () => this.book.isOpen,
      journalPage: () => this.diary.shown(),
      bossBar: () => (this.bossBar ? { enemy: this.bossBar.enemy, fill: this.bossBar.shown } : null),
      cookingOpen: () => this.cooking.isOpen,
      talkOpen: () => this.talk.isOpen,
      talkText: () => (this.talk.isOpen ? this.talk.text : ''),
      fishingPhase: () => this.sim.state.fishing.action?.phase ?? null,
      reelShown: () => this.fishing.isShown,
      money: () => this.moneyText.text,
      uiTarget: (name) => {
        const rect = this.targets.get(name)?.();
        return rect ? centre(rect) : null;
      },
      uiText: (name) => this.w.labels.get(name)?.() ?? null,
      notice: () => (this.notice.visible ? this.noticeText.text : ''),
      slotCenter: (index) => this.inventory.slotCenter(index),
      worldToScreen: (x, y) => {
        const wv = this.scene.get('World').cameras.main.worldView;
        return { x: x - wv.x, y: y - wv.y };
      },
      lastSavedDay: () => (this.registry.get(REG.lastSavedDay) as number | null | undefined) ?? null,
      requestRows: () => (this.tasksPanel.visible ? this.requestsShown.map((r) => ({ ...r })) : []),
      night: () => ({
        moon: this.shownMoon || null,
        shield: !!this.wardIcons?.blessed.visible,
        garlic: !!this.wardIcons?.garlic.visible,
        held: this.sim.state.enemies.hold?.left ?? null,
      }),
      endingShown: () => this.endingOverlay.isOpen,
      introPanel: () => this.intro.panel(),
      tutorialCard: () => this.card.state(),
      guideTopic: () => this.guide.shown(),
    });
    this.syncTips();

    if (data.reopen === 'settings') {
      this.openPauseMenu();
      this.openSettings();
    } else if (this.sim.state.onboarding.intro === 'pending') {
      // a new game opens with the story; `?intro=0` (tests, developers) goes straight in, without the first-day tip
      if (new URLSearchParams(location.search).get('intro') === '0') {
        this.sim.dispatch({ type: 'finishIntro', skipped: true });
        if (this.sim.state.onboarding.active) this.sim.dispatch({ type: 'skipTutorial' });
        this.tasksHint();
      } else this.playIntro();
    } else if (data.newGame) this.tasksHint();
  }

  /** "Press T": the hint is pointless (and would hide other notices) once the player has opened the tasks. */
  private tasksHint(): void {
    this.time.delayedCall(1200, () => {
      if (!this.tasksSeen && !this.card.state()) this.showNotice(this.i18n.t('notice.tasksHint'));
    });
  }

  /** v0.4 onboarding: the opening story, then grandfather's letter open in the journal; the first-day card follows. */
  private playIntro(): void {
    this.sim.dispatch({ type: 'pause', reason: INTRO_PAUSE });
    this.intro.play((skipped) => {
      this.sim.dispatch({ type: 'resume', reason: INTRO_PAUSE });
      this.sim.dispatch({ type: 'finishIntro', skipped });
      this.time.delayedCall(250, () => {
        if (!this.openPanel() && !this.menuOpen) this.diary.open();
      });
    });
  }

  /** The simulation follows the player's "Tips" setting. */
  private syncTips(): void {
    const settings = services(this).settings;
    this.sim.dispatch({ type: 'setTips', on: settings.value.tips });
    const off = settings.onChange((v) => this.sim.dispatch({ type: 'setTips', on: v.tips }));
    this.events.once('shutdown', off);
  }

  /** A special place asks for a yes: repair it (for materials), travel home, sleep at the camp. */
  private askPlace(place: string, question: 'repair' | 'travel' | 'camp', cost: { item: string; count: number }[]): void {
    const PAUSE = 'dialog.place';
    const name = this.i18n.t(`sites.${place}` as I18nKey);
    const have = (item: string) => this.sim.state.inventory.slots.reduce((n, s) => n + (s?.item === item ? s.count : 0), 0);
    const list = cost.map((c) => this.i18n.t('confirm.costItem', { count: c.count, item: this.i18n.t(`items.${c.item}` as I18nKey), have: Math.min(have(c.item), c.count) })).join(', ');
    const energy = Math.round(this.sim.state.energy.max * this.content.placeRules.travelEnergyFraction);
    const body = this.i18n.t(`confirm.${question}.body` as I18nKey, { name, cost: list, energy });
    this.sim.dispatch({ type: 'pause', reason: PAUSE });
    const resume = () => this.sim.dispatch({ type: 'resume', reason: PAUSE });
    this.placeConfirm.ask(
      this.i18n.t(`confirm.${question}.title` as I18nKey),
      body,
      () => {
        resume();
        const type = question === 'repair' ? 'repairPlace' : question === 'travel' ? 'fastTravel' : 'campSleep';
        const r = this.sim.dispatch({ type, place });
        if (!r.ok && r.reason === 'missingInputs') this.showNotice(this.i18n.t('craft.missing'));
      },
      resume,
    );
  }

  /** Pause menu, its settings or the quit question is showing. */
  get menuOpen(): boolean {
    return this.pauseMenu.visible || this.settingsView.isOpen || this.quitConfirm.isOpen || this.intro.isOpen;
  }

  /** Esc closes the innermost thing open; with nothing open it pauses. */
  /**
   * A menu key or its on-screen button: E bag, T tasks, B encyclopedia, J journal, H guide, M map,
   * Esc (close what is open, else pause). A book opens only when nothing else is open; its own key closes it.
   */
  private menuButton(b: MenuButton): void {
    if (b === 'escape') return this.onEscape();
    if (b === 'tasks') {
      if (!this.menuOpen) this.toggleTasks();
      return;
    }
    if (b === 'inventory') {
      if (this.menuOpen || this.talk.isOpen) return;
      if (this.shop.isOpen || this.chest.isOpen || this.cooking.isOpen) this.openPanel()?.close();
      else if (!this.dialog.visible && !this.sleeping) this.inventory.toggle();
      return;
    }
    if (this.menuOpen || this.dialog.visible || this.sleeping || this.talk.isOpen) return;
    const view = { book: this.book, journal: this.diary, guide: this.guide, map: this.map }[b];
    const other = this.openPanel();
    if (other && other !== view) return;
    view.toggle();
  }

  /** The on-screen controls follow what is on screen: none in the intro or ending, only the menu buttons over a panel. */
  private syncTouch(): void {
    const touch = getTouch();
    if (!touch) return;
    const panel = !!this.openPanel() || this.tasksPanel.visible || this.dialog.visible || this.placeConfirm.isOpen;
    const off = this.intro.isOpen || this.endingOverlay.isOpen || this.sleeping;
    touch.setMode(off ? 'off' : this.menuOpen || panel ? 'menu' : 'world');
    const inv = this.sim.state.inventory;
    const item = inv.slots[inv.selected]?.item;
    const category = item ? this.content.items.get(item)?.category : undefined;
    touch.setContext({ weapon: category === 'weapon', sneaking: !!this.sim.state.player.sneaking, panelOpen: panel || this.menuOpen });
    touch.setActionIcon(item ? this.itemIconUrl(item) : null);
  }

  private readonly iconUrls = new Map<string, string>();

  /** An item's picture as a data URL (for the touch action button), made once per item. */
  private itemIconUrl(item: string): string | null {
    let url = this.iconUrls.get(item);
    if (url === undefined) {
      const key = textureKey.item(item);
      url = this.textures.exists(key) ? this.textures.getBase64(key) : '';
      this.iconUrls.set(item, url);
    }
    return url || null;
  }

  private onEscape(): void {
    if (this.intro.isOpen) this.intro.skip();
    else if (this.quitConfirm.isOpen) this.quitConfirm.answer(false);
    else if (this.placeConfirm.isOpen) this.placeConfirm.answer(false);
    else if (this.settingsView.isOpen) this.closeSettings();
    else if (this.pauseMenu.visible) this.closePauseMenu();
    else if (this.openPanel()) this.openPanel()!.close();
    else if (this.dialog.visible) this.closeDialog();
    else if (this.sim.state.fishing.action) this.sim.dispatch({ type: 'stopFishing' });
    else if (!this.sleeping) this.openPauseMenu();
  }

  /** UI coordinates (0..512, 0..288) of a pointer. */
  private uiPoint(p: Phaser.Input.Pointer): { x: number; y: number } {
    return this.cameras.main.getWorldPoint(p.x, p.y);
  }

  /** The open menu panel (shop, chest or inventory), if any. */
  private openPanel(): Panel | undefined {
    return [this.talk, this.map, this.book, this.diary, this.guide, this.shop, this.chest, this.cooking, this.inventory].find((p) => p.isOpen);
  }

  /** True if the pointer is over UI that takes the click (the world then ignores it). */
  pointerOverUi(p: Phaser.Input.Pointer): boolean {
    const { x, y } = this.uiPoint(p);
    // A button that closed a menu with this very press must not also swing a tool.
    if (this.w.lastClickDownTime === p.downTime) return true;
    if (this.card.hit(x, y)) return true;
    if (this.dialog.visible || this.openPanel() || this.menuOpen || this.placeConfirm.isOpen) return true;
    const r = this.tasksRect;
    if (this.tasksPanel.visible && x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h) return true;
    const j = this.journalRect;
    if (this.journal.visible && x >= j.x && y >= j.y && x < j.x + j.w && y < j.y + j.h) return true;
    const d = this.debugRect;
    if (this.debugMenu.visible && x >= d.x && y >= d.y && x < d.x + d.w && y < d.y + d.h) return true;
    return this.inventory.covers(x, y);
  }

  text(x: number, y: number, value: string, size: number, color = INK): Phaser.GameObjects.Text {
    return this.w.text(x, y, value, size, color);
  }

  panel(x: number, y: number, w: number, h: number): Phaser.GameObjects.Graphics {
    return this.w.panel(x, y, w, h);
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
    // Hearts, under the money (rows of five; ten at most).
    const hy = my + 15 + 3;
    this.heartsAt = { x, y: hy };
    this.heartsPanel = this.add.graphics();
    this.poisonIcon = this.add.image(x - 3, hy + 7, textureKey.ui('status'), 0).setOrigin(1, 0.5).setVisible(false);
    // status frames: 1 blessed, 4 garlic
    this.wardIcons = {
      blessed: this.add.image(x - 3, hy + 7, textureKey.ui('status'), 1).setOrigin(1, 0.5).setVisible(false).setDepth(1),
      garlic: this.add.image(x - 3, hy + 7, textureKey.ui('status'), 4).setOrigin(1, 0.5).setVisible(false).setDepth(1),
      // v0.4 stage 5: webbed by a spider (frame 2, slowed)
      slowed: this.add.image(x - 3, hy + 7, textureKey.ui('status'), 2).setOrigin(1, 0.5).setVisible(false).setDepth(1),
    };
    this.moonIcon = this.add.graphics().setDepth(1);
    // the wind vane: an arrow the way the wind blows, and where it blows from
    const vx = x - 26;
    const vanePanel = this.panel(vx, y, 23, 30);
    this.windArrow = this.add.graphics();
    this.windText = this.text(vx + 11.5, y + 21, '', 6).setOrigin(0.5, 0);
    const vaneLabel = this.text(vx + 11.5, y + 1, this.i18n.t('hud.wind'), 5).setOrigin(0.5, 0);
    this.windVane = this.add.container(0, 0, [vanePanel, vaneLabel, this.windArrow, this.windText]).setVisible(false);
    this.savedToast = this.text(x + w - 2, my + 18, this.i18n.t('hud.saved'), 7, '#faf3dc').setOrigin(1, 0).setStroke('#3a2414', 3).setVisible(false);
    this.refreshHud();
  }

  /** A wide wooden bar across the top: the boss's name and what is left of its strength. */
  private showBossBar(id: number, enemy: string): void {
    this.hideBossBar();
    const width = 200;
    const x = Math.round((GAME_WIDTH - width) / 2);
    const y = 18;
    const back = this.add.rectangle(x - 3, y - 3, width + 6, 12, 0x3a2414).setOrigin(0).setStrokeStyle(1, 0xc8a46a);
    const lost = this.add.rectangle(x, y, width, 6, 0xc89a3a).setOrigin(0);
    const fill = this.add.rectangle(x, y, width, 6, 0xc03a2a).setOrigin(0);
    const name = this.text(GAME_WIDTH / 2, y - 13, this.i18n.t(`enemy.${enemy}` as I18nKey), 8, '#faf3dc').setOrigin(0.5, 0).setStroke('#3a2414', 3);
    const root = this.add.container(0, 0, [back, lost, fill, name]).setDepth(60);
    this.bossBar = { id, enemy, root, fill, lost, width, shown: 1 };
  }

  private hideBossBar(): void {
    this.bossBar?.root.destroy();
    this.bossBar = null;
  }

  private refreshBossBar(): void {
    const b = this.bossBar;
    if (!b) return;
    const e = this.sim.state.enemies.actors.find((a) => a.id === b.id);
    const def = this.content.enemies.byId.get(b.enemy);
    if (!e || !def) return this.hideBossBar();
    const share = Math.max(0, e.hp / def.hp);
    b.shown = share;
    b.fill.setSize(Math.max(0, Math.round(b.width * share)), 6);
    // the ochre part shows what was just lost, then follows down
    const lostW = Math.max(b.fill.width, b.lost.width - 1.2);
    b.lost.setSize(lostW, 6);
  }

  /**
   * v0.4 stage 4: the troiță's shield and garlic as status icons left of the hearts (after poison), and
   * the moon's phase in the clock panel while it is dark outside.
   */
  private refreshNight(): void {
    const s = this.sim.state;
    const icons = this.wardIcons;
    if (icons) {
      const poison = this.poisonIcon.visible;
      const shield = s.folklore.shield > 0;
      const garlic = isWarded(this.sim, 'garlic');
      const slowed = (s.underground?.webbed ?? 0) > 0;
      const key = `${poison}/${shield}/${garlic}/${slowed}`;
      if (key !== this.shownNight) {
        this.shownNight = key;
        let ix = this.poisonIcon.x - (poison ? 14 : 0);
        for (const [img, on] of [[icons.blessed, shield], [icons.garlic, garlic], [icons.slowed, slowed]] as const) {
          img.setVisible(on).setX(ix);
          if (on) ix -= 14;
        }
      }
    }
    const dark = !this.content.world.maps.find((m) => m.id === s.player.mapId)?.dark && daylightOf(this.sim, s.player.mapId) < 0.6;
    const phase = dark ? moonPhase(this.sim) : '';
    if (phase === this.shownMoon) return;
    this.shownMoon = phase;
    const g = this.moonIcon;
    g.clear();
    if (!phase) return;
    // a small moon right of the clock: lit part by phase (waxing from the right)
    const cx = this.clockText.x + 31;
    const cy = this.clockText.y + 7;
    const i = ['new', 'waxing-crescent', 'first-quarter', 'waxing-gibbous', 'full', 'waning-gibbous', 'last-quarter', 'waning-crescent'].indexOf(phase);
    g.fillStyle(0x3a3448, 1).fillCircle(cx, cy, 4);
    if (i === 4) g.fillStyle(0xf4ecc8, 1).fillCircle(cx, cy, 4);
    else if (i > 0) {
      const lit = i < 4 ? i / 4 : (8 - i) / 4;
      const right = i < 4;
      g.fillStyle(0xf4ecc8, 1);
      for (let y = -4; y <= 4; y++) {
        const half = Math.sqrt(Math.max(0, 16 - y * y));
        const edge = half * (1 - 2 * lit);
        const x0 = right ? cx + edge : cx - half;
        const x1 = right ? cx + half : cx - edge;
        if (x1 > x0) g.fillRect(Math.round(x0), cy + y, Math.max(1, Math.round(x1 - x0)), 1);
      }
    }
  }

  /** In a region with game (where hunting rules apply). */
  private huntingHere(): boolean {
    return !!this.content.wildlife.rules.hunting && this.content.wildlife.rules.regions.includes(this.sim.state.player.mapId);
  }

  /** The wind vane, shown only where there is game. */
  private refreshWind(): void {
    const show = this.huntingHere();
    this.windVane.setVisible(show);
    if (!show) return;
    const dir = WIND_DIRS[this.sim.state.hunting.wind] ?? 'n';
    if (dir === this.shownWind) return;
    this.shownWind = dir;
    this.windText.setText(this.i18n.t(`wind.${dir}` as I18nKey));
    // the arrow points the way the wind blows (away from where it comes from)
    const from = windFromVector(this.sim.state.hunting.wind);
    const cx = this.windText.x;
    const cy = this.windText.y - 7;
    const bx = -from.x;
    const by = -from.y;
    const tipX = cx + bx * 6;
    const tipY = cy + by * 6;
    const g = this.windArrow;
    g.clear();
    g.lineStyle(1.5, 0x4a2f1c, 1).lineBetween(cx - bx * 5, cy - by * 5, tipX, tipY);
    const px = -by;
    const py = bx;
    g.fillStyle(0x4a2f1c, 1).fillTriangle(tipX + bx * 1.5, tipY + by * 1.5, tipX - bx * 3 + px * 3, tipY - by * 3 + py * 3, tipX - bx * 3 - px * 3, tipY - by * 3 - py * 3);
    g.fillStyle(0x93a04f, 1).fillCircle(cx - bx * 5, cy - by * 5, 1.5);
  }

  /** Hearts: full, half or empty images; they flash after a hit. */
  private refreshHearts(): void {
    const h = this.sim.state.health;
    const flash = this.time.now < this.heartFlashUntil && Math.floor(this.time.now / 90) % 2 === 0;
    const poisoned = h.poison > 0;
    const key = `${h.current}/${h.max}/${flash}/${poisoned}`;
    if (key === this.shownHealth) return;
    const rows = Math.ceil(h.max / 2 / 5);
    if (this.shownHealth.split('/')[1] !== String(h.max)) {
      // the panel grows with the maximum
      const { x, y } = this.heartsAt;
      this.heartsPanel.clear();
      this.heartsPanel.destroy();
      this.heartsPanel = this.panel(x, y, 84, 4 + rows * 12);
      this.hearts.forEach((i) => i.destroy());
      this.hearts = [];
      for (let i = 0; i < h.max / 2; i++) {
        this.hearts.push(this.add.image(x + 12 + (i % 5) * 15, y + 8 + Math.floor(i / 5) * 12, textureKey.ui('hearts'), 0));
      }
      this.poisonIcon.setDepth(1);
    }
    this.shownHealth = key;
    this.hearts.forEach((img, i) => {
      const left = h.current - i * 2;
      const frame = flash ? 3 : left >= 2 ? 0 : left === 1 ? 1 : 2;
      img.setFrame(frame);
      img.setTint(poisoned && left > 0 && !flash ? 0xb8e070 : 0xffffff);
    });
    this.poisonIcon.setVisible(poisoned);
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

    this.refreshHearts();
    this.refreshBossBar();
    this.refreshWind();
    this.refreshNight();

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
    const yes = this.w.button(GAME_WIDTH / 2 - 36, y + h - 20, this.i18n.t('dialog.yes'), () => this.confirmSleep(), { name: 'sleep.yes' });
    const no = this.w.button(GAME_WIDTH / 2 + 36, y + h - 20, this.i18n.t('dialog.no'), () => this.closeDialog(), { name: 'sleep.no' });
    this.dialog = this.add.container(0, 0, [bg, title, body, ...yes.objects, ...no.objects]).setDepth(100).setVisible(false);
  }

  private openDialog(): void {
    if (this.dialog.visible || this.sleeping || this.menuOpen) return;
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

  // ------------------------------------------------------------------ tasks panel (T)
  private buildTasksPanel(): void {
    const tasks = [...this.content.tasks.values()];
    const x = 4;
    const y = 4;
    const w = 196;
    const h = 22 + tasks.length * 12 + 10;
    this.tasksRect = { x, y, w, h };
    const children: Phaser.GameObjects.GameObject[] = [this.panel(x, y, w, h), this.text(x + 6, y + 4, this.i18n.t('tasks.title'), 9)];
    children.push(this.text(x + w - 6, y + 6, this.i18n.t('tasks.hint'), 6, '#6e5a44').setOrigin(1, 0));
    tasks.forEach((task, i) => {
      const ry = y + 22 + i * 12;
      const check = this.add.graphics();
      const name = this.text(x + 16, ry, this.i18n.t(`tasks.${task.id}` as I18nKey), 7);
      const progress = this.text(x + w - 34, ry, '', 6, '#6e5a44').setOrigin(1, 0);
      const reward = this.text(x + w - 6, ry, this.i18n.t('tasks.reward', { amount: task.reward }), 6, '#8a6a20').setOrigin(1, 0);
      children.push(check, name, progress, reward);
      this.taskRows.push({ id: task.id, check, name, progress, reward });
    });
    this.tasksPanel = this.add.container(0, 0, children).setDepth(70).setVisible(false);
    this.journal = this.add.container(0, 0).setDepth(70).setVisible(false);
    this.refreshTasks();
  }

  /** Quest journal under the tasks: each quest taken, who gave it and how far along it is. */
  private refreshJournal(): void {
    this.journal.removeAll(true);
    const s = this.sim.state.quests;
    const active = Object.keys(s.active)
      .map((id) => this.content.quests.get(id))
      .filter((q) => !!q);
    // beside the tasks: the list is long enough to fill the height
    const x = this.tasksRect.x + this.tasksRect.w + 4;
    const y = this.tasksRect.y;
    const w = 196;
    const rows: Phaser.GameObjects.GameObject[] = [];
    let ry = y + 22;
    if (!active.length && !Object.keys(this.sim.state.requests.byNpc).length) {
      rows.push(this.text(x + 6, ry, this.i18n.t('journal.empty'), 6, '#6e5a44').setWordWrapWidth(w - 12));
      ry += 18;
    }
    for (const q of active) {
      const progress = questProgress(this.sim, q);
      const ready = progress.every((p) => p.have >= p.need);
      rows.push(this.text(x + 6, ry, this.i18n.t(`quests.${q.id}.title` as I18nKey), 7, ready ? '#5a6a24' : '#2b1a10'));
      const from = this.i18n.t('journal.from', { npc: this.i18n.t(`npc.${q.giver}.name` as I18nKey) });
      rows.push(this.text(x + w - 6, ry + 1, from, 6, '#6e5a44').setOrigin(1, 0));
      const goal = this.text(x + 10, ry + 10, this.i18n.t(`quests.${q.id}.goal` as I18nKey), 6, '#4b3a2a').setWordWrapWidth(w - 50);
      rows.push(goal);
      const count = progress.map((p) => `${p.have}/${p.need}`).join(' · ');
      if (q.goal.type !== 'escort') rows.push(this.text(x + w - 6, ry + 10, count, 6, ready ? '#5a6a24' : '#8a6a20').setOrigin(1, 0));
      ry += 12 + Math.max(10, Math.ceil(goal.height)) + 3;
    }
    if (s.done.length) {
      rows.push(this.text(x + 6, ry, this.i18n.t('journal.done', { count: s.done.length }), 6, '#6e5a44'));
      ry += 10;
    }
    ry = this.requestRows(rows, x, ry, w);
    const h = ry - y + 6;
    this.journalRect = { x, y, w, h };
    this.journal.add([this.panel(x, y, w, h), this.text(x + 6, y + 4, this.i18n.t('quests.title'), 9), ...rows]);
  }

  /** What the Requests panel shows of this week's requests (for the test hook). */
  private requestsShown: { npc: string; request: string; status: string; daysLeft: number }[] = [];

  /** This week's requests under the quests: each with who asked, the goal, how far along and the days left. */
  private requestRows(rows: Phaser.GameObjects.GameObject[], x: number, top: number, w: number): number {
    let ry = top;
    this.requestsShown = [];
    const entries = Object.entries(this.sim.state.requests.byNpc).filter(([, e]) => e.status !== 'offered' || requestDaysLeft(this.sim, e) > 0);
    if (!entries.length) return ry;
    rows.push(this.text(x + 6, ry + 2, this.i18n.t('requests.heading'), 7, '#6e5a44'));
    ry += 13;
    for (const [npc, e] of entries) {
      const days = requestDaysLeft(this.sim, e);
      this.requestsShown.push({ npc, request: e.request, status: e.status, daysLeft: days });
      const color = e.status === 'done' ? '#5a6a24' : e.status === 'failed' ? '#9a3a2a' : '#2b1a10';
      rows.push(this.text(x + 6, ry, this.i18n.t(`requests.${e.request}.title` as I18nKey), 7, color));
      const state =
        e.status === 'active'
          ? days <= 1
            ? this.i18n.t('requests.lastDay')
            : this.i18n.t('requests.daysLeft', { days })
          : this.i18n.t(`requests.status.${e.status}` as I18nKey);
      rows.push(this.text(x + w - 6, ry + 1, state, 6, e.status === 'active' && days <= 1 ? '#9a3a2a' : '#8a6a20').setOrigin(1, 0));
      const from = `${this.i18n.t(`requests.${e.request}.goal` as I18nKey)} · ${this.i18n.t('journal.from', { npc: this.i18n.t(`npc.${npc}.name` as I18nKey) })}`;
      const goal = this.text(x + 10, ry + 10, from, 6, '#4b3a2a').setWordWrapWidth(w - 50);
      rows.push(goal);
      if (e.status === 'active') {
        const progress = requestProgress(this.sim, npc);
        const ready = progress.every((p) => p.have >= p.need);
        rows.push(this.text(x + w - 6, ry + 10, progress.map((p) => `${p.have}/${p.need}`).join(' · '), 6, ready ? '#5a6a24' : '#8a6a20').setOrigin(1, 0));
      }
      ry += 12 + Math.max(10, Math.ceil(goal.height)) + 3;
    }
    return ry;
  }

  /** Notices for weekly requests and friendship perks. */
  private peopleNotices(): (() => void)[] {
    const name = (npc: string) => this.i18n.t(`npc.${npc}.name` as I18nKey);
    const title = (request: string) => this.i18n.t(`requests.${request}.title` as I18nKey);
    const ev = this.sim.events;
    return [
      ev.on('requestsOffered', () => {
        this.tasksDirty = true;
        this.showNotice(this.i18n.t('notice.requestsOffered'));
      }),
      ev.on('requestOffered', () => (this.tasksDirty = true)),
      ev.on('requestAccepted', (e) => {
        this.tasksDirty = true;
        const entry = this.sim.state.requests.byNpc[e.npc];
        this.showNotice(this.i18n.t('notice.requestAccepted', { request: title(e.request), days: entry ? requestDaysLeft(this.sim, entry) : 0 }));
      }),
      ev.on('requestProgressed', (e) => {
        this.tasksDirty = true;
        this.showNotice(this.i18n.t('notice.requestProgress', { request: title(e.request), progress: e.progress, goal: e.goal }));
      }),
      ev.on('requestCompleted', (e) => {
        this.tasksDirty = true;
        playSfx(this, 'sfx_task', 0.6);
        this.showNotice(this.i18n.t('notice.requestCompleted', { request: title(e.request), money: e.money }));
      }),
      ev.on('requestFailed', (e) => {
        this.tasksDirty = true;
        this.showNotice(this.i18n.t('notice.requestFailed', { npc: name(e.npc), request: title(e.request) }));
      }),
      ev.on('perkGranted', (e) => {
        const parts: string[] = [];
        if (e.money > 0 || e.items.length) parts.push(this.rewardText(e.money, e.items));
        for (const r of e.recipes) {
          const out = this.content.recipes.get(r)?.output.item;
          if (out) parts.push(this.i18n.t('notice.perkRecipe', { dish: this.i18n.t(`items.${out}` as I18nKey) }));
        }
        if (e.discount) parts.push(this.i18n.t('notice.perkDiscount', { percent: e.discount.percent }));
        playSfx(this, 'sfx_task', 0.6);
        this.time.delayedCall(1200, () => this.showNotice(this.i18n.t('notice.perk', { npc: name(e.npc), hearts: e.hearts, gift: parts.join(', ') })));
      }),
    ];
  }

  /** "300 coins, 2× Quartz". */
  /** "12× Wood", or just the name for one. */
  private stackText(item: string, count: number): string {
    const name = this.i18n.t(`items.${item}` as I18nKey);
    return count > 1 ? `${count}× ${name}` : name;
  }

  private rewardText(money: number, items: readonly { item: string; count: number }[]): string {
    const parts = money > 0 ? [`${money}`] : [];
    for (const i of items) parts.push(`${i.count}× ${this.i18n.t(`items.${i.item}` as I18nKey)}`);
    return parts.join(', ');
  }

  private toggleTasks(): void {
    this.tasksPanel.setVisible(!this.tasksPanel.visible);
    this.tasksSeen = true;
    if (this.tasksPanel.visible) this.debugMenu.setVisible(false);
    playSfx(this, 'sfx_click', 0.3);
    this.refreshTasks();
  }

  private refreshTasks(): void {
    this.tasksDirty = false;
    this.journal.setVisible(this.tasksPanel.visible);
    if (this.tasksPanel.visible) this.refreshJournal();
    for (const row of this.taskRows) {
      const p = taskProgress(this.sim, row.id);
      const bx = this.tasksRect.x + 6;
      const by = row.name.y + 1;
      row.check.clear();
      row.check.lineStyle(1, 0x4b2e1a, 1).strokeRect(bx + 0.5, by + 0.5, 7, 7);
      if (p.done) row.check.fillStyle(0x7c8a3c, 1).fillRect(bx + 2, by + 2, 4, 4);
      row.name.setAlpha(p.done ? 0.55 : 1);
      row.progress.setText(this.i18n.t('tasks.progress', { progress: p.progress, goal: p.goal }));
    }
  }

  // ------------------------------------------------------------------ pause menu (Esc) and settings
  private buildPauseMenu(): void {
    const w = 150;
    const h = 132;
    const x = (GAME_WIDTH - w) / 2;
    const y = (GAME_HEIGHT - h) / 2;
    const cx = GAME_WIDTH / 2;
    this.menuShade = this.add.rectangle(0, 0, GAME_WIDTH, GAME_HEIGHT, 0x10080a, 0.35).setOrigin(0).setDepth(104).setVisible(false);
    const bg = this.panel(x, y, w, h);
    const title = this.text(cx, y + 7, this.i18n.t('pause.title'), 11).setOrigin(0.5, 0);
    const opts = { w: 110, h: 16, size: 8 };
    const resume = this.w.button(cx, y + 38, this.i18n.t('pause.continue'), () => this.closePauseMenu(), { ...opts, name: 'pause.continue' });
    const settings = this.w.button(cx, y + 58, this.i18n.t('pause.settings'), () => this.openSettings(), { ...opts, name: 'pause.settings' });
    const guide = this.w.button(cx, y + 78, this.i18n.t('pause.guide'), () => this.openGuideFromMenu(), { ...opts, name: 'pause.guide' });
    const quit = this.w.button(cx, y + 98, this.i18n.t('pause.quit'), () => this.askQuit(), { ...opts, name: 'pause.quit' });
    const hint = this.text(cx, y + h - 13, this.i18n.t('pause.saveHint'), 6, '#6e5a44').setOrigin(0.5, 0);
    this.pauseMenu = this.add
      .container(0, 0, [bg, title, ...resume.objects, ...settings.objects, ...guide.objects, ...quit.objects, hint])
      .setDepth(105)
      .setVisible(false);
    this.quitConfirm = new ConfirmDialog(this.w, 'quit', this.i18n.t('dialog.yes'), this.i18n.t('dialog.no'), 120);
    this.placeConfirm = new ConfirmDialog(this.w, 'place', this.i18n.t('dialog.yes'), this.i18n.t('dialog.no'), 95);
    this.settingsView = new SettingsView(this.w, this.i18n, services(this).settings, {
      onClose: () => this.closeSettings(),
      onLanguage: (lang) => {
        this.i18n.lang = lang;
        document.documentElement.lang = lang;
        document.title = this.i18n.t('app.title');
        // Every text is rebuilt in the new language; the menu reopens where it was.
        this.scene.restart({ reopen: 'settings' });
      },
      toggleFullscreen: () => toggleFullscreen(this),
      onResetTutorials: () => {
        this.sim.dispatch({ type: 'resetTutorials' });
        this.showNotice(this.i18n.t('notice.tipsReset'));
      },
    });
    const onFullscreen = () => this.settingsView.setFullscreenState(this.scale.isFullscreen);
    this.scale.on(Phaser.Scale.Events.ENTER_FULLSCREEN, onFullscreen);
    this.scale.on(Phaser.Scale.Events.LEAVE_FULLSCREEN, onFullscreen);
    this.events.once('shutdown', () => {
      this.scale.off(Phaser.Scale.Events.ENTER_FULLSCREEN, onFullscreen);
      this.scale.off(Phaser.Scale.Events.LEAVE_FULLSCREEN, onFullscreen);
    });
  }

  private openPauseMenu(): void {
    this.openPanel()?.close();
    this.sim.dispatch({ type: 'pause', reason: MENU_PAUSE });
    this.pauseMenu.setVisible(true);
    this.debugMenu.setVisible(false);
  }

  private closePauseMenu(): void {
    this.settingsView.close();
    this.pauseMenu.setVisible(false);
    if (!this.quitConfirm.isOpen) this.sim.dispatch({ type: 'resume', reason: MENU_PAUSE });
  }

  /** The pause menu's "Guide": the menu closes and the Guide opens. */
  private openGuideFromMenu(): void {
    this.closePauseMenu();
    this.guide.open();
  }

  private openSettings(): void {
    this.pauseMenu.setVisible(false);
    this.settingsView.open();
  }

  private closeSettings(): void {
    this.settingsView.close();
    this.pauseMenu.setVisible(true);
  }

  private askQuit(): void {
    this.pauseMenu.setVisible(false);
    this.quitConfirm.ask(
      this.i18n.t('pause.quit.title'),
      this.i18n.t('pause.quit.body'),
      () => quitToTitle(this),
      () => this.pauseMenu.setVisible(true),
    );
  }

  /** A small "Saved" note after an autosave. */
  private flashSaved(): void {
    this.savedToast.setAlpha(1).setVisible(true);
    this.tweens.killTweensOf(this.savedToast);
    this.tweens.add({ targets: this.savedToast, alpha: 0, delay: 1800, duration: 600, onComplete: () => this.savedToast.setVisible(false) });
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
      { label: () => this.i18n.t('debug.animalProducts'), run: () => this.sim.dispatch({ type: 'debugAnimalProducts' }) },
      { label: () => this.i18n.t('debug.summonNpcs'), run: () => this.sim.dispatch({ type: 'debugSummonNpcs' }) },
      { label: () => this.i18n.t('debug.goFarm'), run: () => this.sim.dispatch({ type: 'debugTravel', mapId: 'map.farm' }) },
      { label: () => this.i18n.t('debug.goCodru'), run: () => this.sim.dispatch({ type: 'debugTravel', mapId: 'map.codru' }) },
      { label: () => this.i18n.t('debug.goCave'), run: () => this.sim.dispatch({ type: 'debugTravel', mapId: 'map.cave' }) },
      {
        label: () => this.i18n.t('debug.saveNow'),
        run: () => void saveGame(this, this.sim).catch(() => this.showNotice(this.i18n.t('notice.saveFailed'))),
      },
      {
        label: () => this.i18n.t('debug.resetSave'),
        run: () => void services(this).saves.clear().then(() => this.showNotice(this.i18n.t('notice.saveDeleted'))),
      },
      {
        label: () => this.i18n.t('debug.completeTask'),
        run: () => {
          const next = [...this.content.tasks.keys()].find((id) => !this.sim.state.tasks.done.includes(id));
          if (next) this.sim.dispatch({ type: 'debugCompleteTask', task: next });
        },
      },
      // third column (mouse only): fighting
      { label: () => this.i18n.t('debug.addWeapons'), run: () => this.sim.dispatch({ type: 'debugGiveItems', items: this.content.balance.debug.weaponKit }) },
      { label: () => this.i18n.t('debug.spawnBoar'), run: () => this.sim.dispatch({ type: 'debugSpawnEnemy', enemy: 'enemy.boar', dx: 72 }) },
      { label: () => this.i18n.t('debug.spawnViper'), run: () => this.sim.dispatch({ type: 'debugSpawnEnemy', enemy: 'enemy.viper', dx: 56 }) },
      { label: () => this.i18n.t('debug.healthFull'), run: () => this.sim.dispatch({ type: 'debugSetHealth', value: this.sim.state.health.max }) },
      { label: () => this.i18n.t('debug.hunt'), run: () => this.sim.dispatch({ type: 'debugHunt' }) },
      // the story (v0.4)
      { label: () => this.i18n.t('debug.storyKit'), run: () => this.sim.dispatch({ type: 'debugGiveItems', items: this.content.balance.debug.storyKit }) },
      { label: () => this.i18n.t('debug.toHunter'), run: () => this.sim.dispatch({ type: 'debugGoToPlace', place: 'site.east-house' }) },
      { label: () => this.i18n.t('debug.toDen'), run: () => this.sim.dispatch({ type: 'debugGoToPlace', place: 'site.bear-den' }) },
      { label: () => this.i18n.t('debug.allPages'), run: () => this.content.story.pages.forEach((p) => this.sim.dispatch({ type: 'debugGivePage', page: p.id })) },
      // wolves and the spiriduș (v0.4 stage 3): a leader comes with its pack
      { label: () => this.i18n.t('debug.spawnPack'), run: () => this.sim.dispatch({ type: 'debugSpawnEnemy', enemy: 'enemy.wolf-leader', dx: 96 }) },
      { label: () => this.i18n.t('debug.spawnSpiridus'), run: () => this.sim.dispatch({ type: 'debugSpawnEnemy', enemy: 'enemy.spiridus', dx: 80 }) },
      // people (v0.4 stage 3)
      { label: () => this.i18n.t('debug.offerRequests'), run: () => this.sim.dispatch({ type: 'debugOfferRequests' }) },
      { label: () => this.i18n.t('debug.toHermit'), run: () => this.sim.dispatch({ type: 'debugGoToPlace', place: 'site.hermit-hut' }) },
      // the village (v0.4 stage 4): outside its gate; the key from the swamp and its page
      { label: () => this.i18n.t('debug.toVillage'), run: () => this.sim.dispatch({ type: 'debugGoToPlace', place: 'site.village-gate' }) },
      {
        label: () => this.i18n.t('debug.villageKey'),
        run: () => this.sim.dispatch({ type: 'debugGiveItems', items: [{ item: 'item.swamp-key', count: 1 }, { item: 'page.swamp-key', count: 1 }] }),
      },
      // creatures of the night (v0.4 stage 4); those that need the dark bring the night first
      { label: () => this.i18n.t('debug.folkloreKit'), run: () => this.sim.dispatch({ type: 'debugFolkloreKit' }) },
      {
        label: () => this.i18n.t('debug.spawnStrigoi'),
        run: () => {
          this.toNight();
          this.sim.dispatch({ type: 'debugSpawnEnemy', enemy: 'enemy.strigoi', dx: 72 });
        },
      },
      {
        label: () => this.i18n.t('debug.fullMoon', { moon: this.i18n.t(`moon.${moonPhase(this.sim)}` as I18nKey) }),
        run: () => this.sim.dispatch({ type: 'debugSetMoon', phase: 'full' }),
      },
      {
        label: () => this.i18n.t('debug.toMayor'),
        run: () => {
          this.toNight();
          this.sim.dispatch({ type: 'debugGoToPlace', place: 'site.belfry' });
        },
      },
      // the heart of the Codru (v0.4 stage 6)
      { label: () => this.i18n.t('debug.oldForest'), run: () => this.sim.dispatch({ type: 'debugHeart', what: 'mist' }) },
      { label: () => this.i18n.t('debug.iele'), run: () => this.sim.dispatch({ type: 'debugHeart', what: 'iele' }) },
      { label: () => this.i18n.t('debug.muma'), run: () => this.sim.dispatch({ type: 'debugHeart', what: 'boss' }) },
      { label: () => this.i18n.t('debug.ending'), run: () => this.sim.dispatch({ type: 'debugHeart', what: 'ending' }) },
      // v0.4 stage 5: the way down (a lantern, the iron pickaxe, a sword) and Vâlva's shore
      {
        label: () => this.i18n.t('debug.toDeepCave'),
        run: () => {
          this.sim.dispatch({ type: 'debugUndergroundKit' });
          this.sim.dispatch({ type: 'debugGoToPlace', place: 'site.cave-deep' });
        },
      },
      {
        label: () => this.i18n.t('debug.toValva'),
        run: () => {
          this.sim.dispatch({ type: 'debugUndergroundKit' });
          if (this.sim.dispatch({ type: 'debugGoToPlace', place: 'site.valva' }).ok) this.sim.dispatch({ type: 'debugTeleport', x: this.sim.state.player.x, y: this.sim.state.player.y + 16 * 5 });
        },
      },
    ];
    // columns: the hotbar keys, then Shift + the same keys, then mouse-only items
    const x = 6;
    const y = 6;
    const rowsPerCol = HOTBAR_KEYS.length;
    const col = Math.min(168, Math.floor((GAME_WIDTH - 2 * x - 4) / Math.ceil(items.length / rowsPerCol)));
    const rows = HOTBAR_KEYS.length;
    const w = col * Math.ceil(items.length / rows) + 4;
    const h = 20 + Math.min(rows, items.length) * 13;
    this.debugRect = { x, y, w, h };
    const bg = this.panel(x, y, w, h);
    this.debugBg = bg;
    const title = this.text(x + 6, y + 4, this.i18n.t('debug.title'), 7);
    const children: Phaser.GameObjects.GameObject[] = [bg, title];
    this.debugItems = items.map((item, i) => {
      const t = this.text(x + 8 + Math.floor(i / rows) * col, y + 17 + (i % rows) * 13, '', 7).setInteractive({ useHandCursor: true });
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

  /**
   * v0.4's ending (stage 6): the words over the world scene's pictures; `done` after the last line. False if
   * something else holds the screen (it waits then).
   */
  playEnding(done: () => void): boolean {
    if (this.endingOverlay.isOpen) return false;
    this.debugMenu.setVisible(false);
    const lines = [1, 2, 3, 4, 5].map((i) => this.i18n.t(`ending.line.${i}` as I18nKey));
    this.endingOverlay.play(this.i18n.t('ending.title'), lines, this.i18n.t('ending.next'), done);
    return true;
  }

  /** Developer menu: on to 22:00 if it is earlier (the creatures of the night need the dark). */
  private toNight(): void {
    const m = this.sim.state.time.minute;
    if (m < 22 * 60) this.sim.dispatch({ type: 'debugAdvanceTime', minutes: 22 * 60 - m });
  }

  private refreshDebug(): void {
    this.debugItems.forEach((item, i) => item.text.setText(`${DEBUG_KEYS[i] ?? ''}  ${item.label()}`));
    this.layoutDebug();
  }

  /** Each column of the developer menu as wide as its longest label (when they all fit; else equal columns). */
  private layoutDebug(): void {
    const rows = HOTBAR_KEYS.length;
    const n = Math.ceil(this.debugItems.length / rows);
    const r = this.debugRect;
    const widths = Array.from({ length: n }, (_, c) => Math.ceil(Math.max(0, ...this.debugItems.slice(c * rows, (c + 1) * rows).map((d) => d.text.displayWidth))) + 10);
    const room = GAME_WIDTH - 2 * r.x - 4;
    const total = widths.reduce((a, b) => a + b, 0);
    if (total > room) return;
    // share what is left between the columns
    const extra = Math.min(40, Math.floor((room - total) / n));
    let left = r.x + 8;
    widths.forEach((cw, c) => {
      this.debugItems.slice(c * rows, (c + 1) * rows).forEach((d) => d.text.setX(left));
      left += cw + extra;
    });
    const w = left - extra - r.x + 2;
    if (w === r.w || !this.debugBg) return;
    this.debugRect = { ...r, w };
    const bg = this.panel(r.x, r.y, w, r.h);
    this.debugMenu.replace(this.debugBg, bg, true);
    this.debugBg = bg;
  }

  private toggleDebug(): void {
    this.debugMenu.setVisible(!this.debugMenu.visible);
    if (this.debugMenu.visible) this.tasksPanel.setVisible(false);
    this.refreshDebug();
  }

  override update(time: number): void {
    this.refreshHud();
    this.fishing.update(time);
    this.talk.update(time, this.game.loop.delta);
    // notices rise above the conversation box while someone is talking
    this.notice.setY(this.talk.isOpen ? -62 : 0);
    if (this.tasksDirty && this.tasksPanel.visible) this.refreshTasks();
    this.map.update();
    this.menuShade.setVisible(this.menuOpen);
    const busy =
      this.menuOpen || !!this.openPanel() || this.tasksPanel.visible || this.debugMenu.visible || this.dialog.visible || this.placeConfirm.isOpen || this.endingOverlay.isOpen || this.sleeping;
    this.card.update(busy, this.bossBar ? 34 : 4);
    this.syncTouch();
  }
}
