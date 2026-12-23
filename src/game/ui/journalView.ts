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
 * A line at the foot of the left page turns it to the letters of the vanished people (v0.4 stage 4)
 * and back; a letter shows its words on the right page like a page.
 */
export class JournalView implements Panel {
  private readonly scene: Phaser.Scene;
  private container!: Phaser.GameObjects.Container;
  private page!: Phaser.GameObjects.Container;
  private origin = { x: 0, y: 0 };
  private rows: { page: string; rect: Rect }[] = [];
  private chosen = '';
  /** What the left page lists: the chapters' pages or the letters. */
  private mode: 'pages' | 'letters' = 'pages';
  /** The line at the foot of the left page that turns to the other list. */
  private footer: Rect | null = null;
  /**
   * The chapter whose pages are listed; the others show as one line each (their header and how many pages
   * were found), so five chapters fit the page. Clicking a chapter's line opens it.
   */
  private expanded = '';
  private heads: { chapter: string; rect: Rect }[] = [];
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
    // every page and letter has a line on the left page while its list is shown
    for (const id of [...this.content.story.chapters.flatMap((c) => c.pages), ...this.content.story.letters.map((l) => l.id)])
      this.kit.target(`journal.${id}`, () => (this.isOpen ? (this.rows.find((r) => r.page === id)?.rect ?? null) : null));
    this.kit.target('journal.turn', () => (this.isOpen ? this.footer : null));
    this.layout();
  }

  /** Line height on the left page: 13 px, less when the chapters would not fit above the footer. */
  private rowHeight(): number {
    const chapters = this.content.story.chapters;
    const lines = chapters.reduce((n, c) => n + 1 + (c.id === this.expanded ? c.pages.length : 0), 0);
    const room = LEFT.h * SCALE - 22 - (this.content.story.letters.length ? 14 : 0) - 3 * chapters.length;
    return Math.max(9, Math.min(13, Math.floor(room / lines)));
  }

  /** Where the lines of the shown list are. */
  private layout(): void {
    this.rows = [];
    this.heads = [];
    const lh = this.rowHeight();
    let y = this.py(LEFT.y) + 22;
    const line = (page: string) => {
      this.rows.push({ page, rect: { x: this.px(LEFT.x) + 2, y, w: LEFT.w * SCALE - 4, h: lh } });
      y += lh;
    };
    if (this.mode === 'pages')
      for (const c of this.content.story.chapters) {
        this.heads.push({ chapter: c.id, rect: { x: this.px(LEFT.x) + 2, y, w: LEFT.w * SCALE - 4, h: lh } });
        y += lh;
        if (c.id === this.expanded) c.pages.forEach(line);
        y += 3;
      }
    else {
      y += 13;
      for (const l of this.content.story.letters) {
        this.rows.push({ page: l.id, rect: { x: this.px(LEFT.x) + 2, y, w: LEFT.w * SCALE - 4, h: 13 } });
        y += 13;
      }
    }
    this.footer = this.content.story.letters.length ? { x: this.px(LEFT.x) + 2, y: this.py(LEFT.y + LEFT.h) - 13, w: LEFT.w * SCALE - 4, h: 13 } : null;
  }

  /** Lists a chapter's pages and shows its first unread page, else its last one found. */
  private openChapter(chapter: string): void {
    const st = this.sim.state.story;
    const pages = this.content.story.chapters.find((c) => c.id === chapter)?.pages ?? [];
    playSfx(this.scene, 'sfx_page', 0.5);
    this.expanded = chapter;
    this.layout();
    const first = pages.find((p) => st.unread.includes(p)) ?? [...pages].reverse().find((p) => st.pages.includes(p));
    if (first) this.choose(first);
    else this.redraw();
  }

  /** The chapter a page belongs to (the chapter to list when it is shown). */
  private chapterOf(page: string): string | undefined {
    return this.content.story.chapters.find((c) => c.pages.includes(page))?.id;
  }

  private turn(): void {
    this.mode = this.mode === 'pages' ? 'letters' : 'pages';
    this.layout();
    playSfx(this.scene, 'sfx_page', 0.5);
    const st = this.sim.state.story;
    const ids = this.rows.map((r) => r.page);
    const first = ids.find((id) => st.unread.includes(id)) ?? [...(this.mode === 'pages' ? st.pages : st.letters)].reverse().find((id) => ids.includes(id)) ?? '';
    this.choose(first);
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
    if (this.footer && inside(this.footer, x, y)) return this.turn();
    const head = this.mode === 'pages' ? this.heads.find((h) => inside(h.rect, x, y)) : undefined;
    if (head) {
      if (head.chapter !== this.expanded) this.openChapter(head.chapter);
      return;
    }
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
    // the first unread page, else the first unread letter, else the last page found
    const st = this.sim.state.story;
    this.mode = 'pages';
    // the chapter of the first unread page, else of the last page found
    const unreadPage = this.content.story.chapters.flatMap((c) => c.pages).find((p) => st.unread.includes(p));
    this.expanded = this.chapterOf(unreadPage ?? st.pages[st.pages.length - 1] ?? '') ?? this.content.story.chapters[0]?.id ?? '';
    this.layout();
    let first = this.rows.find((r) => st.unread.includes(r.page))?.page;
    if (!first && st.letters.some((l) => st.unread.includes(l))) {
      this.mode = 'letters';
      this.layout();
      first = this.rows.find((r) => st.unread.includes(r.page))?.page;
    }
    this.choose(first ?? st.pages[st.pages.length - 1] ?? '');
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
    const st = this.sim.state.story;
    return st.pages.includes(page) || st.letters.includes(page);
  }

  private choose(page: string): void {
    this.chosen = page;
    const chapter = this.chapterOf(page);
    if (this.mode === 'pages' && chapter && chapter !== this.expanded) {
      this.expanded = chapter;
      this.layout();
    }
    if (page && this.sim.state.story.unread.includes(page)) this.sim.dispatch({ type: 'readPage', page });
    this.redraw();
  }

  private short(page: string): string {
    return page.replace(/^page\./, '');
  }

  /** The i18n key of a page's or letter's title or words. */
  private words(id: string, part: 'title' | 'text'): I18nKey {
    return (id.startsWith('letter.') ? `journal.letter.${id.slice(7)}.${part}` : `journal.page.${this.short(id)}.${part}`) as I18nKey;
  }

  private redraw(): void {
    const s = this.scene;
    this.page.removeAll(true);
    const st = this.sim.state.story;
    // left page: chapters and their pages, or the letters
    const header = (text: string, y: number, color = FADED) => this.page.add(this.kit.text(this.px(LEFT.x) + 4, y, text, 7, color));
    const line = (p: string) => {
      const row = this.rows.find((r) => r.page === p)!;
      if (p === this.chosen) this.page.add(s.add.rectangle(row.rect.x, row.rect.y - 1, row.rect.w, row.rect.h, 0xb89a6a, 0.3).setOrigin(0));
      const have = this.has(p);
      const label = have ? this.i18n.t(this.words(p, 'title')) : this.i18n.t(p.startsWith('letter.') ? 'journal.letterMissing' : 'journal.missing');
      this.page.add(this.kit.text(row.rect.x + 8, row.rect.y, label, 8, have ? INK : FADED));
      if (st.unread.includes(p)) this.page.add(this.kit.text(row.rect.x + row.rect.w - 4, row.rect.y + 1, this.i18n.t('journal.new'), 6, NEW).setOrigin(1, 0));
    };
    if (this.mode === 'pages')
      for (const c of this.content.story.chapters) {
        const head = this.heads.find((h) => h.chapter === c.id)!.rect;
        const opened = c.id === this.expanded || !c.pages.some((p) => st.pages.includes(p));
        header(this.i18n.t(`journal.chapter.${c.id}` as I18nKey), head.y, opened ? FADED : INK);
        if (c.id === this.expanded) c.pages.forEach(line);
        else {
          // a closed chapter: how many of its pages were found, and whether one is new
          const found = c.pages.filter((p) => st.pages.includes(p)).length;
          const unread = c.pages.some((p) => st.unread.includes(p));
          const right = head.x + head.w - 4;
          this.page.add(this.kit.text(right, head.y + 1, unread ? this.i18n.t('journal.new') : `${found}/${c.pages.length}`, 6, unread ? NEW : FADED).setOrigin(1, 0));
        }
      }
    else {
      header(this.i18n.t('journal.letters.title'), this.py(LEFT.y) + 22);
      this.content.story.letters.forEach((l) => line(l.id));
    }
    if (this.footer) {
      const unreadLetters = this.mode === 'pages' && st.letters.some((l) => st.unread.includes(l));
      const label =
        this.mode === 'pages' ? this.i18n.t('journal.letters', { found: st.letters.length, total: this.content.story.letters.length }) : this.i18n.t('journal.back');
      this.page.add(this.kit.text(this.footer.x + 4, this.footer.y, label, 7, INK));
      if (unreadLetters) this.page.add(this.kit.text(this.footer.x + this.footer.w - 4, this.footer.y + 1, this.i18n.t('journal.new'), 6, NEW).setOrigin(1, 0));
    }
    // right page: the chosen page's sketch and words
    if (!this.chosen) return;
    const def = this.content.story.pages.find((p) => p.id === this.chosen);
    const cx = this.px(RIGHT.x + RIGHT.w / 2);
    let top = this.py(RIGHT.y) + 4;
    this.page.add(this.kit.text(cx, top, this.i18n.t(this.words(this.chosen, 'title')), 9, INK).setOrigin(0.5, 0));
    top += 16;
    const key = def && textureKey.sprite(`journal/${def.sketch}`);
    if (key && s.textures.exists(key)) {
      // drawn at the screen's own pixels: fine ink lines, and room for the words below
      const img = s.add.image(cx, top, key).setOrigin(0.5, 0);
      this.page.add(img);
      top += img.height + 2;
    }
    const words = this.kit.text(this.px(RIGHT.x) + 4, top, this.i18n.t(this.words(this.chosen, 'text')), 6, INK);
    words.setWordWrapWidth(RIGHT.w * SCALE - 8).setLineSpacing(1);
    this.page.add(words);
  }
}

function inside(r: Rect, x: number, y: number): boolean {
  return x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
}
