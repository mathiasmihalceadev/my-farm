import type { Content, RecipeDef } from '../../../content';
import type { SimContext, System } from '../../core/system';
import { OK, reject } from '../../core/types';
import { fitsAll, giveItems, removeFromSlots, takeItems, type ItemStack } from '../inventory';

export interface CraftingState {
  /** Locked recipes learned so far (quest rewards). */
  known: string[];
}

declare module '../../core/types' {
  interface GameState {
    crafting: CraftingState;
  }
  interface CommandMap {
    /** Crafting tab: turn a recipe's inputs into its output. All recipes are known from the start. */
    craft: { recipe: string };
  }
  interface EventMap {
    itemCrafted: { recipe: string; item: string; count: number };
    recipeLearned: { recipe: string };
  }
}

export type CraftProblem = 'missingInputs' | 'noRoom';

/** Recipes are known from the start unless locked; locked ones are learned (quest rewards). */
export function isRecipeKnown(ctx: SimContext, recipe: RecipeDef): boolean {
  return !recipe.locked || (ctx.state.crafting?.known.includes(recipe.id) ?? false);
}

/** Learns a locked recipe. Returns false if it was already known. */
export function learnRecipe(ctx: SimContext, id: string): boolean {
  const recipe = ctx.content.recipes.get(id);
  if (!recipe || isRecipeKnown(ctx, recipe)) return false;
  ctx.state.crafting.known.push(id);
  ctx.events.emit('recipeLearned', { recipe: id });
  return true;
}

/** Items that count for a tag input (`{ tag: 'fish' }`). */
export function hasTag(content: Content, item: string, tag: string): boolean {
  return content.items.get(item)?.tags?.includes(tag) ?? false;
}

/** Any items given as `{ item }` or `{ tag }` inputs, resolved from these slots (cheapest first for tags); null if missing. */
export function resolveItems(content: Content, slots: readonly (ItemStack | null)[], inputs: RecipeDef['inputs']): { item: string; count: number }[] | null {
  return resolveInputs(content, slots, { inputs });
}

/**
 * The items a recipe would take from these slots: exact inputs first, then tag inputs from the cheapest
 * matching items (by sell price), so cooking "any fish" never eats the best catch. Null if something is missing.
 */
export function resolveInputs(content: Content, slots: readonly (ItemStack | null)[], recipe: Pick<RecipeDef, 'inputs'>): { item: string; count: number }[] | null {
  const left = new Map<string, number>();
  for (const s of slots) if (s) left.set(s.item, (left.get(s.item) ?? 0) + s.count);
  const used = new Map<string, number>();
  const take = (item: string, n: number) => {
    left.set(item, (left.get(item) ?? 0) - n);
    used.set(item, (used.get(item) ?? 0) + n);
  };
  for (const input of recipe.inputs) {
    if (!('item' in input)) continue;
    if ((left.get(input.item) ?? 0) < input.count) return null;
    take(input.item, input.count);
  }
  const price = (item: string) => content.items.get(item)?.sellPrice ?? 0;
  for (const input of recipe.inputs) {
    if (!('tag' in input)) continue;
    let need = input.count;
    const candidates = [...left.entries()]
      .filter(([item, n]) => n > 0 && hasTag(content, item, input.tag))
      .sort((a, b) => price(a[0]) - price(b[0]) || (a[0] < b[0] ? -1 : 1));
    for (const [item, n] of candidates) {
      const k = Math.min(n, need);
      take(item, k);
      need -= k;
      if (need === 0) break;
    }
    if (need > 0) return null;
  }
  return [...used].map(([item, count]) => ({ item, count }));
}

/** How many of the items a recipe input asks for are in these slots (any item with the tag for tag inputs). */
export function inputCount(content: Content, slots: readonly (ItemStack | null)[], input: RecipeDef['inputs'][number]): number {
  let n = 0;
  for (const s of slots) if (s && ('item' in input ? s.item === input.item : hasTag(content, s.item, input.tag))) n += s.count;
  return n;
}

/** Why the recipe cannot be crafted from these slots, or null if it can. */
export function craftProblem(content: Content, slots: readonly (ItemStack | null)[], recipe: RecipeDef): CraftProblem | null {
  const inputs = resolveInputs(content, slots, recipe);
  if (!inputs) return 'missingInputs';
  // The output must fit once the inputs are gone (they may free a slot).
  const after = slots.map((s) => (s ? { ...s } : null));
  for (const i of inputs) removeFromSlots(after, i.item, i.count);
  return fitsAll(content, after, [recipe.output]) ? null : 'noRoom';
}

/** Takes a recipe's inputs from the inventory and gives its output (crafting tab and cooking stations). */
export function makeRecipe(ctx: SimContext, recipe: RecipeDef): CraftProblem | null {
  const problem = craftProblem(ctx.content, ctx.state.inventory.slots, recipe);
  if (problem) return problem;
  takeItems(ctx, resolveInputs(ctx.content, ctx.state.inventory.slots, recipe)!);
  giveItems(ctx, [recipe.output]);
  ctx.events.emit('itemCrafted', { recipe: recipe.id, item: recipe.output.item, count: recipe.output.count });
  return null;
}

/** Crafting from inventory materials with the recipes in recipes.json (station recipes are cooked at their station). */
export function createCraftingSystem(): System {
  let ctx: SimContext;
  return {
    id: 'crafting',
    init(c) {
      ctx = c;
      ctx.state.crafting = { known: [] };
      ctx.commands.register('craft', ({ recipe: id }) => {
        const recipe = ctx.content.recipes.get(id);
        if (!recipe) return reject('unknownRecipe');
        if (recipe.station) return reject('needsStation');
        if (!isRecipeKnown(ctx, recipe)) return reject('notLearned');
        const problem = makeRecipe(ctx, recipe);
        return problem ? reject(problem) : OK;
      });
    },
  };
}
