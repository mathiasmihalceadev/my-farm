import type { AnimalDef } from '../../../content';
import { Rng } from '../../core/rng';
import type { SimContext, System } from '../../core/system';
import { OK, reject, type Facing, type RngState, type TilePos } from '../../core/types';
import { giveItems, selectedStack } from '../inventory';
import { isBlocked, isWater } from '../map/map';
import { moveWithCollision } from '../player/movement';
import { isWet } from '../weather';
import { objectById, objectsOf, touchObject, type WorldObject } from '../world';

declare module '../world' {
  interface WorldObject {
    /** Feed stored in an animal home (coop, barn). */
    hay?: number;
  }
}

/** What an animal is doing right now. Saved too, so a loaded game picks up where it was. */
export type AnimalActivity = 'idle' | 'walk' | 'eat';

export interface Animal {
  id: number;
  /** Content ID (animal.chicken). */
  type: string;
  /** Index into the animal's `variants` (its look and product). */
  variant: number;
  /** World object ID of its home on the same map. */
  home: number;
  /** Feet (bottom-centre) in px. */
  x: number;
  y: number;
  facing: Facing;
  /** In its home: not drawn, not in the way. */
  inside: boolean;
  /** 0..rules.maxFriendship. */
  friendship: number;
  /** Ate today. */
  fed: boolean;
  /** Petted today. */
  petted: boolean;
  /** Fed days towards the next product. */
  growth: number;
  /** A product is waiting to be collected. */
  ready: boolean;
  act: AnimalActivity;
  /** Seconds left in the activity. */
  timer: number;
  /** Walk target (px). */
  tx: number;
  ty: number;
}

export interface AnimalsState {
  maps: Record<string, { animals: Animal[] }>;
  nextId: number;
  /** Own random stream, so animals wandering never changes the rest of the game's randomness. */
  rng: RngState;
  /** Bumped on every change a renderer cares about (adopted, product, inside/outside). */
  rev: number;
}

export interface HomeInfo {
  kind: string;
  hay: number;
  maxHay: number;
  animals: number;
  capacity: number;
}

declare module '../../core/types' {
  interface GameState {
    animals: AnimalsState;
  }
  interface CommandMap {
    /** Bought at the cart (`onBuy`): a new animal moves into a home with room. */
    adoptAnimal: { item: string };
    /** Developer menu: every animal has its product ready. */
    debugAnimalProducts: NoPayload;
  }
  interface EventMap {
    animalAdopted: { mapId: string; animalId: number; type: string; home: number };
    animalPetted: { mapId: string; animalId: number; type: string; friendship: number };
    productCollected: { mapId: string; animalId: number; item: string };
    productReady: { mapId: string; animalId: number; item: string };
    homeFed: { mapId: string; objectId: number; count: number; hay: number };
    homeInspected: { mapId: string; objectId: number } & HomeInfo;
  }
}

const DOOR_REACH = 3;
const STUCK_SECONDS = 2.5;

/** The product an animal gives, by its variant. */
export function productOf(def: AnimalDef, a: Pick<Animal, 'variant'>): string {
  return (def.variants[a.variant] ?? def.variants[0]!).product;
}

/** Sheet the animal is drawn with: its variant, or the `bare` look while a product grows back. */
export function spriteOf(def: AnimalDef, a: Pick<Animal, 'variant' | 'ready'>): string {
  const v = def.variants[a.variant] ?? def.variants[0]!;
  return !a.ready && v.bare ? v.bare : v.sprite;
}

export function animalsOf(ctx: Pick<SimContext, 'state'>, mapId: string): Animal[] {
  return ctx.state.animals?.maps[mapId]?.animals ?? [];
}

/** The point in front of a home's door, where animals go in and out (px). */
export function homeDoor(ctx: SimContext, mapId: string, home: WorldObject): { x: number; y: number } {
  const map = ctx.maps.get(mapId);
  return { x: home.x, y: home.y + map.tileSize * 0.75 };
}

/** Kind, feed and residents of a home object, or null if the object is not a home. */
export function homeInfo(ctx: SimContext, mapId: string, object: WorldObject): HomeInfo | null {
  const def = ctx.content.animalHomes.get(object.type);
  if (!def) return null;
  return { kind: def.kind, hay: object.hay ?? 0, maxHay: def.hay, animals: animalsOf(ctx, mapId).filter((a) => a.home === object.id).length, capacity: def.capacity };
}

