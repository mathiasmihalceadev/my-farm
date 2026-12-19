import type { QuestDef } from '../../../content';
import type { SimContext, System } from '../../core/system';
import { OK, reject, type EventMap } from '../../core/types';
import { learnRecipe, resolveItems } from '../crafting';
import { changeMoney } from '../economy';
import { fitsAll, giveItems, takeItems } from '../inventory';
import { addFriendship, dismissNpc, isNpcNear, summonNpc, type Dialogue, type Line } from '../npcs';
import { eventAmount } from '../tasks';

export interface QuestProgress {
  /** Events counted so far (count goals). */
  progress: number;
  /** The one to find is following the player (escort goals). Not kept across a reload. */
  escorting?: boolean;
}

export interface QuestsState {
  active: Record<string, QuestProgress>;
  /** Completed quests, in order. */
  done: string[];
}

declare module '../../core/types' {
  interface GameState {
    quests: QuestsState;
  }
  interface CommandMap {
    acceptQuest: { quest: string };
    /** Hand over what was asked (or report it done) to the person the quest ends with. */
    turnInQuest: { quest: string };
    /** The one to find starts following the player. */
    escortStart: { quest: string };
    /** Developer menu: finishes a quest (pays the reward). */
    debugCompleteQuest: { quest: string };
  }
  interface EventMap {
    questAccepted: { quest: string; giver: string };
    questProgressed: { quest: string; progress: number; goal: number };
    escortStarted: { quest: string; npc: string };
    questCompleted: { quest: string; giver: string; money: number };
  }
}

/** The person a quest ends with: who gets the items or the one found. */
export function turnInNpc(q: QuestDef): string {
  return (q.goal.type !== 'count' && q.goal.to) || q.giver;
}

export function isQuestActive(ctx: SimContext, quest: string): boolean {
  return !!ctx.state.quests?.active[quest];
}

/** Offered now: not taken, not done, and the quests before it are done. */
export function isQuestAvailable(ctx: SimContext, q: QuestDef): boolean {
  const s = ctx.state.quests;
  return !s.active[q.id] && !s.done.includes(q.id) && q.after.every((a) => s.done.includes(a));
}

/** Everything asked is done and the quest can be handed in (the escorted one must be close to the person). */
export function isQuestReady(ctx: SimContext, q: QuestDef): boolean {
  const p = ctx.state.quests.active[q.id];
  if (!p) return false;
  const g = q.goal;
  if (g.type === 'deliver') return resolveItems(ctx.content, ctx.state.inventory.slots, g.items) !== null;
  if (g.type === 'count') return p.progress >= g.count;
  if (!p.escorting) return false;
  const a = ctx.state.npcs.actors[g.npc];
  const to = ctx.state.npcs.actors[turnInNpc(q)];
  if (!a || !to || a.mapId !== to.mapId) return false;
  return Math.hypot(a.x - to.x, a.y - to.y) <= ctx.content.npcRules.escortReach * 16;
}

/** Progress of a quest for the journal: how much of the goal is done. */
export function questProgress(ctx: SimContext, q: QuestDef): { have: number; need: number }[] {
  const g = q.goal;
  const p = ctx.state.quests.active[q.id];
  if (g.type === 'deliver') {
    return g.items.map((input) => {
      let have = 0;
      for (const s of ctx.state.inventory.slots)
        if (s && ('item' in input ? s.item === input.item : ctx.content.items.get(s.item)?.tags?.includes(input.tag))) have += s.count;
      return { have: Math.min(have, input.count), need: input.count };
    });
  }
  if (g.type === 'count') return [{ have: Math.min(p?.progress ?? 0, g.count), need: g.count }];
  return [{ have: isQuestReady(ctx, q) ? 1 : 0, need: 1 }];
}

/** "!" over someone with a quest to offer, "?" over someone a quest can be handed in to. */
export function questMarker(ctx: SimContext, npc: string): 'offer' | 'turnIn' | null {
  let offer = false;
  for (const q of ctx.content.quests.values()) {
    if (turnInNpc(q) === npc && isQuestReady(ctx, q)) return 'turnIn';
    if (q.giver === npc && isQuestAvailable(ctx, q)) offer = true;
  }
  return offer ? 'offer' : null;
}

