import type { TutorialDef } from '../../../content/schema';
import type { SimContext, System } from '../../core/system';
import { OK, reject, type EventMap } from '../../core/types';
import { heldWeapon } from '../combat';
import { rodOf, waterKindAt } from '../fishing';
import { selectedStack } from '../inventory';
import { eventAmount } from '../tasks';

/** How far one tutorial has come. */
export interface TutorialProgress {
  status: 'active' | 'waiting' | 'done' | 'skipped';
  /** Steps ticked, in the order they were done. */
  ticked: string[];
  /** Seconds the current timed step (a closing tip) has been shown. */
  shown: number;
}

/**
 * Onboarding (v0.4): the opening story of a new game and the first-use tutorials. Saved, so a
 * tutorial is taught once; a loaded save never replays the opening.
 */
export interface OnboardingState {
  /** `pending`: a new game whose opening story has not been shown yet. */
  intro: 'pending' | 'seen';
  /** Tips on (the game keeps it in step with the player's setting). Off: no tutorial starts or advances. */
  tips: boolean;
  /** Tutorials that have started, by id. */
  tutorials: Record<string, TutorialProgress>;
  /** The tutorial on the card. */
  active: string | null;
}

declare module '../../core/types' {
  interface GameState {
    onboarding: OnboardingState;
  }
  interface CommandMap {
    /** The opening story was read to the end or skipped. */
    finishIntro: { skipped: boolean };
    setTips: { on: boolean };
    /** Skips the tutorial on the card (or the one named). */
    skipTutorial: { tutorial?: string };
    /** Every tutorial can be taught again. */
    resetTutorials: NoPayload;
  }
  interface EventMap {
    introFinished: { skipped: boolean };
    tutorialStarted: { tutorial: string };
    /** A step was ticked; `next` is the step now shown (null when all are done). */
    tutorialStep: { tutorial: string; step: string; next: string | null };
    tutorialCompleted: { tutorial: string };
    tutorialSkipped: { tutorial: string };
    tutorialsReset: NoPayload;
  }
}

/** The step a tutorial shows now: the first not ticked. */
export function currentStep(ctx: SimContext, tutorial: string): TutorialDef['steps'][number] | null {
  const def = ctx.content.onboarding.tutorials.find((t) => t.id === tutorial);
  const p = ctx.state.onboarding.tutorials[tutorial];
  if (!def || !p) return null;
  return def.steps.find((s) => !p.ticked.includes(s.id)) ?? null;
}

/** The tutorial on the card, if the tips are on. */
export function shownTutorial(ctx: SimContext): string | null {
  const st = ctx.state.onboarding;
  return st.tips ? st.active : null;
}

