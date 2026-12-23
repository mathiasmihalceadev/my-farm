import type Phaser from 'phaser';
import type { Content } from '../../content';
import type { I18n, I18nKey } from '../../i18n';
import { currentStep, shownTutorial, type Simulation } from '../../sim';
import { playSfx } from '../audio';
import { GAME_WIDTH } from '../config';
import type { Rect, UiKit } from './slotGrid';

const W = 232;
const INK = '#2b1a10';
const FADED = '#6e5a44';
const DONE = '#5a6a24';
/** After this long without progress the card steps back a little (seconds). */
const QUIET_AFTER = 20;

/**
 * The tutorial card (v0.4 onboarding): a small paper panel at the top centre (under the boss bar in a boss
 * fight) with the tutorial's name, a box per step (ticked as the player does them), the step to do now and
 * "Skip". It never takes the pointer except on "Skip", so it does not get in the way of a fight. A finished
 * tutorial shows "Done!" for a moment.
 */
export class TutorialCard {
  private root: Phaser.GameObjects.Container;
  private shown = '';
  private rect: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private skipRect: Rect | null = null;
  private changedAt = 0;
  /** A tutorial just finished: shown as done until this time. */
  private doneUntil = 0;
  private doneTutorial = '';
  private y = 4;

  constructor(
    private readonly kit: UiKit,
    private readonly sim: Simulation,
    private readonly i18n: I18n,
    private readonly content: Content,
  ) {
    this.root = kit.scene.add.container(0, 0).setDepth(85).setVisible(false);
    kit.target('tutorial.skip', () => (this.root.visible ? this.skipRect : null));
    kit.target('tutorial.card', () => (this.root.visible ? this.rect : null));
  }

  /** A step was ticked or a tutorial finished: a soft sound, and a finished one lingers as "Done!". */
  stepped(completed: string | null): void {
    playSfx(this.kit.scene, 'sfx_click', 0.35);
    if (completed) {
      this.doneTutorial = completed;
      this.doneUntil = this.kit.scene.time.now + 1800;
    }
  }

  /** What the card shows (tests): null when hidden. */
  state(): { tutorial: string; step: string | null; ticked: string[] } | null {
    if (!this.root.visible) return null;
    const id = this.showing();
    if (!id) return null;
    return { tutorial: id, step: currentStep(this.sim, id)?.id ?? null, ticked: [...(this.sim.state.onboarding.tutorials[id]?.ticked ?? [])] };
  }

  /** True on "Skip" (the only part that takes a click). */
  hit(x: number, y: number): boolean {
    const r = this.skipRect;
    return this.root.visible && !!r && x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
  }

  /** Skips the tutorial on the card. */
  skip(): void {
    const id = shownTutorial(this.sim);
    if (id) this.sim.dispatch({ type: 'skipTutorial', tutorial: id });
    this.doneUntil = 0;
    playSfx(this.kit.scene, 'sfx_click', 0.3);
  }

  private showing(): string | null {
    if (this.kit.scene.time.now < this.doneUntil) return this.doneTutorial;
    return shownTutorial(this.sim);
  }

  /** Called every frame: `hidden` while something else holds the screen; `top` is where the card may start. */
  update(hidden: boolean, top: number): void {
    const id = this.showing();
    if (hidden || !id) {
      this.root.setVisible(false);
      return;
    }
    const p = this.sim.state.onboarding.tutorials[id];
    const finished = this.kit.scene.time.now < this.doneUntil;
    const key = `${id}|${p?.ticked.join(',') ?? ''}|${finished}|${top}|${this.i18n.lang}`;
    if (key !== this.shown) {
      this.shown = key;
      this.y = top;
      this.changedAt = this.kit.scene.time.now;
      this.redraw(id, finished);
    }
    this.root.setVisible(true);
    this.root.setAlpha(this.kit.scene.time.now - this.changedAt > QUIET_AFTER * 1000 ? 0.72 : 1);
  }

  private redraw(id: string, finished: boolean): void {
    const s = this.kit.scene;
    this.root.removeAll(true);
    const def = this.content.onboarding.tutorials.find((t) => t.id === id);
    if (!def) return;
    const name = id.replace(/^tutorial\./, '');
    const ticked = this.sim.state.onboarding.tutorials[id]?.ticked ?? [];
    const step = finished ? null : currentStep(this.sim, id);
    const x = Math.round((GAME_WIDTH - W) / 2);
    const y = this.y;
    const title = this.kit.text(x + 8, y + 4, this.i18n.t(`tutorial.${name}.title` as I18nKey), 8, INK);
    // a box per step: filled when done, outlined in ochre for the one to do now
    const g = s.add.graphics();
    let bx = x + 8 + Math.ceil(title.width) + 6;
    for (const st of def.steps) {
      const done = finished || ticked.includes(st.id);
      g.lineStyle(1, 0x4b2e1a, 1).strokeRect(bx + 0.5, y + 6.5, 6, 6);
      if (done) g.fillStyle(0x7c8a3c, 1).fillRect(bx + 2, y + 8, 3, 3);
      else if (st.id === step?.id) g.lineStyle(1, 0xc89a3a, 1).strokeRect(bx - 0.5, y + 5.5, 8, 8);
      bx += 9;
    }
    const skip = this.kit.text(x + W - 7, y + 5, `${this.i18n.t('tutorial.skip')} ×`, 6, FADED).setOrigin(1, 0);
    this.skipRect = finished ? null : { x: skip.x - skip.width - 3, y: y + 2, w: skip.width + 7, h: 12 };
    skip.setVisible(!finished);
    const words = finished ? this.i18n.t('tutorial.done') : step ? this.i18n.t(`tutorial.${name}.${step.id}` as I18nKey) : '';
    const body = this.kit
      .text(x + 8, y + 17, words, 7, finished ? DONE : INK)
      .setWordWrapWidth(W - 16)
      .setLineSpacing(1);
    const h = 17 + Math.ceil(body.height) + 6;
    this.rect = { x, y, w: W, h };
    this.root.add([this.kit.panel(x, y, W, h), title, g, skip, body]);
  }
}
