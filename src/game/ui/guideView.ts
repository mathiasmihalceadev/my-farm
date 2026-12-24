import type Phaser from 'phaser';
import type { Content, OnboardingDef } from '../../content';
import { I18n, LANGUAGES, type I18nKey } from '../../i18n';
import type { Simulation } from '../../sim';
import { playSfx } from '../audio';
import { textureKey } from '../assets';
import { GAME_HEIGHT, GAME_WIDTH } from '../config';
import { inside, makeTab, type Panel, type Rect, type UiKit } from './slotGrid';

const GUIDE_PAUSE = 'menu.guide';
/** The same open book as the journal: ui/book.png at twice its size, its two pages in book pixels. */
const SCALE = 2;
const BOOK = { w: 160, h: 112 };
const LEFT = { x: 13, y: 7, w: 62, h: 86 };
const RIGHT = { x: 84, y: 7, w: 62, h: 86 };
const INK = '#4b2e1a';
const TAB_H = 13;
/** Room for an icon left of an entry's words. */
const ICON_W = 20;

type Entry = OnboardingDef['guide'][number]['entries'][number];

/**
 * The Guide (H, and from the pause menu): the same open book, with a bookmark tab per topic along its top
 * (`onboarding.json` guide). A topic's entries run down the left page and on to the right, each with a small
 * picture from the game's own art (an icon, a HUD piece, a key cap) and a few words. Pauses the game while open.
 */
export class GuideView implements Panel {
  private readonly scene: Phaser.Scene;
  private container!: Phaser.GameObjects.Container;
  private page!: Phaser.GameObjects.Container;
  private origin = { x: 0, y: 0 };
  private tabs: { rect: Rect; draw: (active: boolean) => void }[] = [];
  private topic = 0;
  isOpen = false;

  constructor(
    private readonly kit: UiKit,
    private readonly sim: Simulation,
    private readonly i18n: I18n,
    private readonly content: Content,
    private readonly dev: boolean,
  ) {
    this.scene = kit.scene;
    this.build();
  }

  private get topics(): OnboardingDef['guide'] {
    return this.content.onboarding.guide;
  }

  private build(): void {
    const s = this.scene;
    const w = BOOK.w * SCALE;
    const h = BOOK.h * SCALE;
    this.origin = { x: Math.round((GAME_WIDTH - w) / 2), y: Math.round((GAME_HEIGHT - h) / 2) + 6 };
    const shade = s.add.rectangle(0, 0, GAME_WIDTH, GAME_HEIGHT, 0x10080a, 0.35).setOrigin(0);
    this.container = s.add.container(0, 0, [shade]).setDepth(95).setVisible(false);
    // bookmark tabs along the top edge of the book
    const n = this.topics.length;
    const tw = Math.floor((w - 24) / n);
    this.topics.forEach((t, i) => {
      const rect = { x: this.origin.x + 12 + i * tw, y: this.origin.y - TAB_H + 1, w: tw - 3, h: TAB_H };
      this.tabs.push({ rect, draw: makeTab(this.kit, this.container, rect, this.i18n.t(`guide.${t.id}.tab` as I18nKey)) });
      this.kit.target(`guide.${t.id}`, () => (this.isOpen ? rect : null));
    });
    const book = s.textures.exists(textureKey.ui('book'))
      ? s.add.image(this.origin.x, this.origin.y, textureKey.ui('book')).setOrigin(0).setScale(SCALE)
      : this.kit.panel(this.origin.x, this.origin.y, w, h);
    const hint = this.kit.text(this.px(RIGHT.x + RIGHT.w), this.py(BOOK.h) - 4, this.i18n.t('guide.close'), 6, '#e8d8b8').setOrigin(1, 1);
    this.page = s.add.container(0, 0);
    this.container.add([book, hint, this.page]);
  }

  private px(x: number): number {
    return this.origin.x + x * SCALE;
  }

  private py(y: number): number {
    return this.origin.y + y * SCALE;
  }

