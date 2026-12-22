import type Phaser from 'phaser';
import type { Content } from '../../content';
import type { I18n, I18nKey } from '../../i18n';
import type { Simulation } from '../../sim';
import { textureKey } from '../assets';
import { GAME_HEIGHT, GAME_WIDTH } from '../config';
import { playSfx } from '../audio';
import type { Panel, Rect, UiKit } from './slotGrid';

const JOURNAL_PAUSE = 'menu.journal';
/** The same open book as the encyclopedia: ui/book.png at twice its size, its two pages in book pixels. */
const SCALE = 2;
const BOOK = { w: 160, h: 112 };
const LEFT = { x: 13, y: 7, w: 62, h: 86 };
const RIGHT = { x: 84, y: 7, w: 62, h: 86 };
const INK = '#4b2e1a';
const FADED = '#8a7458';
const NEW = '#9a3a20';

/**
 * Grandfather's journal (J): an open book. The left page lists the chapters and their pages (the
 * ones not found yet as a faded line, the unread ones marked new); the right page shows the chosen
 * page: its ink sketch and its words. Opening a page marks it read. Pauses the game while open.
 */
export class JournalView implements Panel {
  private readonly scene: Phaser.Scene;
  private container!: Phaser.GameObjects.Container;
  private page!: Phaser.GameObjects.Container;
  private origin = { x: 0, y: 0 };
  private rows: { page: string; rect: Rect }[] = [];
  private chosen = '';
  isOpen = false;

  constructor(
    private readonly kit: UiKit,
    private readonly sim: Simulation,
    private readonly i18n: I18n,
    private readonly content: Content,
  ) {
    this.scene = kit.scene;
    this.build();
  }

  private build(): void {
    const s = this.scene;
    const w = BOOK.w * SCALE;
    const h = BOOK.h * SCALE;
    this.origin = { x: Math.round((GAME_WIDTH - w) / 2), y: Math.round((GAME_HEIGHT - h) / 2) };
    const shade = s.add.rectangle(0, 0, GAME_WIDTH, GAME_HEIGHT, 0x10080a, 0.35).setOrigin(0);
    const book = s.textures.exists(textureKey.ui('book'))
      ? s.add.image(this.origin.x, this.origin.y, textureKey.ui('book')).setOrigin(0).setScale(SCALE)
      : this.kit.panel(this.origin.x, this.origin.y, w, h);
    const title = this.kit.text(this.px(LEFT.x + LEFT.w / 2), this.py(LEFT.y) + 4, this.i18n.t('journal.title'), 9, INK).setOrigin(0.5, 0);
    const hint = this.kit.text(this.px(RIGHT.x + RIGHT.w), this.py(BOOK.h) - 4, this.i18n.t('journal.close'), 6, '#e8d8b8').setOrigin(1, 1);
    this.page = s.add.container(0, 0);
    this.container = s.add.container(0, 0, [shade, book, title, hint, this.page]).setDepth(95).setVisible(false);
    // every page has a line on the left page, under its chapter
    let y = this.py(LEFT.y) + 22;
    for (const c of this.content.story.chapters) {
      y += 13;
      for (const p of c.pages) {
        const rect = { x: this.px(LEFT.x) + 2, y, w: LEFT.w * SCALE - 4, h: 13 };
        this.rows.push({ page: p, rect });
        this.kit.target(`journal.${p}`, () => (this.isOpen ? rect : null));
        y += 13;
      }
      y += 3;
    }
  }

  private px(x: number): number {
    return this.origin.x + x * SCALE;
  }

  private py(y: number): number {
    return this.origin.y + y * SCALE;
  }

  covers(): boolean {
    return this.isOpen;
  }

  pointerDown(x: number, y: number): void {
    const row = this.rows.find((r) => inside(r.rect, x, y));
    if (row) {
      if (this.has(row.page) && row.page !== this.chosen) {
        playSfx(this.scene, 'sfx_page', 0.5);
        this.choose(row.page);
      }
      return;
    }
    if (!inside({ x: this.origin.x, y: this.origin.y, w: BOOK.w * SCALE, h: BOOK.h * SCALE }, x, y)) this.close();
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
    this.sim.dispatch({ type: 'pause', reason: JOURNAL_PAUSE });
    // the first unread page, else the last one found
    const st = this.sim.state.story;
    const first = this.rows.find((r) => st.unread.includes(r.page))?.page ?? st.pages[st.pages.length - 1] ?? '';
    this.choose(first);
    this.container.setVisible(true);
    playSfx(this.scene, 'sfx_page', 0.5);
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.container.setVisible(false);
    this.sim.dispatch({ type: 'resume', reason: JOURNAL_PAUSE });
    playSfx(this.scene, 'sfx_click', 0.3);
  }

  /** The page shown right now (tests). */
  shown(): string {
    return this.isOpen ? this.chosen : '';
  }

  private has(page: string): boolean {
    return this.sim.state.story.pages.includes(page);
  }

  private choose(page: string): void {
    this.chosen = page;
    if (page && this.sim.state.story.unread.includes(page)) this.sim.dispatch({ type: 'readPage', page });
    this.redraw();
  }

  private short(page: string): string {
    return page.replace(/^page\./, '');
  }

  private redraw(): void {
    const s = this.scene;
    this.page.removeAll(true);
    const st = this.sim.state.story;
    // left page: chapters and their pages
    let y = this.py(LEFT.y) + 22;
    for (const c of this.content.story.chapters) {
      this.page.add(this.kit.text(this.px(LEFT.x) + 4, y, this.i18n.t(`journal.chapter.${c.id}` as I18nKey), 7, FADED));
      y += 13;
      for (const p of c.pages) {
        const row = this.rows.find((r) => r.page === p)!;
        if (p === this.chosen) this.page.add(s.add.rectangle(row.rect.x, row.rect.y - 1, row.rect.w, row.rect.h, 0xb89a6a, 0.3).setOrigin(0));
        const have = this.has(p);
        const label = have ? this.i18n.t(`journal.page.${this.short(p)}.title` as I18nKey) : this.i18n.t('journal.missing');
        this.page.add(this.kit.text(row.rect.x + 8, row.rect.y, label, 8, have ? INK : FADED));
        if (st.unread.includes(p)) this.page.add(this.kit.text(row.rect.x + row.rect.w - 4, row.rect.y + 1, this.i18n.t('journal.new'), 6, NEW).setOrigin(1, 0));
        y += 13;
      }
      y += 3;
    }
    // right page: the chosen page's sketch and words
    if (!this.chosen) return;
    const def = this.content.story.pages.find((p) => p.id === this.chosen);
    const cx = this.px(RIGHT.x + RIGHT.w / 2);
    let top = this.py(RIGHT.y) + 4;
    this.page.add(this.kit.text(cx, top, this.i18n.t(`journal.page.${this.short(this.chosen)}.title` as I18nKey), 9, INK).setOrigin(0.5, 0));
    top += 16;
    const key = def && textureKey.sprite(`journal/${def.sketch}`);
    if (key && s.textures.exists(key)) {
      // drawn at the screen's own pixels: fine ink lines, and room for the words below
      const img = s.add.image(cx, top, key).setOrigin(0.5, 0);
      this.page.add(img);
      top += img.height + 2;
    }
    const words = this.kit.text(this.px(RIGHT.x) + 4, top, this.i18n.t(`journal.page.${this.short(this.chosen)}.text` as I18nKey), 6, INK);
    words.setWordWrapWidth(RIGHT.w * SCALE - 8).setLineSpacing(1);
    this.page.add(words);
  }
}

function inside(r: Rect, x: number, y: number): boolean {
  return x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
}
