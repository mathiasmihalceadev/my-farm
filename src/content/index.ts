import { z } from 'zod';
import balanceJson from './balance.json';
import itemsJson from './items.json';
import objectsJson from './objects.json';
import obstaclesJson from './obstacles.json';
import treesJson from './trees.json';
import cropsJson from './crops.json';
import worldJson from './world.json';
import recipesJson from './recipes.json';
import shopJson from './shop.json';
import buildingJson from './building.json';
import tasksJson from './tasks.json';
import animalsJson from './animals.json';
import regionsJson from './regions.json';
import fishingJson from './fishing.json';
import cookingJson from './cooking.json';
import npcsJson from './npcs.json';
import questsJson from './quests.json';
import placesJson from './places.json';
import beesJson from './bees.json';
import surprisesJson from './surprises.json';
import wildlifeJson from './wildlife.json';
import encyclopediaJson from './encyclopedia.json';
import weaponsJson from './weapons.json';
import enemiesJson from './enemies.json';
import storyJson from './story.json';
import spotsJson from './spots.json';
import folkloreJson from './folklore.json';
import heartJson from './heart.json';
import undergroundJson from './underground.json';
import onboardingJson from './onboarding.json';
import {
  AnimalsSchema,
  CookingSchema,
  NpcsSchema,
  BeesSchema,
  SurprisesSchema,
  WildlifeSchema,
  EncyclopediaSchema,
  WeaponsSchema,
  EnemiesSchema,
  PlacesSchema,
  QuestsSchema,
  FishingSchema,
  RegionsSchema,
  BalanceSchema,
  StorySchema,
  UndergroundSchema,
  OnboardingSchema,
  SpotsSchema,
  FolkloreSchema,
  HeartSchema,
  OLD_FOREST_LOTS,
  BuildingSchema,
  CropsSchema,
  ItemsSchema,
  ObjectsSchema,
  ObstaclesSchema,
  RecipesSchema,
  ShopsSchema,
  TasksSchema,
  TreesSchema,
  WorldSchema,
  itemId,
  type Content,
  type MapMood,
} from './schema';

export type { NpcActivity, NpcStop, RequestDef, RequestRules } from './schema';
export type { OnboardingDef, TutorialDef } from './schema';
export type { FolkloreDef, SpotsDef, StoryDef, AnimalDef, AnimalsDef, Balance, BeesDef, SurpriseDef, WildSpeciesDef, MapMood, WeaponDef, EnemyDef, NestDef, CookingDef, PlaceDef, PlacesDef, NpcDef, NpcsDef, QuestDef, SpotKind, FishDef, FishingDef, RecipeInput, BiomeDef, RegionDef, BuildingDef, Content, CropDef, ItemDef, ObjectDef, ObstacleDef, RecipeDef, ShopDef, TaskDef, TreeDef, World } from './schema';

export interface RawContent {
  balance: unknown;
  objects: unknown;
  world: unknown;
  items: unknown;
  obstacles: unknown;
  trees: unknown;
  crops: unknown;
  recipes: unknown;
  shop: unknown;
  building: unknown;
  tasks: unknown;
  animals: unknown;
  regions: unknown;
  fishing: unknown;
  cooking: unknown;
  npcs: unknown;
  quests: unknown;
  places: unknown;
  bees: unknown;
  surprises: unknown;
  wildlife: unknown;
  encyclopedia: unknown;
  weapons: unknown;
  enemies: unknown;
  story: unknown;
  spots: unknown;
  /** v0.4 stage 4 (optional: older test fixtures leave it out and get the defaults). */
  folklore?: unknown;
  heart?: unknown;
  /** v0.4 stage 5 (optional like folklore). */
  underground?: unknown;
  /** v0.4 onboarding (optional: the bundled file when left out). */
  onboarding?: unknown;
}