  /** The topic shown (tests); null when closed. */
  shown(): string | null {
    return this.isOpen ? (this.topics[this.topic]?.id ?? null) : null;
  }

  covers(): boolean {
    return this.isOpen;
  }

  pointerDown(x: number, y: number): void {
    const tab = this.tabs.findIndex((t) => inside(t.rect, x, y));
    if (tab >= 0) return this.show(tab);
    const book = { x: this.origin.x, y: this.origin.y - TAB_H, w: BOOK.w * SCALE, h: BOOK.h * SCALE + TAB_H };
    if (!inside(book, x, y)) this.close();
  }

  pointerMove(): void {}

  pointerUp(): void {}

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  open(): void {
    if (this.isOpen) return;
    this.isOpen = true;
    this.sim.dispatch({ type: 'pause', reason: GUIDE_PAUSE });
    this.redraw();
    this.container.setVisible(true);
    playSfx(this.scene, 'sfx_page', 0.5);
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.container.setVisible(false);
    this.sim.dispatch({ type: 'resume', reason: GUIDE_PAUSE });
    playSfx(this.scene, 'sfx_click', 0.3);
  }

  /** Another topic (a tab, or the arrow keys: `step` of -1 / 1). */
  show(index: number): void {
    const n = this.topics.length;
    const i = ((index % n) + n) % n;
    if (i === this.topic) return;
    this.topic = i;
    playSfx(this.scene, 'sfx_page', 0.5);
    this.redraw();
  }

  turn(step: number): void {
    this.show(this.topic + step);
  }

  private redraw(): void {
    this.page.removeAll(true);
    this.tabs.forEach((t, i) => t.draw(i === this.topic));
    const topic = this.topics[this.topic];
    if (!topic) return;
    const title = this.kit.text(this.px(LEFT.x + LEFT.w / 2), this.py(LEFT.y) + 4, this.i18n.t(`guide.${topic.id}.title` as I18nKey), 9, INK).setOrigin(0.5, 0);
    this.page.add(title);
    const entries = I18n.touch && topic.touchEntries ? topic.touchEntries : topic.entries.filter((e) => this.dev || !e.dev);
    // key caps share one column, as wide as the widest of the topic
    const capCol = Math.max(ICON_W, ...entries.map((e) => (e.icon && 'key' in e.icon ? this.capWidth(e.icon.key) + 4 : 0)));
    // a list of short lines (the keys) packs tighter than paragraphs
    const gap = entries.every((e) => e.icon && 'key' in e.icon) ? 4 : 6;
    const width = LEFT.w * SCALE - 6;
    const left = { x: this.px(LEFT.x) + 3, top: this.py(LEFT.y) + 22, bottom: this.py(LEFT.y + LEFT.h) - 2 };
    const right = { x: this.px(RIGHT.x) + 3, top: this.py(RIGHT.y) + 8, bottom: this.py(RIGHT.y + RIGHT.h) - 2 };
    // measured once, then shared between the pages so both are about as full (the left page as long as it fits)
    const heights = entries.map((e) => {
      const m = this.entry(e, 0, 0, width, capCol);
      m.objects.forEach((o) => o.destroy());
      return m.h;
    });
    const total = heights.reduce((a, h) => a + h + gap, 0);
    let split = entries.length;
    let used = 0;
    for (let i = 0; i < entries.length; i++) {
      const next = used + heights[i]! + gap;
      if (left.top + next - gap > left.bottom || (used > 0 && used + heights[i]! / 2 > total / 2)) {
        split = i;
        break;
      }
      used = next;
    }
    let y = left.top;
    entries.forEach((e, i) => {
      if (i === split) y = right.top;
      const page = i < split ? left : right;
      const drawn = this.entry(e, page.x, y, width, capCol);
      this.page.add(drawn.objects);
      y += drawn.h + gap;
    });
  }

  /** A key cap's words: a `guide.` key is translated; by touch, a key (T, M...) names its on-screen button. */
  private capLabel(key: string): string {
    if (key.startsWith('guide.')) return this.i18n.t(key as I18nKey);
    const touchKey = `touch.guide.cap.${key}`;
    if (I18n.touch && touchKey in LANGUAGES.ro) return this.i18n.t(touchKey as I18nKey);
    return key;
  }

