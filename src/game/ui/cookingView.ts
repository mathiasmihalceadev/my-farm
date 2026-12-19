import type Phaser from 'phaser';
import type { Content } from '../../content';
import type { I18n, I18nKey } from '../../i18n';
import type { Simulation } from '../../sim';
import { GAME_HEIGHT, GAME_WIDTH } from '../config';
import { RecipeList } from './recipeList';
import { inside, type Panel, type Rect, type UiKit } from './slotGrid';

/** A campfire's or an oven's recipes, opened by lighting it (right click). */
export class CookingView implements Panel {
  private readonly scene: Phaser.Scene;
  private container!: Phaser.GameObjects.Container;
  private rect!: Rect;
  private title!: Phaser.GameObjects.Text;
  private tooltip!: Phaser.GameObjects.Text;
  /** One recipe list per station, shown while its station is open. */
  private lists = new Map<string, { layer: Phaser.GameObjects.Container; list: RecipeList }>();
  private station: string | null = null;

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
      this.sim.events.on('stationOpened', (e) => this.show(e.station)),
      this.sim.events.on('stationClosed', () => this.hide()),
      this.sim.events.on('inventoryChanged', () => this.refresh()),
    ];
    this.scene.events.once('shutdown', () => offs.forEach((off) => off()));
  }

  get isOpen(): boolean {
    return this.container.visible;
  }

  private build(): void {
    const w = 300;
    // tall enough for the station with the most recipes (three per row)
    const recipes = [...this.content.recipes.values()];
    const most = Math.max(1, ...[...this.content.stations.keys()].map((id) => recipes.filter((r) => r.station === id).length));
    const h = 40 + Math.ceil(most / 3) * 21;
    const x = Math.floor((GAME_WIDTH - w) / 2);
    const y = Math.floor((GAME_HEIGHT - h) / 2) - 16;
    this.rect = { x, y, w, h };
    const bg = this.kit.panel(x, y, w, h);
    this.title = this.kit.text(x + 8, y + 4, '', 9);
    this.tooltip = this.kit.text(x + 8, y + h - 15, '', 7);
    const hint = this.kit.text(x + w - 8, y + 6, this.i18n.t('cook.hint'), 6, '#6e5a44').setOrigin(1, 0);
    this.container = this.scene.add.container(0, 0, [bg, this.title, hint, this.tooltip]).setDepth(60).setVisible(false);
    for (const id of this.content.stations.keys()) {
      const layer = this.scene.add.container(0, 0).setVisible(false);
      this.container.add(layer);
      const list = new RecipeList({
        scene: this.scene,
        kit: this.kit,
        i18n: this.i18n,
        content: this.content,
        sim: this.sim,
        layer,
        area: { x: x + 8, y: y + 20, w: w - 16, h: h - 40 },
        pagerY: y + h - 14,
        recipes: recipes.filter((r) => r.station === id),
        targetPrefix: 'cook',
        shown: () => this.isOpen && this.station === id,
        make: (recipe) => this.sim.dispatch({ type: 'cook', recipe: recipe.id }).ok,
        tooltip: this.tooltip,
      });
      this.lists.set(id, { layer, list });
    }
  }

  private current() {
    return this.station ? this.lists.get(this.station) : undefined;
  }

  refresh(): void {
    if (this.isOpen) this.current()?.list.draw();
  }

  private show(station: string): void {
    this.station = station;
    for (const [id, l] of this.lists) l.layer.setVisible(id === station);
    this.title.setText(this.i18n.t(`station.${station}` as I18nKey));
    this.tooltip.setText('');
    this.current()?.list.reset();
    this.container.setVisible(true);
    this.onVisible(true);
    this.refresh();
  }

  private hide(): void {
    if (!this.isOpen) return;
    this.container.setVisible(false);
    this.station = null;
    this.onVisible(false);
  }

  close(): void {
    if (this.isOpen) this.sim.dispatch({ type: 'closeStation' });
  }

  covers(x: number, y: number): boolean {
    return this.isOpen && inside(this.rect, x, y);
  }

  wheel(dy: number): boolean {
    return this.isOpen && (this.current()?.list.wheel(dy) ?? false);
  }

  pointerDown(x: number, y: number, button: 'left' | 'right'): void {
    if (!this.isOpen || button !== 'left') return;
    this.current()?.list.pointerDown(x, y);
  }

  pointerMove(x: number, y: number): void {
    if (this.isOpen) this.current()?.list.pointerMove(x, y);
  }

  pointerUp(): void {}
}
