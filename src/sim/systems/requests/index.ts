import type { RequestDef } from '../../../content';
import type { SimContext, System } from '../../core/system';
import { OK, reject, type EventMap } from '../../core/types';
import { resolveItems } from '../crafting';
import { changeMoney } from '../economy';
import { giveItems, takeItems } from '../inventory';
import { addFriendship, isNpcNear, type Dialogue } from '../npcs';
import { calendarOf } from '../time/calendar';

/** offered: waiting for an answer; active: accepted, running; done: handed in; failed: ran out of time. */
export type RequestStatus = 'offered' | 'active' | 'done' | 'failed';

export interface RequestEntry {
  request: string;
  status: RequestStatus;
  /** Day it was offered and the last day it can be handed in. */
  offered: number;
  deadline: number;
  /** Events counted so far (count goals). */
  progress: number;
}

export interface RequestsState {
  /** This week's request per person (replaced by the next week's offers). */
  byNpc: Record<string, RequestEntry>;
  /** The request each person offered last (not offered twice running). */
  last: Record<string, string>;
  completed: number;
  failed: number;
}

declare module '../../core/types' {
  interface GameState {
    requests: RequestsState;
  }
  interface CommandMap {
    /** Take on the request this person offered (in the conversation). */
    acceptRequest: { npc: string };
    /** Hand over what they asked for (or report it done). */
    turnInRequest: { npc: string };
    /** Developer menu: everyone with requests offers this week's now. */
    debugOfferRequests: NoPayload;
  }
  interface EventMap {
    requestOffered: { npc: string; request: string; deadline: number };
    /** The weekly round of offers was made (how many people asked for something). */
    requestsOffered: { count: number };
    requestAccepted: { npc: string; request: string };
    requestProgressed: { npc: string; request: string; progress: number; goal: number };
    requestCompleted: { npc: string; request: string; money: number };
    /** An accepted request ran out of time: friendship lost. */
    requestFailed: { npc: string; request: string; penalty: number };
  }
}

function field(payload: unknown, path: string): unknown {
  let v: unknown = payload;
  for (const part of path.split('.')) {
    if (v === null || typeof v !== 'object') return undefined;
    v = (v as Record<string, unknown>)[part];
  }
  return v;
}

/** How much one event adds to a count goal: 1 if it matches `where` and every `atLeast` (a pike over 60 cm), else 0. */
export function requestEventAmount(goal: { where?: Record<string, string | number | boolean> | undefined; atLeast?: Record<string, number> | undefined }, payload: unknown): number {
  for (const [path, value] of Object.entries(goal.where ?? {})) if (field(payload, path) !== value) return 0;
  for (const [path, min] of Object.entries(goal.atLeast ?? {})) {
    const v = field(payload, path);
    if (typeof v !== 'number' || v < min) return 0;
  }
  return 1;
}

/** Days left to hand it in, today included (0 once past). */
export function requestDaysLeft(ctx: SimContext, entry: RequestEntry): number {
  return Math.max(0, entry.deadline - ctx.state.time.day + 1);
}

/** Can be offered now: in season, and every enemy it names exists (a request about an enemy still to come waits). */
export function isRequestOfferable(ctx: SimContext, r: RequestDef): boolean {
  if (r.seasons && !r.seasons.includes(calendarOf(ctx.state.time.day, ctx.content.balance.time).season)) return false;
  if (r.goal.type === 'count')
    for (const v of Object.values(r.goal.where ?? {})) if (typeof v === 'string' && v.startsWith('enemy.') && !ctx.content.enemies.byId.has(v)) return false;
  return true;
}

/** Everything asked is done: the items are in the bag, or the events were counted. */
export function isRequestReady(ctx: SimContext, npc: string): boolean {
  const e = ctx.state.requests?.byNpc[npc];
  const r = e && ctx.content.requests.get(e.request);
  if (!e || !r || e.status !== 'active') return false;
  if (r.goal.type === 'deliver') return resolveItems(ctx.content, ctx.state.inventory.slots, r.goal.items) !== null;
  return e.progress >= r.goal.count;
}

/** How far along a person's request is, for the Requests panel. */
export function requestProgress(ctx: SimContext, npc: string): { have: number; need: number }[] {
  const e = ctx.state.requests.byNpc[npc];
  const r = e && ctx.content.requests.get(e.request);
  if (!e || !r) return [];
  const g = r.goal;
  if (g.type === 'count') return [{ have: Math.min(e.status === 'done' ? g.count : e.progress, g.count), need: g.count }];
  return g.items.map((input) => {
    let have = 0;
    for (const s of ctx.state.inventory.slots)
      if (s && ('item' in input ? s.item === input.item : ctx.content.items.get(s.item)?.tags?.includes(input.tag))) have += s.count;
    return { have: Math.min(e.status === 'done' ? input.count : have, input.count), need: input.count };
  });
}

/** "!" over someone with a request to offer, "?" over someone whose request can be handed in. */
export function requestMarker(ctx: SimContext, npc: string): 'offer' | 'turnIn' | null {
  const e = ctx.state.requests?.byNpc[npc];
  if (!e) return null;
  if (e.status === 'offered' && requestDaysLeft(ctx, e) > 0) return 'offer';
  return isRequestReady(ctx, npc) ? 'turnIn' : null;
}

/**
 * Weekly requests (quests.json `requests`): each week everyone the player has met asks for something, to be
 * done in a few days. Accepted in conversation, handed in for a reward; running out of time costs friendship.
 */
