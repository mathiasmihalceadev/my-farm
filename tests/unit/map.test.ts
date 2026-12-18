import { describe, expect, it } from 'vitest';
import { loadContent } from '../../src/content';
import { findZone, isBlocked, isPath, MapError, MapRegistry, parseTiledMap, zonesAt } from '../../src/sim';
import { asciiMap, farmSource } from './helpers';

const objects = loadContent().objects;

describe('map: farm.json', () => {
  const farm = parseTiledMap(farmSource(), objects);

  it('is 32x18 tiles of 16 px', () => {
    expect([farm.width, farm.height, farm.tileSize]).toEqual([32, 18, 16]);
  });

  it('has a blocked border and out-of-bounds counts as blocked', () => {
    for (let x = 0; x < 32; x++) expect(isBlocked(farm, x, 0) && isBlocked(farm, x, 17)).toBe(true);
    expect(isBlocked(farm, -1, 5)).toBe(true);
    expect(isBlocked(farm, 32, 5)).toBe(true);
  });

  it('places house top-left, cart top-right and lake bottom-right', () => {
    const house = farm.objects.find((o) => o.type === 'object.house')!;
    const cart = farm.objects.find((o) => o.type === 'object.cart')!;
    expect(house.x).toBeLessThan(160);
    expect(house.y).toBeLessThan(144);
    expect(cart.x).toBeGreaterThan(352);
    expect(cart.y).toBeLessThan(144);
    const lake = findZone(farm, 'water')!;
    expect(lake.x).toBeGreaterThan(256);
    expect(lake.y).toBeGreaterThan(144);
    expect(farm.water.some((w) => w === 1)).toBe(true);
  });

  it('house body is solid (collision from data) and the door zone is in front of the spawn', () => {
    expect(isBlocked(farm, 3, 4)).toBe(true);
    const door = findZone(farm, 'door')!;
    const spawn = findZone(farm, 'spawn')!;
    const doorTile = { x: door.x / 16, y: door.y / 16 };
    expect(zonesAt(farm, doorTile).map((z) => z.type)).toContain('door');
    const spawnTile = { x: Math.floor(spawn.x / 16), y: Math.floor(spawn.y / 16) };
    expect(isBlocked(farm, spawnTile.x, spawnTile.y)).toBe(false);
    expect(spawnTile).toEqual({ x: doorTile.x, y: doorTile.y + 1 });
  });

  it('has a clear field and a path from the door', () => {
    const field = findZone(farm, 'field')!;
    for (let y = field.y / 16; y < (field.y + field.height) / 16; y++)
      for (let x = field.x / 16; x < (field.x + field.width) / 16; x++) expect(isBlocked(farm, x, y)).toBe(false);
    expect(isPath(farm, 4, 7)).toBe(true);
  });

  it('wild areas cover a large part of the map', () => {
    const wild = farm.objects.filter((o) => !['object.house', 'object.cart'].includes(o.type));
    expect(wild.length).toBeGreaterThan(60);
  });
});

describe('map: parsing and registry', () => {
  it('rejects maps without the required layers', () => {
    const src = asciiMap(['...']);
    (src.map as { layers: { name: string }[] }).layers.pop();
    expect(() => parseTiledMap(src, objects)).toThrow(/zones/);
  });

  it('rejects unknown object types and missing external tilesets', () => {
    const src = asciiMap(['...']);
    (src.map as { layers: { name: string; objects?: object[] }[] }).layers[1]!.objects = [{ id: 9, type: 'object.ufo', x: 8, y: 16 }];
    expect(() => parseTiledMap(src, objects)).toThrow(MapError);
    const farm = farmSource();
    expect(() => parseTiledMap({ id: farm.id, map: farm.map }, objects)).toThrow(/external tileset/);
  });

  it('rasterizes object collision boxes from data', () => {
    const src = asciiMap(['....', '....', '....']);
    (src.map as { layers: { objects?: object[] }[] }).layers[1]!.objects = [{ id: 1, type: 'object.rock-big', x: 32, y: 32, point: true }];
    const map = parseTiledMap(src, objects);
    expect([isBlocked(map, 1, 0), isBlocked(map, 2, 1), isBlocked(map, 0, 0), isBlocked(map, 3, 1), isBlocked(map, 1, 2)]).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
  });

  it('holds several maps', () => {
    const reg = new MapRegistry([asciiMap(['..'], 'map.a'), asciiMap(['...'], 'map.b')], objects);
    expect(reg.ids()).toEqual(['map.a', 'map.b']);
    expect(reg.get('map.b').width).toBe(3);
    expect(() => reg.get('map.c')).toThrow();
    expect(() => new MapRegistry([asciiMap(['.'], 'map.a'), asciiMap(['.'], 'map.a')], objects)).toThrow(/duplicate/);
  });
});
