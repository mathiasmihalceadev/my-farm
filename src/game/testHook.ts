import type { Simulation } from '../sim';

/** Read-only window into the running game for debugging and browser tests. */
export interface GameHook {
  ready: boolean;
  sim: Simulation;
  hud: () => { clock: string; day: string; weather: string };
  dialogOpen: () => boolean;
  inventoryOpen: () => boolean;
  shopOpen: () => boolean;
  chestOpen: () => boolean;
  /** Money shown in the HUD. */
  money: () => string;
  /** Centre (game pixels) of a named clickable UI area while it is visible: `shop.tab.sell`, `shop.buy.<item>`, `craft.<recipe>`, `chest.<i>`, ... */
  uiTarget: (name: string) => { x: number; y: number } | null;
  /** Text of the visible notice, or ''. */
  notice: () => string;
  /** Centre of an inventory slot in game pixels (hotbar when closed, panel when open). */
  slotCenter: (index: number) => { x: number; y: number } | null;
}

declare global {
  interface Window {
    __MY_FARM__?: GameHook;
  }
}

export function exposeHook(hook: GameHook): void {
  window.__MY_FARM__ = hook;
}
