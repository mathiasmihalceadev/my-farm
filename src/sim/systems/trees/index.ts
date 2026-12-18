import type { TreeDef } from '../../../content';
import type { SimContext, System } from '../../core/system';
import { footprintTiles } from '../map/map';
import { takeFromSlot } from '../inventory';
import { playerTile } from '../player/targeting';
import { addObject, isFreeGround, objectsOf, replaceObject, type WorldObject } from '../world';

declare module '../../core/types' {
  interface EventMap {
    treePlanted: { mapId: string; tree: string; objectId: number; tile: TilePos };
    treeGrew: { mapId: string; tree: string; objectId: number; stage: number };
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

/** Trees from seeds: planting on free ground and one growth step per day per stage length. No watering. */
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

  function grow(mapId: string): void {
    for (const object of [...objectsOf(ctx, mapId)]) {
      const ref = stages.get(object.type);
      if (!ref) continue;
      const stage = ref.tree.stages[ref.index]!;
      const next = ref.tree.stages[ref.index + 1];
      if (!next || !stage.days) continue;
      const age = (object.age ?? 0) + 1;
      // A stage that starts to block movement waits while the player stands on the tile.
      if (age >= stage.days && !playerOn(mapId, object, next.object)) {
        replaceObject(ctx, mapId, object.id, next.object);
        ctx.events.emit('treeGrew', { mapId, tree: ref.tree.id, objectId: object.id, stage: ref.index + 1 });
      } else object.age = Math.min(age, stage.days);
    }
  }

  return {
    id: 'trees',
    init(c) {
      ctx = c;
      stages = treeStages(ctx.content.trees.values());
      ctx.events.on('itemUsed', (e) => {
        if (e.outcome.handled) return;
        const tree = [...ctx.content.trees.values()].find((t) => t.seed === e.item);
        if (!tree || !isFreeGround(ctx, e.mapId, e.tile)) return;
        const object = addObject(ctx, e.mapId, tree.stages[0]!.object, e.tile);
        if (!object) return;
        object.age = 0;
        takeFromSlot(ctx, e.slot, 1);
        e.outcome.handled = true;
        ctx.events.emit('treePlanted', { mapId: e.mapId, tree: tree.id, objectId: object.id, tile: e.tile });
      });
      ctx.events.on('dayStarted', () => {
        for (const mapId of ctx.maps.ids()) grow(mapId);
      });
    },
  };
}
