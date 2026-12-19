import type { Content } from '../../../content';
import type { SimContext, System } from '../../core/system';
import type { TilePos } from '../../core/types';
import { giveItems, takeFromSlot } from '../inventory';
import { inBounds, isPath, isWater } from '../map/map';
import { colliderOverlapsTile } from '../player/movement';
import { addObject, inKeepClearZone, objectAt, objectTile, removeObject, replaceObject, type WorldObject } from '../world';

export interface BuildingState {
  /** Paths placed by the player per map ID: `x,y` -> path ID (path.straw). */
  maps: Record<string, { paths: Record<string, string> }>;
  /** Bumped on every change, so renderers can skip unchanged frames. */
  rev: number;
}

export type PlacementProblem = 'notPlaceable' | 'outOfMap' | 'blocked' | 'occupied' | 'soil' | 'path' | 'keepClear' | 'player';

declare module '../../core/types' {
  interface GameState {
    building: BuildingState;
  }
  interface EventMap {
    objectPlaced: { mapId: string; item: string; objectId: number; tile: TilePos };
    objectPickedUp: { mapId: string; item: string; type: string; tile: TilePos };
    pathPlaced: { mapId: string; item: string; path: string; tile: TilePos };
    pathRemoved: { mapId: string; item: string; path: string; tile: TilePos };
    gateToggled: { mapId: string; objectId: number; open: boolean; tile: TilePos };
  }
}

const key = (t: TilePos) => `${t.x},${t.y}`;

// ------------------------------------------------------------------ pure rules

/** 4-bit mask of the neighbours for which `connects(x, y)` is true: N=1, E=2, S=4, W=8. */
export function neighbourMask(tile: TilePos, connects: (x: number, y: number) => boolean): number {
  const { x, y } = tile;
  return (connects(x, y - 1) ? 1 : 0) | (connects(x + 1, y) ? 2 : 0) | (connects(x, y + 1) ? 4 : 0) | (connects(x - 1, y) ? 8 : 0);
}

/** A gate stands vertically (opens north-south) when its connections are only north and/or south. */
export function isGateVertical(mask: number): boolean {
  return (mask & 5) !== 0 && (mask & 10) === 0;
}

export function placeableObjectOf(content: Content, item: string): string | undefined {
  return content.building.placeables.find((p) => p.item === item)?.object;
}

export function pathDefOf(content: Content, item: string): Content['building']['paths'][number] | undefined {
  return content.building.paths.find((p) => p.item === item);
}

/** True if the item is placed in the world (object or path) by the building system. */
export function isPlaceable(content: Content, item: string): boolean {
  return !!placeableObjectOf(content, item) || !!pathDefOf(content, item);
}

/** The gate pair the object type belongs to, and whether this type is the open one. */
export function gateOf(content: Content, type: string): { closed: string; open: string; isOpen: boolean } | undefined {
  const g = content.building.gates.find((x) => x.closed === type || x.open === type);
  return g && { ...g, isOpen: g.open === type };
}

// ------------------------------------------------------------------ public interface

export function pathsOf(ctx: SimContext, mapId: string): Record<string, string> {
  return ctx.state.building.maps[mapId]?.paths ?? {};
}

/** ID of the path placed on the tile, if any. */
export function pathAt(ctx: SimContext, mapId: string, tile: TilePos): string | undefined {
  return pathsOf(ctx, mapId)[key(tile)];
}

/** Recomputes the map's placed-path cache from state (also after loading a save). */
export function rebuildFloor(ctx: SimContext, mapId: string): void {
  const map = ctx.maps.get(mapId);
  map.floor.fill(0);
  for (const k of Object.keys(pathsOf(ctx, mapId))) {
    const [x, y] = k.split(',').map(Number) as [number, number];
    if (inBounds(map, x, y)) map.floor[y * map.width + x] = 1;
  }
}

