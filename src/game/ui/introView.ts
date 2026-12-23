import Phaser from 'phaser';
import type { Content } from '../../content';
import type { I18n, I18nKey } from '../../i18n';
import { playSfx } from '../audio';
import { textureKey } from '../assets';
import { GAME_HEIGHT, GAME_WIDTH } from '../config';
import type { Rect, UiKit } from './slotGrid';

/** The same open book as the journal: ui/book.png at twice its size, its two pages in book pixels. */
const SCALE = 2;
const BOOK = { w: 160, h: 112 };
const LEFT = { x: 13, y: 7, w: 62, h: 86 };
const RIGHT = { x: 84, y: 7, w: 62, h: 86 };
const INK = '#4b2e1a';
const FADED = '#8a7458';
/** The ink sketches drawn a little larger than in the journal: the left page is theirs alone. */
const SKETCH_SCALE = 1.4;

/**
 * The opening story of a new game (v0.4 onboarding): a few panels in grandfather's book, each an ink sketch
 * and a few lines, or a full-screen illustration with the lines on a band when its picture exists
 * (`onboarding.json` intro panels). Click, Space or Enter turns the page; Esc skips it all. `done` runs
 * once, after the last panel or the skip.
 */
export class IntroView {
  private root: Phaser.GameObjects.Container | null = null;
  private page: Phaser.GameObjects.Container | null = null;
  private at = -1;
  private done: ((skipped: boolean) => void) | null = null;
  private off: (() => void) | null = null;
  private skipRect: Rect | null = null;
  private hint: Phaser.GameObjects.Text | null = null;

  constructor(
    private readonly kit: UiKit,
    private readonly i18n: I18n,
    private readonly content: Content,
  ) {
    kit.target('intro.next', () => (this.root ? { x: 0, y: 0, w: GAME_WIDTH, h: GAME_HEIGHT - 20 } : null));
    kit.target('intro.skip', () => (this.root ? this.skipRect : null));
  }

  get isOpen(): boolean {
    return !!this.root;
  }

  /** The id of the panel shown (tests). */
  panel(): string | null {
    return this.root ? (this.content.onboarding.intro.panels[this.at]?.id ?? null) : null;
  }

  play(done: (skipped: boolean) => void): void {
    this.close();
    const s = this.kit.scene;
    const back = s.add.rectangle(0, 0, GAME_WIDTH, GAME_HEIGHT, 0x1a110b, 1).setOrigin(0);
    this.page = s.add.container(0, 0);
    const skip = this.kit.text(GAME_WIDTH - 8, GAME_HEIGHT - 6, this.i18n.t('intro.skip'), 7, '#c8b48c').setOrigin(1, 1);
    this.skipRect = { x: skip.x - skip.width - 4, y: skip.y - skip.height - 3, w: skip.width + 8, h: skip.height + 6 };
    this.hint = this.kit.text(GAME_WIDTH / 2, GAME_HEIGHT - 6, '', 7, '#e8d8b8').setOrigin(0.5, 1);
    this.root = s.add.container(0, 0, [back, this.page, this.hint, skip]).setDepth(300);
    this.done = done;
    const onPointer = (p: Phaser.Input.Pointer) => {
      const pt = s.cameras.main.getWorldPoint(p.x, p.y);
      const r = this.skipRect;
      if (r && pt.x >= r.x && pt.y >= r.y && pt.x < r.x + r.w && pt.y < r.y + r.h) this.finish(true);
      else this.next();
    };
    const kb = s.input.keyboard;
    const K = Phaser.Input.Keyboard.KeyCodes;
    const keys = [kb?.addKey(K.SPACE), kb?.addKey(K.ENTER)];
    const onKey = () => this.next();
    s.input.on('pointerdown', onPointer);
    keys.forEach((k) => k?.on('down', onKey));
    this.off = () => {
      s.input.off('pointerdown', onPointer);
      keys.forEach((k) => k?.off('down', onKey));
    };
    this.at = -1;
    this.next();
  }

  /** Esc: the whole story skipped. */
  skip(): void {
    if (this.root) this.finish(true);
  }

