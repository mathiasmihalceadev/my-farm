import type Phaser from 'phaser';
import type { Content, RecipeDef } from '../../content';
import type { I18n, I18nKey } from '../../i18n';
import { craftProblem, inputCount, isRecipeKnown, type Simulation } from '../../sim';
import { playSfx } from '../audio';
import { textureKey } from '../assets';
import { fitText } from './widgets';
import { BAD_INK, FONT_INK, HIGHLIGHT, inside, SLOT_EDGE, SLOT_FILL, type Rect, type UiKit } from './slotGrid';

interface RecipeCard {
  recipe: RecipeDef;
  /** Page the card is on. */
  page: number;
  /** Display objects of the card, shown only on its page. */
  parts: Phaser.GameObjects.GameObject[];
  rect: Rect;
  bg: Phaser.GameObjects.Graphics;
  icon: Phaser.GameObjects.Image;
  label: Phaser.GameObjects.Text;
  inputs: Phaser.GameObjects.Text[];
  inputIcons: Phaser.GameObjects.Image[];
}

export interface RecipeListOptions {
  scene: Phaser.Scene;
  kit: UiKit;
  i18n: I18n;
  content: Content;
  sim: Simulation;
  layer: Phaser.GameObjects.Container;
  /** Area of the cards; the pager sits at `pagerY`, right-aligned. */
  area: Rect;
  pagerY: number;
  recipes: readonly RecipeDef[];
  /** Test-hook target names: `<prefix>.<recipe id>`, `<prefix>.page.next`. */
  targetPrefix: string;
  /** Whether the list is on screen (for test targets). */
  shown: () => boolean;
  /** Makes the recipe; true if it worked. */
  make: (recipe: RecipeDef) => boolean;
  tooltip: Phaser.GameObjects.Text;
}

/** The item shown for a recipe input: the item itself, or the cheapest item with the tag. */
export function inputIcon(content: Content, input: RecipeDef['inputs'][number]): string {
  if ('item' in input) return input.item;
  let best: { id: string; price: number } | null = null;
  for (const item of content.items.values()) {
    if (!item.tags?.includes(input.tag)) continue;
    const price = item.sellPrice ?? 0;
    if (!best || price < best.price) best = { id: item.id, price };
  }
  return best?.id ?? '';
}

/** Recipe cards in three columns with as many pages as needed (crafting tab, cooking stations). */
export class RecipeList {
  private readonly o: RecipeListOptions;
  private cards: RecipeCard[] = [];
  private hover: RecipeCard | null = null;
  private page = 0;
  private pages = 1;
  private pager!: { prev: Rect; next: Rect; label: Phaser.GameObjects.Text; layer: Phaser.GameObjects.Container };

  constructor(o: RecipeListOptions) {
    this.o = o;
    this.build();
  }

  private name(item: string): string {
    return this.o.i18n.t(`items.${item}` as I18nKey);
  }

  private build(): void {
    const { scene, kit, layer, area, pagerY, recipes, content } = this.o;
    const { x, y, w, h } = area;
    const cols = 3;
    const cw = Math.floor((w - (cols - 1) * 3) / cols);
    const ch = 19;
    // cards may use the whole area down to the bottom line (tooltip and pager)
    const rows = Math.max(1, Math.floor((Math.max(h, pagerY - 3 - y) + 2) / (ch + 2)));
    const perPage = rows * cols;
    this.pages = Math.max(1, Math.ceil(recipes.length / perPage));
    this.cards = recipes.map((recipe, n) => {
      const page = Math.floor(n / perPage);
      const i = n % perPage;
      const rect = { x: x + (i % cols) * (cw + 3), y: y + Math.floor(i / cols) * (ch + 2), w: cw, h: ch };
      const bg = scene.add.graphics();
      const icon = scene.add.image(rect.x + 10, rect.y + ch / 2, textureKey.item(recipe.output.item));
      const label = kit.text(rect.x + 19, rect.y, this.name(recipe.output.item), 7);
      fitText(label, rect.w - 21);
      const parts: Phaser.GameObjects.GameObject[] = [bg, icon, label];
      const step = Math.min(34, Math.floor((cw - 20) / Math.max(1, recipe.inputs.length)));
      const inputIcons: Phaser.GameObjects.Image[] = [];
      const inputs = recipe.inputs.map((input, j) => {
        const ix = rect.x + 19 + j * step;
        const small = scene.add.image(ix + 4, rect.y + ch - 4, textureKey.item(inputIcon(content, input))).setScale(0.5);
        const t = kit.text(ix + 10, rect.y + ch - 4, '', 6).setOrigin(0, 0.5);
        parts.push(small, t);
        inputIcons.push(small);
        return t;
      });
      layer.add(parts);
      kit.target(`${this.o.targetPrefix}.${recipe.id}`, () => (this.o.shown() && this.page === page ? rect : null));
      return { recipe, page, parts, rect, bg, icon, label, inputs, inputIcons };
    });
    // Pager: ‹ 1/3 › on the bottom line, right-aligned (the tooltip uses the left).
    const py = pagerY - 2;
    const next: Rect = { x: x + w - 12, y: py, w: 11, h: 11 };
    const prev: Rect = { x: next.x - 38, y: py, w: 11, h: 11 };
    const g = scene.add.graphics();
    for (const [r, dir] of [
      [prev, -1],
      [next, 1],
    ] as const) {
      g.fillStyle(0xb47b48, 1).fillRect(r.x, r.y, r.w, r.h);
      g.lineStyle(1, 0x20150d, 1).strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
      const cx = r.x + r.w / 2;
      const cy = r.y + r.h / 2;
      g.fillStyle(0xfaf8f0, 1).fillTriangle(cx + dir * 3, cy, cx - dir * 2, cy - 3, cx - dir * 2, cy + 3);
    }
    const label = kit.text((prev.x + prev.w + next.x) / 2, py + 6, '', 7).setOrigin(0.5);
    const pagerLayer = scene.add.container(0, 0, [g, label]).setVisible(this.pages > 1);
    layer.add(pagerLayer);
    this.pager = { prev, next, label, layer: pagerLayer };
    kit.target(`${this.o.targetPrefix}.page.next`, () => (this.o.shown() && this.pages > 1 ? next : null));
    kit.target(`${this.o.targetPrefix}.page.prev`, () => (this.o.shown() && this.pages > 1 ? prev : null));
    this.showPage(0);
  }