/** Connection mask of the object on the tile with neighbours of the same `connect` group (fences and gates). */
export function connectionMask(ctx: SimContext, mapId: string, tile: TilePos): number {
  const self = objectAt(ctx, mapId, tile);
  const group = self && ctx.content.objects.get(self.type)?.connect;
  if (!group) return 0;
  return neighbourMask(tile, (x, y) => {
    const o = objectAt(ctx, mapId, { x, y });
    const def = o && ctx.content.objects.get(o.type);
    // same kind of fence, or a building a fence can run up to
    return !!def && (def.connect === group || !!def.fenceJoin);
  });
}

/**
 * Tiles an object placeable would cover when placed at `tile`, and the top-left one (what addObject takes).
 * `tile` is the middle of the bottom row of the footprint, so a building stands on the tile under the
 * pointer like a fence does. Paths and 1×1 objects cover just `tile`.
 */
export function placementFootprint(ctx: SimContext, item: string, tile: TilePos, tileSize = 16): { topLeft: TilePos; tiles: TilePos[] } {
  const def = ctx.content.objects.get(placeableObjectOf(ctx.content, item) ?? '');
  const fw = def ? Math.max(1, Math.round(def.collision.w / tileSize)) : 1;
  const fh = def ? Math.max(1, Math.round(def.collision.h / tileSize)) : 1;
  const topLeft = { x: tile.x - Math.floor((fw - 1) / 2), y: tile.y - (fh - 1) };
  const tiles: TilePos[] = [];
  for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) tiles.push({ x: topLeft.x + x, y: topLeft.y + y });
  return { topLeft, tiles };
}

/**
 * Why the item cannot be placed on the tile, or null if it can.
 * Objects: every tile of the footprint is open ground or a path, with nothing on it, no tilled soil, not
 * in a zone that must stay clear, and not under the player if the object is solid. Paths: open ground with
 * no path, object or tilled soil.
 */
export function placementProblem(ctx: SimContext, mapId: string, item: string, tile: TilePos): PlacementProblem | null {
  const map = ctx.maps.get(mapId);
  const objectType = placeableObjectOf(ctx.content, item);
  const path = pathDefOf(ctx.content, item);
  if (!objectType && !path) return 'notPlaceable';
  const tiles = path ? [tile] : placementFootprint(ctx, item, tile, map.tileSize).tiles;
  const p = ctx.state.player;
  const solid = !!objectType && !!ctx.content.objects.get(objectType)?.solid;
  for (const t of tiles) {
    if (!inBounds(map, t.x, t.y)) return 'outOfMap';
    const i = t.y * map.width + t.x;
    if (map.baseBlocked[i] || isWater(map, t.x, t.y)) return 'blocked';
    if (map.occupant[i]) return 'occupied';
    if (map.cover[i]) return 'soil';
    if (path) return isPath(map, t.x, t.y) ? 'path' : null;
    if (inKeepClearZone(map, t)) return 'keepClear';
    if (solid && p.mapId === mapId && colliderOverlapsTile(p, ctx.content.balance.player.collider, t, map.tileSize)) return 'player';
  }
  return null;
}

/**
 * Building: placing objects (fences, gates, chests) and paths from the hotbar, picking
 * them back up with tools, opening and closing gates.
 */