  /** The next panel; after the last, the end. */
  next(): void {
    if (!this.root || !this.page) return;
    const panels = this.content.onboarding.intro.panels;
    this.at++;
    if (this.at >= panels.length) return this.finish(false);
    if (this.at > 0) playSfx(this.kit.scene, 'sfx_page', 0.5);
    this.page.removeAll(true);
    const p = panels[this.at]!;
    const words = this.i18n.t(`intro.${p.id}` as I18nKey);
    const s = this.kit.scene;
    const picture = p.pictures.map((name) => textureKey.ui(name)).find((key) => s.textures.exists(key));
    if (picture) this.drawPicture(picture, words, p.band);
    else this.drawBook(textureKey.sprite(`journal/${p.sketch}`), words);
    this.hint?.setText(this.i18n.t(this.at === panels.length - 1 ? 'intro.begin' : 'intro.hint'));
    this.page.setAlpha(0);
    s.tweens.add({ targets: this.page, alpha: 1, duration: 450 });
  }

  /**
   * A full-screen illustration, slowly drawing closer, with the words on a paper band near the foot (over the
   * ground, below the subject) and a dark strip under it for the hints.
   */
  private drawPicture(key: string, words: string, place: 'top' | 'bottom'): void {
    const s = this.kit.scene;
    const img = s.add.image(GAME_WIDTH / 2, GAME_HEIGHT / 2, key);
    const fit = Math.max(GAME_WIDTH / img.width, GAME_HEIGHT / img.height);
    img.setScale(fit);
    s.tweens.add({ targets: img, scale: fit * 1.035, duration: 9000, ease: 'Sine.easeInOut' });
    const strip = s.add.rectangle(0, GAME_HEIGHT - 17, GAME_WIDTH, 17, 0x1a110b, 0.88).setOrigin(0);
    const bw = GAME_WIDTH - 56;
    const by = place === 'top' ? 12 : GAME_HEIGHT - 60;
    const band = this.kit.panel((GAME_WIDTH - bw) / 2, by, bw, 38);
    const text = this.kit
      .text(GAME_WIDTH / 2, by + 19, words, 8, INK)
      .setOrigin(0.5)
      .setAlign('center')
      .setWordWrapWidth(bw - 20)
      .setLineSpacing(1);
    this.page!.add([img, strip, band, text, this.dots(GAME_HEIGHT - 13, '#c8b48c', 22)]);
  }

  /** The open book: the sketch on the left page, the words on the right. */
  private drawBook(sketch: string, words: string): void {
    const s = this.kit.scene;
    const ox = Math.round((GAME_WIDTH - BOOK.w * SCALE) / 2);
    const oy = Math.round((GAME_HEIGHT - BOOK.h * SCALE) / 2) - 6;
    const px = (x: number) => ox + x * SCALE;
    const py = (y: number) => oy + y * SCALE;
    const book = s.textures.exists(textureKey.ui('book'))
      ? s.add.image(ox, oy, textureKey.ui('book')).setOrigin(0).setScale(SCALE)
      : this.kit.panel(ox, oy, BOOK.w * SCALE, BOOK.h * SCALE);
    this.page!.add(book);
    if (s.textures.exists(sketch)) {
      const img = s.add.image(px(LEFT.x + LEFT.w / 2), py(LEFT.y + LEFT.h / 2), sketch);
      img.setScale(Math.min(SKETCH_SCALE, (LEFT.w * SCALE - 6) / img.width));
      this.page!.add(img);
    }
    const text = this.kit
      .text(px(RIGHT.x + RIGHT.w / 2), py(RIGHT.y + RIGHT.h / 2) - 4, words, 8, INK)
      .setOrigin(0.5)
      .setAlign('center')
      .setWordWrapWidth(RIGHT.w * SCALE - 14)
      .setLineSpacing(3);
    this.page!.add([text, this.dots(py(RIGHT.y + RIGHT.h) - 10, FADED, px(RIGHT.x + RIGHT.w / 2))]);
  }

  /** "2 / 5" under the words. */
  private dots(y: number, color: string, x = GAME_WIDTH / 2): Phaser.GameObjects.Text {
    const n = this.content.onboarding.intro.panels.length;
    return this.kit.text(x, y, `${this.at + 1} / ${n}`, 6, color).setOrigin(0.5, 0);
  }

  private finish(skipped: boolean): void {
    const done = this.done;
    this.close();
    done?.(skipped);
  }

  close(): void {
    this.off?.();
    this.off = null;
    this.root?.destroy(true);
    this.root = null;
    this.page = null;
    this.hint = null;
    this.done = null;
    this.skipRect = null;
  }
}
