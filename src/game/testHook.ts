import type { Simulation } from '../sim';

/** Read-only window into the running game for debugging and browser tests. */
export interface GameHook {
  ready: boolean;
  sim: Simulation;
  hud: () => { clock: string; day: string; weather: string };
  dialogOpen: () => boolean;
  inventoryOpen: () => boolean;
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
