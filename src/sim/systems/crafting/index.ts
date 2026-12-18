import type { Content, RecipeDef } from '../../../content';
import type { SimContext, System } from '../../core/system';
import { OK, reject } from '../../core/types';
import { countOf, fitsAll, giveItems, removeFromSlots, takeItems, type ItemStack } from '../inventory';

declare module '../../core/types' {
  interface CommandMap {
    /** Crafting tab: turn a recipe's inputs into its output. All recipes are known from the start. */
    craft: { recipe: string };
  }
  interface EventMap {
    itemCrafted: { recipe: string; item: string; count: number };
  }
}

/** Why the recipe cannot be crafted from these slots, or null if it can. */
export function craftProblem(content: Content, slots: readonly (ItemStack | null)[], recipe: RecipeDef): 'missingInputs' | 'noRoom' | null {
  if (recipe.inputs.some((i) => countOf(slots, i.item) < i.count)) return 'missingInputs';
  // The output must fit once the inputs are gone (they may free a slot).
  const after = slots.map((s) => (s ? { ...s } : null));
  for (const i of recipe.inputs) removeFromSlots(after, i.item, i.count);
  return fitsAll(content, after, [recipe.output]) ? null : 'noRoom';
}

/** Crafting from inventory materials with the recipes in recipes.json. */
export function createCraftingSystem(): System {
  let ctx: SimContext;
  return {
    id: 'crafting',
    init(c) {
      ctx = c;
      ctx.commands.register('craft', ({ recipe: id }) => {
        const recipe = ctx.content.recipes.get(id);
        if (!recipe) return reject('unknownRecipe');
        const problem = craftProblem(ctx.content, ctx.state.inventory.slots, recipe);
        if (problem) return reject(problem);
        takeItems(ctx, recipe.inputs);
        giveItems(ctx, [recipe.output]);
        ctx.events.emit('itemCrafted', { recipe: id, item: recipe.output.item, count: recipe.output.count });
        return OK;
      });
    },
  };
}
