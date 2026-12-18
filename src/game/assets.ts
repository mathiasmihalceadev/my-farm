import { z } from 'zod';

// Paths and metadata formats from docs/ASSETS.md. All paths are relative to the
// page so the build runs from any static host.
export const ASSET_ROOT = 'assets/';

export const assetPath = {
  sprite: (name: string) => `${ASSET_ROOT}sprites/${name}.png`,
  spriteLight: (name: string) => `${ASSET_ROOT}sprites/${name}.light.png`,
  spriteMeta: (name: string) => `${ASSET_ROOT}sprites/${name}.json`,
  map: (file: string) => `${ASSET_ROOT}${file}`,
};

export const textureKey = {
  sprite: (name: string) => `sprite:${name}`,
  spriteLight: (name: string) => `sprite:${name}.light`,
  tileset: (name: string) => `tileset:${name}`,
  character: (name: string) => `char:${name}`,
};

/** Sibling JSON of a character sheet (docs/ASSETS.md "Animations"). */
export const CharacterSheetSchema = z.object({
  frame: z.tuple([z.number().int().positive(), z.number().int().positive()]),
  fps: z.object({ walk: z.number().positive(), tool: z.number().positive() }).partial().default({}),
  mirrorLeft: z.boolean().default(false),
  rows: z.array(z.string().regex(/^[a-z]+-(down|up|right|left)$/)).min(1),
});
export type CharacterSheet = z.infer<typeof CharacterSheetSchema>;

/** Resolves `rel` against the folder of `base` (both relative to ASSET_ROOT's parent). */
export function resolveAssetPath(base: string, rel: string): string {
  const url = new URL(rel, `https://x/${base}`);
  return decodeURIComponent(url.pathname.slice(1));
}
