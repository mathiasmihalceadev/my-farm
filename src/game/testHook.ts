import type { Simulation } from '../sim';

/** Read-only window into the running game for debugging and browser tests. */
export interface GameHook {
  /** Which screen is showing. */
  screen: 'title' | 'game';
  /** True while a game is running (World and UI are up). */
  ready: boolean;
  /** The running game (throws on the title screen). */
  sim: Simulation;
  /** Current language. */
  lang: () => string;
  hud: () => { clock: string; day: string; weather: string };
  /** The HUD wind vane: where the wind blows from (`n`, `ne`, ...), null when it is hidden (no game here). */
  wind: () => string | null;
  dialogOpen: () => boolean;
  inventoryOpen: () => boolean;
  shopOpen: () => boolean;
  chestOpen: () => boolean;
  pauseOpen: () => boolean;
  tasksOpen: () => boolean;
  /** The map (M) is open. */
  mapOpen: () => boolean;
  bookOpen: () => boolean;
  /** The journal page shown, '' when the journal is closed. */
  journalPage: () => string;
  /** The boss bar: whose, and the share of strength left; null when no fight is on. */
  bossBar: () => { enemy: string; fill: number } | null;
  cookingOpen: () => boolean;
  talkOpen: () => boolean;
  /** The line of the open conversation (in full, even while it is typed out). */
  talkText: () => string;
  /** Phase of the fishing line (casting, waiting, bite, reeling), or null. */
  fishingPhase: () => string | null;
  /** The reeling mini-game is on screen. */
  reelShown: () => boolean;
  /** Money shown in the HUD. */
  money: () => string;
  /** Centre (game pixels) of a named clickable UI area while it is visible: `shop.tab.sell`, `title.new`, `settings.lang.en`, ... */
  uiTarget: (name: string) => { x: number; y: number } | null;
  /** Label of a named button while it is visible. */
  uiText: (name: string) => string | null;
  /** Text of the visible notice, or ''. */
  notice: () => string;
  /** Where a world point (map px) is on screen, in game pixels, given the camera's scroll; null on the title. */
  worldToScreen: (x: number, y: number) => { x: number; y: number } | null;
  /** Centre of an inventory slot in game pixels (hotbar when closed, panel when open). */
  slotCenter: (index: number) => { x: number; y: number } | null;
  /** Day of the last save written in this session, or null. */
  lastSavedDay: () => number | null;
  /** This week's requests as the Requests panel (T) shows them; [] while it is closed. */
  requestRows: () => { npc: string; request: string; status: string; daysLeft: number }[];
  /** v0.4 stage 4: the moon shown in the clock (null by day), the shield and garlic icons, presses left to break a strigoi's hold (null: not held). */
  night: () => { moon: string | null; shield: boolean; garlic: boolean; held: number | null };
  /** v0.4 stage 6: the ending's words are on screen. */
  endingShown: () => boolean;
  /** v0.4 onboarding: the opening story's panel on screen (its id), null when it is not showing. */
  introPanel: () => string | null;
  /** The tutorial card: the tutorial, the step shown and the steps ticked; null when the card is hidden. */
  tutorialCard: () => { tutorial: string; step: string | null; ticked: string[] } | null;
  /** The Guide (H): the topic shown, null when it is closed. */
  guideTopic: () => string | null;
}

declare global {
  interface Window {
    __MY_FARM__?: GameHook;
  }
}

export function exposeHook(hook: GameHook): void {
  window.__MY_FARM__ = hook;
}
