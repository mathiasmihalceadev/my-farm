import { z } from 'zod';
import balanceJson from './balance.json';
import itemsJson from './items.json';
import objectsJson from './objects.json';
import obstaclesJson from './obstacles.json';
import treesJson from './trees.json';
import worldJson from './world.json';
import { BalanceSchema, ItemsSchema, ObjectsSchema, ObstaclesSchema, TreesSchema, WorldSchema, type Content } from './schema';

export type { Balance, Content, ItemDef, ObjectDef, ObstacleDef, TreeDef, World } from './schema';

export interface RawContent {
  balance: unknown;
  objects: unknown;
  world: unknown;
  items: unknown;
  obstacles: unknown;
  trees: unknown;
}

export const bundledContent: RawContent = {
  balance: balanceJson,
  objects: objectsJson,
  world: worldJson,
  items: itemsJson,
  obstacles: obstaclesJson,
  trees: treesJson,
};

export class ContentError extends Error {}

function parse<T>(file: string, schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) throw new ContentError(`${file}: ${z.prettifyError(result.error)}`);
  return result.data;
}

function byKey<T>(file: string, list: readonly T[], key: (t: T) => string): Map<string, T> {
  const out = new Map<string, T>();
  for (const entry of list) {
    const k = key(entry);
    if (out.has(k)) throw new ContentError(`${file}: duplicate id ${k}`);
    out.set(k, entry);
  }
  return out;
}

/** Validates all content with Zod and checks cross-references. Throws ContentError. */
export function loadContent(raw: RawContent = bundledContent): Content {
  const balance = parse('balance.json', BalanceSchema, raw.balance);
  const objects = byKey('objects.json', parse('objects.json', ObjectsSchema, raw.objects).objects, (o) => o.id);
  const world = parse('world.json', WorldSchema, raw.world);
  const items = byKey('items.json', parse('items.json', ItemsSchema, raw.items).items, (i) => i.id);
  const obstacles = byKey('obstacles.json', parse('obstacles.json', ObstaclesSchema, raw.obstacles).obstacles, (o) => o.object);
  const trees = byKey('trees.json', parse('trees.json', TreesSchema, raw.trees).trees, (t) => t.id);

  const mapIds = new Set(world.maps.map((m) => m.id));
  if (mapIds.size !== world.maps.length) throw new ContentError('world.json: duplicate map id');
  for (const key of ['startMap', 'homeMap'] as const) {
    if (!mapIds.has(world[key])) throw new ContentError(`world.json: ${key} ${world[key]} is not in maps`);
  }
  const t = balance.time;
  if (t.dayEndMinute <= t.dayStartMinute) throw new ContentError('balance.json: dayEndMinute must be after dayStartMinute');
  if ((t.dayEndMinute - t.dayStartMinute) % t.minutesPerTick !== 0)
    throw new ContentError('balance.json: day length must be a multiple of minutesPerTick');

  // Cross-references: every ID used must exist.
  const needItem = (file: string, itemId: string) => {
    if (!items.has(itemId)) throw new ContentError(`${file}: unknown item ${itemId}`);
  };
  const needObject = (file: string, objectId: string) => {
    if (!objects.has(objectId)) throw new ContentError(`${file}: unknown object ${objectId}`);
  };
  for (const item of items.values()) {
    if ((item.category === 'tool') !== !!item.tool) throw new ContentError(`items.json: ${item.id} must have "tool" exactly when its category is tool`);
    if ((item.category === 'food') !== !!item.energy) throw new ContentError(`items.json: ${item.id} must have "energy" exactly when its category is food`);
    if (item.category === 'tool' && (item.maxStack ?? 1) !== 1) throw new ContentError(`items.json: tool ${item.id} cannot stack`);
  }
  const inv = balance.inventory;
  if (inv.hotbarSlots > inv.slots) throw new ContentError('balance.json: inventory.hotbarSlots must not exceed slots');
  for (const s of [...inv.start, ...balance.debug.itemKit]) needItem('balance.json', s.item);
  for (const toolId of Object.keys(balance.tools.energyCost)) {
    needItem('balance.json', toolId);
    if (items.get(toolId)?.category !== 'tool') throw new ContentError(`balance.json: ${toolId} in tools.energyCost is not a tool`);
  }
  if (balance.tools.impactSeconds > balance.tools.swingSeconds) throw new ContentError('balance.json: tools.impactSeconds must be within the swing');
  const r = balance.regrowth;
  if (r.spawnsPerNight.max < r.spawnsPerNight.min) throw new ContentError('balance.json: regrowth.spawnsPerNight max < min');
  for (const o of r.objects) needObject('balance.json', o.object);
  for (const o of obstacles.values()) {
    needObject('obstacles.json', o.object);
    if (o.leaves) needObject('obstacles.json', o.leaves);
    for (const tool of o.tools) if (items.get(tool)?.category !== 'tool') throw new ContentError(`obstacles.json: ${tool} is not a tool`);
    for (const d of o.drops) {
      needItem('obstacles.json', d.item);
      if (d.max < d.min) throw new ContentError(`obstacles.json: ${o.object} drop ${d.item} max < min`);
    }
  }
  for (const tree of trees.values()) {
    needItem('trees.json', tree.seed);
    tree.stages.forEach((s, i) => {
      needObject('trees.json', s.object);
      if (i < tree.stages.length - 1 && !s.days) throw new ContentError(`trees.json: ${tree.id} stage ${i} needs "days"`);
    });
  }
  return { balance, objects, world, items, obstacles, trees };
}

/** Stack limit of an item: tools never stack. */
export function maxStackOf(content: Content, itemId: string): number {
  const def = content.items.get(itemId);
  if (!def) return 0;
  if (def.category === 'tool') return 1;
  return def.maxStack ?? content.balance.inventory.maxStack;
}
