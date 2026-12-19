import type Phaser from 'phaser';
import type { Content } from '../../content';
import type { I18n, I18nKey } from '../../i18n';
import { heartsOf, type Dialogue, type Line, type Simulation } from '../../sim';
import { playSfx } from '../audio';
import { hasAsset, textureKey, assetPath } from '../assets';
import { GAME_HEIGHT, GAME_WIDTH } from '../config';
import { FONT_INK, inside, type Panel, type Rect, type UiKit } from './slotGrid';

const MOODS = { neutral: 0, happy: 1, worried: 2 } as const;
/** Letters shown per second while a line is typed out. */
const TYPE_SPEED = 55;
const BOX = { w: 440, h: 86 };
const OPTION = { w: 104, h: 15, gap: 3 };

interface OptionView {
  rect: Rect;
  g: Phaser.GameObjects.Graphics;
  text: Phaser.GameObjects.Text;
}

/**
 * A conversation with someone in the world: their portrait (it changes with their mood), name and
 * friendship hearts, the line typed out, and the answers to pick. Opened and closed by the simulation.
 */
export class DialogView implements Panel {
  private readonly scene: Phaser.Scene;
  private container!: Phaser.GameObjects.Container;
  private rect!: Rect;
  private portrait!: Phaser.GameObjects.Image;
  private portraitFrame!: Phaser.GameObjects.Graphics;
  private plate!: Phaser.GameObjects.NineSlice;
  private name!: Phaser.GameObjects.Text;
  private hearts: Phaser.GameObjects.Image[] = [];
  private body!: Phaser.GameObjects.Text;
  private arrow!: Phaser.GameObjects.Image;
  private options: OptionView[] = [];
  private hover = -1;
  /** The conversation shown, the line in it and how much of it is typed. */
  private shown: Dialogue | null = null;
  private lineIndex = 0;
  private typed = 0;
  private full = '';

  constructor(
    private readonly kit: UiKit,
    private readonly sim: Simulation,
    private readonly i18n: I18n,
    private readonly content: Content,
    private readonly onVisible: (open: boolean) => void,
  ) {
    this.scene = kit.scene;
    this.build();
    const offs = [
      this.sim.events.on('talkStarted', () => this.show()),
      this.sim.events.on('dialogueChanged', () => this.show()),
      this.sim.events.on('talkEnded', () => this.hide()),
    ];
    this.scene.events.once('shutdown', () => offs.forEach((off) => off()));
  }

  get isOpen(): boolean {
    return this.container.visible;
  }

  private build(): void {
    const s = this.scene;
    const x = Math.floor((GAME_WIDTH - BOX.w) / 2);
    const y = GAME_HEIGHT - BOX.h - 6;
    this.rect = { x, y, w: BOX.w, h: BOX.h };
    const box = hasAsset(assetPath.ui('dialog'))
      ? s.add.nineslice(x, y, textureKey.ui('dialog'), undefined, BOX.w, BOX.h, 16, 16, 16, 16).setOrigin(0, 0)
      : this.kit.panel(x, y, BOX.w, BOX.h);
    this.portraitFrame = s.add.graphics();
    this.portrait = s.add.image(x + 12, y + 14, '__DEFAULT').setOrigin(0, 0);
    this.plate = s.add.nineslice(x + 10, y - 12, textureKey.ui('nameplate'), undefined, 80, 16, 6, 6, 4, 4).setOrigin(0, 0);
    this.name = this.kit.text(x + 16, y - 9, '', 8, FONT_INK);
    for (let i = 0; i < 5; i++) this.hearts.push(s.add.image(0, y - 4, textureKey.ui('heart'), 1).setScale(0.5));
    this.body = this.kit.text(x + 70, y + 12, '', 8, FONT_INK).setWordWrapWidth(BOX.w - 70 - OPTION.w - 22);
    this.arrow = s.add.image(x + BOX.w - OPTION.w - 22, y + BOX.h - 12, textureKey.ui('next-arrow'));
    this.container = s.add
      .container(0, 0, [box, this.portraitFrame, this.portrait, this.plate, this.name, ...this.hearts, this.body, this.arrow])
      .setDepth(65)
      .setVisible(false);
    for (let i = 0; i < 4; i++) {
      const rect = { x: x + BOX.w - OPTION.w - 12, y: y + 12 + i * (OPTION.h + OPTION.gap), w: OPTION.w, h: OPTION.h };
      const g = s.add.graphics();
      const text = this.kit.text(rect.x + rect.w / 2, rect.y + rect.h / 2 - 1, '', 7, '#faf8f0').setOrigin(0.5);
      this.container.add([g, text]);
      this.options.push({ rect, g, text });
      this.kit.target(`dialog.option.${i}`, () => (this.isOpen && this.optionsShown() > i ? rect : null));
    }
    this.kit.target('dialog.text', () => (this.isOpen ? { x: x + 70, y: y + 10, w: 200, h: 50 } : null));
  }

  private say(line: Line): string {
    return this.i18n.t(line.key as I18nKey, line.params ?? {});
  }

  /** Answers show once the last line is typed out. */
  private optionsShown(): number {
    const d = this.shown;
    if (!d || this.lineIndex < d.lines.length - 1 || this.typed < this.full.length) return 0;
    return Math.min(this.options.length, d.options.length);
  }

