import type { TreeDef } from '../../../content';
import type { SimContext, System } from '../../core/system';
import { OK, type TilePos } from '../../core/types';
import { footprintTiles, inBounds, isWater } from '../map/map';
import { giveItems, takeFromSlot } from '../inventory';
import { playerTile } from '../player/targeting';
import { addObject, isFreeGround, objectAt, objectsOf, objectTile, replaceObject, touchObject, type WorldObject } from '../world';

declare module '../world' {
  interface WorldObject {
    /** Fruit hanging on a grown fruit tree or bush (0..fruit.max). */
    fruit?: number;
  }
}

declare module '../../core/types' {
  interface CommandMap {
    /** Developer menu: every tree, bush and fruit plant grows one day. */
    debugGrowTrees: NoPayload;
  }
  interface EventMap {
    treePlanted: { mapId: string; tree: string; objectId: number; tile: TilePos };
    treeGrew: { mapId: string; tree: string; objectId: number; stage: number };
    /** A sapling that needs free tiles around it was used where they are not free. */
    treeNeedsSpace: { mapId: string; tree: string; tile: TilePos; spacing: number };
    fruitGrew: { mapId: string; objectId: number; item: string; fruit: number };
    fruitPicked: { mapId: string; objectId: number; tile: TilePos; item: string; count: number };
  }
}

interface StageRef {
  tree: TreeDef;
  index: number;
}

/** Growth stage lookup by object ID. */
export function treeStages(trees: Iterable<TreeDef>): Map<string, StageRef> {
  const out = new Map<string, StageRef>();
  for (const tree of trees) tree.stages.forEach((s, index) => out.set(s.object, { tree, index }));
  return out;
}

/** The tree or bush that grows from a seed or sapling item. */
export function treeForSeed(ctx: SimContext, item: string): TreeDef | undefined {
  for (const t of ctx.content.trees.values()) if (t.seed === item) return t;
  return undefined;
}

/** The fruit plant definition of a grown fruit tree or bush object, if it is one. */
export function fruitPlantOf(ctx: SimContext, object: WorldObject): TreeDef | undefined {
  for (const t of ctx.content.trees.values()) if (t.fruit && t.stages[t.stages.length - 1]!.object === object.type) return t;
  return undefined;
}

/**
 * Spacing rule: every tile within `spacing` of the tile (the 8 neighbours for 1) is
 * inside the map, not a wall or water and has no object on it.
 */
export function hasSpaceAround(ctx: SimContext, mapId: string, tile: TilePos, spacing: number): boolean {
  const map = ctx.maps.get(mapId);
  for (let dy = -spacing; dy <= spacing; dy++)
    for (let dx = -spacing; dx <= spacing; dx++) {
      if (dx === 0 && dy === 0) continue;
      const x = tile.x + dx;
      const y = tile.y + dy;
      if (!inBounds(map, x, y)) return false;
      const i = y * map.width + x;
      if (map.baseBlocked[i] || map.occupant[i] || isWater(map, x, y)) return false;
    }
  return true;
}

/** Why a seed or sapling cannot be planted on the tile, or null if it can. */
export function plantingProblem(ctx: SimContext, mapId: string, item: string, tile: TilePos): 'notPlantable' | 'notFree' | 'needsSpace' | null {
  const tree = treeForSeed(ctx, item);
  if (!tree) return 'notPlantable';
  if (!isFreeGround(ctx, mapId, tile)) return 'notFree';
  if (tree.spacing > 0 && !hasSpaceAround(ctx, mapId, tile, tree.spacing)) return 'needsSpace';
  return null;
}

/**
 * Trees, bushes and fruit plants: planting seeds and saplings, one growth step per day
 * per stage length (no watering), fruit on grown fruit plants, picking fruit.
 */
