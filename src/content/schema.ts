import { z } from 'zod';

const id = (prefix: string) => z.string().regex(new RegExp(`^${prefix}\\.[a-z0-9-]+$`), `must look like ${prefix}.some-name`);
const minute = z.number().int().min(0).max(48 * 60);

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
  }),
  player: z.object({
    speed: z.number().positive(),
    pathSpeedMultiplier: z.number().min(1),
    collider: z.object({ w: z.number().positive().max(16), h: z.number().positive().max(16) }),
  }),
  energy: z.object({
    max: z.number().int().positive(),
    passOutEnergyFraction: z.number().min(0).max(1),
  }),
  economy: z.object({
    startMoney: z.number().int().min(0),
    passOutMoneyLossFraction: z.number().min(0).max(1),
    passOutMoneyLossMax: z.number().int().min(0),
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
  /** Sprite file name without extension in public/assets/sprites. */
  sprite: z.string().regex(/^[a-z0-9-]+$/),
  /** Sprite size in px; the anchor is bottom-centre. */
  size: z.tuple([z.number().int().positive(), z.number().int().positive()]),
  /** Collision box in px relative to the anchor; tiles whose centre falls inside are blocked. */
  collision: z.object({ x: z.number(), y: z.number(), w: z.number().min(0), h: z.number().min(0) }),
  /** The sprite has a `<sprite>.light.png` glow layer drawn at night. */
  light: z.boolean().optional(),
  /** Engine-drawn cast shadow ellipse [width, height] in px. */
  shadow: z.tuple([z.number().positive(), z.number().positive()]).optional(),
});

export const ObjectsSchema = z.object({ objects: z.array(ObjectDefSchema) });

export const WorldSchema = z.object({
  maps: z.array(z.object({ id: id('map'), file: z.string().min(1) })).min(1),
  startMap: id('map'),
  homeMap: id('map'),
});

export type Balance = z.infer<typeof BalanceSchema>;
export type ObjectDef = z.infer<typeof ObjectDefSchema>;
export type World = z.infer<typeof WorldSchema>;

export interface Content {
  balance: Balance;
  objects: ReadonlyMap<string, ObjectDef>;
  world: World;
}