  private show(): void {
    const d = this.sim.state.npcs.talking;
    if (!d) return;
    this.shown = d;
    this.lineIndex = 0;
    this.startLine();
    const def = this.content.npcs.get(d.npc);
    const name = this.i18n.t(`npc.${d.npc}.name` as I18nKey);
    this.name.setText(name);
    this.plate.setSize(Math.max(48, Math.ceil(this.name.width) + 14), 16);
    // friendship hearts beside the name (people with hours only)
    const hearts = def?.schedule.length ? heartsOf(this.sim, d.npc) : -1;
    const max = Math.floor(this.content.npcRules.friendshipMax / this.content.npcRules.perHeart);
    this.hearts.forEach((h, i) => {
      h.setVisible(hearts >= 0 && i < max)
        .setFrame(i < hearts ? 0 : 1)
        .setX(this.plate.x + this.plate.width + 7 + i * 9);
    });
    const portrait = def?.portrait ? textureKey.portrait(def.portrait) : null;
    const has = !!portrait && this.scene.textures.exists(portrait);
    this.portrait.setVisible(has);
    this.portraitFrame.clear();
    if (has) {
      this.portrait.setTexture(portrait, MOODS[d.mood]);
      this.portraitFrame.lineStyle(1, 0x6e4526, 1).strokeRect(this.portrait.x - 1.5, this.portrait.y - 1.5, 51, 51);
    }
    this.body.setX(has ? this.rect.x + 70 : this.rect.x + 16).setWordWrapWidth(BOX.w - (has ? 70 : 16) - OPTION.w - 22);
    if (!this.container.visible) {
      this.container.setVisible(true);
      this.onVisible(true);
      playSfx(this.scene, 'sfx_click', 0.3);
    }
    this.drawOptions();
  }

  private startLine(): void {
    const d = this.shown!;
    this.full = this.say(d.lines[this.lineIndex] ?? { key: '' });
    this.typed = 0;
    this.body.setText('');
  }

  private hide(): void {
    if (!this.container.visible) return;
    this.container.setVisible(false);
    this.shown = null;
    this.onVisible(false);
  }

  private drawOptions(): void {
    const d = this.shown;
    const n = this.optionsShown();
    this.options.forEach((o, i) => {
      o.g.clear();
      const visible = !!d && i < n;
      o.text.setVisible(visible);
      if (!visible || !d) return;
      const { x, y, w, h } = o.rect;
      o.g.fillStyle(this.hover === i ? 0xd29f6a : 0xb47b48, 1).fillRect(x, y, w, h);
      o.g.fillStyle(0x6e4526, 1).fillRect(x, y + h - 2, w, 2);
      o.g.lineStyle(1, 0x20150d, 1).strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
      o.text.setText(this.i18n.t(d.options[i]!.label as I18nKey));
    });
    this.arrow.setVisible(!!d && this.typed >= this.full.length && this.lineIndex < d.lines.length - 1);
  }

  /** Called every frame: types the line out and bobs the arrow. */
  update(time: number, delta: number): void {
    if (!this.isOpen || !this.shown) return;
    if (this.typed < this.full.length) {
      const before = this.typed;
      this.typed = Math.min(this.full.length, this.typed + (TYPE_SPEED * delta) / 1000);
      if (Math.floor(this.typed) !== Math.floor(before)) this.body.setText(this.full.slice(0, Math.floor(this.typed)));
      if (this.typed >= this.full.length) this.drawOptions();
    }
    this.arrow.setY(this.rect.y + BOX.h - 12 + Math.round(Math.sin(time / 180)));
  }

  /** Click or Enter: finish the line, go to the next one, or pick the first answer. */
  advance(): void {
    const d = this.shown;
    if (!d) return;
    if (this.typed < this.full.length) {
      this.typed = this.full.length;
      this.body.setText(this.full);
      this.drawOptions();
    } else if (this.lineIndex < d.lines.length - 1) {
      this.lineIndex++;
      this.startLine();
      this.drawOptions();
    } else if (d.options.length) this.choose(0);
  }

  private choose(i: number): void {
    playSfx(this.scene, 'sfx_click', 0.4);
    this.sim.dispatch({ type: 'chooseOption', index: i });
  }

  close(): void {
    if (this.isOpen) this.sim.dispatch({ type: 'endTalk' });
  }

  covers(x: number, y: number): boolean {
    return this.isOpen && inside(this.rect, x, y);
  }

  pointerDown(x: number, y: number, button: 'left' | 'right'): void {
    if (!this.isOpen || button !== 'left') return;
    const n = this.optionsShown();
    const i = this.options.findIndex((o, k) => k < n && inside(o.rect, x, y));
    if (i >= 0) this.choose(i);
    else if (inside(this.rect, x, y)) this.advance();
  }

  pointerMove(x: number, y: number): void {
    if (!this.isOpen) return;
    const n = this.optionsShown();
    const i = this.options.findIndex((o, k) => k < n && inside(o.rect, x, y));
    if (i !== this.hover) {
      this.hover = i;
      this.drawOptions();
    }
  }

  pointerUp(): void {}

  /** The line on screen (for tests). */
  get text(): string {
    return this.full;
  }
}