export function createBuildingSystem(): System {
  let ctx: SimContext;
  const changed = () => ctx.state.building.rev++;

  function setFloor(mapId: string, tile: TilePos, on: boolean): void {
    const map = ctx.maps.get(mapId);
    if (inBounds(map, tile.x, tile.y)) map.floor[tile.y * map.width + tile.x] = on ? 1 : 0;
  }

  function place(mapId: string, item: string, slot: number, tile: TilePos): boolean {
    if (placementProblem(ctx, mapId, item, tile)) return false;
    const t = { x: tile.x, y: tile.y };
    const objectType = placeableObjectOf(ctx.content, item);
    if (objectType) {
      const object = addObject(ctx, mapId, objectType, placementFootprint(ctx, item, t, ctx.maps.get(mapId).tileSize).topLeft);
      if (!object) return false;
      takeFromSlot(ctx, slot, 1);
      ctx.events.emit('objectPlaced', { mapId, item, objectId: object.id, tile: t });
      return true;
    }
    const path = pathDefOf(ctx.content, item)!;
    (ctx.state.building.maps[mapId] ??= { paths: {} }).paths[key(t)] = path.id;
    setFloor(mapId, t, true);
    changed();
    takeFromSlot(ctx, slot, 1);
    ctx.events.emit('pathPlaced', { mapId, item, path: path.id, tile: t });
    return true;
  }

  function pickUp(mapId: string, object: WorldObject, item: string): void {
    const tile = objectTile(ctx, mapId, object);
    removeObject(ctx, mapId, object.id);
    ctx.events.emit('objectPickedUp', { mapId, item, type: object.type, tile });
    giveItems(ctx, [{ item, count: 1 }]);
  }

  function removePath(mapId: string, tile: TilePos): boolean {
    const id = pathAt(ctx, mapId, tile);
    const def = id && ctx.content.building.paths.find((p) => p.id === id);
    if (!id) return false;
    delete ctx.state.building.maps[mapId]!.paths[key(tile)];
    setFloor(mapId, tile, false);
    changed();
    const t = { x: tile.x, y: tile.y };
    if (def) {
      ctx.events.emit('pathRemoved', { mapId, item: def.item, path: id, tile: t });
      giveItems(ctx, [{ item: def.item, count: 1 }]);
    }
    return true;
  }

  function toggleGate(mapId: string, object: WorldObject): boolean {
    const gate = gateOf(ctx.content, object.type);
    if (!gate) return false;
    const tile = objectTile(ctx, mapId, object);
    const map = ctx.maps.get(mapId);
    const p = ctx.state.player;
    // Never close a gate on the player.
    if (gate.isOpen && p.mapId === mapId && colliderOverlapsTile(p, ctx.content.balance.player.collider, tile, map.tileSize)) return true;
    replaceObject(ctx, mapId, object.id, gate.isOpen ? gate.closed : gate.open);
    ctx.events.emit('gateToggled', { mapId, objectId: object.id, open: !gate.isOpen, tile });
    return true;
  }

  return {
    id: 'building',
    init(c) {
      ctx = c;
      ctx.state.building = { maps: {}, rev: 0 };
      for (const mapId of ctx.maps.ids()) ctx.state.building.maps[mapId] = { paths: {} };
      ctx.events.on('stateLoaded', () => {
        for (const mapId of ctx.maps.ids()) {
          ctx.state.building.maps[mapId] ??= { paths: {} };
          rebuildFloor(ctx, mapId);
        }
        ctx.state.building.rev++;
      });

      ctx.events.on('itemUsed', (e) => {
        if (e.outcome.handled || !isPlaceable(ctx.content, e.item)) return;
        if (place(e.mapId, e.item, e.slot, e.tile)) e.outcome.handled = true;
      });

      // Runs after clearing (obstacles), farming (the hoe tills free ground) and storage (full chests resist).
      ctx.events.on('toolUsed', ({ tool, tile, mapId, outcome }) => {
        if (outcome.handled) return;
        const object = objectAt(ctx, mapId, tile);
        if (object) {
          const item = ctx.content.objects.get(object.type)?.item;
          if (item && ctx.content.building.pickupTools.includes(tool)) {
            pickUp(mapId, object, item);
            outcome.handled = true;
          }
          return;
        }
        if (ctx.content.building.pathRemoveTools.includes(tool) && removePath(mapId, tile)) outcome.handled = true;
      });

      ctx.events.on('tileInteracted', ({ mapId, tile, outcome }) => {
        if (outcome.handled) return;
        const object = objectAt(ctx, mapId, tile);
        if (object && toggleGate(mapId, object)) outcome.handled = true;
      });
    },
  };
}