  private capWidth(key: string): number {
    const label = this.capLabel(key);
    const t = this.kit.text(0, 0, label, 6, INK);
    const w = Math.max(13, Math.ceil(t.width) + 6);
    t.destroy();
    return w;
  }

  /** The HUD's own pieces, drawn small: the sun of the clock, the energy bar, the wind vane's arrow. */
  private hud(kind: 'sun' | 'energy' | 'wind', x: number, y: number): Phaser.GameObjects.Graphics {
    const g = this.scene.add.graphics();
    if (kind === 'sun') {
      g.lineStyle(1, 0xc89a3a, 1);
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        g.lineBetween(x + 8 + Math.cos(a) * 3.5, y + 7 + Math.sin(a) * 3.5, x + 8 + Math.cos(a) * 5.5, y + 7 + Math.sin(a) * 5.5);
      }
      g.fillStyle(0xe8c860, 1).fillCircle(x + 8, y + 7, 2.5);
    } else if (kind === 'energy') {
      g.fillStyle(0x4a2f1c, 1).fillRect(x + 1, y + 4, 15, 6);
      g.fillStyle(0x93a04f, 1).fillRect(x + 2, y + 5, 10, 4);
      g.fillStyle(0xb3bb6c, 1).fillRect(x + 2, y + 5, 10, 1);
    } else {
      g.lineStyle(1.5, 0x4a2f1c, 1).lineBetween(x + 2, y + 12, x + 12, y + 2);
      g.fillStyle(0x4a2f1c, 1).fillTriangle(x + 14, y + 0, x + 8, y + 2, x + 12, y + 6);
      g.fillStyle(0x93a04f, 1).fillCircle(x + 2, y + 12, 1.5);
    }
    return g;
  }

  /** One entry at (x, y): its picture in a small column and its words beside it. */
  private entry(e: Entry, x: number, y: number, width: number, capCol: number): { objects: Phaser.GameObjects.GameObject[]; h: number } {
    const objects: Phaser.GameObjects.GameObject[] = [];
    let iconW = ICON_W;
    let iconH = 0;
    const icon = e.icon;
    if (icon && 'key' in icon) {
      const label = this.capLabel(icon.key);
      const t = this.kit.text(0, 0, label, 6, INK).setOrigin(0.5);
      const cw = Math.max(13, Math.ceil(t.width) + 6);
      const g = this.scene.add.graphics();
      g.fillStyle(0x8a7a64, 1).fillRect(x, y + 1, cw, 11);
      g.fillStyle(0xe8dfc8, 1).fillRect(x + 1, y + 1, cw - 2, 9);
      t.setPosition(x + cw / 2, y + 5.5);
      objects.push(g, t);
      iconW = capCol;
      iconH = 12;
    } else if (icon && 'hud' in icon) {
      objects.push(this.hud(icon.hud, x, y));
      iconH = 14;
    } else if (icon) {
      const key = 'item' in icon ? textureKey.item(icon.item) : 'ui' in icon ? textureKey.ui(icon.ui) : textureKey.sprite(icon.sprite);
      if (this.scene.textures.exists(key)) {
        const frame = 'item' in icon ? undefined : icon.frame;
        const img = this.scene.add.image(x + 8, y + 7, key, frame);
        // fit a 16×16 box (a wide HUD piece is drawn smaller)
        const k = Math.min(1, 16 / img.width, 16 / img.height);
        img.setScale(k);
        objects.push(img);
        iconH = Math.ceil(img.height * k);
      }
    }
    const words = this.kit
      .text(x + iconW, y + 1, this.i18n.t(e.text as I18nKey), 6, INK)
      .setWordWrapWidth(width - iconW)
      .setLineSpacing(1);
    objects.push(words);
    return { objects, h: Math.max(iconH, Math.ceil(words.height)) };
  }
}
