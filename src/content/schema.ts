import { z } from 'zod';

const id = (prefix: string) => z.string().regex(new RegExp(`^${prefix}\\.[a-z0-9-]+$`), `must look like ${prefix}.some-name`);
const minute = z.number().int().min(0).max(48 * 60);
const chance01 = () => z.number().min(0).max(1);
/** Any inventory item: materials, seeds, tools, food (later crops, placeables). */
export const itemId = z.string().regex(/^(item|tool|food|crop|seed|sapling|place|product|animal|fish|dish|junk|relic|honey|weapon|pickup|gear|page|letter)\.[a-z0-9-]+$/, 'must look like item.some-name, tool.some-name, ...');
const objectId = id('object');
const soundKey = z.string().regex(/^[a-z0-9_]+$/);
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const itemCount = z.object({ item: itemId, count: z.number().int().positive() });
const tag = z.string().regex(/^[a-z][a-z-]*$/);
/** A recipe input: one item, or any items with a tag (`fish`: any fish; the cheapest go first). */
const recipeInput = z.union([itemCount, z.object({ tag, count: z.number().int().positive() })]);

export const BalanceSchema = z.object({
  time: z.object({
    dayStartMinute: minute,
    dayEndMinute: minute,
    minutesPerTick: z.number().int().positive(),
    secondsPerTick: z.number().positive(),
    weekdays: z.number().int().positive(),
    seasons: z.number().int().positive(),
    daysPerSeason: z.number().int().positive(),
    debugTimeScales: z.array(z.number().positive()).min(1),
    /** v0.4: days in one round of the moon's phases (new, waxing, full on the middle day, waning). */
    moonDays: z.number().int().min(1).default(8),
  }),
  player: z.object({
    speed: z.number().positive(),
    pathSpeedMultiplier: z.number().min(1),
    /** Speed multiplier while running (Shift held); no running while exhausted. */
    runMultiplier: z.number().min(1).default(1.3),
    /** Running costs `runEnergyCost` energy every `runEnergyEverySeconds` seconds of running. */
    runEnergyCost: z.number().min(0).default(1),
    runEnergyEverySeconds: z.number().positive().default(2),
    /** Speed multiplier while sneaking (crouched, toggled with C); running ends sneaking. */
    sneakMultiplier: z.number().positive().max(1).default(0.5),
    collider: z.object({ w: z.number().positive().max(16), h: z.number().positive().max(16) }),
  }),
  energy: z.object({
    max: z.number().int().positive(),
    passOutEnergyFraction: z.number().min(0).max(1),
    /** Walking speed multiplier while energy is 0. */
    exhaustedSpeedMultiplier: z.number().positive().max(1),
    /** Energy regained on each clock tick (10 game minutes) once the player has rested long enough. */
    regenPerTick: z.number().min(0),
    /** Clock ticks without using a tool before energy starts to come back. */
    regenAfterIdleTicks: z.number().int().min(0),
  }),
  /** Health in half-hearts (2 = one heart). */
  health: z.object({
    startMax: z.number().int().positive(),
    maxMax: z.number().int().positive(),
    /** After a hit: seconds when nothing else can hurt the player. */
    invulnerableSeconds: z.number().min(0),
    /** Push from a hit, px/s, and how long it lasts. */
    knockbackSpeed: z.number().min(0),
    knockbackSeconds: z.number().min(0),
    /** Health after waking from passing out, as a share of the most. */
    passOutFraction: z.number().min(0).max(1),
    /** Food without its own `health`: half-hearts per this much energy (rounded, at least 1). */
    foodEnergyPerHalfHeart: z.number().positive(),
    poisonTickSeconds: z.number().positive(),
    /** Poison never takes the last half-hearts. */
    poisonFloor: z.number().int().min(1),
  }),
  inventory: z.object({
    slots: z.number().int().positive(),
    hotbarSlots: z.number().int().positive(),
    maxStack: z.number().int().positive(),
    /** Ground items within this distance (px) of the player's feet are picked up. */
    pickupRadius: z.number().positive(),
    start: z.array(itemCount),
  }),
  tools: z.object({
    /** Length of one tool swing; the player cannot move or swing again meanwhile. */
    swingSeconds: z.number().positive(),
    /** Moment of impact within the swing (frame 3 of 4). */
    impactSeconds: z.number().min(0),
    energyCost: z.record(itemId, z.number().min(0)),
  }),
  regrowth: z.object({
    spawnsPerNight: z.object({ min: z.number().int().min(0), max: z.number().int().min(0) }),
    attemptsPerSpawn: z.number().int().positive(),
    /** No regrowth on a map that already has this many regrowable objects. */
    maxDebris: z.number().int().min(0),
    /** Tiles within this distance (in tiles) of the player stay clear. */
    playerClearance: z.number().int().min(0),
    objects: z.array(z.object({ object: objectId, weight: z.number().positive() })).min(1),
  }),
  farming: z.object({
    /** Nights a tilled tile with no crop stays tilled before it turns back into grass. */
    soilRevertDays: z.number().int().positive(),
  }),
  weather: z.object({
    /** Chance of rain, rolled with the seeded RNG at the start of each day. */
    rainChance: z.number().min(0).max(1),
    /** Weather of day 1 (a new game). */
    firstDayWeather: z.enum(['sunny', 'rain']),
  }),
  /** Map fog in generated regions: revealed in square cells of `cell` tiles within `radius` tiles of the player. */
  exploration: z.object({ cell: z.number().int().positive(), radius: z.number().int().positive() }).default({ cell: 4, radius: 10 }),
  debug: z.object({
    itemKit: z.array(itemCount),
    seedKit: z.array(itemCount),
    saplingKit: z.array(itemCount),
    placeableKit: z.array(itemCount),
    weaponKit: z.array(itemCount),
    storyKit: z.array(itemCount),
    /** Coins added by the developer menu. */
    money: z.number().int().positive(),
  }),
  economy: z.object({
    startMoney: z.number().int().min(0),
    passOutMoneyLossFraction: z.number().min(0).max(1),
    passOutMoneyLossMax: z.number().int().min(0),
    /** Passing out away from the home map loses this share of each thing found that day (forage, fish). */
    passOutFindsLossFraction: z.number().min(0).max(1),
  }),
  dayNight: z.object({
    duskStartMinute: minute,
    nightFullMinute: minute,
    nightMaxAlpha: z.number().min(0).max(1),
    nightColor: z.string().regex(/^#[0-9a-f]{6}$/i),
  }),
});

export const ObjectDefSchema = z.object({
  id: id('object'),
  /** Sprite path without extension under public/assets/sprites; may be in a subfolder (`flowers/poppy`). */
  sprite: z.string().regex(/^[a-z0-9-]+(\/[a-z0-9-]+)*$/),
  /** Sprite size in px; the anchor is bottom-centre. */
  size: z.tuple([z.number().int().positive(), z.number().int().positive()]),
  /** Collision box in px relative to the anchor; tiles whose centre falls inside are blocked. */
  collision: z.object({ x: z.number(), y: z.number(), w: z.number().min(0), h: z.number().min(0) }),
  /** Fences next to it connect to it (buildings, the cart, the well), so they meet its wall without a gap. */
  fenceJoin: z.boolean().optional(),
  /**
   * Shadow under the object: [width, height] of a soft ellipse at its base, or "silhouette" for a raised
   * building (on stilts, on wheels): its own shape flattened on the ground, so it reads as standing there.
   */
  shadow: z.union([z.tuple([z.number().positive(), z.number().positive()]), z.literal('silhouette')]).optional(),
  /** The watering can refills from it like from water (well). */
  waterSource: z.boolean().optional(),
  /** The sprite has a `<sprite>.light.png` glow layer drawn at night. */
  light: z.boolean().optional(),
  /** v0.4: tiles its light reaches in the simulation (else folklore.json `light.defaultRadius`); blessed light (a troiță). */
  lightRadius: z.number().positive().optional(),
  lightBlessed: z.boolean().optional(),
  /** false: the footprint (collision box) marks the tile as occupied but does not block movement. */
  solid: z.boolean().default(true),
  /** The sprite is a sheet of `frames` frames of `size`, left to right (fence connections, gate states, chest lid). */
  frames: z.number().int().positive().optional(),
  /** Placed objects: the item it is placed from and picked back up as. */
  item: itemId.optional(),
  /** Walking onto it costs this much energy (nettles). */
  sting: z.number().int().positive().optional(),
  /** Objects with the same group connect to each other (fences and gates: frame = mask of connected neighbours). */
  connect: z.string().regex(/^[a-z0-9-]+$/).optional(),
  /** A fixed frame of its sheet (an open chest drawn from the same sheet as the closed one). */
  frame: z.number().int().min(0).optional(),
  /** Walked on: the tiles of its footprint are not blocked, even over water (a bridge). Use with `solid: false`. */
  walkable: z.boolean().optional(),
  /** The frames play in a loop at `fps` (a lit fire); the light layer, if any, has the same frames. */
  animation: z.object({ fps: z.number().positive() }).optional(),
  /** Lies flat on the ground (a bridge, a ring of mushrooms): drawn under everyone standing on or by it. */
  flat: z.boolean().optional(),
  /** A flat picture under the upright one, same size and anchor (the trodden ground and fire pit of a camp). */
  ground: z.string().regex(/^[a-z0-9-]+(\/[a-z0-9-]+)*$/).optional(),
  /**
   * Where its feet are for drawing order, in px above the anchor (0: the anchor). For a picture whose
   * lowest upright part stands above its bottom edge (a tent on a patch of ground).
   */
  sortY: z.number().int().max(0).optional(),
});

export const ObjectsSchema = z.object({ objects: z.array(ObjectDefSchema) });

export const ItemDefSchema = z.object({
  id: itemId,
  /** `pickup`: used up the moment it is touched on the ground (a heart), never carried. */
  category: z.enum(['material', 'seed', 'tool', 'food', 'crop', 'sapling', 'placeable', 'product', 'animal', 'fish', 'relic', 'weapon', 'pickup', 'gear', 'page', 'letter']),
  /** Groups for recipes that take "any fish", "any mushroom" (`{ tag, count }` inputs). */
  tags: z.array(tag).optional(),
  /**
   * Command the cart dispatches with `{ item }` instead of putting the bought item in the inventory
   * (animals: `adoptAnimal`). The purchase only goes through if the command succeeds.
   */
  onBuy: z.string().regex(/^[a-z][a-zA-Z]*$/).optional(),
  /** Defaults to balance.inventory.maxStack; tools never stack. */
  maxStack: z.number().int().positive().optional(),
  sellPrice: z.number().int().min(0).optional(),
  /** Price at the cart, for items the cart may sell (the shop's stock list decides what it sells). */
  buyPrice: z.number().int().min(0).optional(),
  /** Energy restored when eaten (negative: poisonous, it takes energy). Food always has it; crops have it when edible. */
  energy: z.number().int().refine((v) => v !== 0, 'energy must not be 0').optional(),
  /** Half-hearts restored when eaten or picked up; food without it heals a little by its energy (balance.health). */
  health: z.number().int().min(0).optional(),
  /** Conditions it ends when eaten (herbal tea cures poison). */
  cures: z.array(z.enum(['poison'])).optional(),
  /** What carrying it lets the farmer do (gear, v0.4): wade = walk through the swamp. */
  lets: z.array(z.enum(['wade'])).optional(),
  /** v0.4: carried, it lights the farmer (a lantern): tiles reached, brightness at its heart, blessed light. */
  light: z.object({ radius: z.number().positive(), level: z.number().min(0).max(1), blessed: z.boolean().default(false) }).optional(),
  tool: z
    .object({
      animation: z.string().regex(/^[a-z]+$/),
      sound: soundKey.optional(),
      /** What the tool does to the ground, besides hitting obstacles (obstacles.json lists tools by ID). */
      action: z.enum(['till', 'water', 'fish']).optional(),
      /** Uses before a refill (watering can). */
      capacity: z.number().int().positive().optional(),
      /** An upgrade of this basic tool (copper or iron): it counts as it everywhere (what it can cut, pick up). */
      base: itemId.optional(),
      /** Tiles worked by one swing: the target and the next ones in the same direction (hoe, can, scythe). */
      area: z.number().int().positive().optional(),
      /** Hits dealt by one swing to trees and rocks. */
      power: z.number().int().positive().optional(),
    })
    .optional(),
});
export const ItemsSchema = z.object({ items: z.array(ItemDefSchema) });

export const ObstacleDefSchema = z.object({
  object: objectId,
  /** Tools that damage it; any other tool does nothing. */
  tools: z.array(itemId).min(1),
  /** What to tell the player when another tool bounces off (i18n key): a barrier says what opens it. */
  hint: z.string().optional(),
  hits: z.number().int().positive(),
  drops: z.array(
    z.object({ item: itemId, min: z.number().int().min(0), max: z.number().int().min(0), chance: z.number().min(0).max(1).optional() }),
  ),
  /** Object that replaces it when cleared (tree -> stump). */
  leaves: objectId.optional(),
  /** Colour of the chips that fly on each hit. */
  particle: color.optional(),
  fallSound: soundKey.optional(),
});
export const ObstaclesSchema = z.object({ obstacles: z.array(ObstacleDefSchema) });

export const TreeDefSchema = z.object({
  id: id('tree'),
  seed: itemId,
  /** Growth stages in order; every stage but the last lasts `days` days. */
  stages: z.array(z.object({ object: objectId, days: z.number().int().positive().optional() })).min(2),
  /** Tiles around the planted seed that must be free of objects and walls (fruit tree: 1 = the 8 neighbours). */
  spacing: z.number().int().min(0).default(0),
  /** Fruit plants: the grown stage makes one `item` every `everyDays` days, holding at most `max`. */
  fruit: z
    .object({
      item: itemId,
      everyDays: z.number().int().positive(),
      max: z.number().int().positive(),
    })
    .optional(),
});
export const TreesSchema = z.object({ trees: z.array(TreeDefSchema) });

const spritePath = z.string().regex(/^[a-z0-9-]+(\/[a-z0-9-]+)*$/);

export const AnimalDefSchema = z.object({
  /** Same ID as the item sold at the cart (animal.chicken). */
  id: id('animal'),
  /** Kind of home it lives in (`homes[].kind`). */
  home: z.string().regex(/^[a-z-]+$/),
  /** Days between products, counted on fed days. */
  everyDays: z.number().int().positive(),
  /** Walking speed in px per second. */
  speed: z.number().positive(),
  /** Feet box in px, centred on the anchor (bottom-centre). */
  collider: z.object({ w: z.number().positive(), h: z.number().positive() }),
  /**
   * Looks, picked at random on purchase. `sprite`: character sheet under public/assets/sprites with its JSON;
   * `product`: what this look gives; `bare`: sheet shown while the product grows back (shorn sheep).
   */
  variants: z.array(z.object({ sprite: spritePath, product: itemId, bare: spritePath.optional() })).min(1),
});
export const AnimalsSchema = z.object({
  /** Buildings animals live in; `hay` is the most feed the building holds. */
  homes: z.array(z.object({ object: objectId, kind: z.string().regex(/^[a-z-]+$/), capacity: z.number().int().positive(), hay: z.number().int().positive() })),
  rules: z.object({
    /** Item eaten from the home, one per animal per day. */
    feed: itemId,
    /** Animals go out after this minute of the day and head home at `homeAtMinute`. */
    outsideFromMinute: minute,
    homeAtMinute: minute,
    /** How far from its door (tiles) an animal wanders. */
    wanderRadius: z.number().int().positive(),
    petFriendship: z.number().int(),
    fedFriendship: z.number().int(),
    hungryFriendship: z.number().int(),
    maxFriendship: z.number().int().positive(),
  }),
  animals: z.array(AnimalDefSchema),
});

export const CropDefSchema = z.object({
  /** Same ID as the item it yields (crop.radish). */
  id: id('crop'),
  seed: itemId,
  /** Sheet `crops/<sprite>.png`: frames of `frame` px left to right, one per visual stage, bottom on the tile's bottom. */
  sprite: z.string().regex(/^[a-z0-9-]+$/),
  /** Frame size of the sheet [width, height]; tall plants reach into the tile above. */
  frame: z.tuple([z.number().int().positive(), z.number().int().positive()]).default([16, 32]),
  /** Watered days from planting to harvest. */
  days: z.number().int().positive(),
  /** Regrowing crops: days from one harvest to the next. Absent = the plant goes away when harvested. */
  regrowDays: z.number().int().positive().optional(),
  /**
   * Growth day at which each visual stage but the last starts (first is 0, ascending).
   * The last frame (ready to harvest) shows once the crop reaches `days`.
   */
  stageStarts: z.array(z.number().int().min(0)).min(1),
  harvest: z.array(itemCount).min(1),
});
export const CropsSchema = z.object({ crops: z.array(CropDefSchema) });

export const RecipeDefSchema = z.object({
  id: id('recipe'),
  output: itemCount,
  inputs: z.array(recipeInput).min(1),
  /** Cooked at this station (campfire, oven) instead of in the crafting tab. */
  station: id('station').optional(),
  /** Unknown until learned (a quest reward); others are known from the start. */
  locked: z.boolean().optional(),
});

/** Cooking stations: right click lights the fire (it burns until morning) and opens the station's recipes. */
export const CookingSchema = z.object({
  stations: z.array(z.object({ id: id('station'), object: objectId, lit: objectId.optional() })).min(1),
});

const kind = z.string().regex(/^[a-z][a-z-]*$/);
const hours = { from: minute.optional(), to: minute.optional() };
/**
 * Fishing: where the bobber lands decides the kind of water (`waters`, first match wins), and the kind,
 * the hour and the weather decide which fish can bite. All times are in seconds of play.
 */
export const FishingSchema = z.object({
  rules: z.object({
    /** Farthest water tile (in tiles, any direction) the bobber reaches. */
    castRange: z.number().int().positive(),
    castSeconds: z.number().positive(),
    castEnergy: z.number().int().min(0),
    /** Wait before a bite, picked at random; bait and better rods shorten it. */
    biteSeconds: z.tuple([z.number().positive(), z.number().positive()]),
    /** Time to react to the "!" before the fish lets go. */
    biteWindowSeconds: z.number().positive(),
    /** Used from the inventory automatically: bites come sooner (wait × multiplier); one is used per hooked fish. */
    bait: itemId,
    baitMultiplier: z.number().positive().max(1),
    junkChance: chance01(),
    /** Mini-game, in meter heights (0..1) per second. Progress fills while the fish is in the bar. */
    reel: z.object({
      lift: z.number().positive(),
      gravity: z.number().positive(),
      maxSpeed: z.number().positive(),
      bounce: z.number().min(0).max(1),
      catchRate: z.number().positive(),
      escapeRate: z.number().positive(),
      startProgress: z.number().gt(0).lt(1),
      /** Fish speed (meter heights per second) at difficulty 0 and 100. */
      fishSpeed: z.tuple([z.number().positive(), z.number().positive()]),
    }),
  }),
  /** Rods: bar = height of the green bar (part of the meter); biteMultiplier shortens the wait. */
  rods: z.array(z.object({ item: itemId, bar: z.number().gt(0).lt(1), biteMultiplier: z.number().positive().max(1) })).min(1),
  waters: z.array(z.object({ map: id('map').optional(), zone: z.string().min(1).optional(), kind })).min(1),
  fish: z
    .array(
      z.object({
        item: itemId,
        /** 0 (lazy) .. 100 (fights hard): speed and how often it changes direction. */
        difficulty: z.number().min(0).max(100),
        motion: z.enum(['calm', 'mixed', 'dart', 'sinker', 'floater']),
        /** Length in cm, picked at random; the biggest of each kind is remembered. */
        size: z.tuple([z.number().int().positive(), z.number().int().positive()]),
        /** Caught only once (the legendary fish). */
        once: z.boolean().optional(),
        needsBait: z.boolean().optional(),
        /** Where and when it bites: kinds of water, hours of the day (from..to), weather; `weight` among the fish that can bite. */
        spots: z
          .array(z.object({ waters: z.array(kind).min(1), ...hours, weather: z.enum(['sunny', 'rain']).optional(), weight: z.number().positive() }))
          .min(1),
      }),
    )
    .min(1),
  junk: z.array(z.object({ item: itemId, weight: z.number().positive(), waters: z.array(kind).optional() })).default([]),
});
export const RecipesSchema = z.object({ recipes: z.array(RecipeDefSchema) });

export const ShopDefSchema = z.object({
  id: id('shop'),
  /** Right click on this object (with the player at the zone) opens the shop. */
  object: objectId.optional(),
  /** Zone type the player must stand on or next to. */
  zone: z.string().min(1).optional(),
  /** Or: a person who sells (the travelling merchant), opened from the conversation with them. */
  npc: id('npc').optional(),
  openMinute: minute,
  closeMinute: minute,
  /** Items for sale at their `buyPrice`; unlimited stock. */
  stock: z.array(itemId).min(1),
});
export const ShopsSchema = z.object({ shops: z.array(ShopDefSchema) });

export const BuildingSchema = z.object({
  /** Items placed as world objects. */
  placeables: z.array(z.object({ item: itemId, object: objectId })),
  /** Items placed as ground paths; `tile` is the tileset type prefix (`<tile>-<mask>`). */
  paths: z.array(z.object({ id: id('path'), item: itemId, tile: z.string().regex(/^[a-z0-9-]+$/) })),
  /** Tools that pick placed objects back up. */
  pickupTools: z.array(itemId).min(1),
  /** Tools that take placed paths back up. */
  pathRemoveTools: z.array(itemId).min(1),
  gates: z.array(z.object({ closed: objectId, open: objectId })),
  chests: z.array(z.object({ object: objectId, slots: z.number().int().positive() })),
});

/** How a map feels: its music and ambience loops, how much darker it is by day, how thick its morning fog. */
const MapMoodSchema = z.object({
  music: z.string().regex(/^music_[a-z0-9_]+$/).optional(),
  /** Ambience loops by day and by night (the same one for both underground). */
  ambDay: z.string().regex(/^amb_[a-z0-9_]+$/).optional(),
  ambNight: z.string().regex(/^amb_[a-z0-9_]+$/).optional(),
  /** Extra shade by day (0: open sky). */
  shade: z.number().min(0).max(1).optional(),
  /** Morning fog strength (0: none), densest near water. */
  fog: z.number().min(0).max(1).optional(),
});
export type MapMood = z.infer<typeof MapMoodSchema>;

const mapZone = z.object({ map: id('map'), zone: z.string().min(1) });
export const WorldSchema = z.object({
  /** Maps drawn in Tiled. Generated maps come from regions.json. */
  maps: z.array(z.object({ id: id('map'), file: z.string().min(1), dark: z.boolean().optional(), mood: MapMoodSchema.optional() })).min(1),
  startMap: id('map'),
  homeMap: id('map'),
  /** Walking into the `from` exit zone takes the player to the `to` zone (any map, drawn or generated). */
  links: z.array(z.object({ from: mapZone, to: mapZone })).default([]),
});

const weighted = <T extends z.ZodTypeAny>(t: T) => z.array(z.tuple([t, z.number().positive()])).min(1);
const chance = z.number().min(0).max(1);

/** How a biome looks and what grows in it; the generator reads only this (src/sim/systems/worldgen). */
const treeZone = z.object({ keep: chance.optional(), types: weighted(objectId) });
export const BiomeSchema = z.object({
  id: id('biome'),
  ground: z.object({
    /** Ground tile types (`type` in the tileset) picked by weight. */
    tiles: weighted(z.string()),
    flowers: z.string(),
    flowersInClearings: chance,
  }),
  /** Forest noise: smaller `scale` = bigger patches; below `threshold` is a clearing, above is forest. */
  forest: z.object({ scale: z.number().positive(), threshold: chance }),
  /** Deep forest: where the forest noise is at least this (darker, older trees, rarer finds). */
  deepForest: chance.optional(),
  /** Rocky ground: its own noise field (boulders, birches). Thickets: nettle and bramble patches. */
  rocky: z.object({ scale: z.number().positive(), threshold: chance }).optional(),
  thicket: z.object({ scale: z.number().positive(), threshold: chance }).optional(),
  /**
   * One tree candidate per `cell`×`cell` tiles (natural spacing), kept with the chance for its area.
   * `zones` override the kinds of trees (and the chance) in one zone: deep forest, by the water, on rocky ground.
   */
  trees: z.object({
    cell: z.number().int().min(2),
    inForest: chance,
    inClearing: chance,
    types: weighted(objectId),
    zones: z
      .object({ deep: treeZone.optional(), waterside: treeZone.optional(), rocky: treeZone.optional(), thicket: treeZone.optional(), swamp: treeZone.optional() })
      .default({}),
  }),
  /**
   * Small things scattered per tile. Where: forest floor (any forest), clearings, anywhere on grass, the shore,
   * calm lake water, the water along the bank, deep forest, grass by the water, rocky ground, thickets.
   */
  scatter: z.array(
    z.object({
      object: objectId,
      density: chance,
      where: z.enum(['forest', 'clearing', 'any', 'shore', 'lake', 'bank', 'deep', 'waterside', 'rocky', 'thicket', 'swamp', 'mud']),
    }),
  ),
  /** A stream crossing the region from north to south; `wander` = how far it bends (fraction of the width). */
  stream: z.object({ width: z.tuple([z.number().int().positive(), z.number().int().positive()]), wander: chance }).optional(),
  lake: z.object({ radius: z.tuple([z.number().int().positive(), z.number().int().positive()]) }).optional(),
  /**
   * The swamp, east of the stream (v0.4): shallow water and mud that only swamp boots wade through.
   * `band` = its unbroken strip across the east bank (top and bottom as fractions of the height, edges
   * wobbling by `wobble` tiles); north of it, up to `north`, it lies in patches where its noise (`scale`)
   * reaches `threshold`. Mud rings it on dry ground.
   */
  swamp: z
    .object({
      band: z.tuple([chance, chance]),
      wobble: z.number().int().min(0),
      north: chance,
      scale: z.number().positive(),
      threshold: chance,
    })
    .optional(),
  /**
   * The abandoned village (v0.4 stage 4): a fenced ring of `size` tiles where the trail ends in the north, entered
   * through one gate (a place on lot `gate`). Inside: a street from the gate to the church square, lots for the
   * houses and the church (places with `spot.where: "village"`), a cemetery beside the church. Trees and the
   * biome's scatter keep `margin` tiles off the fence. `objects` names what the generator puts there itself;
   * `mood` replaces the region's music and ambience while the farmer is inside.
   */
  village: z
    .object({
      size: z.tuple([z.number().int().min(40), z.number().int().min(44)]),
      margin: z.number().int().min(0),
      /** How far (tiles) the street bends either way. */
      bend: z.number().int().min(0).max(4),
      objects: z.object({
        fence: objectId,
        brokenFence: objectId,
        lamp: objectId,
        well: objectId,
        table: objectId,
        bench: objectId,
        hayCart: objectId,
        haystack: objectId,
        kennel: objectId,
        bundle: objectId,
        cemeteryFence: objectId,
        cemeteryGate: objectId,
        crosses: weighted(objectId),
        graves: weighted(objectId),
        trees: weighted(objectId),
        /** Weeds in the yards and gardens, and their share of the free tiles there. */
        weeds: weighted(objectId),
        weedDensity: chance,
      }),
      mood: MapMoodSchema.optional(),
    })
    .optional(),
  /**
   * The old Codru (v0.4 stage 6): an oval of ancient forest `radius` tiles across (half-widths x, y) in the north-west,
   * `gap` tiles west of the village's fence, ringed by a band of mist `band` tiles thick that turns back whoever
   * walks into it without the moonstone (heart.json). Inside: giant trees, roots, fallen trunks, glowing mushrooms,
   * ferns on moss, a leafy path from the idol outside the mist (lot `idol`) past the iele's clearing (`iele`) and
   * Muma Pădurii's hut (`hut`) to the ring of standing stones (`stones`), her arena. `mood` while inside.
   */
  oldForest: z
    .object({
      radius: z.tuple([z.number().int().min(16), z.number().int().min(16)]),
      band: z.number().int().min(1),
      gap: z.number().int().min(2),
      /** Tiles of open glade kept round the stones (her arena) and the iele's ring. */
      arena: z.number().int().min(4),
      clearing: z.number().int().min(2),
      ground: z.object({ moss: weighted(z.string()), path: z.string() }),
      objects: z.object({
        giants: weighted(objectId),
        trees: weighted(objectId),
        /** One tree candidate per `cell` tiles, kept with `keep`. */
        cell: z.number().int().min(3),
        keep: chance,
        cauldron: objectId,
        scatter: z.array(z.object({ object: objectId, density: chance })),
      }),
      mood: MapMoodSchema.optional(),
    })
    .optional(),
  /**
   * Things to gather that come back every morning in new places (forage system): each morning yesterday's
   * leftovers go and `perDay` new ones appear in their zones, up to `maxOnMap`. `untilMinute`: gone at that
   * time of day (morning-only finds). Picked with a right click.
   */
  forage: z
    .object({
      perDay: z.tuple([z.number().int().min(0), z.number().int().min(0)]),
      maxOnMap: z.number().int().min(0),
      entries: z
        .array(
          z.object({
            object: objectId,
            item: itemId,
            count: z.tuple([z.number().int().positive(), z.number().int().positive()]).default([1, 1]),
            where: z.enum(['forest', 'deep', 'clearing', 'waterside', 'rocky', 'thicket', 'any']),
            weight: z.number().positive(),
            untilMinute: z.number().int().min(0).max(1440).optional(),
          }),
        )
        .min(1),
    })
    .optional(),
});

/** A generated map: a grid of 32×32-tile chunks of one biome, entered from one side. */
export const RegionSchema = z.object({
  id: id('map'),
  biome: id('biome'),
  chunks: z.tuple([z.number().int().positive(), z.number().int().positive()]),
  /** The way in: an exit zone on the edge (back where you came from) and the entry zone just inside. */
  entry: z.object({ side: z.enum(['north', 'south', 'east', 'west']), exitZone: z.string().min(1), entryZone: z.string().min(1) }),
  mood: MapMoodSchema.optional(),
});
export const RegionsSchema = z.object({ regions: z.array(RegionSchema), biomes: z.array(BiomeSchema) });

/**
 * A task: a generic event counter, so tasks can become NPC quests later. The goal counts
 * simulation events of one type whose payload matches `where` (dot paths allowed); each
 * event adds 1, or the number in the payload field `sum` (coins of an itemSold).
 */
export const TaskDefSchema = z.object({
  id: id('task'),
  goal: z.object({
    event: z.string().regex(/^[a-z][A-Za-z]+$/),
    where: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
    sum: z.string().optional(),
    count: z.number().int().positive(),
  }),
  reward: z.number().int().min(0),
});
export const TasksSchema = z.object({ tasks: z.array(TaskDefSchema) });

const spotKind = z.enum(['trail', 'lakeShore', 'clearing', 'deep', 'rocky', 'waterside', 'forest', 'thicket', 'swamp', 'eastBank', 'beyondSwamp']);
/** Where a person goes for part of the day: their own place, beside a special place, or a spot of a kind (found once). */
const npcStop = z.union([
  z.literal('home'),
  z.object({ place: id('site') }),
  z.object({ where: spotKind, distance: z.tuple([z.number().int().min(0), z.number().int().positive()]).default([16, 1000]) }),
]);
/** What they do there: stroll, walk about (along paths), chop wood, fish, herd, rest (by the fire). */
const npcActivity = z.enum(['stroll', 'walk', 'chop', 'fish', 'herd', 'rest']);
const npcRoutineEntry = z.object({
  days: z.array(z.number().int().min(0)).optional(),
  from: minute,
  to: minute,
  stop: npcStop,
  activity: npcActivity.default('stroll'),
  /** How far (tiles) they move about the stop; absent: their own `spot.wander` (walk: twice that). */
  wander: z.number().int().min(0).optional(),
});
const npcPerk = z.object({
  hearts: z.number().int().positive(),
  reward: z.object({
    money: z.number().int().min(0).default(0),
    items: z.array(itemCount).default([]),
    recipes: z.array(id('recipe')).default([]),
    /** Cheaper prices at a shop from then on (percent; perks at one shop add up). */
    discount: z.object({ shop: id('shop'), percent: z.number().int().min(1).max(90) }).optional(),
  }),
});
/** People of the world (npcs.json): where they stand, when they are there, how they look. */
export const NpcDefSchema = z.object({
  id: id('npc'),
  /** Character sheet under public/assets/sprites with its JSON (idle and walk rows). */
  sprite: spritePath,
  /** Dialogue portrait ui/portraits/<name>.png: frames neutral, happy, worried. Absent: no portrait (an animal). */
  portrait: z.string().regex(/^[a-z0-9-]+$/).optional(),
  map: id('map'),
  /**
   * Their place, found once from the world seed: a free tile of this kind reachable from the way in, with
   * `footprint` tiles free from it to the right and down (room for a stall), and how far (tiles) they stroll from it.
   */
  spot: z.object({
    where: spotKind,
    wander: z.number().int().min(0).default(3),
    footprint: z.tuple([z.number().int().positive(), z.number().int().positive()]).default([1, 1]),
    /** How far from the way in (tiles): near enough to find, far enough to walk to. */
    distance: z.tuple([z.number().int().min(0), z.number().int().positive()]).default([16, 1000]),
    /** Lives beside this place (the hermit's hut): their place is a free tile next to it, else one of `where`. */
    place: id('site').optional(),
  }),
  /**
   * What they do through the day (v0.4), within their hours: from `from` to `to` (on `days`, absent = every day)
   * they go to `stop` (their own place, beside a place such as the camp's fire, or a spot of a kind found once)
   * and `activity` there. Outside every entry they stroll round their place.
   */
  routine: z.array(npcRoutineEntry).default([]),
  /** Friendship with real use: at `hearts` they give this once (items, recipes, money, a discount at a shop). */
  perks: z.array(npcPerk).default([]),
  /** Story lines `npc.<id>.tale.<n>`, one more on the first talk of each day until all are told. */
  tales: z.number().int().min(0).default(0),
  /** Once the tales are told, a line about the first journal page still missing (`npc.<id>.hint.<page>`). */
  hints: z.boolean().default(false),
  /** An object set up beside their place once (the merchant's stall), `dx`/`dy` tiles from it; talking to it talks to them. */
  prop: z.object({ object: objectId, dx: z.number().int(), dy: z.number().int() }).optional(),
  /** When they are there: weekdays (0 = Monday; absent = every day) and hours. Empty: only while a quest needs them. */
  schedule: z.array(z.object({ days: z.array(z.number().int().min(0)).optional(), from: minute, to: minute })).default([]),
  /** Walking speed in px per second. */
  speed: z.number().positive().default(26),
  /** Number of greeting lines `npc.<id>.greet.<n>` (one a day, in turn) and of lines once all their quests are done. */
  greetings: z.number().int().min(1),
  after: z.number().int().min(0).default(0),
});
export const NpcsSchema = z.object({
  rules: z.object({
    /** Friendship points: the most, per heart, and for the first talk of a day. */
    friendshipMax: z.number().int().positive(),
    perHeart: z.number().int().positive(),
    talkFriendship: z.number().int().min(0),
    /** An escorted companion is close enough to its goal within this many tiles. */
    escortReach: z.number().positive(),
  }),
  npcs: z.array(NpcDefSchema),
});

/** Quests (quests.json): a person asks for something, the journal (T) tracks it, they reward it. */
export const QuestDefSchema = z.object({
  id: id('quest'),
  giver: id('npc'),
  /** Offered only after these quests are done. */
  after: z.array(id('quest')).default([]),
  goal: z.discriminatedUnion('type', [
    /** Bring items (to the giver or to `to`). */
    z.object({ type: z.literal('deliver'), items: z.array(recipeInput).min(1), to: id('npc').optional() }),
    /** Something happens `count` times after accepting (an event matching `where`, as tasks count), then tell the giver. */
    z.object({
      type: z.literal('count'),
      event: z.string().regex(/^[a-z][A-Za-z]+$/),
      where: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
      count: z.number().int().positive(),
    }),
    /** Find someone (a person or an animal that appears for the quest) and lead them to the giver (or `to`). */
    z.object({ type: z.literal('escort'), npc: id('npc'), to: id('npc').optional() }),
  ]),
  /** Handed over on accepting (a parcel to deliver). */
  gives: z.array(itemCount).default([]),
  reward: z.object({
    money: z.number().int().min(0).default(0),
    items: z.array(itemCount).default([]),
    friendship: z.number().int().min(0).default(20),
    recipes: z.array(id('recipe')).default([]),
  }),
});
/**
 * Weekly requests (v0.4, the `requests` section of quests.json): templates per person. Each Monday everyone
 * the player has met offers one (picked with the seeded RNG); it must be done within `days` days of the offer.
 * Goals as quests: bring items, or something happens `count` times (`atLeast`: numeric payload fields at
 * least this, e.g. a fish's size). `seasons` (0 = spring) limits when it is offered.
 */
export const RequestDefSchema = z.object({
  id: id('request'),
  giver: id('npc'),
  goal: z.discriminatedUnion('type', [
    z.object({ type: z.literal('deliver'), items: z.array(recipeInput).min(1) }),
    z.object({
      type: z.literal('count'),
      event: z.string().regex(/^[a-z][A-Za-z]+$/),
      where: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
      atLeast: z.record(z.string(), z.number()).optional(),
      count: z.number().int().positive(),
    }),
  ]),
  days: z.number().int().min(1).max(7),
  seasons: z.array(z.number().int().min(0)).optional(),
  reward: z.object({
    money: z.number().int().min(0).default(0),
    items: z.array(itemCount).default([]),
    friendship: z.number().int().min(0).default(10),
  }),
});
export const RequestRulesSchema = z.object({
  /** The weekday new requests are offered (0 = Monday). */
  weekday: z.number().int().min(0).default(0),
  /** Friendship lost when an accepted request runs out of time. */
  penalty: z.number().int().min(0).default(8),
});
export const QuestsSchema = z.object({
  quests: z.array(QuestDefSchema),
  requests: z.array(RequestDefSchema).default([]),
  requestRules: RequestRulesSchema.default({ weekday: 0, penalty: 8 }),
});

/** Lots of the generated village (v0.4 stage 4) a place can stand on: the gate, the church, the mayor's house, seven houses. */
export const VILLAGE_LOTS = ['gate', 'church', 'mayor', 'house-1', 'house-2', 'house-3', 'house-4', 'house-5', 'house-6', 'house-7'] as const;
/** Lots of the old Codru (v0.4 stage 6): the idol outside the mist, the iele's clearing, Muma Pădurii's hut, the standing stones. */
export const OLD_FOREST_LOTS = ['idol', 'iele', 'hut', 'stones'] as const;

/** Special places (places.json): set up once in a region from the seed, or drawn in a map file (no `spot`). */
export const PlaceDefSchema = z.object({
  id: id('site'),
  /**
   * What right-clicking it does: cross (blessing, then fast travel home), find (something found once), repair
   * (materials turn it into `becomes`), cave and exit (go to `to`), lookout (clears the map's fog around),
   * camp (sleep there), night (a gift at night), dig (dig with a hoe), chest (opens with `key`),
   * den (a boss lives there: see enemies.json `boss.place`), gate (a locked gate in a fence: opens for good with
   * `key`, which it keeps, into `becomes`), church (closed; a boss may live there too).
   */
  kind: z.enum(['cross', 'find', 'repair', 'cave', 'exit', 'lookout', 'camp', 'night', 'dig', 'chest', 'den', 'gate', 'church']),
  object: objectId,
  map: id('map'),
  spot: z
    .object({
      where: z.enum(['trail', 'lakeShore', 'clearing', 'deep', 'rocky', 'waterside', 'forest', 'thicket', 'streamCrossing', 'streamBank', 'eastBank', 'beyondSwamp', 'swamp', 'village', 'oldForest']),
      /** `village`: the lot of the village layout it stands on (its footprint centred on the lot, bottoms aligned). */
      lot: z.enum([...VILLAGE_LOTS, ...OLD_FOREST_LOTS]).optional(),
      /** Only south of the swamp's strip (a stream crossing that must not lead past the swamp). */
      southOfSwamp: z.boolean().optional(),
      distance: z.tuple([z.number().int().min(0), z.number().int().positive()]).default([16, 1000]),
    })
    .optional(),
  reward: z.object({ money: z.number().int().min(0).default(0), items: z.array(itemCount).default([]) }).optional(),
  /**
   * A barrier round it (v0.4): a closed ring of `object` (an obstacle that only some tools clear) at
   * `radius` tiles, so the place is reached only with that tool.
   */
  guard: z.object({ object: objectId, radius: z.number().int().min(2) }).optional(),
  /** Tiles: an open glade in front of it (a boss's den needs room to fight in), cleared of what grows there. */
  glade: z.number().int().min(1).optional(),
  /** Night places: after the first gift, one of these each night. */
  nightly: z.array(z.tuple([itemId, z.number().positive()])).optional(),
  becomes: objectId.optional(),
  cost: z.array(itemCount).optional(),
  key: itemId.optional(),
  to: z.object({ map: id('map').optional(), zone: z.string().optional(), place: id('site').optional() }).optional(),
  /** Hidden until the player has this item (the treasure, with the whole map). */
  revealedBy: itemId.optional(),
  /** v0.4 stage 6: what a den says when right-clicked (`notice.place.<notice>`; default `den`). */
  notice: z.string().regex(/^[a-zA-Z]+$/).optional(),
});
export const PlacesSchema = z.object({
  rules: z.object({
    /** Fast travel home from a wayside cross costs this part of the full energy. */
    travelEnergyFraction: z.number().min(0).max(1),
    /** A watchtower clears the fog this many tiles around. */
    lookoutRadius: z.number().int().positive(),
    campFromMinute: minute,
    nightFromMinute: minute,
  }),
  places: z.array(PlaceDefSchema),
  /** Finding all of these relics earns `money` once. */
  relics: z.object({ items: z.array(itemId).min(1), money: z.number().int().min(0) }),
  /** The cave: rocks and ores come back each night in its `ore` zones. */
  cave: z.object({
    map: id('map'),
    ores: z.array(z.tuple([objectId, z.number().positive()])).min(1),
    perNight: z.tuple([z.number().int().min(0), z.number().int().min(0)]),
    max: z.number().int().min(0),
  }),
});

/** Bees (bees.json): hives get a colony from a wild swarm and make honey whose kind depends on what grows near. */
export const BeesSchema = z.object({
  hive: z.object({
    /** Without bees, with a colony, with honey ready. */
    empty: objectId,
    active: objectId,
    full: objectId,
    /** The item that gives an empty hive its bees. */
    colony: itemId,
    everyDays: z.number().int().positive(),
    /** Tiles around the hive the bees fly to (what grows there decides the honey). */
    radius: z.number().int().positive(),
  }),
  /** Kinds of honey, first match wins: near one of these objects or crops; the last one has no condition. */
  honeys: z.array(z.object({ item: itemId, objects: z.array(objectId).optional(), crops: z.array(id('crop')).optional() })).min(1),
  wax: z.object({ item: itemId, chance: z.number().min(0).max(1) }),
  /** A wild hive: honeycomb (the bees sting), or with a swarm box its swarm, the first colony. */
  wildHive: z.object({ object: objectId, honeycomb: itemCount, swarmBox: itemId, colony: itemId, sting: z.number().int().min(0) }),
});

/** Daily surprises (surprises.json): something appears in a region for a few days, rolled each morning. */
export const SurprisesSchema = z.object({
  surprises: z.array(
    z.object({
      id: id('surprise'),
      object: objectId,
      map: id('map'),
      /** Where: on the trail (across it), or a kind of ground. */
      where: z.enum(['trail', 'clearing', 'forest', 'deep', 'rocky', 'waterside', 'thicket']),
      /** Chance each morning, and after a rainy day (a storm). */
      chance: z.number().min(0).max(1),
      afterRain: z.number().min(0).max(1).optional(),
      /** Only on a sunny day (the rainbow after rain). */
      sunny: z.boolean().optional(),
      days: z.number().int().positive(),
      /** Something drawn in the sky over it while it lasts. */
      sky: z.enum(['rainbow']).optional(),
      /** Right click takes it (the rainbow's pot of coins). */
      reward: z.object({ money: z.number().int().min(0).default(0), items: z.array(itemCount).default([]) }).optional(),
    }),
  ),
});

/** Hunting rules (wildlife.json `rules.hunting`). Radii in tiles, times in game days unless named. */
const HuntingRulesSchema = z.object({
  /** Notice radius = base × gait × wind × night (base: the species' `notice` or `startleRadius`). */
  detect: z.object({
    run: z.number().positive(),
    walk: z.number().positive(),
    sneak: z.number().positive(),
    /** The wind carries the farmer's scent to the animal (it blows from him to it). */
    upwind: z.number().positive(),
    downwind: z.number().positive(),
    across: z.number().positive(),
    /** Cosine of the widest angle between the wind and the line farmer→animal still counted as up- or downwind. */
    windCone: z.number().min(0).max(1),
    night: z.number().positive(),
    /** Night: from this minute of the day until `nightTo` (wraps past midnight). */
    nightFrom: minute,
    nightTo: minute,
  }),
  wind: z.object({
    /** Chance the wind turns one step during the day, at `shiftMinute`. */
    shiftChance: z.number().min(0).max(1),
    shiftMinute: minute,
  }),
  /** A hit on an animal that has not noticed the farmer, from within `aimedRange` tiles, does `aimedMultiplier` damage. */
  aimedRange: z.number().positive(),
  aimedMultiplier: z.number().min(1),
  /** An arrow passing this close (tiles) startles an animal it misses. */
  whizRadius: z.number().min(0),
  /** A species hunted somewhere does not appear within `radius` tiles of there for `days` days. */
  cooldown: z.object({ radius: z.number().positive(), days: z.number().int().positive() }),
  /** More than `kills` animals within `days` days and `radius` tiles: `npc` loses `friendship` (each kill beyond). */
  overhunt: z.object({ npc: id('npc'), kills: z.number().int().min(1), days: z.number().int().positive(), radius: z.number().positive(), friendship: z.number().int().positive() }),
  /** F3 "hunting": these items, and this species let loose `distance` px from the farmer. */
  debug: z.object({ items: z.array(itemCount), species: id('wild'), distance: z.number().positive() }),
});

/** Wild animals of the generated regions (wildlife.json): they come near the player, wander, flee and are gone. */
const minuteWindow = z.tuple([minute, minute]);
export const WildlifeSchema = z.object({
  rules: z.object({
    regions: z.array(id('map')),
    /** At most this many animals around the player at once. */
    maxNear: z.number().int().min(0),
    spawnEverySeconds: z.number().positive(),
    /** Tiles from the player: animals appear between these distances and are gone past `despawnRadius`. */
    spawnRadius: z.tuple([z.number().positive(), z.number().positive()]),
    despawnRadius: z.number().positive(),
    /** Closer than this the animal counts as seen (encyclopedia). */
    seeRadius: z.number().positive(),
    /** Closer than this (more when running) the animal is startled. */
    startleRadius: z.number().positive(),
    startleRadiusRunning: z.number().positive(),
    fleeSeconds: z.number().positive(),
    /** Chance a startled animal that has a drop leaves it behind. */
    dropChance: z.number().min(0).max(1),
    /** Hunting (v0.4): how animals notice the farmer, the wind, kills and the forester's patience. */
    hunting: HuntingRulesSchema.optional(),
  }),
  species: z.array(
    z.object({
      id: id('wild'),
      sprite: z.string().min(1),
      where: z.array(z.enum(['waterside', 'rocky', 'thicket', 'deep', 'forest', 'clearing', 'swamp'])).min(1),
      /** Minute windows of the day when it is about (a window may not wrap past midnight: split it). */
      hours: z.array(minuteWindow).min(1),
      weight: z.number().positive(),
      /** Speeds in pixels per second (0: it does not walk / it does not run away). */
      walk: z.number().min(0),
      run: z.number().min(0),
      /** Sheet rows for each pose. */
      rows: z.object({ idle: z.string(), walk: z.string().optional(), run: z.string().optional(), eat: z.string().optional(), curl: z.string().optional(), hit: z.string().optional(), ko: z.string().optional() }),
      /** Curls up instead of running away (hedgehog). */
      curls: z.boolean().optional(),
      /** Flees into water (frog) or flies off over everything (owl). */
      swims: z.boolean().optional(),
      flies: z.boolean().optional(),
      /** Sometimes left behind when startled (a feather, a hazelnut). */
      drop: itemId.optional(),
      /** Notices the farmer within this many tiles at a walk (else `startleRadius`); see `hunting.detect`. */
      notice: z.number().positive().optional(),
      /** v0.4 combat tuning: fleeing, it swerves `angle` degrees off the line away, switching sides every `every` s (a roe deer). */
      zigzag: z.object({ angle: z.number().min(0).max(80), every: z.number().positive() }).optional(),
      /** It bolts at the twang of a bow or sling let go within `radius` tiles, `react` s later (a hare). */
      hearsShot: z.object({ radius: z.number().positive(), react: z.number().min(0) }).optional(),
      /** Game: the bow (or a sling stone) can bring it down; what it takes and what it leaves. */
      hunt: z
        .object({
          hp: z.number().positive(),
          loot: z.array(z.object({ item: itemId, chance: z.number().min(0).max(1), min: z.number().int().min(1), max: z.number().int().min(1) })).min(1),
          /** Seconds it lies before it is gone (its loot stays on the ground). */
          koSeconds: z.number().positive().default(3),
          /** Body radius in px (its centre is this far above its feet): what an arrow must come within. */
          radius: z.number().positive().default(7),
        })
        .optional(),
    }),
  ),
});

/** Encyclopedia (encyclopedia.json): things found or seen, by category, with a reward for each full category. */
export const EncyclopediaSchema = z.object({
  categories: z.array(
    z.object({
      id: id('book'),
      /** Item ids (found) or wild animal ids (seen). */
      entries: z.array(z.string().regex(/^[a-z]+\.[a-z0-9-]+$/)).min(1),
      reward: z.object({ money: z.number().int().min(0).default(0), items: z.array(itemCount).default([]) }),
    }),
  ),
});

/** Weapons (weapons.json): what a weapon item does when swung or shot. */
export const WeaponsSchema = z.object({
  rules: z.object({
    /** Dodge roll: how long, how fast (px/s), what it costs, how soon after the next. */
    dodgeSeconds: z.number().positive(),
    dodgeSpeed: z.number().positive(),
    dodgeEnergy: z.number().min(0),
    dodgeCooldown: z.number().min(0),
    /** Seconds after a swing in which the next swing continues the combo. */
    comboWindow: z.number().min(0),
  }),
  weapons: z.array(
    z.object({
      item: itemId,
      kind: z.enum(['melee', 'ranged']),
      /** Half-hearts of an enemy's health taken by one hit. */
      damage: z.number().positive(),
      /** Push given to what is hit, px/s. */
      knockback: z.number().min(0),
      /** Seconds the swing or shot takes; nothing else meanwhile. */
      seconds: z.number().positive(),
      /** Melee: reach in px from the farmer's middle, arc in degrees, when the blade hurts (seconds into the swing). */
      reach: z.number().positive().optional(),
      arc: z.number().positive().max(360).optional(),
      activeFrom: z.number().min(0).optional(),
      activeTo: z.number().positive().optional(),
      /** Swings in a row; the last one hits harder by `finisher`. */
      combo: z.number().int().positive().default(1),
      finisher: z.number().positive().default(1),
      /** Ranged: what it shoots (used up), how fast and how far. */
      ammo: itemId.optional(),
      speed: z.number().positive().optional(),
      range: z.number().positive().optional(),
      /**
       * Ranged, v0.4 combat tuning: drawing and letting go. Held for `min` s at least (else the shot is called
       * off), full power at `full` s; past `shake` s the arm trembles. Power (0–1) sets damage, range and speed
       * between their `Min` and `Full`. The aim cone (degrees, its whole width) starts at `spreadMax`, narrows to
       * `spreadMin` over `full` s of standing still, widens by `moveSpread` while walking and by `shakeGrow` per
       * second past `shake`. A plain `attack` shoots at once with power `quick` and the widest cone. A shot that
       * stops in a tree or falls spent is left on the ground with chance `recover` (else it broke). `pose`: the
       * frames of the farmer's row held while drawing, at full draw and on letting go.
       */
      draw: z
        .object({
          min: z.number().min(0),
          full: z.number().positive(),
          shake: z.number().positive(),
          shakeGrow: z.number().min(0),
          spreadMax: z.number().min(0).max(90),
          spreadMin: z.number().min(0).max(90),
          moveSpread: z.number().min(0),
          damageMin: z.number().positive(),
          damageFull: z.number().positive(),
          rangeMin: z.number().positive(),
          rangeFull: z.number().positive(),
          speedMin: z.number().positive(),
          speedFull: z.number().positive(),
          quick: z.number().min(0).max(1),
          recover: z.number().min(0).max(1),
          pose: z.object({ draw: z.number().int().min(0), full: z.number().int().min(0), release: z.number().int().min(0) }).default({ draw: 1, full: 2, release: 3 }),
        })
        .refine((d) => d.min < d.full && d.full < d.shake && d.spreadMin <= d.spreadMax, 'draw: min < full < shake, spreadMin <= spreadMax')
        .optional(),
      /** The farmer's rows for it (`<anim>-down`, `-up`, `-right` in sprites/farmer.json). */
      anim: z.enum(['club', 'sword', 'swordc', 'sling', 'bow']),
      sound: soundKey.optional(),
    }),
  ),
});

/** Hostile creatures (enemies.json): where and when they live, how they fight, what they leave. */
const minutePair = z.tuple([minute, minute]);
/**
 * Small places to search (spots.json, v0.4): one in every `square`×`square` tiles of a region, so no
 * stretch of the Codru is empty. Each square gets a kind that fits its ground; searching it (right
 * click) gives a roll from its loot table once. `pages`: journal pages hidden in spots of a kind.
 */
const lootEntry = z.object({ item: itemId, min: z.number().int().min(1).default(1), max: z.number().int().min(1).default(1), weight: z.number().positive() });
export const SpotsSchema = z.object({
  map: id('map'),
  square: z.number().int().min(8),
  /** Tiles kept clear: around the way in, and around the special places. */
  awayFromEntry: z.number().int().min(0),
  awayFromPlaces: z.number().int().min(0),
  kinds: z
    .array(
      z.object({
        id: id('spot'),
        object: objectId,
        /** Ground it stands on: zones, or the east bank / beyond the swamp. */
        where: z.array(z.enum(['waterside', 'rocky', 'thicket', 'deep', 'forest', 'clearing', 'eastBank', 'beyondSwamp'])).min(1),
        weight: z.number().positive(),
        /** Rolls from the loot table, and the money found (0 for none). */
        rolls: z.tuple([z.number().int().min(0), z.number().int().min(0)]),
        money: z.tuple([z.number().int().min(0), z.number().int().min(0)]).default([0, 0]),
        loot: z.array(lootEntry).min(1),
      }),
    )
    .min(1),
  pages: z.array(z.object({ page: itemId, kind: id('spot') })).default([]),
});
export type SpotsDef = z.infer<typeof SpotsSchema>;

/**
 * Before a series a boss may (`chance`) call `count` of `enemy` (bats), taking `seconds`; no more than `count` about.
 * v0.4 stage 6: `also` = more kinds called with them (Muma Pădurii's spiriduș beside her wolves).
 */
const bossCall = z.object({
  enemy: id('enemy'),
  count: z.number().int().positive(),
  chance: z.number().min(0).max(1),
  seconds: z.number().positive(),
  also: z.array(z.object({ enemy: id('enemy'), count: z.number().int().positive() })).default([]),
});

const enemyAttack = z.object({
  /**
   * charge: runs straight at where the player was; strike: lunges from where it is; sting: darts in from
   * close; swipe: rears up, then strikes everything in front of it within `range`; grab (v0.4, the strigoi):
   * reaches out like a strike and, if it gets the farmer, holds him (see the enemy's `grab`).
   * v0.4 stage 5: spit: a glob flies out like a strike's reach and webs the farmer (`slow`) instead of hurting;
   * dust: like a swipe, it blinds the farmer for `blind` s; rocks: `count` rocks fall round the farmer after
   * `delay` s of warning shadows, hurting within `area` px. v0.4 stage 6: roots: while it winds up, marks show
   * where roots will burst (`pattern`: a `line` through the farmer, or a `ring` round him) and every mark hurts
   * within `burst` px while the attack lasts. slam: with an `area` (stage 5) it hops at the farmer (up to
   * `range`, at `speed`) and lands hurting all within `area` px; without one (stage 6) it stays put and hurts
   * everything round it within `range` (no facing) while the attack lasts.
   */
  kind: z.enum(['charge', 'strike', 'sting', 'swipe', 'grab', 'spit', 'dust', 'rocks', 'roots', 'slam']),
  /** Roots: the shape of the marks, how many (`count`, below), px between them (a ring: its radius), and the px each one reaches. */
  pattern: z.enum(['line', 'ring']).optional(),
  spacing: z.number().positive().optional(),
  burst: z.number().positive().optional(),
  /** Seconds of warning (it flashes), of the attack itself, and of rest after. */
  windup: z.number().positive(),
  active: z.number().positive(),
  recover: z.number().min(0),
  /** px: how far away it starts the attack; how fast it moves during it (charge, sting). */
  range: z.number().positive(),
  speed: z.number().min(0).default(0),
  /** Half-hearts for this attack (else the enemy's damage). */
  damage: z.number().int().positive().optional(),
  /** Sheet rows for its warning and the attack (else the enemy's windup and attack rows). */
  rows: z.object({ windup: z.string().optional(), attack: z.string().optional() }).default({}),
  /** v0.4 stage 5 (see `kind`): seconds blinded; rocks (or roots) and their warning; px of a landing's or rock's reach; the web's hold. */
  blind: z.number().positive().optional(),
  count: z.number().int().positive().optional(),
  delay: z.number().positive().optional(),
  area: z.number().positive().optional(),
  slow: z.object({ multiplier: z.number().min(0.05).max(1), seconds: z.number().positive() }).optional(),
});

/** Sheet rows for each pose of an enemy (a boss's other form has its own). */
const enemyRows = z.object({
  idle: z.string(),
  walk: z.string().optional(),
  windup: z.string().optional(),
  attack: z.string().optional(),
  hit: z.string().optional(),
  dead: z.string().optional(),
  eat: z.string().optional(),
  /** A boss: tired (the moment to strike) and calmed (beaten). */
  tired: z.string().optional(),
  calm: z.string().optional(),
  /** Noticing the farmer (a leader's howl), and running away (a fleeing wolf, a thief). */
  alert: z.string().optional(),
  flee: z.string().optional(),
  /** v0.4 stage 4: backing off from light, holding the farmer, gone into mist, calling, falling to dust. */
  recoil: z.string().optional(),
  hold: z.string().optional(),
  mist: z.string().optional(),
  call: z.string().optional(),
  dust: z.string().optional(),
  /** v0.4 stage 5: asleep (a roosting bat), changing form (a boss), resting after an attack (the toad's landing). */
  sleep: z.string().optional(),
  change: z.string().optional(),
  recover: z.string().optional(),
});

export const EnemiesSchema = z.object({
  rules: z.object({
    regions: z.array(id('map')),
    maxNear: z.number().int().min(0),
    spawnEverySeconds: z.number().positive(),
    /** Tiles from the player: they appear between these, and are gone past `despawnRadius`. */
    spawnRadius: z.tuple([z.number().positive(), z.number().positive()]),
    despawnRadius: z.number().positive(),
    /** Nothing hostile within this many tiles of a region's way in. */
    safeRadius: z.number().positive(),
    /** An enemy gives up past this many tiles from where it started the fight. */
    leash: z.number().positive(),
    /** A body stays this long before it fades. */
    corpseSeconds: z.number().positive(),
  }),
  enemies: z.array(
    z.object({
      id: id('enemy'),
      sprite: z.string().min(1),
      hp: z.number().positive(),
      /** Half-hearts taken from the player by a hit, and poison seconds added. */
      damage: z.number().int().positive(),
      poison: z.number().min(0).optional(),
      speed: z.number().min(0),
      /** Body radius in px for hits both ways. */
      radius: z.number().positive(),
      /** Share of knockback it ignores (a boar barely moves). */
      knockbackResist: z.number().min(0).max(1).default(0),
      flies: z.boolean().optional(),
      /** Walks on the ground but passes through trees, rocks, bushes and fences (a gliding strigoi, a slipping spiriduș); cliffs and deep water still stop it. */
      ghost: z.boolean().optional(),
      /**
       * v0.4 combat tuning, against arrows and stones. `arrowResist`: the share of a shot's damage that gets
       * through its hide (rounded up, at least 1). `arrowLight`: a shot hurts it only while it stands in light
       * of at least this level (the farmer's own lantern counts); otherwise it passes through.
       */
      arrowResist: z.number().min(0).max(1).optional(),
      arrowLight: z.number().min(0).max(1).optional(),
      /** Shot from afar while not already charging: it turns and charges at once (windup × `windupMul`), faster and farther. */
      enrage: z.object({ speedMul: z.number().positive(), windupMul: z.number().positive(), activeMul: z.number().positive().default(1) }).optional(),
      /**
       * It reads a drawn bow: within `sight` tiles, once the farmer has held his draw `react` s and aims within
       * `cone` degrees of it, it dashes sideways (`speed` px/s for `seconds`; then `cooldown` s). Coming at him
       * while he draws, it zigzags: `zigzag` degrees off the straight line, switching sides every `zigEvery` s.
       */
      evade: z
        .object({
          sight: z.number().positive(),
          react: z.number().min(0),
          cone: z.number().positive().max(180),
          speed: z.number().positive(),
          seconds: z.number().positive(),
          cooldown: z.tuple([z.number().min(0), z.number().min(0)]),
          zigzag: z.number().min(0).max(80),
          zigEvery: z.number().positive(),
        })
        .optional(),
      /** Where and when it appears on its own (weight 0: only from a nest). `village`, `cemetery`: inside the village's fence. */
      where: z.array(z.enum(['waterside', 'rocky', 'thicket', 'deep', 'forest', 'clearing', 'swamp', 'village', 'cemetery'])).default([]),
      hours: z.array(minutePair).default([]),
      weight: z.number().min(0),
      /** Tiles from the region's way in before it appears (danger grows the deeper you go). */
      minDistance: z.number().min(0).default(0),
      /** At most this many of it about the farmer at once (a rare one never comes in a crowd). */
      maxNear: z.number().int().positive().optional(),
      /** When the roll picks it, the chance it really comes: rare even where little else lives. */
      chance: z.number().min(0).max(1).default(1),
      /** Tiles: closer than this and it comes for the player. */
      aggro: z.number().positive(),
      /** Gives up the chase after this many seconds (wasps). */
      chaseSeconds: z.number().positive().optional(),
      attack: enemyAttack,
      /** More attacks it takes turns with (a boss): picked at random each time it comes in range. */
      attacks: z.array(enemyAttack).default([]),
      /**
       * A boss (v0.4): it lives at its place (`place`) and fights inside `arena` tiles of it. It attacks
       * `series` times, then tires for `tired` seconds: only then does a blow land in full (`guard` =
       * the share that lands otherwise). Beaten, it calms down (no death) and gives `reward`. Leaving
       * the arena ends the fight and it recovers; fainting in it sends the farmer back to its edge.
       */
      boss: z
        .object({
          place: id('site'),
          arena: z.number().positive(),
          series: z.tuple([z.number().int().positive(), z.number().int().positive()]),
          tired: z.number().positive(),
          guard: z.number().min(0).max(1),
          reward: z.array(z.object({ item: itemId, count: z.number().int().positive() })).default([]),
          /** v0.4 stage 4: money given when beaten; music played through the fight. */
          money: z.number().int().min(0).default(0),
          music: soundKey.optional(),
          /** Only a blow struck while it stands in light of at least this level (lamps, fires; not the farmer's lantern) hurts it. */
          lightOnly: z.number().min(0).max(1).optional(),
          /**
           * Lamps round its arena (`count` of `object`, `radius` tiles from where it waits), set up with it.
           * Right click lights one (`lit`): free with a lantern, else `cost`. Every `snuff` seconds it puts one out.
           */
          lamps: z
            .object({
              object: objectId,
              lit: objectId,
              count: z.number().int().positive(),
              radius: z.number().positive(),
              cost: z.array(z.object({ item: itemId, count: z.number().int().positive() })).default([]),
              snuff: z.tuple([z.number().positive(), z.number().positive()]),
            })
            .optional(),
          /**
           * After resting it vanishes into mist for `seconds` and comes back elsewhere in the dark of its arena.
           * v0.4 stage 5: `water`: it sinks into water and comes out on a shore of its arena, where for `exposed`
           * seconds a blow lands in full.
           */
          mist: z.object({ seconds: z.number().positive(), water: z.boolean().optional(), exposed: z.number().positive().optional() }).optional(),
          /**
           * v0.4 stage 5: other forms (Vâlva's stone toad). Once its strength is down to `hp` (share) it changes
           * (`change` s, untouchable) into the form: its own sheet, speed, size, attacks and rows. Tired, it falls
           * back to its first form (that is where a blow lands in full) and changes again when it rises.
           */
          forms: z
            .array(
              z.object({
                hp: z.number().min(0).max(1),
                sprite: z.string().min(1),
                change: z.number().positive(),
                speed: z.number().min(0),
                radius: z.number().positive(),
                attack: enemyAttack,
                attacks: z.array(enemyAttack).default([]),
                rows: enemyRows,
              }),
            )
            .default([]),
          /** Before a series it may (`chance`) call `count` of `enemy` (bats), taking `seconds`; no more than `count` about. */
          call: bossCall.optional(),
          /** Beaten, it stays calm this long, then fades away (a ghost); none: it stays (the bear). */
          fade: z.number().positive().optional(),
          /**
           * v0.4 stage 6: phases. When its health falls to `below` (share of `hp`) it stops for `transition` s
           * (nothing touches it), then fights with what the phase changes: another sheet (`sprite`, `rows`),
           * size, speed, attacks, series, rest; `call` (helpers it calls before a series, after resting).
           * Each phase changes the base entry, not the phase before it.
           */
          phases: z
            .array(
              z.object({
                below: z.number().min(0).max(1),
                transition: z.number().positive(),
                sprite: z.string().min(1).optional(),
                rows: z.record(z.string(), z.string()).optional(),
                radius: z.number().positive().optional(),
                speed: z.number().min(0).optional(),
                attack: enemyAttack.optional(),
                attacks: z.array(enemyAttack).optional(),
                series: z.tuple([z.number().int().positive(), z.number().int().positive()]).optional(),
                tired: z.number().positive().optional(),
                call: bossCall.optional(),
                /** Music from this phase on (else the fight's). */
                music: soundKey.optional(),
              }),
            )
            .default([]),
          /** Beaten: it kneels on its own sheet (`sprite`, rows `kneel` and `leave`) for `kneel` s, then walks off at `walk` px/s while it fades. */
          peace: z.object({ sprite: z.string().min(1), kneel: z.number().positive(), walk: z.number().positive() }).optional(),
        })
        .optional(),
      /**
       * v0.4 stage 4: creatures of the night. `light`: it will not step where the light is at least this
       * bright and backs off (`recoil` s) when caught in it; in blessed light it `burn`s (hp/s, a strigoi) or
       * flees and never leaps into it (`flee`, the pricolici). `garlic`: keeps off a farmer protected by garlic.
       * `crumble`: by daylight or when its hours are over it falls to dust. `moon`: only at these phases.
       */
      night: z
        .object({
          light: z.number().min(0).max(1).optional(),
          recoil: z.number().positive().default(0.8),
          burn: z.number().min(0).default(0),
          flee: z.boolean().default(false),
          garlic: z.boolean().default(false),
          crumble: z.boolean().default(false),
          moon: z.array(z.enum(['new', 'waxing-crescent', 'first-quarter', 'waxing-gibbous', 'full', 'waning-gibbous', 'last-quarter', 'waning-crescent'])).optional(),
        })
        .optional(),
      /**
       * The strigoi's hold (attack kind `grab`): the farmer cannot move and loses `damage` half-hearts every
       * `tick` s until he struggles free (`mashes` presses of attack or roll), or `seconds` pass.
       */
      grab: z.object({ tick: z.number().positive(), damage: z.number().int().positive(), mashes: z.number().int().positive(), seconds: z.number().positive() }).optional(),
      /**
       * A pack leader (v0.4, wolves): it comes with `size` of `member` around it. Roused, the pack
       * circles the farmer `circle` px away (inner, outer edge) going round at `orbit` rad/s, and every
       * `lungeEvery` seconds one of them (only one at a time) leaves the ring to attack. The leader
       * howls when the pack forms and when one is hurt (no more than once per `howlCooldown` s); when
       * it falls, the rest flee.
       */
      pack: z
        .object({
          member: id('enemy'),
          size: z.tuple([z.number().int().min(0), z.number().int().min(0)]),
          circle: z.tuple([z.number().positive(), z.number().positive()]),
          orbit: z.number().positive(),
          lungeEvery: z.tuple([z.number().positive(), z.number().positive()]),
          howlCooldown: z.number().positive(),
          /** v0.4 combat tuning: one of them shot, the next lunge comes within `lunge` s and the ring tightens to `ring` of its size. */
          shotRush: z.object({ lunge: z.number().min(0), ring: z.number().positive().max(1) }).optional(),
        })
        .optional(),
      /**
       * A thief (v0.4, the spiriduș): it sneaks up, and its attack takes one stack from the farmer's
       * inventory instead of hurting (never an item of a category in `never`; the cheapest kinds
       * first), then it runs at `fleeSpeed`. Hit once, or cornered (the farmer within `corner` px of it
       * for `cornerSeconds` while it runs), it gives the stack back with a `bonus` and vanishes. Farther than
       * `escapeRange` tiles for `escapeSeconds`, it is gone with the stack.
       */
      thief: z
        .object({
          never: z.array(z.string()).default(['tool', 'weapon', 'gear', 'page', 'pickup', 'relic']),
          fleeSpeed: z.number().positive(),
          escapeRange: z.number().positive(),
          escapeSeconds: z.number().positive(),
          corner: z.number().positive(),
          cornerSeconds: z.number().positive(),
          bonus: z.object({
            money: z.tuple([z.number().int().min(0), z.number().int().min(0)]).default([0, 0]),
            items: z.array(z.object({ item: itemId, chance: z.number().min(0).max(1), min: z.number().int().min(1).default(1), max: z.number().int().min(1).default(1) })).default([]),
          }),
        })
        .optional(),
      /**
       * v0.4 stage 5: a flock creature (bats). Spawned from a lair it sleeps hanging until the farmer comes within
       * `wake` tiles (half that sneaking) or one of the flock is hit: then the whole flock wakes. It flies with a
       * wobble of `jitter` px/s, and light of at least `light` where it is scatters it (`scatter` s away, then no
       * more for `cooldown` s).
       */
      flock: z
        .object({ wake: z.number().positive(), light: z.number().min(0).max(1), scatter: z.number().positive(), cooldown: z.number().min(0), jitter: z.number().min(0).default(0) })
        .optional(),
      drops: z.array(z.object({ item: itemId, chance: z.number().min(0).max(1), min: z.number().int().min(1).default(1), max: z.number().int().min(1).default(1) })),
      /** Sheet rows for each pose. */
      rows: enemyRows,
    }),
  ),
  /**
   * v0.4 stage 5: where creatures live on drawn maps (a Tiled zone of type `lair`, by name): `count` of `enemy`
   * come out on its floor when the farmer is within `trigger` tiles of it. All of them beaten, the lair stays
   * empty until the next day; gone away (the farmer left), they come back when he returns.
   */
  lairs: z
    .array(z.object({ map: id('map'), zone: z.string().min(1), enemy: id('enemy'), count: z.tuple([z.number().int().positive(), z.number().int().positive()]), trigger: z.number().positive() }))
    .default([]),
  /** Nests that let out their swarm when the player comes near or hits them. */
  nests: z.array(
    z.object({
      object: objectId,
      enemy: id('enemy'),
      count: z.tuple([z.number().int().positive(), z.number().int().positive()]),
      /** Tiles: the swarm comes out when the player is this close. */
      trigger: z.number().positive(),
      hits: z.number().int().positive(),
      drops: z.array(z.object({ item: itemId, chance: z.number().min(0).max(1), min: z.number().int().min(1).default(1), max: z.number().int().min(1).default(1) })),
      map: id('map'),
      where: z.array(z.enum(['waterside', 'rocky', 'thicket', 'deep', 'forest', 'clearing', 'swamp'])).min(1),
      /** Nests kept on the map; broken ones are replaced each morning up to this many. */
      perMap: z.number().int().min(0),
    }),
  ),
});

export type Balance = z.infer<typeof BalanceSchema>;
export type WeaponDef = z.infer<typeof WeaponsSchema>['weapons'][number];
/**
 * The story (story.json, v0.4): grandfather's journal. Pages are items (`page.*`) that go into the
 * journal when found; each chapter lists its pages in reading order. `start` = the pages the farmer
 * has from the first day (the first one lies in the house). A page's `sketch` names its drawing
 * (sprites/journal/<sketch>.png); its words are i18n keys journal.<page id>.title / .text.
 */
export const StorySchema = z.object({
  start: z.array(itemId),
  chapters: z
    .array(
      z.object({
        id: id('chapter'),
        pages: z.array(itemId).min(1),
        /** The boss whose defeat ends the chapter (none for the first). */
        boss: id('enemy').optional(),
      }),
    )
    .min(1),
  pages: z.array(z.object({ id: itemId, sketch: z.string().regex(/^[a-z0-9-]+$/) })).min(1),
  /**
   * Letters of the vanished people (v0.4 stage 4): items `letter.*` found in the village that go into the
   * journal's letters section, in this order; words: journal.letter.<name>.title / .text.
   */
  letters: z.array(z.object({ id: itemId })).default([]),
});
export type StoryDef = z.infer<typeof StorySchema>;

/**
 * Folklore (folklore.json, v0.4 stage 4): light in the simulation, the troiță's blessing and garlic.
 */
export const FolkloreSchema = z.object({
  light: z
    .object({
      /** Tiles reached by an object with `light` and no `lightRadius`. */
      defaultRadius: z.number().positive().default(3),
      /** Blessed light counts where it is at least this bright. */
      blessedMin: z.number().min(0).max(1).default(0.15),
    })
    .default({ defaultRadius: 3, blessedMin: 0.15 }),
  /** Right click on a wayside cross: from `fromMinute` it shields the farmer (`shield` hits) until morning; a lantern carried there is blessed. */
  blessing: z
    .object({ fromMinute: minute.default(1080), shield: z.number().int().min(0).default(1), lantern: z.array(z.tuple([itemId, itemId])).default([]) })
    .default({ fromMinute: 1080, shield: 1, lantern: [] }),
  /** Eaten, these keep the strigoi off for some game minutes. */
  garlic: z.array(z.object({ item: itemId, minutes: z.number().int().positive() })).default([]),
  /** Developer menu: the blessed lantern, candles, garlic. */
  debugKit: z.array(z.object({ item: itemId, count: z.number().int().positive() })).default([]),
});
export type FolkloreDef = z.infer<typeof FolkloreSchema>;

/**
 * The heart of the Codru (heart.json, v0.4 stage 6): the mist round the old Codru, the iele and the ending.
 */
export const HeartSchema = z.object({
  /** The region the old Codru lies in (regions.json biome `oldForest`). */
  map: id('map'),
  /** Walking into the mist without `key` turns the farmer round: he comes out `push` tiles outside it. */
  mist: z.object({ key: itemId, push: z.number().int().min(1) }),
  /**
   * The iele dance at night (`hours`) on their ring (`place`): `count` of them `radius` px round its middle, going
   * round at `speed` rad/s. Whoever steps within `catchRadius` px of the middle is caught in the dance (no control,
   * spun round `dance.radius` px at `dance.spin` rad/s, `dance.energy` energy lost every `dance.tick` s) until he
   * breaks free (`dance.mashes` presses) or the night ends; freed, he is set outside the ring and left alone for
   * `dance.grace` s. Carrying `ward` (the blessed candle) they cannot touch him: standing in the ring for
   * `trial` s with it passes their trial, and they give their blessing once: `blessing.hearts` more half-hearts
   * of health (up to balance.health.maxMax).
   */
  iele: z.object({
    place: id('site'),
    hours: z.array(minutePair).min(1),
    count: z.number().int().positive(),
    radius: z.number().positive(),
    speed: z.number().positive(),
    catchRadius: z.number().positive(),
    beckon: z.number().positive(),
    ward: itemId,
    dance: z.object({
      radius: z.number().positive(),
      spin: z.number().positive(),
      energy: z.number().int().positive(),
      tick: z.number().positive(),
      mashes: z.number().int().positive(),
      grace: z.number().positive(),
    }),
    trial: z.number().positive(),
    blessing: z.object({ hearts: z.number().int().min(0) }),
  }),
  /** The troiță blesses one `from` into `to` (a candle) when the farmer carries no `to` yet. */
  candle: z.tuple([itemId, itemId]),
  /** Calming `boss` ends v0.4's story: the ending scene plays (`seconds` after the fight), then free play goes on. */
  ending: z.object({ boss: id('enemy'), delay: z.number().min(0) }),
  /** Developer menu: what each heart entry hands over. */
  debug: z.object({ mistKit: z.array(itemCount), ieleKit: z.array(itemCount), bossKit: z.array(itemCount) }),
});
export type HeartDef = z.infer<typeof HeartSchema>;

/**
 * Underground (underground.json, v0.4 stage 5): the pitch dark of the deep cave and the spiders' webs.
 */
export const UndergroundSchema = z.object({
  /**
   * Maps in pitch darkness: the screen is nearly black (`shade`) outside light, and a farmer without a light
   * of his own walks at `slow` of his pace (he feels his way).
   */
  dark: z.array(z.object({ map: id('map'), shade: z.number().min(0).max(1), slow: z.number().min(0.1).max(1) })).default([]),
  /**
   * Webs: walking through a floor web slows to `slow`; a web across a tunnel blocks the way. A blow of a blade
   * (`blades`, or a scythe: obstacles.json) cuts either and gives `silk`; right click with a light carried
   * burns it (no silk).
   */
  webs: z
    .object({
      floor: objectId,
      tunnel: objectId,
      slow: z.number().min(0.1).max(1),
      blades: z.array(itemId).default([]),
      silk: z.object({ item: itemId, min: z.number().int().min(0), max: z.number().int().min(0) }),
    })
    .optional(),
  /** Developer menu: what the way down needs (a lantern, the iron pickaxe, a sword). */
  debugKit: z.array(z.object({ item: itemId, count: z.number().int().positive() })).default([]),
});
export type UndergroundDef = z.infer<typeof UndergroundSchema>;

/**
 * Onboarding (v0.4): the opening story of a new game, the first-use tutorials and the Guide (H).
 * Texts are i18n keys made from the ids: `intro.<panel>`, `tutorial.<name>.title` / `.<step>`,
 * `guide.<topic>.tab` / `.title`, and each guide entry's own `text` key.
 */
const eventName = z.string().regex(/^[a-z][A-Za-z]+$/);
const eventWhere = z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional();
const tutorialTrigger = z.discriminatedUnion('kind', [
  /** When the opening story ends (seen or skipped). */
  z.object({ kind: z.literal('intro') }),
  /** An event (`where` as tasks match it). */
  z.object({ kind: z.literal('event'), event: eventName, where: eventWhere }),
  /** One of `items` (or any weapon of `weapon` kind) in hand, on one of `maps` if given. */
  z.object({ kind: z.literal('held'), items: z.array(itemId).default([]), weapon: z.enum(['melee', 'ranged']).optional(), maps: z.array(z.string()).optional() }),
  /** A fishing rod in hand within `rules.nearWaterTiles` of water with fish. */
  z.object({ kind: z.literal('rodNearWater') }),
]);
const tutorialStep = z.union([
  /** Ticked by an event (in any order). */
  z.object({ id: z.string().regex(/^[a-z][a-z0-9-]*$/), on: eventName, where: eventWhere }),
  /** A closing tip: ticked after it has been the current step for `seconds` of game time. */
  z.object({ id: z.string().regex(/^[a-z][a-z0-9-]*$/), seconds: z.number().positive() }),
]);
const guideIcon = z.union([
  z.object({ ui: z.string().min(1), frame: z.number().int().min(0).optional() }),
  z.object({ item: itemId }),
  z.object({ sprite: z.string().min(1), frame: z.number().int().min(0).optional() }),
  /** A key cap with this label (an i18n key when it starts with `guide.`, else the key's own name). */
  z.object({ key: z.string().min(1) }),
  /** A piece of the HUD drawn as the HUD draws it. */
  z.object({ hud: z.enum(['sun', 'energy', 'wind']) }),
]);
export const OnboardingSchema = z.object({
  rules: z.object({ checkEverySeconds: z.number().positive(), nearWaterTiles: z.number().int().positive() }),
  intro: z.object({
    /**
     * Each panel shows the first of `pictures` (ui/<name>.png, a full-screen 512×288 illustration with the words
     * on a band) whose file exists, else its journal `sketch` (sprites/journal/<name>.png) on the book's page.
     */
    panels: z
      .array(
        z.object({
          id: z.string().regex(/^[a-z][a-z0-9-]*$/),
          sketch: z.string().min(1),
          pictures: z.array(z.string().min(1)).default([]),
          /** Where the words' band lies over a full illustration: off its subject. */
          band: z.enum(['top', 'bottom']).default('bottom'),
        }),
      )
      .min(1),
  }),
  tutorials: z.array(
    z.object({
      id: id('tutorial'),
      /** A tutorial that starts while one of lower priority is on the card takes the card; the other waits. */
      priority: z.number().int().default(0),
      triggers: z.array(tutorialTrigger).min(1),
      /** Loading a save that has no record of this tutorial: done already if the player did this before. */
      doneIf: z.enum(['fishCaught', 'gameHunted', 'enemyKilled']).optional(),
      steps: z.array(tutorialStep).min(1),
    }),
  ),
  guide: z.array(
    z.object({
      id: z.string().regex(/^[a-z][a-z0-9-]*$/),
      entries: z.array(z.object({ icon: guideIcon.optional(), text: z.string().min(1), dev: z.boolean().optional() })).min(1),
      /** Shown in place of `entries` when playing by touch (the controls topic names the on-screen buttons). */
      touchEntries: z.array(z.object({ icon: guideIcon.optional(), text: z.string().min(1) })).min(1).optional(),
    }),
  ),
});
export type OnboardingDef = z.infer<typeof OnboardingSchema>;
export type TutorialDef = OnboardingDef['tutorials'][number];
export type LairDef = z.infer<typeof EnemiesSchema>['lairs'][number];

export type EnemyDef = z.infer<typeof EnemiesSchema>['enemies'][number];
export type NestDef = z.infer<typeof EnemiesSchema>['nests'][number];
export type WildlifeDef = z.infer<typeof WildlifeSchema>;
export type WildSpeciesDef = WildlifeDef['species'][number];
export type EncyclopediaDef = z.infer<typeof EncyclopediaSchema>;
export type BeesDef = z.infer<typeof BeesSchema>;
export type SurpriseDef = z.infer<typeof SurprisesSchema>['surprises'][number];
export type PlaceDef = z.infer<typeof PlaceDefSchema>;
export type PlacesDef = z.infer<typeof PlacesSchema>;
export type NpcDef = z.infer<typeof NpcDefSchema>;
export type NpcsDef = z.infer<typeof NpcsSchema>;
export type QuestDef = z.infer<typeof QuestDefSchema>;
export type RequestDef = z.infer<typeof RequestDefSchema>;
export type RequestRules = z.infer<typeof RequestRulesSchema>;
export type NpcStop = z.infer<typeof npcStop>;
export type NpcActivity = z.infer<typeof npcActivity>;
export type SpotKind = z.infer<typeof spotKind>;
export type FishingDef = z.infer<typeof FishingSchema>;
export type FishDef = FishingDef['fish'][number];
export type CookingDef = z.infer<typeof CookingSchema>;
export type RecipeInput = z.infer<typeof recipeInput>;
export type ObjectDef = z.infer<typeof ObjectDefSchema>;
export type World = z.infer<typeof WorldSchema>;
export type ItemDef = z.infer<typeof ItemDefSchema>;
export type ObstacleDef = z.infer<typeof ObstacleDefSchema>;
export type TreeDef = z.infer<typeof TreeDefSchema>;
export type CropDef = z.infer<typeof CropDefSchema>;
export type RecipeDef = z.infer<typeof RecipeDefSchema>;
export type ShopDef = z.infer<typeof ShopDefSchema>;
export type BuildingDef = z.infer<typeof BuildingSchema>;
export type TaskDef = z.infer<typeof TaskDefSchema>;
export type AnimalDef = z.infer<typeof AnimalDefSchema>;
export type BiomeDef = z.infer<typeof BiomeSchema>;
export type RegionDef = z.infer<typeof RegionSchema>;
export type AnimalsDef = z.infer<typeof AnimalsSchema>;

export interface Content {
  balance: Balance;
  objects: ReadonlyMap<string, ObjectDef>;
  world: World;
  items: ReadonlyMap<string, ItemDef>;
  /** Keyed by object ID. */
  obstacles: ReadonlyMap<string, ObstacleDef>;
  trees: ReadonlyMap<string, TreeDef>;
  crops: ReadonlyMap<string, CropDef>;
  recipes: ReadonlyMap<string, RecipeDef>;
  shops: ReadonlyMap<string, ShopDef>;
  building: BuildingDef;
  /** In list order (the order shown to the player). */
  tasks: ReadonlyMap<string, TaskDef>;
  animals: ReadonlyMap<string, AnimalDef>;
  /** Animal homes by object ID, and the shared animal rules. */
  animalHomes: ReadonlyMap<string, AnimalsDef['homes'][number]>;
  animalRules: AnimalsDef['rules'];
  /** Generated maps by map ID, and their biomes. */
  regions: ReadonlyMap<string, RegionDef>;
  biomes: ReadonlyMap<string, BiomeDef>;
  fishing: FishingDef;
  /** Fish by item ID. */
  fish: ReadonlyMap<string, FishDef>;
  /** Cooking stations by station ID. */
  stations: ReadonlyMap<string, CookingDef['stations'][number]>;
  npcs: ReadonlyMap<string, NpcDef>;
  npcRules: NpcsDef['rules'];
  /** In list order (the order a person offers them). */
  quests: ReadonlyMap<string, QuestDef>;
  /** Weekly requests (quests.json `requests`), in list order, and their rules. */
  requests: ReadonlyMap<string, RequestDef>;
  requestRules: RequestRules;
  places: ReadonlyMap<string, PlaceDef>;
  placeRules: PlacesDef['rules'];
  relics: PlacesDef['relics'];
  cave: PlacesDef['cave'];
  bees: BeesDef;
  surprises: ReadonlyMap<string, SurpriseDef>;
  wildlife: { rules: WildlifeDef['rules']; species: ReadonlyMap<string, WildSpeciesDef> };
  encyclopedia: EncyclopediaDef['categories'];
  weapons: { rules: z.infer<typeof WeaponsSchema>['rules']; byItem: ReadonlyMap<string, WeaponDef> };
  enemies: { rules: z.infer<typeof EnemiesSchema>['rules']; byId: ReadonlyMap<string, EnemyDef>; nests: readonly NestDef[]; lairs: readonly LairDef[] };
  story: StoryDef;
  spots: SpotsDef;
  folklore: FolkloreDef;
  /** v0.4 stage 6: the heart of the Codru (null when the content has none). */
  heart: HeartDef | null;
  /** v0.4 stage 5 */
  underground: UndergroundDef;
  /** v0.4 onboarding: the opening story, tutorials, the Guide. */
  onboarding: OnboardingDef;
}
