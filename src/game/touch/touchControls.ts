import type { Vec2 } from '../../sim/core/types';
import { ICONS, type IconName } from './icons';

/** What the on-screen controls show: nothing (title, intro), the world set, or only the menu buttons (a panel is open). */
export type TouchMode = 'off' | 'world' | 'menu';

/** The menu buttons along the screen's edges; each does what its key does on a keyboard. */
export type MenuButton = 'inventory' | 'map' | 'journal' | 'tasks' | 'book' | 'guide' | 'escape';

/** Stick deflection: x, y in -1..1 (0, 0 when no thumb is on it); run when pushed past the ring. */
export interface StickState {
  x: number;
  y: number;
  run: boolean;
}

/** What the buttons do. The world scene binds the action buttons, the UI scene the menu buttons. */
export interface TouchHandlers {
  /** The action button went down; `aim` is null until the thumb drags off it. */
  useDown(aim: Vec2 | null): void;
  /** The thumb dragged while holding the action button (aims a drawn bow). */
  useAim(aim: Vec2): void;
  useUp(aim: Vec2 | null): void;
  interact(): void;
  roll(): void;
  sneak(): void;
  menu(button: MenuButton): void;
}

/** The context the buttons adapt to: which extra buttons show, and how the escape button looks. */
export interface TouchContext {
  /** A weapon in hand: the roll button shows. */
  weapon: boolean;
  /** Crouched: the sneak button is lit. */
  sneaking: boolean;
  /** A panel is open: the escape button shows a cross (close) instead of the menu lines (pause). */
  panelOpen: boolean;
}

export type Translate = (key: string) => string;

/** A drag shorter than this (CSS px) on the action button is a tap, not an aim. */
const AIM_DEAD = 14;
/** Stick deflection under this fraction of its radius does nothing. */
const STICK_DEAD = 0.22;
/** A thumb this far out (in stick radii) runs. */
const RUN_AT = 1.3;

const MENU_LEFT: readonly MenuButton[] = ['tasks', 'book', 'guide'];
const MENU_RIGHT: readonly MenuButton[] = ['inventory', 'map', 'journal', 'escape'];
const MENU_ICON: Record<MenuButton, IconName> = {
  inventory: 'bag',
  map: 'map',
  journal: 'journal',
  tasks: 'tasks',
  book: 'book',
  guide: 'guide',
  escape: 'menu',
};

/**
 * On-screen controls for touch screens, as plain DOM over the canvas: a stick (bottom left), the action,
 * talk, roll and sneak buttons (bottom right) and the menu buttons along the top edges.
 * The DOM keeps the controls sharp at any scale and lets several thumbs press at once; touches on them
 * never reach the canvas (their default is prevented, which Phaser's window listeners respect).
 * It holds no game state: scenes read `stick` and `useHeld` each frame and bind handlers for the buttons.
 */
export class TouchControls {
  readonly stick: StickState = { x: 0, y: 0, run: false };
  /** The action button is held. */
  useHeld = false;
  /** Drag from where the action button went down (CSS px, y down), or null while it is still a tap. */
  aim: Vec2 | null = null;

  private readonly root: HTMLDivElement;
  private readonly el: Record<string, HTMLElement> = {};
  private handlers: Partial<TouchHandlers> = {};
  private mode: TouchMode = 'off';
  private context: TouchContext = { weapon: false, sneaking: false, panelOpen: false };
  private stickPointer: number | null = null;
  private usePointer: number | null = null;
  private useStart: Vec2 = { x: 0, y: 0 };
  private actionIcon = '';