/** Quests from people (quests.json): offered in conversation, tracked in the journal, rewarded on hand-in. */
export function createQuestsSystem(): System {
  let ctx: SimContext;
  const quests = () => [...ctx.content.quests.values()];
  const line = (key: string): Line => ({ key });

  function complete(q: QuestDef): void {
    const s = ctx.state.quests;
    if (s.done.includes(q.id)) return;
    delete s.active[q.id];
    s.done.push(q.id);
    const r = q.reward;
    if (r.money > 0) changeMoney(ctx, r.money, 'quest');
    if (r.items.length) giveItems(ctx, r.items);
    for (const recipe of r.recipes) learnRecipe(ctx, recipe);
    addFriendship(ctx, q.giver, r.friendship);
    // the one found goes home with them
    if (q.goal.type === 'escort') dismissNpc(ctx, q.goal.npc);
    ctx.events.emit('questCompleted', { quest: q.id, giver: q.giver, money: r.money });
  }

  /** What a person says about quests: the one found, a hand-in, a reminder, an offer, or thanks once all are done. */
  function talk(npc: string, d: Dialogue): void {
    const all = quests();
    for (const q of all) {
      const p = ctx.state.quests.active[q.id];
      if (!p || q.goal.type !== 'escort' || q.goal.npc !== npc) continue;
      d.lines.push(line(`quests.${q.id}.found`));
      d.mood = 'worried';
      if (!p.escorting) d.options.push({ label: 'dialog.follow', action: { type: 'escortStart', quest: q.id }, then: 'close' });
      return;
    }
    for (const q of all) {
      if (turnInNpc(q) !== npc || !isQuestReady(ctx, q)) continue;
      d.lines.push(line(`quests.${q.id}.progress`));
      d.options.push({
        label: q.goal.type === 'deliver' ? 'dialog.give' : 'dialog.done',
        action: { type: 'turnInQuest', quest: q.id },
        then: { lines: [line(`quests.${q.id}.done`)], mood: 'happy' },
      });
      return;
    }
    for (const q of all) {
      if (q.giver !== npc || !ctx.state.quests.active[q.id]) continue;
      d.lines.push(line(`quests.${q.id}.progress`));
      d.mood = q.goal.type === 'escort' ? 'worried' : 'neutral';
      return;
    }
    const mine = all.filter((q) => q.giver === npc);
    const offer = mine.find((q) => isQuestAvailable(ctx, q));
    if (offer) {
      d.lines.push(line(`quests.${offer.id}.offer`));
      d.mood = offer.goal.type === 'escort' ? 'worried' : 'neutral';
      d.options.push({
        label: 'dialog.accept',
        action: { type: 'acceptQuest', quest: offer.id },
        then: { lines: [line(`npc.${npc}.thanks`)], mood: 'happy' },
      });
      d.options.push({ label: 'dialog.later', action: null, then: 'close' });
      return;
    }
    const def = ctx.content.npcs.get(npc);
    if (mine.length && def && def.after > 0 && mine.every((q) => ctx.state.quests.done.includes(q.id))) {
      d.lines.push(line(`npc.${npc}.after.${((ctx.state.time.day - 1) % def.after) + 1}`));
      d.mood = 'happy';
    }
  }

  return {
    id: 'quests',
    init(c) {
      ctx = c;
      ctx.state.quests = { active: {}, done: [] };

      ctx.events.on('npcDialogue', ({ npc, dialogue }) => talk(npc, dialogue));

      // count goals: the events after accepting
      const byEvent = new Map<string, QuestDef[]>();
      for (const q of ctx.content.quests.values()) {
        if (q.goal.type !== 'count') continue;
        byEvent.set(q.goal.event, [...(byEvent.get(q.goal.event) ?? []), q]);
      }
      for (const [event, list] of byEvent)
        ctx.events.on(event as keyof EventMap, (payload: unknown) => {
          for (const q of list) {
            const p = ctx.state.quests.active[q.id];
            if (!p || q.goal.type !== 'count' || p.progress >= q.goal.count) continue;
            const n = eventAmount(q.goal, payload);
            if (n <= 0) continue;
            p.progress = Math.min(q.goal.count, p.progress + n);
            ctx.events.emit('questProgressed', { quest: q.id, progress: p.progress, goal: q.goal.count });
          }
        });

      ctx.commands.register('acceptQuest', ({ quest }) => {
        const q = ctx.content.quests.get(quest);
        if (!q) return reject('unknownQuest');
        if (!isQuestAvailable(ctx, q)) return reject('notAvailable');
        if (!isNpcNear(ctx, q.giver)) return reject('tooFar');
        if (q.gives.length && !fitsAll(ctx.content, ctx.state.inventory.slots, q.gives)) return reject('noRoom');
        ctx.state.quests.active[q.id] = { progress: 0 };
        if (q.gives.length) giveItems(ctx, q.gives);
        if (q.goal.type === 'escort') summonNpc(ctx, q.goal.npc, q.id);
        ctx.events.emit('questAccepted', { quest: q.id, giver: q.giver });
        return OK;
      });

      ctx.commands.register('turnInQuest', ({ quest }) => {
        const q = ctx.content.quests.get(quest);
        if (!q || !ctx.state.quests.active[quest]) return reject('notActive');
        if (!isNpcNear(ctx, turnInNpc(q))) return reject('tooFar');
        if (!isQuestReady(ctx, q)) return reject('notReady');
        if (q.goal.type === 'deliver') takeItems(ctx, resolveItems(ctx.content, ctx.state.inventory.slots, q.goal.items)!);
        complete(q);
        return OK;
      });

      ctx.commands.register('escortStart', ({ quest }) => {
        const q = ctx.content.quests.get(quest);
        const p = ctx.state.quests.active[quest];
        if (!q || !p || q.goal.type !== 'escort') return reject('notActive');
        if (!isNpcNear(ctx, q.goal.npc)) return reject('tooFar');
        const a = ctx.state.npcs.actors[q.goal.npc]!;
        a.follow = true;
        a.target = null;
        p.escorting = true;
        ctx.events.emit('escortStarted', { quest, npc: q.goal.npc });
        return OK;
      });

      ctx.commands.register('debugCompleteQuest', ({ quest }) => {
        const q = ctx.content.quests.get(quest);
        if (!q) return reject('unknownQuest');
        if (ctx.state.quests.done.includes(quest)) return reject('alreadyDone');
        complete(q);
        return OK;
      });

      // nobody follows after a reload: the one found waits where they were found
      ctx.events.on('stateLoaded', () => {
        for (const p of Object.values(ctx.state.quests.active)) delete p.escorting;
      });
      ctx.events.on('playerTeleported', () => {
        for (const [id, p] of Object.entries(ctx.state.quests.active)) {
          const q = ctx.content.quests.get(id);
          if (q?.goal.type === 'escort' && p.escorting && !ctx.state.npcs.actors[q.goal.npc]?.follow) delete p.escorting;
        }
      });
    },
  };
}