export function createTreesSystem(): System {
  let ctx: SimContext;
  let stages: Map<string, StageRef>;

  function playerOn(mapId: string, object: WorldObject, type: string): boolean {
    const p = ctx.state.player;
    if (p.mapId !== mapId) return false;
    const map = ctx.maps.get(mapId);
    const def = ctx.content.objects.get(type);
    if (!def?.solid) return false;
    const t = playerTile(p, map.tileSize);
    return footprintTiles(map.width, map.height, map.tileSize, object, def).includes(t.y * map.width + t.x);
  }

  function growFruit(mapId: string, object: WorldObject, tree: TreeDef): void {
    const fruit = tree.fruit!;
    const have = object.fruit ?? 0;
    if (have >= fruit.max) {
      object.age = 0;
      return;
    }
    const age = (object.age ?? 0) + 1;
    if (age < fruit.everyDays) {
      object.age = age;
      return;
    }
    object.age = 0;
    object.fruit = have + 1;
    touchObject(ctx, mapId, object);
    ctx.events.emit('fruitGrew', { mapId, objectId: object.id, item: fruit.item, fruit: object.fruit });
  }

  function grow(mapId: string): void {
    for (const object of [...objectsOf(ctx, mapId)]) {
      const ref = stages.get(object.type);
      if (!ref) continue;
      const stage = ref.tree.stages[ref.index]!;
      const next = ref.tree.stages[ref.index + 1];
      if (!next) {
        if (ref.tree.fruit) growFruit(mapId, object, ref.tree);
        continue;
      }
      if (!stage.days) continue;
      const age = (object.age ?? 0) + 1;
      // A stage that starts to block movement waits while the player stands on the tile.
      if (age >= stage.days && !playerOn(mapId, object, next.object)) {
        replaceObject(ctx, mapId, object.id, next.object);
        if (ref.tree.fruit && ref.index + 1 === ref.tree.stages.length - 1) {
          object.fruit = 0;
          object.age = 0;
        }
        ctx.events.emit('treeGrew', { mapId, tree: ref.tree.id, objectId: object.id, stage: ref.index + 1 });
      } else object.age = Math.min(age, stage.days);
    }
  }

  function growAll(): void {
    for (const mapId of ctx.maps.ids()) grow(mapId);
  }

  return {
    id: 'trees',
    init(c) {
      ctx = c;
      stages = treeStages(ctx.content.trees.values());
      ctx.events.on('itemUsed', (e) => {
        if (e.outcome.handled) return;
        const tree = treeForSeed(ctx, e.item);
        if (!tree) return;
        const problem = plantingProblem(ctx, e.mapId, e.item, e.tile);
        if (problem === 'needsSpace') ctx.events.emit('treeNeedsSpace', { mapId: e.mapId, tree: tree.id, tile: { x: e.tile.x, y: e.tile.y }, spacing: tree.spacing });
        if (problem) return;
        const object = addObject(ctx, e.mapId, tree.stages[0]!.object, e.tile);
        if (!object) return;
        object.age = 0;
        takeFromSlot(ctx, e.slot, 1);
        e.outcome.handled = true;
        ctx.events.emit('treePlanted', { mapId: e.mapId, tree: tree.id, objectId: object.id, tile: e.tile });
      });

      // Right click on a fruit plant picks all its fruit.
      ctx.events.on('tileInteracted', ({ mapId, tile, outcome }) => {
        if (outcome.handled) return;
        const object = objectAt(ctx, mapId, tile);
        const tree = object && fruitPlantOf(ctx, object);
        if (!object || !tree?.fruit || !object.fruit) return;
        outcome.handled = true;
        const count = object.fruit;
        object.fruit = 0;
        touchObject(ctx, mapId, object);
        ctx.events.emit('fruitPicked', { mapId, objectId: object.id, tile: objectTile(ctx, mapId, object), item: tree.fruit.item, count });
        giveItems(ctx, [{ item: tree.fruit.item, count }]);
      });

      // Fruit still hanging on a plant that is cut down goes to the player.
      ctx.events.on('objectRemoved', ({ mapId, object }) => {
        const tree = fruitPlantOf(ctx, object);
        if (tree?.fruit && object.fruit) {
          const map = ctx.maps.get(mapId);
          giveItems(ctx, [{ item: tree.fruit.item, count: object.fruit }], { x: object.x, y: object.y - map.tileSize / 2 });
        }
      });

      ctx.events.on('dayStarted', growAll);
      ctx.commands.register('debugGrowTrees', () => {
        growAll();
        return OK;
      });
    },
  };
}