export const bundledContent: RawContent = {
  balance: balanceJson,
  objects: objectsJson,
  world: worldJson,
  items: itemsJson,
  obstacles: obstaclesJson,
  trees: treesJson,
  crops: cropsJson,
  recipes: recipesJson,
  shop: shopJson,
  building: buildingJson,
  tasks: tasksJson,
  animals: animalsJson,
  regions: regionsJson,
  fishing: fishingJson,
  cooking: cookingJson,
  npcs: npcsJson,
  quests: questsJson,
  places: placesJson,
  bees: beesJson,
  surprises: surprisesJson,
  wildlife: wildlifeJson,
  encyclopedia: encyclopediaJson,
  weapons: weaponsJson,
  enemies: enemiesJson,
  story: storyJson,
  spots: spotsJson,
  folklore: folkloreJson,
  heart: heartJson,
  underground: undergroundJson,
  onboarding: onboardingJson,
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
  const crops = byKey('crops.json', parse('crops.json', CropsSchema, raw.crops).crops, (c) => c.id);
  const recipes = byKey('recipes.json', parse('recipes.json', RecipesSchema, raw.recipes).recipes, (r) => r.id);
  const shops = byKey('shop.json', parse('shop.json', ShopsSchema, raw.shop).shops, (s) => s.id);
  const building = parse('building.json', BuildingSchema, raw.building);
  const tasks = byKey('tasks.json', parse('tasks.json', TasksSchema, raw.tasks).tasks, (t) => t.id);
  const animalsFile = parse('animals.json', AnimalsSchema, raw.animals);
  const animals = byKey('animals.json', animalsFile.animals, (a) => a.id);
  const animalHomes = byKey('animals.json', animalsFile.homes, (h) => h.object);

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
    if (item.category === 'food' && !item.energy) throw new ContentError(`items.json: food ${item.id} needs "energy"`);
    if (item.energy && item.category !== 'food' && item.category !== 'crop' && item.category !== 'fish')
      throw new ContentError(`items.json: only food, crops and fish can have "energy" (${item.id})`);
    if (item.tool?.action === 'water' && !item.tool.capacity) throw new ContentError(`items.json: watering tool ${item.id} needs "capacity"`);
    if (item.category === 'tool' && (item.maxStack ?? 1) !== 1) throw new ContentError(`items.json: tool ${item.id} cannot stack`);
    if (item.tool?.base) {
      const base = items.get(item.tool.base)?.tool;
      if (!base || base.base) throw new ContentError(`items.json: ${item.id} upgrades ${item.tool.base}, which is not a basic tool`);
      if (base.action !== item.tool.action || base.animation !== item.tool.animation)
        throw new ContentError(`items.json: ${item.id} must work like ${item.tool.base} (same action and animation)`);
    }
  }
  const inv = balance.inventory;
  if (inv.hotbarSlots > inv.slots) throw new ContentError('balance.json: inventory.hotbarSlots must not exceed slots');
  const d = balance.debug;
  for (const s of [...inv.start, ...d.itemKit, ...d.seedKit, ...d.saplingKit, ...d.placeableKit]) needItem('balance.json', s.item);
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
    if (tree.fruit) needItem('trees.json', tree.fruit.item);
    tree.stages.forEach((s, i) => {
      needObject('trees.json', s.object);
      if (i < tree.stages.length - 1 && !s.days) throw new ContentError(`trees.json: ${tree.id} stage ${i} needs "days"`);
    });
  }
  const seeds = new Set<string>();
  for (const crop of crops.values()) {
    needItem('crops.json', crop.seed);
    if (items.get(crop.seed)?.category !== 'seed') throw new ContentError(`crops.json: ${crop.id} seed ${crop.seed} is not a seed item`);
    if (seeds.has(crop.seed)) throw new ContentError(`crops.json: seed ${crop.seed} is used by two crops`);
    seeds.add(crop.seed);
    for (const h of crop.harvest) needItem('crops.json', h.item);
    const st = crop.stageStarts;
    if (st[0] !== 0 || st.some((d, i) => i > 0 && d <= st[i - 1]!) || st[st.length - 1]! >= crop.days)
      throw new ContentError(`crops.json: ${crop.id} stageStarts must start at 0, ascend and stay below days`);
    // After a harvest a regrowing crop goes back to the stage before ready.
    if (crop.regrowDays !== undefined && crop.days - crop.regrowDays < st[st.length - 1]!)
      throw new ContentError(`crops.json: ${crop.id} regrowDays must leave the crop in its last stage before ready`);
  }
  for (const o of objects.values()) {
    if (o.item) needItem('objects.json', o.item);
  }
  const tags = new Set([...items.values()].flatMap((i) => i.tags ?? []));
  for (const r of recipes.values()) {
    needItem('recipes.json', r.output.item);
    for (const input of r.inputs) {
      if ('item' in input) needItem('recipes.json', input.item);
      else if (!tags.has(input.tag)) throw new ContentError(`recipes.json: ${r.id} uses tag "${input.tag}", which no item has`);
    }
  }
  for (const shop of shops.values()) {
    if (shop.object) needObject('shop.json', shop.object);
    if (!(shop.object && shop.zone) && !shop.npc) throw new ContentError(`shop.json: ${shop.id} needs "object" and "zone", or "npc"`);
    if (shop.closeMinute <= shop.openMinute) throw new ContentError(`shop.json: ${shop.id} must close after it opens`);
    for (const item of shop.stock) {
      needItem('shop.json', item);
      if (items.get(item)?.buyPrice === undefined) throw new ContentError(`shop.json: ${item} has no buyPrice`);
    }
  }
  const placedItems = new Set<string>();
  const placedOnce = (item: string) => {
    needItem('building.json', item);
    if (items.get(item)?.category !== 'placeable') throw new ContentError(`building.json: ${item} is not a placeable item`);
    if (placedItems.has(item)) throw new ContentError(`building.json: ${item} is placed twice`);
    placedItems.add(item);
  };
  for (const p of building.placeables) {
    placedOnce(p.item);
    needObject('building.json', p.object);
    if (objects.get(p.object)?.item !== p.item) throw new ContentError(`building.json: object ${p.object} must have "item": "${p.item}"`);
  }
  const pathIds = new Set<string>();
  for (const p of building.paths) {
    placedOnce(p.item);
    if (pathIds.has(p.id)) throw new ContentError(`building.json: duplicate path ${p.id}`);
    pathIds.add(p.id);
  }
  for (const t of [...building.pickupTools, ...building.pathRemoveTools])
    if (items.get(t)?.category !== 'tool') throw new ContentError(`building.json: ${t} is not a tool`);
  for (const g of building.gates) {
    needObject('building.json', g.closed);
    needObject('building.json', g.open);
    if (objects.get(g.open)?.solid) throw new ContentError(`building.json: open gate ${g.open} must not be solid`);
  }
  for (const c of building.chests) needObject('building.json', c.object);
  // Content IDs in task filters must exist (a typo would make a task impossible).
  for (const task of tasks.values())
    for (const value of Object.values(task.goal.where ?? {})) {
      if (typeof value !== 'string') continue;
      if (itemId.safeParse(value).success) needItem('tasks.json', value);
      else if (value.startsWith('object.')) needObject('tasks.json', value);
    }
  // Animals: homes are objects, every animal has a home kind, an item sold at the cart and products that exist.
  const kinds = new Set(animalHomes.size ? [...animalHomes.values()].map((h) => h.kind) : []);
  for (const h of animalHomes.values()) needObject('animals.json', h.object);
  needItem('animals.json', animalsFile.rules.feed);
  for (const a of animals.values()) {
    if (!kinds.has(a.home)) throw new ContentError(`animals.json: ${a.id} lives in "${a.home}", which no home provides`);
    needItem('animals.json', a.id);
    if (items.get(a.id)?.category !== 'animal') throw new ContentError(`animals.json: item ${a.id} must have category "animal"`);
    for (const v of a.variants) needItem('animals.json', v.product);
  }
  for (const item of items.values())
    if (item.category === 'animal' && !animals.has(item.id)) throw new ContentError(`items.json: animal item ${item.id} has no entry in animals.json`);
  // Regions: biomes exist, everything a biome places is an object; links point at maps that exist.
  const regionsFile = parse('regions.json', RegionsSchema, raw.regions);
  const biomes = byKey('regions.json', regionsFile.biomes, (b) => b.id);
  const regions = byKey('regions.json', regionsFile.regions, (r) => r.id);
  for (const r of regions.values()) {
    if (!biomes.has(r.biome)) throw new ContentError(`regions.json: ${r.id} uses unknown biome ${r.biome}`);
    if (world.maps.some((m) => m.id === r.id)) throw new ContentError(`regions.json: ${r.id} is also a drawn map in world.json`);
  }
  for (const b of biomes.values()) {
    for (const [o] of b.trees.types) needObject('regions.json', o);
    for (const s of b.scatter) needObject('regions.json', s.object);
    for (const z of Object.values(b.trees.zones)) for (const [o] of z?.types ?? []) needObject('regions.json', o);
    for (const f of b.forage?.entries ?? []) {
      needObject('regions.json', f.object);
      if (!items.has(f.item)) throw new ContentError(`regions.json: forage ${f.object} gives unknown item ${f.item}`);
    }
    // the old Codru's own objects (v0.4 stage 6)
    const of = b.oldForest?.objects;
    if (of) {
      for (const o of [of.cauldron, ...of.giants.map(([g]) => g), ...of.trees.map(([t]) => t), ...of.scatter.map((x) => x.object)]) needObject('regions.json', o);
    }
    // the village's own objects (v0.4 stage 4)
    for (const v of Object.values(b.village?.objects ?? {})) {
      if (typeof v === 'string') needObject('regions.json', v);
      else if (Array.isArray(v)) for (const [o] of v) needObject('regions.json', o);
    }
  }
  const allMaps = new Set([...world.maps.map((m) => m.id), ...regions.keys()]);
  // Cooking: stations are objects with a lit look that picks up as the same item; recipes name stations that exist.
  const cooking = parse('cooking.json', CookingSchema, raw.cooking);
  const stations = byKey('cooking.json', cooking.stations, (s) => s.id);
  for (const st of stations.values()) {
    needObject('cooking.json', st.object);
    if (st.lit) {
      needObject('cooking.json', st.lit);
      if (objects.get(st.object)?.item !== objects.get(st.lit)?.item) throw new ContentError(`cooking.json: ${st.lit} must pick up as the same item as ${st.object}`);
    }
  }
  for (const r of recipes.values()) if (r.station && !stations.has(r.station)) throw new ContentError(`recipes.json: ${r.id} uses unknown station ${r.station}`);
  // Fishing: rods are fishing tools, every fish and junk item exists, every kind of water a fish needs is defined.
  const fishing = parse('fishing.json', FishingSchema, raw.fishing);
  const fish = byKey('fishing.json', fishing.fish, (f) => f.item);
  const rf = fishing.rules;
  needItem('fishing.json', rf.bait);
  if (rf.biteSeconds[1] < rf.biteSeconds[0]) throw new ContentError('fishing.json: biteSeconds max < min');
  const rodItems = new Set(fishing.rods.map((r) => r.item));
  for (const item of items.values())
    if ((item.tool?.action === 'fish') !== rodItems.has(item.id)) throw new ContentError(`fishing.json / items.json: ${item.id} must be in "rods" exactly when its tool action is "fish"`);
  const waterKinds = new Set<string>();
  for (const w of fishing.waters) {
    if (w.map && !allMaps.has(w.map)) throw new ContentError(`fishing.json: water on unknown map ${w.map}`);
    waterKinds.add(w.kind);
  }
  for (const f of fish.values()) {
    needItem('fishing.json', f.item);
    if (items.get(f.item)?.category !== 'fish') throw new ContentError(`fishing.json: ${f.item} must have category "fish"`);
    if (f.size[1] < f.size[0]) throw new ContentError(`fishing.json: ${f.item} size max < min`);
    for (const s of f.spots) for (const k of s.waters) if (!waterKinds.has(k)) throw new ContentError(`fishing.json: ${f.item} bites in "${k}", which no water is`);
  }
  for (const j of fishing.junk) needItem('fishing.json', j.item);
  // People and quests: places on maps that exist, quests between people that exist, rewards that exist.
  const npcsFile = parse('npcs.json', NpcsSchema, raw.npcs);
  const npcs = byKey('npcs.json', npcsFile.npcs, (n) => n.id);
  for (const n of npcs.values()) {
    if (!regions.has(n.map)) throw new ContentError(`npcs.json: ${n.id} lives on ${n.map}, which is not a generated region`);
    if (n.prop) needObject('npcs.json', n.prop.object);
  }
  for (const shop of shops.values()) if (shop.npc && !npcs.has(shop.npc)) throw new ContentError(`shop.json: ${shop.id} is kept by unknown ${shop.npc}`);
  const questsFile = parse('quests.json', QuestsSchema, raw.quests);
  const quests = byKey('quests.json', questsFile.quests, (q) => q.id);
  const requests = byKey('quests.json', questsFile.requests, (r) => r.id);
  const needNpc = (q: string, npc: string) => {
    if (!npcs.has(npc)) throw new ContentError(`quests.json: ${q} names unknown ${npc}`);
  };
  // Places: their objects exist, generated ones are on regions, drawn ones on drawn maps, links point at places.
  const placesFile = parse('places.json', PlacesSchema, raw.places);
  const places = byKey('places.json', placesFile.places, (p) => p.id);
  for (const p of places.values()) {
    needObject('places.json', p.object);
    if (p.becomes) needObject('places.json', p.becomes);
    if (p.spot && !regions.has(p.map)) throw new ContentError(`places.json: ${p.id} has a spot but ${p.map} is not a generated region`);
    if (!p.spot && !world.maps.some((m) => m.id === p.map)) throw new ContentError(`places.json: ${p.id} is drawn on ${p.map}, which is not a drawn map`);
    for (const s of [...(p.reward?.items ?? []), ...(p.cost ?? [])]) needItem('places.json', s.item);
    for (const [i] of p.nightly ?? []) needItem('places.json', i);
    for (const i of [p.key, p.revealedBy]) if (i) needItem('places.json', i);
    if (p.to?.place && !placesFile.places.some((o) => o.id === p.to!.place)) throw new ContentError(`places.json: ${p.id} leads to unknown ${p.to.place}`);
    if (p.to?.map && !allMaps.has(p.to.map)) throw new ContentError(`places.json: ${p.id} leads to unknown map ${p.to.map}`);
    if (p.kind === 'repair' && (!p.becomes || !p.cost)) throw new ContentError(`places.json: repair ${p.id} needs "becomes" and "cost"`);
    if (p.kind === 'chest' && (!p.key || !p.becomes)) throw new ContentError(`places.json: chest ${p.id} needs "key" and "becomes"`);
    if (p.kind === 'gate' && (!p.key || !p.becomes)) throw new ContentError(`places.json: gate ${p.id} needs "key" and "becomes"`);
    const onLot = p.spot?.where === 'village' || p.spot?.where === 'oldForest';
    if (onLot !== !!p.spot?.lot) throw new ContentError(`places.json: ${p.id} needs a lot exactly when it stands in the village or the old Codru`);
    if (p.spot?.where === 'oldForest' && (!biomes.get(regions.get(p.map)!.biome)!.oldForest || !(OLD_FOREST_LOTS as readonly string[]).includes(p.spot.lot!)))
      throw new ContentError(`places.json: ${p.id} stands on ${p.spot.lot}, which the old Codru of ${p.map} does not have`);
    if (p.spot?.where === 'village' && (OLD_FOREST_LOTS as readonly string[]).includes(p.spot.lot!)) throw new ContentError(`places.json: ${p.id}: ${p.spot.lot} is not a village lot`);
    if (p.spot?.where === 'village' && !biomes.get(regions.get(p.map)!.biome)!.village) throw new ContentError(`places.json: ${p.id} stands in the village, but ${p.map} has none`);
  }
  const lots = new Set<string>();
  for (const p of places.values())
    if (p.spot?.lot) {
      if (lots.has(`${p.map}:${p.spot.lot}`)) throw new ContentError(`places.json: two places on the village lot ${p.spot.lot}`);
      lots.add(`${p.map}:${p.spot.lot}`);
    }
  for (const r of placesFile.relics.items) needItem('places.json', r);
  for (const [o] of placesFile.cave.ores) needObject('places.json', o);
  if (!allMaps.has(placesFile.cave.map)) throw new ContentError(`places.json: cave map ${placesFile.cave.map} is unknown`);
  // Bees and surprises: their objects, items and crops exist.
  const bees = parse('bees.json', BeesSchema, raw.bees);
  for (const o of [bees.hive.empty, bees.hive.active, bees.hive.full, bees.wildHive.object]) needObject('bees.json', o);
  for (const i of [bees.hive.colony, bees.wax.item, bees.wildHive.honeycomb.item, bees.wildHive.swarmBox, bees.wildHive.colony]) needItem('bees.json', i);
  for (const h of bees.honeys) {
    needItem('bees.json', h.item);
    for (const o of h.objects ?? []) needObject('bees.json', o);
    for (const c of h.crops ?? []) if (!crops.has(c)) throw new ContentError(`bees.json: unknown crop ${c}`);
  }
  if (bees.honeys[bees.honeys.length - 1]!.objects || bees.honeys[bees.honeys.length - 1]!.crops) throw new ContentError('bees.json: the last honey must have no condition');
  const surprises = byKey('surprises.json', parse('surprises.json', SurprisesSchema, raw.surprises).surprises, (s) => s.id);
  for (const s of surprises.values()) {
    needObject('surprises.json', s.object);
    if (!regions.has(s.map)) throw new ContentError(`surprises.json: ${s.id} is on ${s.map}, which is not a generated region`);
    for (const i of s.reward?.items ?? []) needItem('surprises.json', i.item);
  }
  // Wildlife and the encyclopedia: regions, drops and entries exist.
  const wildFile = parse('wildlife.json', WildlifeSchema, raw.wildlife);
  const species = byKey('wildlife.json', wildFile.species, (s) => s.id);
  for (const r of wildFile.rules.regions) if (!regions.has(r)) throw new ContentError(`wildlife.json: ${r} is not a generated region`);
  for (const s of species.values()) {
    if (s.drop) needItem('wildlife.json', s.drop);
    for (const [a, b] of s.hours) if (b <= a || b > 1440) throw new ContentError(`wildlife.json: ${s.id} has a bad hour window ${a}-${b}`);
    for (const l of s.hunt?.loot ?? []) {
      needItem('wildlife.json', l.item);
      if (l.max < l.min) throw new ContentError(`wildlife.json: ${s.id} loot ${l.item} has max below min`);
    }
  }
  // Hunting: the forester exists, the debug game is game.
  const hunting = wildFile.rules.hunting;
  if (hunting) {
    if (!npcs.has(hunting.overhunt.npc)) throw new ContentError(`wildlife.json: hunting.overhunt.npc ${hunting.overhunt.npc} is not a person`);
    if (!species.get(hunting.debug.species)?.hunt) throw new ContentError(`wildlife.json: hunting.debug.species ${hunting.debug.species} cannot be hunted`);
    for (const i of hunting.debug.items) needItem('wildlife.json', i.item);
  }
  // Weapons and enemies: their items, objects and ammo exist.
  const weaponsFile = parse('weapons.json', WeaponsSchema, raw.weapons);
  const weapons = byKey('weapons.json', weaponsFile.weapons, (w) => w.item);
  for (const w of weapons.values()) {
    needItem('weapons.json', w.item);
    if (items.get(w.item)!.category !== 'weapon') throw new ContentError(`weapons.json: ${w.item} is not in the weapon category`);
    if (w.kind === 'melee' && (w.reach === undefined || w.arc === undefined || w.activeFrom === undefined || w.activeTo === undefined)) throw new ContentError(`weapons.json: ${w.item} needs reach, arc and when it hurts`);
    if (w.kind === 'ranged' && (!w.ammo || !w.speed || !w.range)) throw new ContentError(`weapons.json: ${w.item} needs ammo, speed and range`);
    if (w.ammo) needItem('weapons.json', w.ammo);
  }
  for (const i of items.values()) if (i.category === 'weapon' && !weapons.has(i.id)) throw new ContentError(`items.json: weapon ${i.id} has no entry in weapons.json`);
  const enemiesFile = parse('enemies.json', EnemiesSchema, raw.enemies);
  const enemies = byKey('enemies.json', enemiesFile.enemies, (e) => e.id);
  for (const r of enemiesFile.rules.regions) if (!regions.has(r)) throw new ContentError(`enemies.json: ${r} is not a generated region`);
  for (const e of enemies.values()) for (const d of e.drops) needItem('enemies.json', d.item);
  for (const e of enemies.values()) {
    if (e.pack && !enemies.has(e.pack.member)) throw new ContentError(`enemies.json: ${e.id} leads a pack of unknown ${e.pack.member}`);
    if (e.pack && e.pack.circle[0] > e.pack.circle[1]) throw new ContentError(`enemies.json: ${e.id} circles inside out`);
    for (const d of e.thief?.bonus.items ?? []) needItem('enemies.json', d.item);
  }
  // creatures of the night and the bosses of v0.4 stage 4: what they use exists
  for (const e of enemies.values()) {
    if (e.boss && !places.has(e.boss.place)) throw new ContentError(`enemies.json: boss ${e.id} lives at unknown place ${e.boss.place}`);
    if (e.boss?.lamps) for (const o of [e.boss.lamps.object, e.boss.lamps.lit]) needObject('enemies.json', o);
    for (const c of e.boss?.lamps?.cost ?? []) needItem('enemies.json', c.item);
    for (const call of [e.boss?.call, ...(e.boss?.phases ?? []).map((ph) => ph.call)])
      for (const who of call ? [call.enemy, ...call.also.map((a) => a.enemy)] : [])
        if (!enemies.has(who)) throw new ContentError(`enemies.json: ${e.id} calls unknown ${who}`);
    // phases go down in health; roots attacks say where they burst
    const phases = e.boss?.phases ?? [];
    for (let i = 1; i < phases.length; i++)
      if (phases[i]!.below >= phases[i - 1]!.below) throw new ContentError(`enemies.json: ${e.id}'s phases must come at lower health one after another`);
    for (const a of [e.attack, ...e.attacks, ...phases.flatMap((ph) => [ph.attack, ...(ph.attacks ?? [])])])
      if (a?.kind === 'roots' && (!a.pattern || !a.count || !a.spacing || !a.burst)) throw new ContentError(`enemies.json: ${e.id} has a roots attack without pattern, count, spacing and burst`);
    const grabs = e.attack.kind === 'grab' || e.attacks.some((a) => a.kind === 'grab');
    if (grabs !== !!e.grab) throw new ContentError(`enemies.json: ${e.id} needs "grab" exactly when it has a grab attack`);
  }
  // v0.4 stage 5: other forms, lairs on drawn maps
  for (const e of enemies.values()) for (const f of e.boss?.forms ?? []) if (f.attack.kind === 'grab' || f.attacks.some((a) => a.kind === 'grab')) throw new ContentError(`enemies.json: ${e.id} grabs in another form`);
  for (const l of enemiesFile.lairs) {
    if (!enemies.has(l.enemy)) throw new ContentError(`enemies.json: lair of unknown enemy ${l.enemy}`);
    if (!world.maps.some((m) => m.id === l.map)) throw new ContentError(`enemies.json: lair on ${l.map}, which is not a drawn map`);
    if (l.count[0] > l.count[1]) throw new ContentError(`enemies.json: lair ${l.zone} counts backwards`);
  }
  for (const n of enemiesFile.nests) {
    needObject('enemies.json', n.object);
    if (!enemies.has(n.enemy)) throw new ContentError(`enemies.json: nest of unknown enemy ${n.enemy}`);
    if (!regions.has(n.map)) throw new ContentError(`enemies.json: nest on ${n.map}, which is not a generated region`);
    for (const d of n.drops) needItem('enemies.json', d.item);
  }
  // The story: its pages are page items, each in one chapter, each with its drawing named.
  const story = parse('story.json', StorySchema, raw.story);
  const pageIds = new Set(story.pages.map((p) => p.id));
  const inChapter = new Set<string>();
  for (const p of story.pages) {
    needItem('story.json', p.id);
    if (items.get(p.id)!.category !== 'page') throw new ContentError(`story.json: ${p.id} is not a page item`);
  }
  for (const c of story.chapters) {
    if (c.boss && !enemies.has(c.boss)) throw new ContentError(`story.json: ${c.id} ends with unknown boss ${c.boss}`);
    for (const p of c.pages) {
      if (!pageIds.has(p)) throw new ContentError(`story.json: ${c.id} lists ${p}, which is not in pages`);
      if (inChapter.has(p)) throw new ContentError(`story.json: ${p} is in two chapters`);
      inChapter.add(p);
    }
  }
  for (const p of pageIds) if (!inChapter.has(p)) throw new ContentError(`story.json: ${p} is in no chapter`);
  for (const p of story.start) if (!pageIds.has(p)) throw new ContentError(`story.json: start page ${p} is not in pages`);
  for (const l of story.letters) {
    needItem('story.json', l.id);
    if (items.get(l.id)!.category !== 'letter') throw new ContentError(`story.json: ${l.id} is not a letter item`);
  }
  for (const i of items.values()) if (i.category === 'letter' && !story.letters.some((l) => l.id === i.id)) throw new ContentError(`items.json: letter ${i.id} is not in story.json letters`);
  // Spots: their objects and loot exist; hidden pages are pages, in a kind that exists.
  const spots = parse('spots.json', SpotsSchema, raw.spots);
  if (!regions.has(spots.map)) throw new ContentError(`spots.json: ${spots.map} is not a generated region`);
  for (const k of spots.kinds) {
    needObject('spots.json', k.object);
    for (const l of k.loot) needItem('spots.json', l.item);
  }
  for (const pg of spots.pages) {
    if (!pageIds.has(pg.page)) throw new ContentError(`spots.json: ${pg.page} is not a journal page`);
    if (!spots.kinds.some((k) => k.id === pg.kind)) throw new ContentError(`spots.json: ${pg.page} hides in unknown kind ${pg.kind}`);
  }
  const encyclopedia = parse('encyclopedia.json', EncyclopediaSchema, raw.encyclopedia).categories;
  const entrySeen = new Set<string>();
  for (const c of encyclopedia) {
    for (const e of c.entries) {
      if (entrySeen.has(e)) throw new ContentError(`encyclopedia.json: ${e} is listed twice`);
      entrySeen.add(e);
      if (e.startsWith('wild.') ? !species.has(e) : e.startsWith('enemy.') ? !enemies.has(e) : !items.has(e)) throw new ContentError(`encyclopedia.json: unknown entry ${e}`);
    }
    for (const i of c.reward.items) needItem('encyclopedia.json', i.item);
  }
  for (const q of quests.values()) {
    needNpc(q.id, q.giver);
    if (!npcs.get(q.giver)!.schedule.length) throw new ContentError(`quests.json: ${q.id} is given by ${q.giver}, who only appears for quests`);
    for (const a of q.after) if (!quests.has(a)) throw new ContentError(`quests.json: ${q.id} comes after unknown ${a}`);
    const g = q.goal;
    if (g.type === 'deliver') {
      if (g.to) needNpc(q.id, g.to);
      for (const input of g.items) {
        if ('item' in input) needItem('quests.json', input.item);
        else if (!tags.has(input.tag)) throw new ContentError(`quests.json: ${q.id} asks for tag "${input.tag}", which no item has`);
      }
    } else if (g.type === 'escort') {
      needNpc(q.id, g.npc);
      if (g.to) needNpc(q.id, g.to);
      if (npcs.get(g.npc)!.schedule.length) throw new ContentError(`quests.json: ${q.id} escorts ${g.npc}, who must have no schedule (it appears for the quest)`);
    } else {
      for (const value of Object.values(g.where ?? {}))
        if (typeof value === 'string' && itemId.safeParse(value).success) needItem('quests.json', value);
    }
    for (const s of [...q.gives, ...q.reward.items]) needItem('quests.json', s.item);
    for (const r of q.reward.recipes) {
      if (!recipes.has(r)) throw new ContentError(`quests.json: ${q.id} teaches unknown ${r}`);
      if (!recipes.get(r)!.locked) throw new ContentError(`quests.json: ${q.id} teaches ${r}, which is not locked`);
    }
  }
  // People (v0.4): routine stops and homes beside places that exist, perks with rewards that exist, once per hearts.
  for (const n of npcs.values()) {
    if (n.spot.place && !places.has(n.spot.place)) throw new ContentError(`npcs.json: ${n.id} lives beside unknown ${n.spot.place}`);
    for (const r of n.routine) {
      if (r.from >= r.to) throw new ContentError(`npcs.json: ${n.id} has a routine entry ending before it starts`);
      if (typeof r.stop === 'object' && 'place' in r.stop && !places.has(r.stop.place)) throw new ContentError(`npcs.json: ${n.id} goes to unknown ${r.stop.place}`);
    }
    const hearts = new Set<number>();
    for (const perk of n.perks) {
      if (hearts.has(perk.hearts)) throw new ContentError(`npcs.json: ${n.id} has two perks at ${perk.hearts} hearts`);
      hearts.add(perk.hearts);
      if (perk.hearts * npcsFile.rules.perHeart > npcsFile.rules.friendshipMax) throw new ContentError(`npcs.json: ${n.id} has a perk past the most hearts`);
      for (const s of perk.reward.items) needItem('npcs.json', s.item);
      for (const r of perk.reward.recipes) if (!recipes.has(r)) throw new ContentError(`npcs.json: ${n.id} teaches unknown ${r}`);
      if (perk.reward.discount && !shops.has(perk.reward.discount.shop)) throw new ContentError(`npcs.json: ${n.id} gives a discount at unknown ${perk.reward.discount.shop}`);
    }
  }
  // Weekly requests: from people with hours, asking for things that exist. An `enemy.` id not (yet) in
  // enemies.json is allowed: that request is simply not offered until the enemy exists (see requestOffered).
  for (const r of requests.values()) {
    if (!npcs.has(r.giver)) throw new ContentError(`quests.json: ${r.id} names unknown ${r.giver}`);
    if (!npcs.get(r.giver)!.schedule.length) throw new ContentError(`quests.json: ${r.id} is given by ${r.giver}, who only appears for quests`);
    const g = r.goal;
    if (g.type === 'deliver') {
      for (const input of g.items) {
        if ('item' in input) needItem('quests.json', input.item);
        else if (!tags.has(input.tag)) throw new ContentError(`quests.json: ${r.id} asks for tag "${input.tag}", which no item has`);
      }
    } else {
      for (const value of Object.values(g.where ?? {})) {
        if (typeof value !== 'string') continue;
        if (itemId.safeParse(value).success) needItem('quests.json', value);
        else if (value.startsWith('object.')) needObject('quests.json', value);
        else if (value.startsWith('site.') && !places.has(value)) throw new ContentError(`quests.json: ${r.id} names unknown ${value}`);
      }
    }
    for (const s of r.reward.items) needItem('quests.json', s.item);
  }
  for (const l of world.links)
    for (const end of [l.from, l.to]) if (!allMaps.has(end.map)) throw new ContentError(`world.json: link to unknown map ${end.map}`);
  const folklore = parse('folklore.json', FolkloreSchema, raw.folklore ?? {});
  for (const g of folklore.garlic) needItem('folklore.json', g.item);
  for (const k of folklore.debugKit) needItem('folklore.json', k.item);
  for (const pair of folklore.blessing.lantern) for (const i of pair) needItem('folklore.json', i);
  // the heart of the Codru (v0.4 stage 6)
  const heart = raw.heart ? parse('heart.json', HeartSchema, raw.heart) : null;
  if (heart) {
    if (!regions.has(heart.map) || !biomes.get(regions.get(heart.map)!.biome)!.oldForest) throw new ContentError(`heart.json: ${heart.map} has no old forest`);
    for (const i of [heart.mist.key, heart.iele.ward, ...heart.candle]) needItem('heart.json', i);
    for (const k of [...heart.debug.mistKit, ...heart.debug.ieleKit, ...heart.debug.bossKit]) needItem('heart.json', k.item);
    if (!places.has(heart.iele.place)) throw new ContentError(`heart.json: unknown place ${heart.iele.place}`);
    if (!enemies.get(heart.ending.boss)?.boss) throw new ContentError(`heart.json: ${heart.ending.boss} is not a boss`);
  }
  const underground = parse('underground.json', UndergroundSchema, raw.underground ?? {});
  for (const d of underground.dark) if (!world.maps.some((m) => m.id === d.map)) throw new ContentError(`underground.json: ${d.map} is not a drawn map`);
  if (underground.webs) {
    for (const o of [underground.webs.floor, underground.webs.tunnel]) needObject('underground.json', o);
    for (const b of underground.webs.blades) needItem('underground.json', b);
    needItem('underground.json', underground.webs.silk.item);
  }
  for (const k of underground.debugKit) needItem('underground.json', k.item);
  // onboarding (v0.4): tutorials name items and maps; the guide's icons name items
  const onboarding = parse('onboarding.json', OnboardingSchema, raw.onboarding ?? onboardingJson);
  byKey('onboarding.json', onboarding.tutorials, (t) => t.id);
  for (const t of onboarding.tutorials)
    for (const tr of t.triggers)
      if (tr.kind === 'held') {
        for (const i of tr.items) needItem('onboarding.json', i);
        for (const m of tr.maps ?? []) if (!allMaps.has(m)) throw new ContentError(`onboarding.json: ${t.id} names unknown map ${m}`);
      }
  for (const topic of onboarding.guide) for (const e of topic.entries) if (e.icon && 'item' in e.icon) needItem('onboarding.json', e.icon.item);
  return { balance, objects, world, items, obstacles, trees, crops, recipes, shops, building, tasks, animals, animalHomes, animalRules: animalsFile.rules, regions, biomes, fishing, fish, stations, npcs, npcRules: npcsFile.rules, quests, requests, requestRules: questsFile.requestRules, places, placeRules: placesFile.rules, relics: placesFile.relics, cave: placesFile.cave, bees, surprises, wildlife: { rules: wildFile.rules, species }, encyclopedia, weapons: { rules: weaponsFile.rules, byItem: weapons }, enemies: { rules: enemiesFile.rules, byId: enemies, nests: enemiesFile.nests, lairs: enemiesFile.lairs }, story, spots, folklore, heart, underground, onboarding };
}

/** Stack limit of an item: tools never stack. */
export function maxStackOf(content: Content, itemId: string): number {
  const def = content.items.get(itemId);
  if (!def) return 0;
  if (def.category === 'tool') return 1;
  return def.maxStack ?? content.balance.inventory.maxStack;
}

/** True if the item can be eaten (food, edible crops). */
export function isEdible(content: Content, itemId: string): boolean {
  return (content.items.get(itemId)?.energy ?? 0) > 0;
}

/** How a map feels (music, ambience, shade, fog): from world.json for drawn maps, regions.json for generated ones. */
export function moodOf(content: Content, mapId: string): MapMood {
  return content.world.maps.find((m) => m.id === mapId)?.mood ?? content.regions.get(mapId)?.mood ?? {};
}
export { VILLAGE_LOTS, OLD_FOREST_LOTS } from './schema';
