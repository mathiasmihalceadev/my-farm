import { z } from 'zod';

// The subset of the Tiled JSON format (https://doc.mapeditor.org/en/stable/reference/json-map-format/)
// that the game reads. Unknown fields are ignored, so maps saved by Tiled load as they are.

const PropertySchema = z.object({ name: z.string(), type: z.string().optional(), value: z.unknown() });

export const TiledTilesetSchema = z.object({
  name: z.string(),
  image: z.string(),
  tilewidth: z.number().int().positive(),
  tileheight: z.number().int().positive(),
  tilecount: z.number().int().positive(),
  columns: z.number().int().positive(),
  margin: z.number().int().optional(),
  spacing: z.number().int().optional(),
  tiles: z
    .array(
      z.object({
        id: z.number().int().min(0),
        type: z.string().optional(),
        class: z.string().optional(),
        properties: z.array(PropertySchema).optional(),
      }),
    )
    .optional(),
});

const TilesetRefSchema = z.union([
  z.object({ firstgid: z.number().int().positive(), source: z.string() }),
  TiledTilesetSchema.extend({ firstgid: z.number().int().positive() }),
]);

export const TiledObjectSchema = z.object({
  id: z.number().int(),
  name: z.string().optional().default(''),
  type: z.string().optional(),
  class: z.string().optional(),
  x: z.number(),
  y: z.number(),
  width: z.number().optional().default(0),
  height: z.number().optional().default(0),
  point: z.boolean().optional(),
  properties: z.array(PropertySchema).optional(),
});

const TileLayerSchema = z.object({
  type: z.literal('tilelayer'),
  name: z.string(),
  width: z.number().int(),
  height: z.number().int(),
  data: z.array(z.number().int().min(0)),
});

const ObjectLayerSchema = z.object({
  type: z.literal('objectgroup'),
  name: z.string(),
  objects: z.array(TiledObjectSchema),
});

export const TiledMapSchema = z.object({
  orientation: z.literal('orthogonal'),
  infinite: z.literal(false).optional(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  tilewidth: z.number().int().positive(),
  tileheight: z.number().int().positive(),
  tilesets: z.array(TilesetRefSchema).min(1),
  layers: z.array(z.union([TileLayerSchema, ObjectLayerSchema, z.object({ type: z.string(), name: z.string() })])),
});

export type TiledTileset = z.infer<typeof TiledTilesetSchema>;
export type TiledMap = z.infer<typeof TiledMapSchema>;
export type TiledObject = z.infer<typeof TiledObjectSchema>;

/** Tiled stores flip flags in the top bits of a gid. */
export const GID_MASK = 0x0fffffff;