/**
 * The animal clicked on a tile: the tile's centre is on (or just around) the animal's body, nearest first.
 * Animals inside homes are not on the map.
 */
export function animalAt(ctx: SimContext, mapId: string, tile: TilePos): Animal | undefined {
  const ts = ctx.maps.get(mapId).tileSize;
  const cx = tile.x * ts + ts / 2;
  const cy = tile.y * ts + ts / 2;
  let best: Animal | undefined;
  let bestD = Infinity;
  for (const a of animalsOf(ctx, mapId)) {
    if (a.inside) continue;
    const w = ctx.content.animals.get(a.type)?.collider.w ?? 12;
    const bodyH = w + 6;
    if (Math.abs(a.x - cx) > w / 2 + 6 || cy < a.y - bodyH - 4 || cy > a.y + 6) continue;
    const d = Math.hypot(a.x - cx, a.y - bodyH / 2 - cy);
    if (d < bestD) {
      best = a;
      bestD = d;
    }
  }
  return best;
}

/**
 * Animals: bought at the cart into a coop or barn, they wander near home by day and sleep inside at
 * night. Each eats one hay a day from its home; a fed animal makes its product every `everyDays` fed days,
 * collected with a right click. Petting once a day raises friendship (kept for later features).
 */
export function createAnimalsSystem(): System {
  let ctx: SimContext;
  let rng: Rng;
  /** Seconds each walking animal has not moved (not saved: only for giving up on blocked walks). */
  const stuck = new Map<number, number>();

  const rules = () => ctx.content.animalRules;
  const changed = () => ctx.state.animals.rev++;
  const slot = (mapId: string) => (ctx.state.animals.maps[mapId] ??= { animals: [] });

  function homesFor(def: AnimalDef): { mapId: string; home: WorldObject }[] {
    const order = [ctx.state.player.mapId, ...ctx.maps.ids().filter((id) => id !== ctx.state.player.mapId)];
    const out: { mapId: string; home: WorldObject }[] = [];
    for (const mapId of order)
      for (const o of objectsOf(ctx, mapId)) if (ctx.content.animalHomes.get(o.type)?.kind === def.home) out.push({ mapId, home: o });
    return out;
  }

  /** Eats one feed from its home if it has not eaten today and the home has any. */
  function eat(mapId: string, a: Animal): void {
    if (a.fed) return;
    const home = objectById(ctx, mapId, a.home);
    if (!home || !home.hay) return;
    home.hay -= 1;
    a.fed = true;
    touchObject(ctx, mapId, home);
  }

  function adopt(item: string) {
    const def = ctx.content.animals.get(item);
    if (!def) return reject('notAnAnimal');
    const homes = homesFor(def);
    if (homes.length === 0) return reject(`noHome.${def.home}`);
    const free = homes.find(({ mapId, home }) => (homeInfo(ctx, mapId, home)?.animals ?? 0) < (ctx.content.animalHomes.get(home.type)?.capacity ?? 0));
    if (!free) return reject(`homeFull.${def.home}`);
    const { mapId, home } = free;
    const door = homeDoor(ctx, mapId, home);
    const a: Animal = {
      id: ctx.state.animals.nextId++,
      type: def.id,
      variant: rng.int(0, def.variants.length - 1),
      home: home.id,
      x: door.x,
      y: door.y,
      facing: 'down',
      inside: !outsideTime(),
      friendship: 0,
      fed: false,
      petted: false,
      growth: 0,
      ready: false,
      act: 'idle',
      timer: 1,
      tx: door.x,
      ty: door.y,
    };
    slot(mapId).animals.push(a);
    eat(mapId, a);
    changed();
    ctx.events.emit('animalAdopted', { mapId, animalId: a.id, type: a.type, home: home.id });
    return OK;
  }

  function outsideTime(): boolean {
    const m = ctx.state.time.minute;
    const wet = ctx.state.weather ? isWet(ctx.state.weather.today) : false;
    return !wet && m >= rules().outsideFromMinute && m < rules().homeAtMinute;
  }

  function newDay(): void {
    const r = rules();
    for (const [mapId, { animals }] of Object.entries(ctx.state.animals.maps)) {
      for (const a of animals) {
        const def = ctx.content.animals.get(a.type);
        if (!def) continue;
        if (a.fed) {
          a.friendship = Math.min(r.maxFriendship, a.friendship + r.fedFriendship);
          a.growth += 1;
          if (a.growth >= def.everyDays && !a.ready) {
            a.ready = true;
            a.growth = 0;
            ctx.events.emit('productReady', { mapId, animalId: a.id, item: productOf(def, a) });
          }
        } else a.friendship = Math.max(0, a.friendship + r.hungryFriendship);
        a.fed = false;
        a.petted = false;
        // The night was spent inside: start the day at the door.
        const home = objectById(ctx, mapId, a.home);
        if (home) Object.assign(a, homeDoor(ctx, mapId, home));
        Object.assign(a, { inside: true, act: 'idle' as AnimalActivity, timer: rng.next() * 3, tx: a.x, ty: a.y });
        eat(mapId, a);
      }
      // Animals whose home is gone (picked up) leave with it.
      ctx.state.animals.maps[mapId]!.animals = animals.filter((a) => objectById(ctx, mapId, a.home));
    }
    changed();
  }

  /** Picks a walkable point near home to walk to, or stays put. */
  function chooseActivity(mapId: string, a: Animal, door: { x: number; y: number }): void {
    const map = ctx.maps.get(mapId);
    const r = rng.next();
    if (r < 0.45) {
      for (let tries = 0; tries < 4; tries++) {
        const rad = rules().wanderRadius * map.tileSize;
        const x = door.x + (rng.next() * 2 - 1) * rad;
        const y = door.y + rng.next() * rad - rad * 0.25;
        const tx = Math.floor(x / map.tileSize);
        const ty = Math.floor((y - 1) / map.tileSize);
        if (isBlocked(map, tx, ty) || isWater(map, tx, ty)) continue;
        Object.assign(a, { act: 'walk', tx: Math.round(x), ty: Math.round(y), timer: 8 });
        return;
      }
    }
    if (r < 0.7) Object.assign(a, { act: 'eat', timer: 2 + rng.next() * 2 });
    else Object.assign(a, { act: 'idle', timer: 1 + rng.next() * 2.5 });
  }

  /** Moves towards (tx, ty); returns true when there. */
  function walk(mapId: string, a: Animal, def: AnimalDef, dt: number): boolean {
    const dx = a.tx - a.x;
    const dy = a.ty - a.y;
    const d = Math.hypot(dx, dy);
    if (d <= DOOR_REACH) return true;
    const step = Math.min(d, def.speed * dt);
    const next = moveWithCollision(ctx.maps.get(mapId), a, (dx / d) * step, (dy / d) * step, def.collider);
    const moved = Math.hypot(next.x - a.x, next.y - a.y);
    stuck.set(a.id, moved < step * 0.25 ? (stuck.get(a.id) ?? 0) + dt : 0);
    a.facing = Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : dy < 0 ? 'up' : 'down';
    a.x = next.x;
    a.y = next.y;
    return false;
  }

  function step(dt: number): void {
    const out = outsideTime();
    for (const [mapId, { animals }] of Object.entries(ctx.state.animals.maps)) {
      for (const a of animals) {
        const def = ctx.content.animals.get(a.type);
        const home = objectById(ctx, mapId, a.home);
        if (!def || !home) continue;
        const door = homeDoor(ctx, mapId, home);
        if (a.inside) {
          // Out in the morning, one by one.
          if (!out) continue;
          a.timer -= dt;
          if (a.timer > 0) continue;
          Object.assign(a, { inside: false, x: door.x, y: door.y, facing: 'down' as Facing });
          chooseActivity(mapId, a, door);
          changed();
          continue;
        }
        if (!out) {
          // Home time: walk to the door and go in (or just go in if the way is blocked).
          Object.assign(a, { act: 'walk' as AnimalActivity, tx: door.x, ty: door.y });
          if (walk(mapId, a, def, dt) || (stuck.get(a.id) ?? 0) > STUCK_SECONDS) {
            Object.assign(a, { inside: true, act: 'idle' as AnimalActivity, timer: rng.next() * 3, x: door.x, y: door.y });
            stuck.delete(a.id);
            changed();
          }
          continue;
        }
        a.timer -= dt;
        if (a.act === 'walk') {
          if (walk(mapId, a, def, dt) || a.timer <= 0 || (stuck.get(a.id) ?? 0) > STUCK_SECONDS) {
            stuck.delete(a.id);
            Object.assign(a, { act: 'idle' as AnimalActivity, timer: 0.5 + rng.next() * 2 });
          }
        } else if (a.timer <= 0) chooseActivity(mapId, a, door);
      }
    }
  }

  return {
    id: 'animals',
    init(c) {
      ctx = c;
      ctx.state.animals = { maps: {}, nextId: 1, rng: Rng.createState(Math.floor(ctx.rng.next() * 2 ** 32)), rev: 0 };
      rng = new Rng(ctx.state.animals.rng);
      for (const mapId of ctx.maps.ids()) ctx.state.animals.maps[mapId] = { animals: [] };

      ctx.commands.register('adoptAnimal', ({ item }) => adopt(item));

      ctx.commands.register('debugAnimalProducts', () => {
        for (const [mapId, { animals }] of Object.entries(ctx.state.animals.maps))
          for (const a of animals) {
            const def = ctx.content.animals.get(a.type);
            if (!def || a.ready) continue;
            a.ready = true;
            ctx.events.emit('productReady', { mapId, animalId: a.id, item: productOf(def, a) });
          }
        changed();
        return OK;
      });

      ctx.events.on('dayStarted', newDay);
      ctx.events.on('stateLoaded', () => {
        // The random stream object was replaced by the loaded one.
        rng = new Rng(ctx.state.animals.rng);
        for (const mapId of ctx.maps.ids()) ctx.state.animals.maps[mapId] ??= { animals: [] };
        stuck.clear();
        changed();
      });

      // Registered before the farming, tree and building systems: the animal standing on a tile comes first.
      ctx.events.on('tileInteracted', ({ mapId, tile, outcome }) => {
        if (outcome.handled) return;
        const a = animalAt(ctx, mapId, tile);
        if (a) {
          outcome.handled = true;
          const def = ctx.content.animals.get(a.type);
          if (!def) return;
          if (a.ready) {
            const item = productOf(def, a);
            a.ready = false;
            giveItems(ctx, [{ item, count: 1 }], a);
            changed();
            ctx.events.emit('productCollected', { mapId, animalId: a.id, item });
            return;
          }
          if (!a.petted) {
            a.petted = true;
            a.friendship = Math.min(rules().maxFriendship, a.friendship + rules().petFriendship);
          }
          // Stop and look at the farmer for a moment.
          Object.assign(a, { act: 'idle' as AnimalActivity, timer: 1.5 });
          ctx.events.emit('animalPetted', { mapId, animalId: a.id, type: a.type, friendship: a.friendship });
          return;
        }
        const map = ctx.maps.get(mapId);
        const id = map.occupant[tile.y * map.width + tile.x];
        const home = id ? objectById(ctx, mapId, id) : undefined;
        const info = home && homeInfo(ctx, mapId, home);
        if (!home || !info) return;
        outcome.handled = true;
        const held = selectedStack(ctx);
        if (held?.item === rules().feed && info.hay < info.maxHay) {
          const n = Math.min(held.count, info.maxHay - info.hay);
          held.count -= n;
          const inv = ctx.state.inventory;
          if (held.count === 0) inv.slots[inv.selected] = null;
          ctx.events.emit('inventoryChanged', {});
          home.hay = info.hay + n;
          touchObject(ctx, mapId, home);
          // Hungry residents eat right away.
          for (const a of animalsOf(ctx, mapId)) if (a.home === home.id) eat(mapId, a);
          ctx.events.emit('homeFed', { mapId, objectId: home.id, count: n, hay: home.hay ?? 0 });
          return;
        }
        ctx.events.emit('homeInspected', { mapId, objectId: home.id, ...homeInfo(ctx, mapId, home)! });
      });

      // A home with animals in it resists pick-up (registered before the building system).
      ctx.events.on('toolUsed', ({ tool, tile, mapId, outcome }) => {
        if (outcome.handled || !ctx.content.building.pickupTools.includes(tool)) return;
        const map = ctx.maps.get(mapId);
        const id = map.occupant[tile.y * map.width + tile.x];
        const home = id ? objectById(ctx, mapId, id) : undefined;
        const info = home && homeInfo(ctx, mapId, home);
        if (!info || info.animals === 0) return;
        outcome.handled = true;
        ctx.events.emit('homeInspected', { mapId, objectId: home!.id, ...info });
      });
    },
    step(_c, dt) {
      step(dt);
    },
  };
}
