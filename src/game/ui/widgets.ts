import type Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH, REG } from '../config';
import type { Rect } from './slotGrid';

export const FONT = '"Trebuchet MS", Verdana, sans-serif';
export const INK = '#2b1a10';
export const LIGHT_INK = '#faf8f0';
const PAPER = 0xece8dc;
const PAPER_DARK = 0xbdb6aa;
const FRAME = 0x4b2e1a;

export interface Button {
  objects: Phaser.GameObjects.GameObject[];
  label: Phaser.GameObjects.Text;
  rect: Rect;
  /** Marks the button as the current choice (language, toggles). */
  setSelected(selected: boolean): void;
  setEnabled(enabled: boolean): void;
}

/** Paper-style text, panels and buttons shared by the title screen and the in-game UI. */
export class Widgets {
  /** Every text created, so its resolution follows the integer zoom. */
  readonly texts: Phaser.GameObjects.Text[] = [];
  /** Named clickable areas (browser tests read their centres and labels). */
  readonly targets = new Map<string, () => Rect | null>();
  readonly labels = new Map<string, () => string | null>();
  /** `downTime` of the last pointer press a button handled, so the world can ignore that same press. */
  lastClickDownTime = -1;

  constructor(readonly scene: Phaser.Scene) {}

  text(x: number, y: number, value: string, size: number, color = INK): Phaser.GameObjects.Text {
    const t = this.scene.add.text(x, y, value, { fontFamily: FONT, fontSize: `${size}px`, color });
    t.setResolution((this.scene.registry.get(REG.zoom) as number | undefined) ?? 1);
    this.texts.push(t);
    return t;
  }

  panel(x: number, y: number, w: number, h: number): Phaser.GameObjects.Graphics {
    const g = this.scene.add.graphics();
    g.fillStyle(0x20150d, 0.35).fillRect(x + 1, y + 1, w, h);
    g.fillStyle(PAPER, 1).fillRect(x, y, w, h);
    g.fillStyle(PAPER_DARK, 1).fillRect(x, y + h - 2, w, 2).fillRect(x + w - 2, y, 2, h);
    g.lineStyle(1, FRAME, 1).strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    return g;
  }

  /** A wooden button; `name` registers it as a click target for tests. Visible only while its container is. */
  button(cx: number, cy: number, label: string, onClick: () => void, opts: { w?: number; h?: number; size?: number; name?: string } = {}): Button {
    const w = opts.w ?? 56;
    const h = opts.h ?? 15;
    const g = this.scene.add.graphics();
    let hover = false;
    let selected = false;
    let enabled = true;
    const draw = () => {
      g.clear();
      const fill = !enabled ? 0x9a8a78 : selected ? 0x7c8a3c : hover ? 0xd29f6a : 0xb47b48;
      g.fillStyle(fill, 1).fillRect(cx - w / 2, cy - h / 2, w, h);
      g.fillStyle(selected ? 0x4e5a24 : 0x6e4526, 1).fillRect(cx - w / 2, cy + h / 2 - 2, w, 2);
      g.lineStyle(1, 0x20150d, 1).strokeRect(cx - w / 2 + 0.5, cy - h / 2 + 0.5, w - 1, h - 1);
    };
    draw();
    const t = this.text(cx, cy - 1, label, opts.size ?? 8, LIGHT_INK).setOrigin(0.5);
    const zone = this.scene.add.zone(cx, cy, w, h).setInteractive({ useHandCursor: true });
    zone.on('pointerover', () => {
      hover = true;
      draw();
    });
    zone.on('pointerout', () => {
      hover = false;
      draw();
    });
    zone.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (enabled && p.leftButtonDown()) {
        this.lastClickDownTime = p.downTime;
        onClick();
      }
    });
    const rect = { x: cx - w / 2, y: cy - h / 2, w, h };
    if (opts.name) {
      this.targets.set(opts.name, () => (isShown(zone) ? rect : null));
      this.labels.set(opts.name, () => (isShown(zone) ? t.text : null));
    }
    return {
      objects: [g, t, zone],
      label: t,
      rect,
      setSelected: (v) => {
        selected = v;
        draw();
      },
      setEnabled: (v) => {
        enabled = v;
        t.setAlpha(v ? 1 : 0.6);
        draw();
      },
    };
  }

  /** Re-applies the zoom to every text (call from followZoom). */
  setResolution(zoom: number): void {
    for (const t of this.texts) if (t.active) t.setResolution(zoom);
  }
}

/** True if the object and every container above it are visible. */
export function isShown(o: Phaser.GameObjects.GameObject & { visible?: boolean }): boolean {
  let cur: (Phaser.GameObjects.GameObject & { visible?: boolean }) | null = o;
  while (cur) {
    if (cur.visible === false || !cur.active) return false;
    cur = cur.parentContainer;
  }
  return true;
}

/** A yes/no question in a panel at the centre of the screen. */
export class ConfirmDialog {
  readonly container: Phaser.GameObjects.Container;
  private onYes: () => void = () => {};
  private onNo: () => void = () => {};
  private title: Phaser.GameObjects.Text;
  private body: Phaser.GameObjects.Text;

  constructor(w: Widgets, name: string, yes: string, no: string, depth = 120) {
    const pw = 250;
    const ph = 96;
    const x = (GAME_WIDTH - pw) / 2;
    const y = (GAME_HEIGHT - ph) / 2;
    const bg = w.panel(x, y, pw, ph);
    this.title = w.text(GAME_WIDTH / 2, y + 8, '', 11).setOrigin(0.5, 0);
    this.body = w.text(GAME_WIDTH / 2, y + 28, '', 7).setOrigin(0.5, 0).setAlign('center').setWordWrapWidth(pw - 24);
    const yesB = w.button(GAME_WIDTH / 2 - 38, y + ph - 18, yes, () => this.answer(true), { name: `${name}.yes` });
    const noB = w.button(GAME_WIDTH / 2 + 38, y + ph - 18, no, () => this.answer(false), { name: `${name}.no` });
    this.container = w.scene.add.container(0, 0, [bg, this.title, this.body, ...yesB.objects, ...noB.objects]).setDepth(depth).setVisible(false);
  }

  get isOpen(): boolean {
    return this.container.visible;
  }

  ask(title: string, body: string, onYes: () => void, onNo: () => void = () => {}): void {
    this.title.setText(title);
    this.body.setText(body);
    this.onYes = onYes;
    this.onNo = onNo;
    this.container.setVisible(true);
  }

  answer(yes: boolean): void {
    if (!this.container.visible) return;
    this.container.setVisible(false);
    (yes ? this.onYes : this.onNo)();
  }
}

/** Shrinks a one-line label to fit `maxWidth` px: a smaller font first, then an ellipsis. */
export function fitText(t: Phaser.GameObjects.Text, maxWidth: number): void {
  if (t.width <= maxWidth) return;
  t.setFontSize(6);
  if (t.width <= maxWidth) return;
  const full = t.text;
  let n = full.length;
  while (n > 1 && t.width > maxWidth) t.setText(`${full.slice(0, --n).trimEnd()}…`);
}