  /** Shows a page (wraps around). */
  showPage(page: number): void {
    this.page = ((page % this.pages) + this.pages) % this.pages;
    for (const card of this.cards) for (const part of card.parts) (part as unknown as Phaser.GameObjects.Components.Visible).setVisible(card.page === this.page);
    this.pager.label.setText(`${this.page + 1}/${this.pages}`);
    this.hover = null;
    if (this.o.shown()) this.draw();
  }

  /** Mouse wheel: pages. Returns false when it did nothing. */
  wheel(dy: number): boolean {
    if (this.pages < 2 || dy === 0) return false;
    this.showPage(this.page + Math.sign(dy));
    return true;
  }

  draw(): void {
    const { content, sim } = this.o;
    const slots = sim.state.inventory.slots;
    for (const card of this.cards) {
      if (card.page !== this.page) continue;
      // a recipe not learned yet shows as a dark shape with "???"
      const known = isRecipeKnown(sim, card.recipe);
      card.label.setText(known ? this.name(card.recipe.output.item) : '???');
      if (known) fitText(card.label, card.rect.w - 21);
      card.icon.setTint(known ? 0xffffff : 0x20150d);
      card.inputIcons.forEach((i) => i.setVisible(known));
      card.inputs.forEach((t) => t.setVisible(known));
      const ok = known && craftProblem(content, slots, card.recipe) === null;
      const { x, y, w, h } = card.rect;
      const hover = this.hover === card;
      card.bg.clear();
      card.bg.fillStyle(hover && ok ? 0xe8d8b8 : SLOT_FILL, 1).fillRect(x, y, w, h);
      card.bg.lineStyle(1, hover ? HIGHLIGHT : SLOT_EDGE, 1).strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
      card.icon.setAlpha(ok ? 1 : 0.45);
      card.recipe.inputs.forEach((input, j) => {
        const have = inputCount(content, slots, input);
        card.inputs[j]!.setText(`${Math.min(have, 999)}/${input.count}`).setColor(have >= input.count ? FONT_INK : BAD_INK);
      });
    }
  }

  private cardAt(x: number, y: number): RecipeCard | null {
    return this.cards.find((c) => c.page === this.page && inside(c.rect, x, y)) ?? null;
  }

  private describe(card: RecipeCard | null): string {
    if (!card) return '';
    if (!isRecipeKnown(this.o.sim, card.recipe)) return this.o.i18n.t('craft.locked');
    const name = this.name(card.recipe.output.item);
    const tags = card.recipe.inputs.filter((i) => 'tag' in i).map((i) => this.o.i18n.t(`tags.${(i as { tag: string }).tag}` as I18nKey));
    const problem = craftProblem(this.o.content, this.o.sim.state.inventory.slots, card.recipe);
    const hint = problem === 'missingInputs' ? 'craft.missing' : problem === 'noRoom' ? 'craft.noRoom' : 'craft.hint';
    return [name, ...tags, this.o.i18n.t(hint)].join(' — ');
  }

  /** Clicks on a card or the pager. Returns true if the click was on the list. */
  pointerDown(x: number, y: number): boolean {
    if (this.pages > 1 && inside(this.pager.prev, x, y)) {
      this.showPage(this.page - 1);
      return true;
    }
    if (this.pages > 1 && inside(this.pager.next, x, y)) {
      this.showPage(this.page + 1);
      return true;
    }
    const card = this.cardAt(x, y);
    if (!card) return false;
    if (this.o.make(card.recipe)) playSfx(this.o.scene, 'sfx_click', 0.4);
    this.o.tooltip.setText(this.describe(card));
    this.draw();
    return true;
  }

  pointerMove(x: number, y: number): void {
    const card = this.cardAt(x, y);
    if (card === this.hover) return;
    this.hover = card;
    this.draw();
    this.o.tooltip.setText(this.describe(card));
  }

  /** Forget the hovered card (the list was hidden). */
  reset(): void {
    this.hover = null;
  }
}