export function createRequestsSystem(): System {
  let ctx: SimContext;
  const rules = () => ctx.content.requestRules;

  /** The person makes an offer (a template of theirs picked with the seeded RNG, not the same as last time). */
  function offer(npc: string): boolean {
    const s = ctx.state.requests;
    if (s.byNpc[npc]?.status === 'active') return false;
    const all = [...ctx.content.requests.values()].filter((r) => r.giver === npc && isRequestOfferable(ctx, r));
    if (!all.length) return false;
    const fresh = all.length > 1 ? all.filter((r) => r.id !== s.last[npc]) : all;
    const r = ctx.rng.pick(fresh);
    const day = ctx.state.time.day;
    s.byNpc[npc] = { request: r.id, status: 'offered', offered: day, deadline: day + r.days - 1, progress: 0 };
    s.last[npc] = r.id;
    ctx.events.emit('requestOffered', { npc, request: r.id, deadline: day + r.days - 1 });
    return true;
  }

  function givers(): string[] {
    return [...new Set([...ctx.content.requests.values()].map((r) => r.giver))];
  }

  /** Past the last day: accepted ones fail (friendship lost), offers nobody took lapse. */
  function expire(): void {
    const s = ctx.state.requests;
    const day = ctx.state.time.day;
    for (const [npc, e] of Object.entries(s.byNpc)) {
      if (day <= e.deadline) continue;
      if (e.status === 'offered') delete s.byNpc[npc];
      else if (e.status === 'active') {
        e.status = 'failed';
        s.failed++;
        addFriendship(ctx, npc, -rules().penalty);
        ctx.events.emit('requestFailed', { npc, request: e.request, penalty: rules().penalty });
      }
    }
  }

  function talk(npc: string, d: Dialogue): void {
    const e = ctx.state.requests.byNpc[npc];
    const r = e && ctx.content.requests.get(e.request);
    if (!e || !r) return;
    // a quest being offered or handed in comes first: one thing at a time (the box holds four answers)
    if (d.options.length > 1) return;
    const days = requestDaysLeft(ctx, e);
    if (days <= 0) return;
    if (e.status === 'offered') {
      d.lines.push({ key: `requests.${r.id}.offer`, params: { days } });
      d.options.push({ label: 'dialog.request.accept', action: { type: 'acceptRequest', npc }, then: { lines: [{ key: 'requests.accepted', params: { days } }], mood: 'happy' } });
    } else if (e.status === 'active' && isRequestReady(ctx, npc)) {
      d.lines.push({ key: 'requests.ready' });
      d.options.push({
        label: r.goal.type === 'deliver' ? 'dialog.request.give' : 'dialog.request.done',
        action: { type: 'turnInRequest', npc },
        then: { lines: [{ key: 'requests.thanks' }], mood: 'happy' },
      });
    } else if (e.status === 'active' && !d.lines.length) d.lines.push({ key: 'requests.reminder', params: { days } });
  }

  return {
    id: 'requests',
    init(c) {
      ctx = c;
      ctx.state.requests = { byNpc: {}, last: {}, completed: 0, failed: 0 };

      ctx.events.on('npcDialogue', ({ npc, dialogue }) => talk(npc, dialogue));

      ctx.events.on('dayStarted', ({ day }) => {
        expire();
        if (calendarOf(day, ctx.content.balance.time).weekday !== rules().weekday) return;
        // everyone the player has met asks for something this week
        const met = ctx.state.npcs?.talkedDay ?? {};
        const count = givers().filter((npc) => met[npc] !== undefined && offer(npc)).length;
        if (count) ctx.events.emit('requestsOffered', { count });
      });

      // count goals: the events after accepting
      const byEvent = new Map<string, RequestDef[]>();
      for (const r of ctx.content.requests.values()) if (r.goal.type === 'count') byEvent.set(r.goal.event, [...(byEvent.get(r.goal.event) ?? []), r]);
      for (const [event, list] of byEvent)
        ctx.events.on(event as keyof EventMap, (payload: unknown) => {
          for (const [npc, e] of Object.entries(ctx.state.requests.byNpc)) {
            const r = list.find((x) => x.id === e.request);
            if (!r || r.goal.type !== 'count' || e.status !== 'active' || e.progress >= r.goal.count) continue;
            if (!requestEventAmount(r.goal, payload)) continue;
            e.progress++;
            ctx.events.emit('requestProgressed', { npc, request: r.id, progress: e.progress, goal: r.goal.count });
          }
        });

      ctx.commands.register('acceptRequest', ({ npc }) => {
        const e = ctx.state.requests.byNpc[npc];
        if (!e || e.status !== 'offered' || requestDaysLeft(ctx, e) <= 0) return reject('notOffered');
        if (!isNpcNear(ctx, npc)) return reject('tooFar');
        e.status = 'active';
        ctx.events.emit('requestAccepted', { npc, request: e.request });
        return OK;
      });

      ctx.commands.register('turnInRequest', ({ npc }) => {
        const s = ctx.state.requests;
        const e = s.byNpc[npc];
        const r = e && ctx.content.requests.get(e.request);
        if (!e || !r || e.status !== 'active') return reject('notActive');
        if (!isNpcNear(ctx, npc)) return reject('tooFar');
        if (!isRequestReady(ctx, npc)) return reject('notReady');
        if (r.goal.type === 'deliver') takeItems(ctx, resolveItems(ctx.content, ctx.state.inventory.slots, r.goal.items)!);
        e.status = 'done';
        s.completed++;
        if (r.reward.money > 0) changeMoney(ctx, r.reward.money, 'quest');
        if (r.reward.items.length) giveItems(ctx, r.reward.items);
        addFriendship(ctx, npc, r.reward.friendship);
        ctx.events.emit('requestCompleted', { npc, request: r.id, money: r.reward.money });
        return OK;
      });

      ctx.commands.register('debugOfferRequests', () => {
        const count = givers().filter((npc) => offer(npc)).length;
        if (count) ctx.events.emit('requestsOffered', { count });
        return OK;
      });
    },
  };
}
