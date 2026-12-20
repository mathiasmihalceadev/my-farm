import { describe, expect, it } from 'vitest';
import { loadContent } from '../../src/content';
import {
  generateRegion,
  type TilesetJson,
} from '../../src/sim/systems/worldgen';
import { readAsset } from './helpers';

const content = loadContent();
const tileset = readAsset('tilesets/ground.json') as TilesetJson & {
  tiles: { id: number; type?: string }[];
};
const idOf = (t: string) => tileset.tiles.find((x) => x.type === t)?.id;

type TiledMap = {
  width: number;
  tilewidth: number;
  layers: {
    name: string;
    data?: number[];
    objects?: { type: string; x: number; y: number }[];
  }[];
};

const WATER_THINGS =
  /^object\.(lily|lily-pink|lily-white|lily-cluster|cattail|cattail-big|water-rock|water-rock-small|log-floating)$/;

/** Water things on a map, and how many of them stand on a water tile (the tile above the anchor point). */
function waterThings(map: TiledMap): {
  count: number;
  onWater: number;
  kinds: Set<string>;
} {
  const ground = map.layers.find((l) => l.name === 'ground')!.data!;
  // water and (v0.4) the swamp's shallow water east of the stream, with reeds on the mud around it
  const water = new Set(
    tileset.tiles
      .filter((t) => /^(water|swamp)-\d+$|^mud(-2)?$/.test(t.type ?? ''))
      .map((t) => t.id + 1),
  );
  const T = map.tilewidth;
  const things = map.layers
    .find((l) => l.name === 'objects')!
    .objects!.filter((o) => WATER_THINGS.test(o.type));
  // the log's anchor sits between its two tiles: x - 1 is inside the left one
  const onWater = things.filter((o) =>
    water.has(
      ground[
        Math.floor((o.y - 1) / T) * map.width + Math.floor((o.x - 1) / T)
      ]!,
    ),
  ).length;
  return {
    count: things.length,
    onWater,
    kinds: new Set(things.map((o) => o.type)),
  };
}

describe('water and paths in the ground tileset', () => {
  it('player-made paths keep their tile IDs (saved floors stay the same tiles)', () => {
    expect(idOf('path-straw-0')).toBe(74);
    expect(idOf('path-wood-0')).toBe(90);
    expect(idOf('path-stone-15')).toBe(121);
  });

  it('every water tile has three animation frames after the existing tiles', () => {
    for (let m = 0; m < 16; m++)
      for (let k = 1; k <= 3; k++)
        expect(idOf(`water-${m}@${k}`), `water-${m}@${k}`).toBeGreaterThan(121);
  });
});

describe('lily pads, cattails, rocks and logs', () => {
  it('decorate the farm pond, with reeds on its shore', () => {
    const farm = readAsset('maps/farm.json') as TiledMap;
    const { count, onWater, kinds } = waterThings(farm);
    expect(count).toBeGreaterThan(6);
    expect(onWater).toBe(count);
    for (const k of [
      'object.log-floating',
      'object.cattail',
      'object.lily-white',
    ])
      expect(kinds.has(k), k).toBe(true);
    expect(
      farm.layers
        .find((l) => l.name === 'objects')!
        .objects!.some((o) => o.type === 'object.reeds'),
    ).toBe(true);
  });

  it('decorate the Codru lake and the banks of its water', () => {
    const map = generateRegion(content, 'map.codru', 11, tileset)
      .map as TiledMap;
    const { count, onWater, kinds } = waterThings(map);
    expect(count).toBeGreaterThan(20);
    expect(onWater).toBe(count);
    for (const k of [
      'object.lily-pink',
      'object.lily-white',
      'object.lily-cluster',
      'object.cattail',
      'object.cattail-big',
      'object.water-rock-small',
    ])
      expect(kinds.has(k), k).toBe(true);
  });
});