  constructor(
    parent: HTMLElement,
    private t: Translate,
  ) {
    injectStyle();
    this.root = document.createElement('div');
    this.root.id = 'touch';
    this.root.dataset.mode = 'off';
    // touches on the controls stay theirs: no scrolling, zooming, text selection or mouse emulation,
    // and Phaser (which skips prevented events) never sees them as clicks in the world
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const)
      this.root.addEventListener(type, (e) => e.target !== this.root && e.preventDefault(), { passive: false });
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
    parent.appendChild(this.root);
    this.buildStick();
    this.buildActions();
    this.buildMenus();
    this.applyLabels();
  }

  /** Binds button handlers (a later bind of the same handler replaces it). Returns an unbind. */
  bind(h: Partial<TouchHandlers>): () => void {
    this.handlers = { ...this.handlers, ...h };
    return () => {
      for (const k of Object.keys(h) as (keyof TouchHandlers)[]) if (this.handlers[k] === h[k]) delete this.handlers[k];
    };
  }

  setMode(mode: TouchMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.root.dataset.mode = mode;
    // leaving the world lets go of everything held
    if (mode !== 'world') {
      this.releaseStick();
      if (this.usePointer !== null) this.endUse();
    }
  }

  get currentMode(): TouchMode {
    return this.mode;
  }

  setContext(ctx: TouchContext): void {
    const c = this.context;
    if (c.weapon === ctx.weapon && c.sneaking === ctx.sneaking && c.panelOpen === ctx.panelOpen) return;
    this.context = { ...ctx };
    this.e('roll').hidden = !ctx.weapon;
    this.e('sneak').classList.toggle('lit', ctx.sneaking);
    this.e('escape').innerHTML = ICONS[ctx.panelOpen ? 'close' : 'menu'];
    this.e('escape').setAttribute('aria-label', this.t(ctx.panelOpen ? 'touch.button.close' : 'touch.button.escape'));
  }

  /** The action button shows the held item's picture (a data URL), or a hand when the hand is empty. */
  setActionIcon(url: string | null): void {
    const v = url ?? '';
    if (v === this.actionIcon) return;
    this.actionIcon = v;
    this.e('use').innerHTML = url ? `<img alt="" src="${url}">` : ICONS.hand;
  }

  /** New language: the buttons' names (read by screen readers and shown as tooltips). */
  setTranslate(t: Translate): void {
    this.t = t;
    this.applyLabels();
  }

  destroy(): void {
    this.root.remove();
  }

  private buildStick(): void {
    const zone = this.add('stick', 'div', 'zone stick');
    const base = document.createElement('div');
    base.className = 'base';
    const knob = document.createElement('div');
    knob.className = 'knob';
    base.appendChild(knob);
    zone.appendChild(base);
    this.el['knob'] = knob;
    this.el['base'] = base;
    const move = (e: PointerEvent) => {
      if (e.pointerId !== this.stickPointer) return;
      const r = base.getBoundingClientRect();
      const radius = r.width / 2;
      const dx = (e.clientX - (r.left + radius)) / radius;
      const dy = (e.clientY - (r.top + radius)) / radius;
      this.setStick(dx, dy);
    };
    zone.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (this.stickPointer !== null) return;
      this.stickPointer = e.pointerId;
      zone.setPointerCapture?.(e.pointerId);
      move(e);
    });
    zone.addEventListener('pointermove', move);
    const up = (e: PointerEvent) => e.pointerId === this.stickPointer && this.releaseStick();
    zone.addEventListener('pointerup', up);
    zone.addEventListener('pointercancel', up);
    zone.addEventListener('lostpointercapture', up);
  }

  /** Raw deflection in stick radii: the knob stops at the ring, the dead zone does nothing, past RUN_AT runs. */
  private setStick(dx: number, dy: number): void {
    const len = Math.hypot(dx, dy);
    const s = this.stick;
    if (len < STICK_DEAD) {
      s.x = 0;
      s.y = 0;
      s.run = false;
    } else {
      const k = Math.min(1, len) / len;
      s.x = dx * k;
      s.y = dy * k;
      s.run = len >= RUN_AT;
    }
    const kx = Math.max(-1, Math.min(1, dx * (len > 1 ? 1 / len : 1)));
    const ky = Math.max(-1, Math.min(1, dy * (len > 1 ? 1 / len : 1)));
    this.e('knob').style.transform = `translate(${(kx * 50).toFixed(1)}%, ${(ky * 50).toFixed(1)}%)`;
    this.e('knob').classList.toggle('run', s.run);
  }

  private releaseStick(): void {
    this.stickPointer = null;
    this.stick.x = 0;
    this.stick.y = 0;
    this.stick.run = false;
    this.e('knob').style.transform = '';
    this.e('knob').classList.remove('run');
  }

  private buildActions(): void {
    const use = this.add('use', 'button', 'btn use');
    use.innerHTML = ICONS.hand;
    use.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (this.usePointer !== null) return;
      this.usePointer = e.pointerId;
      use.setPointerCapture?.(e.pointerId);
      this.useStart = { x: e.clientX, y: e.clientY };
      this.useHeld = true;
      this.aim = null;
      use.classList.add('down');
      this.handlers.useDown?.(null);
    });
    use.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.usePointer) return;
      const d = { x: e.clientX - this.useStart.x, y: e.clientY - this.useStart.y };
      if (!this.aim && Math.hypot(d.x, d.y) < AIM_DEAD) return;
      this.aim = d;
      this.handlers.useAim?.(d);
    });
    const up = (e: PointerEvent) => e.pointerId === this.usePointer && this.endUse();
    use.addEventListener('pointerup', up);
    use.addEventListener('pointercancel', up);
    use.addEventListener('lostpointercapture', up);
    this.tap(this.add('talk', 'button', 'btn talk'), 'talk', () => this.handlers.interact?.());
    this.tap(this.add('roll', 'button', 'btn roll'), 'roll', () => this.handlers.roll?.());
    this.tap(this.add('sneak', 'button', 'btn sneak'), 'sneak', () => this.handlers.sneak?.());
    this.e('roll').hidden = true;
  }

  private endUse(): void {
    const aim = this.aim;
    this.usePointer = null;
    this.useHeld = false;
    this.aim = null;
    this.e('use').classList.remove('down');
    this.handlers.useUp?.(aim);
  }

  private buildMenus(): void {
    for (const [side, list] of [
      ['left', MENU_LEFT],
      ['right', MENU_RIGHT],
    ] as const) {
      const col = this.add(`col-${side}`, 'div', `col ${side}`);
      for (const name of list) {
        const b = document.createElement('button');
        b.className = 'btn small';
        b.dataset.name = name;
        this.el[name] = b;
        col.appendChild(b);
        this.tap(b, MENU_ICON[name], () => this.handlers.menu?.(name));
      }
    }
  }

  /** A button that acts once per press (on the press: a game wants no tap delay). */
  private tap(b: HTMLElement, icon: IconName, run: () => void): void {
    b.innerHTML = ICONS[icon];
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      b.classList.add('down');
      run();
    });
    const up = () => b.classList.remove('down');
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    b.addEventListener('pointerleave', up);
  }

  private e(name: string): HTMLElement {
    const el = this.el[name];
    if (!el) throw new Error(`touch control ${name} missing`);
    return el;
  }

  private add(name: string, tag: 'div' | 'button', cls: string): HTMLElement {
    const e = document.createElement(tag);
    e.className = cls;
    e.dataset.name = name;
    if (tag === 'button') (e as HTMLButtonElement).type = 'button';
    this.root.appendChild(e);
    this.el[name] = e;
    return e;
  }

  private applyLabels(): void {
    const names = ['stick', 'use', 'talk', 'roll', 'sneak', ...MENU_LEFT, ...MENU_RIGHT];
    for (const n of names) {
      const key = n === 'escape' && this.context.panelOpen ? 'touch.button.close' : `touch.button.${n}`;
      this.el[n]?.setAttribute('aria-label', this.t(key));
      this.el[n]?.setAttribute('title', this.t(key));
    }
  }
}

