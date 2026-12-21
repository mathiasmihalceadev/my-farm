import type Phaser from 'phaser';
import type { Content } from '../../content';
import type { I18n, I18nKey } from '../../i18n';
import type { Simulation } from '../../sim';
import { textureKey, type CharacterSheet } from '../assets';
import { firstFrameOf } from '../characters';
import { GAME_HEIGHT, GAME_WIDTH } from '../config';
import { playSfx } from '../audio';
import type { Panel, Rect, UiKit } from './slotGrid';

const BOOK_PAUSE = 'menu.book';
/** ui/book.png is drawn at twice its size; its two pages (in book pixels). */
const SCALE = 2;
const BOOK = { w: 160, h: 112 };
const LEFT = { x: 13, y: 7, w: 62, h: 86 };
const RIGHT = { x: 84, y: 7, w: 62, h: 86 };
const CELL = 26;
const INK = '#4b2e1a';
const FADED = '#8a7458';

interface Cell {
  entry: string;
  rect: Rect;
}

/**
 * The encyclopedia (B): an open book. The left page lists the categories (mushrooms, plants,
 * fish, animals) with how many were found and their reward; the right page shows the chosen
 * category's entries, the unknown ones as dark shapes. Pointing at an entry names it (fish
 * also show the biggest catch). Pauses the game while open.
 */
