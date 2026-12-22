import type { SimContext, System } from '../../core/system';
import { learnRecipe } from '../crafting';
import { changeMoney } from '../economy';
import { giveItems } from '../inventory';
import { heartsOf } from '../npcs';

/** Perks given, as `<npc>@<hearts>`. */
export interface PerksState {
  granted: string[];
}

declare module '../../core/types' {
  interface GameState {
    perks: PerksState;
  }
  interface EventMap {
    /** Friendship reached a perk's hearts: what the person gave (recipes only those newly learned). */
    perkGranted: {
      npc: string;
      hearts: number;
      money: number;
      items: { item: string; count: number }[];
      recipes: string[];
      discount: { shop: string; percent: number } | null;
    };
  }
}

export function perkKey(npc: string, hearts: number): string {
  return `${npc}@${hearts}`;
}

/** Percent off at a shop from the perks given so far (they add up, at most 90). */
export function shopDiscount(ctx: SimContext, shop: string): number {
  const granted = ctx.state.perks?.granted;
  if (!granted?.length) return 0;
  let pct = 0;
  for (const n of ctx.content.npcs.values())
    for (const p of n.perks) if (p.reward.discount?.shop === shop && granted.includes(perkKey(n.id, p.hearts))) pct += p.reward.discount.percent;
  return Math.min(90, pct);
}

/** Friendship with real use (npcs.json `perks`): at so many hearts a person gives something, once. */
export function createPerksSystem(): System {
  let ctx: SimContext;

  function check(npc: string): void {
    const def = ctx.content.npcs.get(npc);
    if (!def?.perks.length) return;
    const hearts = heartsOf(ctx, npc);
    const granted = ctx.state.perks.granted;
    for (const perk of [...def.perks].sort((a, b) => a.hearts - b.hearts)) {
      const key = perkKey(npc, perk.hearts);
      if (perk.hearts > hearts || granted.includes(key)) continue;
      granted.push(key);
      const r = perk.reward;
      if (r.money > 0) changeMoney(ctx, r.money, 'quest');
      if (r.items.length) giveItems(ctx, r.items);
      const recipes = r.recipes.filter((id) => learnRecipe(ctx, id));
      ctx.events.emit('perkGranted', { npc, hearts: perk.hearts, money: r.money, items: r.items.map((i) => ({ ...i })), recipes, discount: r.discount ? { ...r.discount } : null });
    }
  }

  return {
    id: 'perks',
    init(c) {
      ctx = c;
      ctx.state.perks = { granted: [] };
      ctx.events.on('friendshipChanged', ({ npc, delta }) => delta > 0 && check(npc));
      // a save from before perks gets those its friendships already earned, in the morning
      ctx.events.on('dayStarted', () => {
        for (const npc of ctx.content.npcs.keys()) check(npc);
      });
    },
  };
}
