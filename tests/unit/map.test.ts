import { describe, expect, it } from 'vitest';
import { loadContent } from '../../src/content';
import { findZone, isBlocked, isPath, MapError, MapRegistry, parseTiledMap, zonesAt } from '../../src/sim';
import { asciiMap, farmSource } from './helpers';

const objects = loadContent().objects;

describe('map: farm.json', () => {
  const farm = parseTiledMap(farmSource(), objects);

  it('is 64x48 tiles of 16 px', () => {
    expect([farm.width, farm.height, farm.tileSize]).toEqual([64, 48, 16]);
  });

  it('has a blocked border (open only at the exits that lead somewhere) and out-of-bounds counts as blocked', () => {
    const open = new Set(farm.zones.filter((z) => z.type === 'exit' && z.name === 'trail-north').map((z) => `${z.x / 16},${z.y / 16}`));
    for (let x = 0; x < farm.width; x++) {
      expect(isBlocked(farm, x, 0)).toBe(!open.has(`${x},0`));
      expect(isBlocked(farm, x, farm.height - 1)).toBe(true);
    }
    expect(open.size).toBe(1);
    for (let y = 0; y < farm.height; y++) expect(isBlocked(farm, 0, y) && isBlocked(farm, farm.width - 1, y)).toBe(true);
    expect(isBlocked(farm, -1, 5)).toBe(true);
    expect(isBlocked(farm, farm.width, 5)).toBe(true);
  });

  it('keeps the farmyard together: house west of the cart, pond below the cart, pasture below the field', () => {
    const house = farm.objects.find((o) => o.type === 'object.house')!;
    const cart = farm.objects.find((o) => o.type === 'object.cart')!;
    expect(cart.x - house.x).toBeGreaterThan(200);
    expect(Math.abs(cart.y - house.y)).toBeLessThan(32);
    const lake = findZone(farm, 'water')!;
    expect(lake.y).toBeGreaterThan(cart.y);
    expect(farm.water.some((w) => w === 1)).toBe(true);
    const field = findZone(farm, 'field')!;
    const pasture = findZone(farm, 'pasture')!;
    expect(pasture.y).toBeGreaterThanOrEqual(field.y + field.height);
    // the farmyard is away from the edges, so the camera has room around it
    expect(house.x).toBeGreaterThan(160);
    expect(house.y).toBeGreaterThan(160);
  });

  it('has two trails leading out of the farm, joined to the farmyard by paths', () => {
    const exits = farm.zones.filter((z) => z.type === 'exit');
    expect(exits.map((z) => z.name).sort()).toEqual(['road-east', 'trail-north']);
    for (const e of exits) {
      const t = { x: e.x / 16, y: e.y / 16 };
      expect(t.x === 0 || t.y === 0 || t.x === farm.width - 1 || t.y === farm.height - 1).toBe(true);
      expect(isPath(farm, t.x, t.y)).toBe(true);
    }
  });

  it('keeps the pasture clear of obstacles', () => {
    const p = findZone(farm, 'pasture')!;
    const inside = farm.objects.filter((o) => o.x >= p.x && o.x < p.x + p.width && o.y > p.y && o.y <= p.y + p.height);
    expect(inside).toEqual([]);
  });

  it('house body is solid (collision from data) and the door zone is in front of the spawn', () => {
    const door = findZone(farm, 'door')!;
    expect(isBlocked(farm, door.x / 16 - 1, door.y / 16 - 1)).toBe(true);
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
    const door = findZone(farm, 'door')!;
    expect(isPath(farm, door.x / 16, door.y / 16 + 2)).toBe(true);
  });

  it('wild areas cover a large part of the map', () => {
    const wild = farm.objects.filter((o) => !['object.house', 'object.cart'].includes(o.type));
    expect(wild.length).toBeGreaterThan(400);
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