export class BookView implements Panel {
  private readonly scene: Phaser.Scene;
  private container!: Phaser.GameObjects.Container;
  private page!: Phaser.GameObjects.Container;
  private origin = { x: 0, y: 0 };
  private category = 0;
  private rows: Rect[] = [];
  private cells: Cell[] = [];
  private caption!: Phaser.GameObjects.Text;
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
    const title = this.kit.text(this.px(LEFT.x + LEFT.w / 2), this.py(LEFT.y) + 4, this.i18n.t('book.title'), 9, INK).setOrigin(0.5, 0);
    const hint = this.kit.text(this.px(RIGHT.x + RIGHT.w), this.py(BOOK.h) - 4, this.i18n.t('book.hint'), 6, '#e8d8b8').setOrigin(1, 1);
    this.page = s.add.container(0, 0);
    this.caption = this.kit.text(this.px(RIGHT.x + RIGHT.w / 2), this.py(RIGHT.y + RIGHT.h) - 14, '', 7, INK).setOrigin(0.5, 0);
    this.container = s.add.container(0, 0, [shade, book, title, hint, this.page, this.caption]).setDepth(95).setVisible(false);
    // rows share the page below the title: 36 px each while they fit, closer together when there are more
    const step = Math.min(36, Math.floor((LEFT.h * SCALE - 30) / Math.max(1, this.content.encyclopedia.length)));
    this.content.encyclopedia.forEach((c, i) => {
      const r = { x: this.px(LEFT.x) + 2, y: this.py(LEFT.y) + 26 + i * step, w: LEFT.w * SCALE - 4, h: step - 4 };
      this.rows.push(r);
      this.kit.target(`book.${c.id}`, () => (this.isOpen ? r : null));
    });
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
    const row = this.rows.findIndex((r) => inside(r, x, y));
    if (row >= 0) {
      if (row !== this.category) playSfx(this.scene, 'sfx_click', 0.3);
      this.category = row;
      this.redraw();
      return;
    }
    // a click off the book closes it
    if (!inside({ x: this.origin.x, y: this.origin.y, w: BOOK.w * SCALE, h: BOOK.h * SCALE }, x, y)) this.close();
  }

  pointerMove(x: number, y: number): void {
    const cell = this.cells.find((c) => inside(c.rect, x, y));
    this.caption.setText(cell ? this.describe(cell.entry) : '');
  }

  pointerUp(): void {}

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  open(): void {
    if (this.isOpen) return;
    this.isOpen = true;
    this.sim.dispatch({ type: 'pause', reason: BOOK_PAUSE });
    this.redraw();
    this.container.setVisible(true);
    playSfx(this.scene, 'sfx_click', 0.3);
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.container.setVisible(false);
    this.sim.dispatch({ type: 'resume', reason: BOOK_PAUSE });
    playSfx(this.scene, 'sfx_click', 0.3);
  }

  private found(entry: string): boolean {
    return this.sim.state.encyclopedia.found.includes(entry);
  }

  private nameOf(entry: string): string {
    return this.i18n.t((entry.startsWith('wild.') ? `wild.${entry}` : `items.${entry}`) as I18nKey);
  }

  private describe(entry: string): string {
    if (!this.found(entry)) return this.i18n.t('book.unknown');
    const record = this.sim.state.fishing.records[entry];
    return record ? `${this.nameOf(entry)} · ${this.i18n.t('book.biggest', { size: record.biggest })}` : this.nameOf(entry);
  }

  private rewardText(c: Content['encyclopedia'][number]): string {
    const parts: string[] = [];
    if (c.reward.money > 0) parts.push(`${c.reward.money}`);
    for (const i of c.reward.items) parts.push(`${i.count}× ${this.i18n.t(`items.${i.item}` as I18nKey)}`);
    return parts.join(', ');
  }

  private redraw(): void {
    const s = this.scene;
    this.page.removeAll(true);
    this.cells = [];
    this.caption.setText('');
    const st = this.sim.state.encyclopedia;
    // left page: the categories
    this.content.encyclopedia.forEach((c, i) => {
      const r = this.rows[i]!;
      const n = c.entries.filter((e) => this.found(e)).length;
      if (i === this.category) this.page.add(s.add.rectangle(r.x, r.y, r.w, r.h, 0xb89a6a, 0.3).setOrigin(0));
      this.page.add(this.kit.text(r.x + 4, r.y + 3, this.i18n.t(`book.${c.id}` as I18nKey), 8, INK));
      this.page.add(this.kit.text(r.x + r.w - 4, r.y + 4, this.i18n.t('book.progress', { found: n, total: c.entries.length }), 6, FADED).setOrigin(1, 0));
      const done = st.done.includes(c.id);
      const reward = this.kit.text(r.x + 4, r.y + 17, done ? this.i18n.t('book.rewarded') : this.i18n.t('book.reward', { reward: this.rewardText(c) }), 6, done ? '#5c6e2c' : '#8a6a20');
      reward.setWordWrapWidth(r.w - 8);
      this.page.add(reward);
    });
    // right page: the entries of the chosen category
    const cat = this.content.encyclopedia[this.category];
    if (!cat) return;
    this.page.add(this.kit.text(this.px(RIGHT.x + RIGHT.w / 2), this.py(RIGHT.y) + 4, this.i18n.t(`book.${cat.id}` as I18nKey), 9, INK).setOrigin(0.5, 0));
    const cols = Math.floor((RIGHT.w * SCALE - 8) / CELL);
    const left = this.px(RIGHT.x) + Math.round((RIGHT.w * SCALE - cols * CELL) / 2);
    cat.entries.forEach((entry, i) => {
      const rect = { x: left + (i % cols) * CELL, y: this.py(RIGHT.y) + 24 + Math.floor(i / cols) * CELL, w: CELL - 2, h: CELL - 2 };
      this.cells.push({ entry, rect });
      this.page.add(s.add.rectangle(rect.x, rect.y, rect.w, rect.h, 0xd8c098, 0.55).setOrigin(0).setStrokeStyle(1, 0xa88a5a, 0.6));
      const icon = this.iconOf(entry, rect.x + rect.w / 2, rect.y + rect.h / 2);
      if (!icon) return;
      if (!this.found(entry)) icon.setTint(0x000000).setAlpha(0.3);
      this.page.add(icon);
    });
  }

  /** An item's icon, or a wild animal's first frame scaled into the cell. */
  private iconOf(entry: string, x: number, y: number): Phaser.GameObjects.Image | null {
    const s = this.scene;
    if (!entry.startsWith('wild.')) return s.textures.exists(textureKey.item(entry)) ? s.add.image(x, y, textureKey.item(entry)) : null;
    const def = this.content.wildlife.species.get(entry);
    const sheet = def && (s.registry.get(`sheet:${def.sprite}`) as CharacterSheet | undefined);
    if (!def || !sheet || !s.textures.exists(textureKey.character(def.sprite))) return null;
    const row = sheet.rows.find((r) => r.endsWith('-right')) ?? def.rows.idle;
    const img = s.add.image(x, y, textureKey.character(def.sprite), firstFrameOf(s, def.sprite, sheet, row));
    const k = Math.min(1, 22 / Math.max(sheet.frame[0], sheet.frame[1]));
    return img.setScale(k);
  }
}

function inside(r: Rect, x: number, y: number): boolean {
  return x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
}