export function createOnboardingSystem(): System {
  let ctx: SimContext;
  let checkIn = 0;

  const defs = () => ctx.content.onboarding.tutorials;
  const defOf = (id: string) => defs().find((t) => t.id === id);
  const st = () => ctx.state.onboarding;

  /** The waiting tutorial that should take the card next (highest priority, then the first started). */
  function nextWaiting(): string | null {
    let best: TutorialDef | null = null;
    for (const [id, p] of Object.entries(st().tutorials)) {
      const def = defOf(id);
      if (p.status === 'waiting' && def && (!best || def.priority > best.priority)) best = def;
    }
    return best?.id ?? null;
  }

  function promote(): void {
    const next = nextWaiting();
    st().active = next;
    if (next) st().tutorials[next]!.status = 'active';
  }

  function start(def: TutorialDef): void {
    const s = st();
    if (!s.tips || s.intro !== 'seen' || s.tutorials[def.id]) return;
    const current = s.active ? defOf(s.active) : undefined;
    const takes = !current || def.priority > current.priority;
    s.tutorials[def.id] = { status: takes ? 'active' : 'waiting', ticked: [], shown: 0 };
    if (takes) {
      if (current) s.tutorials[current.id]!.status = 'waiting';
      s.active = def.id;
    }
    ctx.events.emit('tutorialStarted', { tutorial: def.id });
  }

  function finish(id: string, status: 'done' | 'skipped'): void {
    const p = st().tutorials[id];
    if (!p || p.status === 'done' || p.status === 'skipped') return;
    p.status = status;
    if (st().active === id) promote();
    ctx.events.emit(status === 'done' ? 'tutorialCompleted' : 'tutorialSkipped', { tutorial: id });
  }

  function tick(def: TutorialDef, step: string): void {
    const p = st().tutorials[def.id]!;
    p.ticked.push(step);
    p.shown = 0;
    const next = currentStep(ctx, def.id);
    ctx.events.emit('tutorialStep', { tutorial: def.id, step, next: next?.id ?? null });
    if (!next) finish(def.id, 'done');
  }

  /** An event ticks the matching steps of every tutorial under way (on the card or waiting). */
  function onEvent(event: string, payload: unknown): void {
    if (!st().tips) return;
    for (const def of defs()) {
      const p = st().tutorials[def.id];
      if (!p || (p.status !== 'active' && p.status !== 'waiting')) continue;
      for (const step of def.steps)
        if ('on' in step && step.on === event && !p.ticked.includes(step.id) && eventAmount(step, payload) > 0 && st().tutorials[def.id]!.status !== 'done') tick(def, step.id);
    }
  }

  /** Fishable water within reach of the farmer. */
  function nearWater(): boolean {
    const p = ctx.state.player;
    if (!ctx.maps.has(p.mapId)) return false;
    const map = ctx.maps.get(p.mapId);
    const r = ctx.content.onboarding.rules.nearWaterTiles;
    const tx = Math.floor(p.x / map.tileSize);
    const ty = Math.floor(p.y / map.tileSize);
    for (let y = ty - r; y <= ty + r; y++) for (let x = tx - r; x <= tx + r; x++) if (waterKindAt(ctx.content, map, { x, y })) return true;
    return false;
  }

  /** The triggers that hold while they are true (what is in hand, where). */
  function checkHeld(): void {
    const item = selectedStack(ctx)?.item;
    if (!item) return;
    for (const def of defs()) {
      if (st().tutorials[def.id]) continue;
      for (const tr of def.triggers) {
        const fits =
          (tr.kind === 'rodNearWater' && !!rodOf(ctx.content, item) && nearWater()) ||
          (tr.kind === 'held' &&
            (tr.items.includes(item) || (!!tr.weapon && heldWeapon(ctx)?.kind === tr.weapon)) &&
            (!tr.maps || tr.maps.includes(ctx.state.player.mapId)));
        if (fits) {
          start(def);
          break;
        }
      }
    }
  }

  /** A save with no record of a tutorial: done if the player already did what it teaches. */
  function didBefore(cond: TutorialDef['doneIf']): boolean {
    const s = ctx.state;
    if (cond === 'fishCaught') return Object.values(s.fishing?.records ?? {}).some((r) => r.caught > 0);
    if (cond === 'gameHunted') return (s.hunting?.kills.length ?? 0) > 0;
    if (cond === 'enemyKilled') return (s.story?.bosses.length ?? 0) > 0 || (s.encyclopedia?.found ?? []).some((e) => ctx.content.enemies.byId.has(e));
    return false;
  }

  return {
    id: 'onboarding',
    init(c) {
      ctx = c;
      ctx.state.onboarding = { intro: 'pending', tips: true, tutorials: {}, active: null };

      // a loaded game never shows the opening again; tutorials it has no record of are done if already lived
      ctx.events.on('stateLoaded', () => {
        const s = st();
        s.intro = 'seen';
        for (const def of defs()) if (!s.tutorials[def.id] && def.doneIf && didBefore(def.doneIf)) s.tutorials[def.id] = { status: 'done', ticked: [], shown: 0 };
        if (s.active && s.tutorials[s.active]?.status !== 'active') s.active = null;
        if (!s.active) promote();
      });

      // every event a step or a trigger listens to
      const events = new Set<string>();
      for (const def of defs()) {
        for (const step of def.steps) if ('on' in step) events.add(step.on);
        for (const tr of def.triggers) if (tr.kind === 'event') events.add(tr.event);
      }
      for (const event of events)
        ctx.events.on(event as keyof EventMap, (payload: unknown) => {
          // triggers first: the same event may start one tutorial and tick another
          if (st().tips)
            for (const def of defs())
              if (!st().tutorials[def.id] && def.triggers.some((tr) => tr.kind === 'event' && tr.event === event && eventAmount(tr, payload) > 0)) start(def);
          onEvent(event, payload);
        });

      ctx.commands.register('finishIntro', ({ skipped }) => {
        if (st().intro === 'seen') return reject('introSeen');
        st().intro = 'seen';
        ctx.events.emit('introFinished', { skipped });
        for (const def of defs()) if (def.triggers.some((tr) => tr.kind === 'intro')) start(def);
        return OK;
      });
      ctx.commands.register('setTips', ({ on }) => {
        st().tips = on;
        return OK;
      });
      ctx.commands.register('skipTutorial', ({ tutorial }) => {
        const id = tutorial ?? st().active;
        const p = id ? st().tutorials[id] : undefined;
        if (!id || !p || (p.status !== 'active' && p.status !== 'waiting')) return reject('noTutorial');
        finish(id, 'skipped');
        return OK;
      });
      ctx.commands.register('resetTutorials', () => {
        st().tutorials = {};
        st().active = null;
        ctx.events.emit('tutorialsReset', {});
        return OK;
      });
    },
    step(c, dt) {
      const s = st();
      if (!s.tips || s.intro !== 'seen') return;
      // a closing tip ticks itself after its time on the card
      const active = s.active ? defOf(s.active) : undefined;
      if (active) {
        const step = currentStep(c, active.id);
        if (step && 'seconds' in step) {
          const p = s.tutorials[active.id]!;
          p.shown += dt;
          if (p.shown >= step.seconds) tick(active, step.id);
        }
      }
      checkIn -= dt;
      if (checkIn > 0) return;
      checkIn = c.content.onboarding.rules.checkEverySeconds;
      checkHeld();
    },
  };
}