let styled = false;

/** The controls' look: the game's cream panels with a dark brown edge, half see-through over the world. */
function injectStyle(): void {
  if (styled) return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = `
#touch { position: fixed; inset: 0; pointer-events: none; z-index: 10; touch-action: none;
  -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; -webkit-tap-highlight-color: transparent;
  --l: max(10px, env(safe-area-inset-left)); --r: max(10px, env(safe-area-inset-right));
  --b: max(10px, env(safe-area-inset-bottom)); --t: max(8px, env(safe-area-inset-top)); }
#touch[data-mode="off"] > * { display: none !important; }
#touch[data-mode="menu"] > .zone, #touch[data-mode="menu"] > .use, #touch[data-mode="menu"] > .talk,
#touch[data-mode="menu"] > .roll, #touch[data-mode="menu"] > .sneak { display: none !important; }
#touch > * { pointer-events: auto; position: absolute; }
#touch [hidden] { display: none !important; }
#touch .btn { box-sizing: border-box; margin: 0; padding: 0; display: flex; align-items: center; justify-content: center;
  border: 2px solid #4a2e1e; border-radius: 12px; background: rgba(240, 230, 205, 0.78); color: #4a2e1e;
  box-shadow: inset 0 -3px 0 rgba(74, 46, 30, 0.25); touch-action: none; }
#touch .btn.down { background: rgba(214, 196, 158, 0.92); box-shadow: inset 0 2px 0 rgba(74, 46, 30, 0.3); }
#touch .btn svg { width: 58%; height: 58%; shape-rendering: crispEdges; }
#touch .btn img { width: 62%; height: 62%; image-rendering: pixelated; }
#touch .use { width: 72px; height: 72px; right: calc(var(--r) + 14px); bottom: calc(var(--b) + 22px); border-radius: 50%; }
#touch .talk { width: 52px; height: 52px; right: calc(var(--r) + 96px); bottom: calc(var(--b) + 64px); border-radius: 50%; }
#touch .roll { width: 48px; height: 48px; right: calc(var(--r) + 92px); bottom: calc(var(--b) + 6px); border-radius: 50%; }
#touch .sneak { width: 44px; height: 44px; right: calc(var(--r) + 28px); bottom: calc(var(--b) + 104px); border-radius: 50%; }
#touch .sneak.lit { background: rgba(170, 205, 140, 0.9); }
#touch .zone { left: 0; bottom: 0; width: min(42vw, 260px); height: min(62vh, 240px); touch-action: none; }
#touch .base { position: absolute; left: calc(var(--l) + 14px); bottom: calc(var(--b) + 14px); width: 112px; height: 112px;
  border-radius: 50%; border: 2px solid rgba(74, 46, 30, 0.7); background: rgba(240, 230, 205, 0.28); }
#touch .knob { position: absolute; left: 28px; top: 28px; width: 52px; height: 52px; border-radius: 50%;
  border: 2px solid #4a2e1e; background: rgba(240, 230, 205, 0.85); box-sizing: border-box; }
#touch .knob.run { background: rgba(244, 204, 120, 0.95); }
#touch .col { display: flex; flex-direction: column; gap: 6px; top: var(--t); }
#touch .col.left { left: var(--l); }
#touch .col.right { right: var(--r); }
#touch .btn.small { width: 42px; height: 42px; border-radius: 10px; }
`;
  document.head.appendChild(s);
}
