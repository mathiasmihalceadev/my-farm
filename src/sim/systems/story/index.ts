import type { SimContext, System } from '../../core/system';
import { OK, reject } from '../../core/types';

/**
 * Grandfather's journal (v0.4): the pages found, in the order found, and which are still unread.
 * Pages are items of category `page`: given as a reward or picked up, they come here instead of a slot
 * (inventory emits `pickupCollected`). Bosses beaten are kept here too: they end the chapters.
 */
export interface StoryState {
  pages: string[];
  /** Pages and letters not opened yet. */
  unread: string[];
  bosses: string[];
  /** Letters of the vanished people found (v0.4 stage 4), in the order found. */
  letters: string[];
}

declare module '../../core/types' {
  interface GameState {
    story: StoryState;
  }
  interface CommandMap {
    /** The page (or letter) was opened in the journal. */
    readPage: { page: string };
    debugGivePage: { page: string };
  }
  interface EventMap {
    /** A new page went into the journal. `quiet`: given back to an old save, no fanfare. */
    pageFound: { page: string; chapter: string; quiet: boolean };
    /** A chapter's boss was beaten. */
    chapterCompleted: { chapter: string };
    /** A letter of the vanished people went into the journal. */
    letterFound: { letter: string; quiet: boolean };
    /** A page or letter was opened for the first time (v0.4 onboarding: the first day's tip). */
    pageRead: { page: string };
  }
}

export function hasPage(ctx: SimContext, page: string): boolean {
  return ctx.state.story.pages.includes(page);
}

export function bossBeaten(ctx: SimContext, enemy: string): boolean {
  return ctx.state.story.bosses.includes(enemy);
}

/** The chapter the story is in: the first whose boss is not beaten yet (the last when all are). */
export function currentChapter(ctx: SimContext): string {
  const chapters = ctx.content.story.chapters;
  return (chapters.find((c) => !c.boss || !bossBeaten(ctx, c.boss)) ?? chapters[chapters.length - 1]!).id;
}

/** Records a beaten boss (the enemies system calls this when one is calmed). */
export function recordBoss(ctx: SimContext, enemy: string): void {
  const st = ctx.state.story;
  if (st.bosses.includes(enemy)) return;
  st.bosses.push(enemy);
  const chapter = ctx.content.story.chapters.find((c) => c.boss === enemy);
  if (chapter) ctx.events.emit('chapterCompleted', { chapter: chapter.id });
}

export function createStorySystem(): System {
  let ctx: SimContext;

  const chapterOf = (page: string) => ctx.content.story.chapters.find((c) => c.pages.includes(page))?.id ?? '';

  function addPage(page: string, quiet: boolean): boolean {
    const st = ctx.state.story;
    if (st.pages.includes(page) || !ctx.content.story.pages.some((p) => p.id === page)) return false;
    st.pages.push(page);
    if (!quiet) st.unread.push(page);
    ctx.events.emit('pageFound', { page, chapter: chapterOf(page), quiet });
    return true;
  }

  function addLetter(letter: string, quiet: boolean): boolean {
    const st = ctx.state.story;
    if (st.letters.includes(letter) || !ctx.content.story.letters.some((l) => l.id === letter)) return false;
    st.letters.push(letter);
    if (!quiet) st.unread.push(letter);
    ctx.events.emit('letterFound', { letter, quiet });
    return true;
  }

  /**
   * Pages a save made before the journal existed should already have: the start pages and those
   * from place rewards it collected.
   */
  function catchUp(): void {
    for (const p of ctx.content.story.start) addPage(p, true);
    const visited = ctx.state.places?.visited ?? [];
    for (const place of ctx.content.places.values())
      if (visited.includes(place.id))
        for (const r of place.reward?.items ?? []) {
          const cat = ctx.content.items.get(r.item)?.category;
          if (cat === 'page') addPage(r.item, true);
          else if (cat === 'letter') addLetter(r.item, true);
        }
  }

  return {
    id: 'story',
    init(c) {
      ctx = c;
      ctx.state.story = { pages: [], unread: [], bosses: [], letters: [] };
      // a new game: the first page lies in the house (unread, so the journal calls)
      for (const p of ctx.content.story.start) addPage(p, false);
      ctx.events.on('stateLoaded', catchUp);
      ctx.events.on('pickupCollected', ({ item }) => {
        const cat = ctx.content.items.get(item)?.category;
        if (cat === 'page') addPage(item, false);
        else if (cat === 'letter') addLetter(item, false);
      });

      ctx.commands.register('readPage', ({ page }) => {
        const st = ctx.state.story;
        if (!st.pages.includes(page) && !st.letters.includes(page)) return reject('unknownPage');
        const unread = st.unread.includes(page);
        st.unread = st.unread.filter((p) => p !== page);
        if (unread) ctx.events.emit('pageRead', { page });
        return OK;
      });
      ctx.commands.register('debugGivePage', ({ page }) => (addPage(page, false) ? OK : reject('unknownPage')));
    },
  };
}
