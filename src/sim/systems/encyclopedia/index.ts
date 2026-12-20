import type { SimContext, System } from '../../core/system';
import { changeMoney } from '../economy';
import { giveItems } from '../inventory';

export interface EncyclopediaState {
  /** Entries found (items) or seen (wild animals), in the order they came. */
  found: string[];
  /** Categories whose reward was given. */
  done: string[];
}

declare module '../../core/types' {
  interface CommandMap {
    /** Developer menu and tests: every entry found. */
    debugFillEncyclopedia: NoPayload;
  }
  interface GameState {
    encyclopedia: EncyclopediaState;
  }
  interface EventMap {
    encyclopediaEntry: { entry: string; category: string; found: number; total: number };
    encyclopediaCompleted: { category: string; money: number; items: { item: string; count: number }[] };
  }
}

/** The category an entry belongs to, if any. */
export function categoryOf(ctx: SimContext, entry: string): string | null {
  return ctx.content.encyclopedia.find((c) => c.entries.includes(entry))?.id ?? null;
}

/**
 * The encyclopedia: mushrooms and plants gathered, fish caught (with the biggest catch, kept by
 * fishing) and wild animals seen. A full category gives its reward once.
 */
export function createEncyclopediaSystem(): System {
  let ctx: SimContext;

  function note(entry: string): void {
    const st = ctx.state.encyclopedia;
    if (st.found.includes(entry)) return;
    const cat = ctx.content.encyclopedia.find((c) => c.entries.includes(entry));
    if (!cat) return;
    st.found.push(entry);
    const found = cat.entries.filter((e) => st.found.includes(e)).length;
    ctx.events.emit('encyclopediaEntry', { entry, category: cat.id, found, total: cat.entries.length });
    if (found < cat.entries.length || st.done.includes(cat.id)) return;
    st.done.push(cat.id);
    if (cat.reward.money > 0) changeMoney(ctx, cat.reward.money, 'reward');
    if (cat.reward.items.length) giveItems(ctx, cat.reward.items);
    ctx.events.emit('encyclopediaCompleted', { category: cat.id, money: cat.reward.money, items: cat.reward.items });
  }

  return {
    id: 'encyclopedia',
    init(c) {
      ctx = c;
      ctx.state.encyclopedia = { found: [], done: [] };
      ctx.events.on('itemsGained', (e) => note(e.item));
      ctx.events.on('wildSeen', (e) => note(e.species));
      ctx.events.on('enemyKilled', (e) => note(e.enemy));
      ctx.commands.register('debugFillEncyclopedia', () => {
        for (const cat of ctx.content.encyclopedia) for (const e of cat.entries) note(e);
        return { ok: true };
      });
    },
  };
}
