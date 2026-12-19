import manifest from 'virtual:asset-manifest';
import { z } from 'zod';

// Paths and metadata formats from docs/ASSETS.md. All paths are relative to the
// page so the build runs from any static host.
export const ASSET_ROOT = 'assets/';

export const assetPath = {
  sprite: (name: string) => `${ASSET_ROOT}sprites/${name}.png`,
  spriteLight: (name: string) => `${ASSET_ROOT}sprites/${name}.light.png`,
  spriteMeta: (name: string) => `${ASSET_ROOT}sprites/${name}.json`,
  map: (file: string) => `${ASSET_ROOT}${file}`,
  /** Crop sheet: 16x16 frames left to right, one per growth stage. */
  crop: (name: string) => `${ASSET_ROOT}crops/${name}.png`,
  /** 16x16 inventory icon named by content ID. */
  item: (id: string) => `${ASSET_ROOT}items/${id}.png`,
  /** HUD and menu pieces. */
  ui: (name: string) => `${ASSET_ROOT}ui/${name}.png`,
  /** Dialogue portrait: 48x48 frames neutral, happy, worried. */
  portrait: (name: string) => `${ASSET_ROOT}ui/portraits/${name}.png`,
};

const available = new Set(manifest);

/** True if the file exists in public/assets (path relative to it, e.g. `sprites/stump.png`). */
export function hasAsset(path: string): boolean {
  return available.has(path.startsWith(ASSET_ROOT) ? path.slice(ASSET_ROOT.length) : path);
}

/** Sound effects present in public/assets/audio: key (file name without extension) -> path. MP3 preferred over OGG. */
export function availableSounds(prefix = 'sfx_'): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of [...manifest].sort((a, b) => (a.endsWith('.mp3') ? -1 : 1) - (b.endsWith('.mp3') ? -1 : 1))) {
    const m = /^audio\/([a-z0-9_]+)\.(mp3|ogg)$/.exec(f);
    if (m && m[1]!.startsWith(prefix) && !out.has(m[1]!)) out.set(m[1]!, `${ASSET_ROOT}${f}`);
  }
  return out;
}

export const textureKey = {
  sprite: (name: string) => `sprite:${name}`,
  spriteLight: (name: string) => `sprite:${name}.light`,
  tileset: (name: string) => `tileset:${name}`,
  character: (name: string) => `char:${name}`,
  item: (id: string) => `item:${id}`,
  crop: (name: string) => `crop:${name}`,
  ui: (name: string) => `ui:${name}`,
  portrait: (name: string) => `portrait:${name}`,
  /** Placed path tile drawn as an image when the tileset has no tile for it. */
  floor: (tile: string) => `floor:${tile}`,
};

/** Fruit overlay sprites of a fruit plant's grown sprite: `<sprite>-fruit-1` .. `-<max>`. */
export function fruitOverlaySprites(sprite: string, max: number): string[] {
  return Array.from({ length: max }, (_, i) => `${sprite}-fruit-${i + 1}`);
}

/** Sibling JSON of a character sheet (docs/ASSETS.md "Animations"). */
export const CharacterSheetSchema = z.object({
  frame: z.tuple([z.number().int().positive(), z.number().int().positive()]),
  fps: z.object({ walk: z.number().positive(), tool: z.number().positive() }).partial().default({}),
  mirrorLeft: z.boolean().default(false),
  /** Directional rows (`walk-down`, diagonal `walk-downright`) or one-shot rows without a facing (`harvest`, `eat`, `sleep`). */
  rows: z.array(z.string().regex(/^[a-z]+(-(down|up)?(right|left)|-down|-up)?$/)).min(1),
});
export type CharacterSheet = z.infer<typeof CharacterSheetSchema>;

/** Resolves `rel` against the folder of `base` (both relative to ASSET_ROOT's parent). */
export function resolveAssetPath(base: string, rel: string): string {
  const url = new URL(rel, `https://x/${base}`);
  return decodeURIComponent(url.pathname.slice(1));
}
