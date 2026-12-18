import { z } from 'zod';
import balanceJson from './balance.json';
import objectsJson from './objects.json';
import worldJson from './world.json';
import { BalanceSchema, ObjectsSchema, WorldSchema, type Content } from './schema';

export type { Balance, Content, ObjectDef, World } from './schema';

export interface RawContent {
  balance: unknown;
  objects: unknown;
  world: unknown;
}

export const bundledContent: RawContent = { balance: balanceJson, objects: objectsJson, world: worldJson };

export class ContentError extends Error {}

function parse<T>(file: string, schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) throw new ContentError(`${file}: ${z.prettifyError(result.error)}`);
  return result.data;
}

/** Validates all content with Zod and checks cross-references. Throws ContentError. */
export function loadContent(raw: RawContent = bundledContent): Content {
  const balance = parse('balance.json', BalanceSchema, raw.balance);
  const objectsFile = parse('objects.json', ObjectsSchema, raw.objects);
  const world = parse('world.json', WorldSchema, raw.world);

  const objects = new Map<string, (typeof objectsFile.objects)[number]>();
  for (const def of objectsFile.objects) {
    if (objects.has(def.id)) throw new ContentError(`objects.json: duplicate id ${def.id}`);
    objects.set(def.id, def);
  }
  const mapIds = new Set(world.maps.map((m) => m.id));
  if (mapIds.size !== world.maps.length) throw new ContentError('world.json: duplicate map id');
  for (const key of ['startMap', 'homeMap'] as const) {
    if (!mapIds.has(world[key])) throw new ContentError(`world.json: ${key} ${world[key]} is not in maps`);
  }
  const t = balance.time;
  if (t.dayEndMinute <= t.dayStartMinute) throw new ContentError('balance.json: dayEndMinute must be after dayStartMinute');
  if ((t.dayEndMinute - t.dayStartMinute) % t.minutesPerTick !== 0)
    throw new ContentError('balance.json: day length must be a multiple of minutesPerTick');
  return { balance, objects, world };
}
