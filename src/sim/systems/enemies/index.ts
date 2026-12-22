import type { EnemyDef, NestDef } from '../../../content';
import type { SimContext, System } from '../../core/system';
import { OK, reject, type Vec2 } from '../../core/types';
import { changeMoney } from '../economy';
import { hurtPlayer } from '../health';
import { dropOnGround, giveItems, type ItemStack } from '../inventory';
import { isBlocked, isWater, type GameMap } from '../map/map';
import { spotFits } from '../npcs';
import { moveWithCollision } from '../player';
import { placePosition } from '../places';
import { bossBeaten, recordBoss } from '../story';
import { addObject, removeObject, touchObject, type WorldObject } from '../world';
import { RegionShape } from '../worldgen';

export type EnemyMode = 'idle' | 'wander' | 'alert' | 'approach' | 'windup' | 'attack' | 'recover' | 'hurt' | 'dead' | 'leave' | 'tired' | 'calm' | 'circle';

type AttackDef = EnemyDef['attack'];
type PackDef = NonNullable<EnemyDef['pack']>;
type ThiefDef = NonNullable<EnemyDef['thief']>;

/** A hostile creature near the player (saved, like wildlife: a loaded game goes on the same). */
export interface Enemy {
  id: number;
  type: string;
  mapId: string;
  /** Feet position in px. */
  x: number;
  y: number;
  /** Where it was when the fight began (it gives up past `leash`). */
  homeX: number;
  homeY: number;
  hp: number;
  mode: EnemyMode;
  timer: number;
  /** Heading: wandering, the locked line of a charge or lunge. */
  dir: Vec2;
  facing: 'left' | 'right';
  /** Provoked: it fights even out of its aggro range (it was hit, or stirred from its nest). */
  angry: boolean;
  /** Seconds spent chasing (wasps give up). */
  chase: number;
  knock: { x: number; y: number; t: number } | null;
  /** Swings that already hit it. */
  hitBy: number[];
  /** Wasps: the nest they came from. */
  nest?: number;
  /** The attack it is about to make: -1 = its main one, else one of its other attacks. */
  attackIx?: number;
  /** A boss: attacks left before it tires; whether the fight is on, and where the farmer stood when it began. */
  series?: number;
  fight?: boolean;
  retryAt?: Vec2;
  /** A pack member: the id of its leader. */
  leader?: number;
  /** Circling the farmer: its angle round him (rad) and distance (px). */
  ring?: { a: number; r: number };
  /** A pack leader: seconds until one of the pack lunges, and until it may howl again. */
  lungeIn?: number;
  howlIn?: number;
  /** A thief: the stack it carries off; seconds spent out of range, and stuck right by the farmer. */
  stolen?: ItemStack | null;
  away?: number;
  stuck?: number;
}

export interface EnemiesState {
  actors: Enemy[];
  nextId: number;
  spawnIn: number;
}

declare module '../../core/types' {
  interface GameState {
    enemies: EnemiesState;
  }
  interface CommandMap {
    /** Developer menu and tests: an enemy of this kind a few steps from the player. */
    debugSpawnEnemy: { enemy: string; dx?: number; dy?: number };
  }
  interface EventMap {
    /** It noticed the player (a "!" over it). */
    enemyAlerted: { id: number; enemy: string };
    /** It gets ready to attack: the warning the player can read. */
    enemyWindup: { id: number; enemy: string };
    enemyAttack: { id: number; enemy: string; kind: AttackDef['kind'] };
    /** A boss fight began (the farmer stepped into its arena), ended (left, fainted or won). */
    bossStarted: { id: number; enemy: string };
    bossEnded: { id: number; enemy: string; beaten: boolean; retry: boolean };
    /** A boss tired after a series of attacks: now a blow lands in full. */
    bossTired: { id: number; enemy: string };
    enemyHit: { id: number; enemy: string; damage: number; x: number; y: number };
    enemyKilled: { id: number; enemy: string; x: number; y: number };
    /** A nest let out its swarm, or was broken. */
    nestStirred: { mapId: string; objectId: number; count: number };
    nestBroken: { mapId: string; objectId: number; x: number; y: number };
    /** A pack leader howled: its pack closed round the farmer (`formed`), or one of them was hurt. */
    packHowl: { id: number; enemy: string; mapId: string; x: number; y: number; formed: boolean };
    /** A pack's leader fell and the rest (`fled` of them) run off: "drive the wolves away" counts this. */
    packRouted: { id: number; enemy: string; mapId: string; x: number; y: number; fled: number };
    /** A thief took a stack from the inventory. */
    itemStolen: { id: number; enemy: string; item: string; count: number };
    /** A thief was caught: it gave back what it took (item null: nothing) with a bonus, and vanished. */
    thiefCaught: { id: number; enemy: string; x: number; y: number; item: string | null; count: number; money: number; items: ItemStack[] };
    /** A thief got away; what it took (if anything) is gone. */
    thiefEscaped: { id: number; enemy: string; item: string | null; count: number };
  }
}

declare module '../world' {
  interface WorldObject {
    /** A nest: the day its swarm last came out, and the hits it has taken. */
    stirredDay?: number;
    nestHits?: number;
  }
}

const TILE = 16;

export function enemyAbout(def: EnemyDef, minute: number): boolean {
  const m = ((minute % 1440) + 1440) % 1440;
  return def.hours.some(([a, b]) => m >= a && m < b);
}

/** Hostile creatures: they appear deeper in the regions by ground and hour, warn, attack, and drop what they carry. */
export function createEnemiesSystem(): System {
  let ctx: SimContext;
  const shapes = new Map<string, RegionShape>();
  const nestCache = new Map<string, { rev: number; list: WorldObject[] }>();
  const rules = () => ctx.content.enemies.rules;

  /** Day the nests were last hung (-1: not yet in this session, or the map was rebuilt). */
  let placed = -1;

  function shapeOf(mapId: string): RegionShape | null {
    const key = `${mapId}:${ctx.state.seed}`;
    let s = shapes.get(key);
    if (!s) {
      const region = ctx.content.regions.get(mapId);
      const biome = region && ctx.content.biomes.get(region.biome);
      if (!region || !biome) return null;
      s = new RegionShape(region, biome, ctx.state.seed);
      shapes.set(key, s);
    }
    return s;
  }

  /** Where the region is entered (the deeper from here, the more dangerous). */
  function entryOf(mapId: string): Vec2 | null {
    const region = ctx.content.regions.get(mapId);
    if (!region || !ctx.maps.has(mapId)) return null;
    const z = ctx.maps.get(mapId).zones.find((q) => q.name === region.entry.entryZone);
    return z ? { x: z.x + z.width / 2, y: z.y + z.height / 2 } : null;
  }

  function tilesFromEntry(mapId: string, x: number, y: number): number {
    const e = entryOf(mapId);
    return e ? Math.hypot(x - e.x, y - e.y) / TILE : Infinity;
  }

  function spawn(def: EnemyDef, mapId: string, x: number, y: number, extra: Partial<Enemy> = {}): Enemy {
    const e: Enemy = {
      id: ctx.state.enemies.nextId++,
      type: def.id,
      mapId,
      x,
      y,
      homeX: x,
      homeY: y,
      hp: def.hp,
      mode: 'idle',
      timer: 0.5 + ctx.rng.next() * 2,
      dir: { x: 0, y: 0 },
      facing: ctx.rng.chance(0.5) ? 'left' : 'right',
      angry: false,
      chase: 0,
      knock: null,
      hitBy: [],
      ...extra,
    };
    ctx.state.enemies.actors.push(e);
    return e;
  }

  /** A leader and its pack around it (members on free ground near it). */
  function spawnPack(def: EnemyDef, mapId: string, x: number, y: number, extra: Partial<Enemy> = {}): Enemy {
    const pk = def.pack!;
    const lead = spawn(def, mapId, x, y, { ...extra, lungeIn: ctx.rng.next() * 2 + pk.lungeEvery[0], howlIn: 0 });
    const member = ctx.content.enemies.byId.get(pk.member);
    if (!member) return lead;
    const map = ctx.maps.has(mapId) ? ctx.maps.get(mapId) : null;
    const n = ctx.rng.int(pk.size[0], pk.size[1]);
    for (let i = 0; i < n; i++) {
      let at = { x, y };
      for (let t = 0; t < 8; t++) {
        const a = ctx.rng.next() * Math.PI * 2;
        const d = 18 + ctx.rng.next() * 22;
        const q = { x: x + Math.cos(a) * d, y: y + Math.sin(a) * d };
        const tx = Math.floor(q.x / TILE);
        const ty = Math.floor(q.y / TILE);
        if (!map || (tx > 0 && ty > 0 && tx < map.width - 1 && ty < map.height - 1 && !isBlocked(map, tx, ty) && !isWater(map, tx, ty))) {
          at = q;
          break;
        }
      }
      spawn(member, mapId, at.x, at.y, { leader: lead.id });
    }
    return lead;
  }

  function trySpawn(): void {
    const r = rules();
    const p = ctx.state.player;
    if (!r.regions.includes(p.mapId) || !ctx.maps.has(p.mapId)) return;
    const near = ctx.state.enemies.actors.filter((a) => a.mapId === p.mapId && !a.nest && !ctx.content.enemies.byId.get(a.type)?.boss);
    if (near.length >= r.maxNear) return;
    // nothing joins a boss fight
    if (ctx.state.enemies.actors.some((a) => a.fight && a.mapId === p.mapId)) return;
    const shape = shapeOf(p.mapId);
    if (!shape) return;
    const map = ctx.maps.get(p.mapId);
    const angle = ctx.rng.next() * Math.PI * 2;
    const dist = r.spawnRadius[0] + ctx.rng.next() * (r.spawnRadius[1] - r.spawnRadius[0]);
    const tx = Math.floor(p.x / TILE + Math.cos(angle) * dist);
    const ty = Math.floor(p.y / TILE + Math.sin(angle) * dist);
    if (tx < 2 || ty < 2 || tx >= map.width - 2 || ty >= map.height - 2) return;
    if (isBlocked(map, tx, ty) || isWater(map, tx, ty)) return;
    const fromEntry = tilesFromEntry(p.mapId, tx * TILE + 8, ty * TILE + 8);
    if (fromEntry < r.safeRadius) return;
    const zone = shape.zone(tx, ty);
    const fits = [...ctx.content.enemies.byId.values()].filter(
      (d) =>
        d.weight > 0 &&
        zone !== null &&
        d.where.includes(zone) &&
        enemyAbout(d, ctx.state.time.minute) &&
        fromEntry >= d.minDistance &&
        (d.maxNear === undefined || near.filter((a) => a.type === d.id).length < d.maxNear),
    );
    if (!fits.length) return;
    let roll = ctx.rng.next() * fits.reduce((n, d) => n + d.weight, 0);
    const def = fits.find((d) => (roll -= d.weight) < 0) ?? fits[fits.length - 1]!;
    if (def.chance < 1 && ctx.rng.next() >= def.chance) return;
    if (def.pack) spawnPack(def, p.mapId, tx * TILE + 8, ty * TILE + 12);
    else spawn(def, p.mapId, tx * TILE + 8, ty * TILE + 12);
  }

  // ------------------------------------------------------------------ nests

  function nestsOn(mapId: string): WorldObject[] {
    const rev = ctx.state.world.rev;
    const c = nestCache.get(mapId);
    if (c && c.rev === rev) return c.list;
    const types = new Set(ctx.content.enemies.nests.map((n) => n.object));
    const list = (ctx.state.world.maps[mapId]?.objects ?? []).filter((o) => types.has(o.type));
    nestCache.set(mapId, { rev, list });
    return list;
  }

  function nestDef(type: string): NestDef | undefined {
    return ctx.content.enemies.nests.find((n) => n.object === type);
  }

  /** Each morning broken nests grow back, up to the number the map keeps. */
  function placeNests(): void {
    for (const n of ctx.content.enemies.nests) {
      if (!ctx.maps.has(n.map)) continue;
      const shape = shapeOf(n.map);
      if (!shape) continue;
      const map = ctx.maps.get(n.map);
      let have = nestsOn(n.map).filter((o) => o.type === n.object).length;
      for (let tries = 0; have < n.perMap && tries < n.perMap * 60; tries++) {
        const x = ctx.rng.int(6, map.width - 7);
        const y = ctx.rng.int(6, map.height - 7);
        if (!n.where.some((w) => spotFits(shape, w, x, y))) continue;
        if (tilesFromEntry(n.map, x * TILE + 8, y * TILE + 8) < rules().safeRadius) continue;
        if (map.blocked[(y + 1) * map.width + x] || isWater(map, x, y + 1)) continue;
        if (addObject(ctx, n.map, n.object, { x, y })) have++;
      }
    }
  }

  function stirNest(o: WorldObject, mapId: string): void {
    const n = nestDef(o.type);
    if (!n || o.stirredDay === ctx.state.time.day) return;
    o.stirredDay = ctx.state.time.day;
    touchObject(ctx, mapId, o);
    const def = ctx.content.enemies.byId.get(n.enemy)!;
    const count = ctx.rng.int(n.count[0], n.count[1]);
    for (let i = 0; i < count; i++) {
      const e = spawn(def, mapId, o.x + (ctx.rng.next() - 0.5) * 12, o.y - 14 + (ctx.rng.next() - 0.5) * 8, { nest: o.id, angry: true });
      e.mode = 'alert';
      e.timer = 0.2 + i * 0.12;
    }
    ctx.events.emit('nestStirred', { mapId, objectId: o.id, count });
  }

  function hitNest(o: WorldObject, mapId: string): void {
    const n = nestDef(o.type);
    if (!n) return;
    stirNest(o, mapId);
    o.nestHits = (o.nestHits ?? 0) + 1;
    touchObject(ctx, mapId, o);
    if (o.nestHits < n.hits) return;
    for (const d of n.drops) if (ctx.rng.chance(d.chance)) dropOnGround(ctx, d.item, ctx.rng.int(d.min, d.max), { x: o.x, y: o.y - 2 });
    removeObject(ctx, mapId, o.id);
    ctx.events.emit('nestBroken', { mapId, objectId: o.id, x: o.x, y: o.y });
  }

  // ------------------------------------------------------------------ attacks

  function attackOf(e: Enemy, def: EnemyDef): AttackDef {
    const ix = e.attackIx ?? -1;
    return ix >= 0 && def.attacks[ix] ? def.attacks[ix] : def.attack;
  }

  /** The next attack: always the main one, or (with more) one picked at random. */
  function chooseAttack(e: Enemy, def: EnemyDef): void {
    e.attackIx = def.attacks.length ? ctx.rng.int(-1, def.attacks.length - 1) : -1;
  }

  // ------------------------------------------------------------------ bosses

  const seriesOf = (def: EnemyDef) => (def.boss ? ctx.rng.int(def.boss.series[0], def.boss.series[1]) : 0);

  /** Back to its den with full strength, the fight off. */
  function resetBoss(e: Enemy, def: EnemyDef): void {
    Object.assign(e, { x: e.homeX, y: e.homeY, hp: def.hp, mode: 'idle', timer: 1, angry: false, fight: false, knock: null, chase: 0, series: seriesOf(def), retryAt: undefined });
  }

  function endFight(e: Enemy, def: EnemyDef, retry: boolean): void {
    const id = e.id;
    resetBoss(e, def);
    ctx.events.emit('bossEnded', { id, enemy: e.type, beaten: false, retry });
  }

  function calmBoss(e: Enemy, def: EnemyDef): void {
    e.mode = 'calm';
    e.fight = false;
    e.knock = null;
    e.timer = 0;
    for (const d of def.drops)
      if (ctx.rng.chance(d.chance)) dropOnGround(ctx, d.item, ctx.rng.int(d.min, d.max), { x: e.x + (ctx.rng.next() - 0.5) * 16, y: e.y + 6 });
    giveItems(ctx, def.boss?.reward ?? []);
    recordBoss(ctx, def.id);
    ctx.events.emit('enemyKilled', { id: e.id, enemy: e.type, x: e.x, y: e.y });
    ctx.events.emit('bossEnded', { id: e.id, enemy: e.type, beaten: true, retry: false });
  }

  /** A boss not yet beaten waits at its place while the farmer is near it. */
  function keepBosses(): void {
    const p = ctx.state.player;
    for (const def of ctx.content.enemies.byId.values()) {
      if (!def.boss || bossBeaten(ctx, def.id)) continue;
      const at = placePosition(ctx, def.boss.place);
      if (!at || at.mapId !== p.mapId) continue;
      if (ctx.state.enemies.actors.some((a) => a.type === def.id && a.mapId === p.mapId)) continue;
      if (Math.hypot(at.x - p.x, at.y - p.y) / TILE > def.boss.arena + 12) continue;
      // it lies just in front of its den
      spawn(def, p.mapId, at.x, at.y + 26, { series: seriesOf(def), fight: false });
    }
  }

  // ------------------------------------------------------------------ packs

  /** The pack an enemy belongs to: its leader (itself, if it leads one), or none. */
  function leaderOf(e: Enemy): Enemy | undefined {
    if (ctx.content.enemies.byId.get(e.type)?.pack) return e;
    if (e.leader === undefined) return undefined;
    return ctx.state.enemies.actors.find((a) => a.id === e.leader && a.mode !== 'dead');
  }

  function packOf(lead: Enemy): Enemy[] {
    return ctx.state.enemies.actors.filter((a) => (a.id === lead.id || a.leader === lead.id) && a.mode !== 'dead');
  }

  const packRules = (lead: Enemy) => ctx.content.enemies.byId.get(lead.type)?.pack;
  const inPack = (e: Enemy) => e.leader !== undefined || !!ctx.content.enemies.byId.get(e.type)?.pack;

  function howl(lead: Enemy, formed: boolean): void {
    const pk = packRules(lead);
    if (!pk || (lead.howlIn ?? 0) > 0) return;
    lead.howlIn = pk.howlCooldown;
    ctx.events.emit('packHowl', { id: lead.id, enemy: lead.type, mapId: lead.mapId, x: lead.x, y: lead.y, formed });
  }

  /** The whole pack notices the farmer at once and spreads round him; the leader howls. */
  function rousePack(lead: Enemy): void {
    const pk = packRules(lead);
    if (!pk) return;
    const p = ctx.state.player;
    let roused = 0;
    for (const m of packOf(lead)) {
      if (m.mode !== 'idle' && m.mode !== 'wander') continue;
      roused++;
      m.mode = 'alert';
      m.timer = m === lead ? 0.9 : 0.35 + ctx.rng.next() * 0.3;
      m.homeX = m.x;
      m.homeY = m.y;
      m.chase = 0;
      m.angry = true;
      m.ring = { a: Math.atan2(m.y - p.y, m.x - p.x), r: pk.circle[0] + ctx.rng.next() * (pk.circle[1] - pk.circle[0]) };
      face(m, p.x - m.x);
      ctx.events.emit('enemyAlerted', { id: m.id, enemy: m.type });
    }
    if (!roused) return;
    lead.lungeIn = Math.max(lead.lungeIn ?? 0, pk.lungeEvery[0]);
    howl(lead, true);
  }

  /** Its leader fell: the rest of the pack runs. */
  function routPack(lead: Enemy): void {
    let fled = 0;
    for (const m of ctx.state.enemies.actors) {
      if (m.leader !== lead.id || m.mode === 'dead') continue;
      flee(m);
      fled++;
    }
    ctx.events.emit('packRouted', { id: lead.id, enemy: lead.type, mapId: lead.mapId, x: lead.x, y: lead.y, fled });
  }

  function flee(m: Enemy): void {
    m.mode = 'leave';
    m.angry = false;
    m.knock = null;
    m.timer = 0;
  }

  /** The leader's clock: one of the circling pack at a time leaves the ring to attack. */
  function drivePack(lead: Enemy, pk: PackDef, dt: number): void {
    lead.howlIn = Math.max(0, (lead.howlIn ?? 0) - dt);
    const pack = packOf(lead);
    if (!pack.some((m) => m.mode === 'circle')) return;
    lead.lungeIn = (lead.lungeIn ?? 0) - dt;
    if (lead.lungeIn > 0 || pack.some((m) => m.mode === 'approach' || m.mode === 'windup' || m.mode === 'attack')) return;
    const ready = pack.filter((m) => m.mode === 'circle');
    const m = ready[ctx.rng.int(0, ready.length - 1)]!;
    m.mode = 'approach';
    chooseAttack(m, ctx.content.enemies.byId.get(m.type)!);
    lead.lungeIn = pk.lungeEvery[0] + ctx.rng.next() * (pk.lungeEvery[1] - pk.lungeEvery[0]);
  }

  // ------------------------------------------------------------------ thieves

  /** The thief takes a stack: one of the cheapest kinds the farmer carries that it may take. */
  function steal(e: Enemy, th: ThiefDef): void {
    const inv = ctx.state.inventory;
    const price = (item: string) => ctx.content.items.get(item)?.sellPrice ?? 0;
    const can = inv.slots
      .map((s, i) => ({ s, i }))
      .filter((c): c is { s: ItemStack; i: number } => {
        const d = c.s && ctx.content.items.get(c.s.item);
        return !!d && !th.never.includes(d.category) && price(d.id) > 0;
      })
      .sort((a, b) => price(a.s.item) - price(b.s.item) || a.i - b.i);
    if (!can.length) return;
    const pick = can[ctx.rng.int(0, Math.min(3, can.length) - 1)]!;
    e.stolen = { ...pick.s, ...(pick.s.data ? { data: { ...pick.s.data } } : {}) };
    inv.slots[pick.i] = null;
    ctx.events.emit('inventoryChanged', {});
    ctx.events.emit('itemStolen', { id: e.id, enemy: e.type, item: pick.s.item, count: pick.s.count });
  }

  /** Caught: it gives back what it took, adds a bonus and vanishes in a puff. */
  function catchThief(e: Enemy, th: ThiefDef): void {
    const back = e.stolen ?? null;
    const items: ItemStack[] = [];
    for (const b of th.bonus.items) if (ctx.rng.chance(b.chance)) items.push({ item: b.item, count: ctx.rng.int(b.min, b.max) });
    const money = ctx.rng.int(th.bonus.money[0], th.bonus.money[1]);
    e.stolen = null;
    e.mode = 'dead';
    e.timer = rules().corpseSeconds;
    e.knock = null;
    giveItems(ctx, back ? [back, ...items] : items);
    if (money > 0) changeMoney(ctx, money, 'thief');
    ctx.events.emit('thiefCaught', { id: e.id, enemy: e.type, x: e.x, y: e.y, item: back?.item ?? null, count: back?.count ?? 0, money, items });
    // the bestiary notes it as beaten
    ctx.events.emit('enemyKilled', { id: e.id, enemy: e.type, x: e.x, y: e.y });
  }

  function escapeThief(e: Enemy): void {
    if (!ctx.content.enemies.byId.get(e.type)?.thief || e.mode === 'dead') return;
    const s = e.stolen ?? null;
    e.stolen = null;
    ctx.events.emit('thiefEscaped', { id: e.id, enemy: e.type, item: s?.item ?? null, count: s?.count ?? 0 });
  }

  /** A thief carrying something is gone when the forest empties (night, another map). */
  function thievesGone(): void {
    for (const e of ctx.state.enemies.actors) if (e.stolen) escapeThief(e);
  }

  function stepThief(e: Enemy, def: EnemyDef, th: ThiefDef, map: GameMap, dt: number, dist: number, away: Vec2): boolean {
    const atk = def.attack;
    const fainted = ctx.state.health.current <= 0;
    switch (e.mode) {
      case 'dead':
        return e.timer > 0;
      case 'idle':
      case 'wander':
        // no "!": it sneaks up
        if (!fainted && dist <= def.aggro * TILE) {
          e.mode = 'approach';
          e.homeX = e.x;
          e.homeY = e.y;
          break;
        }
        wander(e, def, map, dt);
        break;
      case 'approach':
        face(e, -away.x);
        if (fainted || dist > (def.aggro + 6) * TILE) {
          calmDown(e, def);
          break;
        }
        if (dist <= atk.range) {
          e.mode = 'windup';
          e.timer = atk.windup;
          ctx.events.emit('enemyWindup', { id: e.id, enemy: e.type });
          break;
        }
        move(e, def, map, -away.x * def.speed * dt, -away.y * def.speed * dt);
        break;
      case 'windup':
        face(e, -away.x);
        if (e.timer > 0) break;
        // the snatch: if the farmer stepped away it missed, and runs off all the same
        ctx.events.emit('enemyAttack', { id: e.id, enemy: e.type, kind: atk.kind });
        if (dist <= atk.range + 10) steal(e, th);
        Object.assign(e, { mode: 'leave', away: 0, stuck: 0 });
        break;
      case 'leave': {
        face(e, away.x);
        const sp = th.fleeSpeed * dt;
        // round an obstacle, to one side or the other
        if (!move(e, def, map, away.x * sp, away.y * sp)) void (move(e, def, map, -away.y * sp, away.x * sp) || move(e, def, map, away.y * sp, -away.x * sp));
        // cornered (or run down): the farmer stays right by it however it runs
        e.stuck = dist < th.corner ? (e.stuck ?? 0) + dt : 0;
        if (e.stuck >= th.cornerSeconds) {
          catchThief(e, th);
          break;
        }
        e.away = dist > th.escapeRange * TILE ? (e.away ?? 0) + dt : 0;
        if (e.away >= th.escapeSeconds) {
          escapeThief(e);
          return false;
        }
        break;
      }
      default:
        e.mode = 'leave';
    }
    return true;
  }

  // ------------------------------------------------------------------ damage

  function damage(e: Enemy, amount: number, from: Vec2, knockback: number): void {
    const def = ctx.content.enemies.byId.get(e.type);
    if (!def || e.mode === 'dead' || e.mode === 'calm') return;
    // a thief is caught by any blow
    if (def.thief) {
      ctx.events.emit('enemyHit', { id: e.id, enemy: e.type, damage: amount, x: e.x, y: e.y });
      catchThief(e, def.thief);
      return;
    }
    // a boss shrugs off most of a blow until it tires
    if (def.boss && e.mode !== 'tired') amount *= def.boss.guard;
    e.hp -= amount;
    e.angry = true;
    const dx = e.x - from.x;
    const dy = e.y - def.radius - from.y;
    const len = Math.hypot(dx, dy) || 1;
    const push = knockback * (1 - def.knockbackResist);
    if (push > 0) e.knock = { x: (dx / len) * push, y: (dy / len) * push, t: 0.15 };
    ctx.events.emit('enemyHit', { id: e.id, enemy: e.type, damage: amount, x: e.x, y: e.y });
    if (e.hp <= 0 && def.boss) {
      calmBoss(e, def);
      return;
    }
    if (def.boss) return; // a boss never flinches
    if (e.hp <= 0) {
      e.mode = 'dead';
      e.timer = rules().corpseSeconds;
      e.knock = null;
      for (const d of def.drops)
        if (ctx.rng.chance(d.chance)) dropOnGround(ctx, d.item, ctx.rng.int(d.min, d.max), { x: e.x + (ctx.rng.next() - 0.5) * 10, y: e.y - 1 + (ctx.rng.next() - 0.5) * 6 });
      ctx.events.emit('enemyKilled', { id: e.id, enemy: e.type, x: e.x, y: e.y });
      if (def.pack) routPack(e);
      return;
    }
    // a hurt wolf rouses its pack, and the leader howls
    const lead = leaderOf(e);
    if (lead && e.mode !== 'leave') {
      rousePack(lead);
      howl(lead, false);
    }
    // a heavy beast keeps charging through a hit; anything else flinches
    if (!(e.mode === 'attack' && def.knockbackResist >= 0.5)) {
      e.mode = 'hurt';
      e.timer = 0.22;
    }
  }

  // ------------------------------------------------------------------ behaviour

  function centre(e: Enemy, def: EnemyDef): Vec2 {
    return { x: e.x, y: e.y - (def.flies ? 14 : def.radius) };
  }

  function move(e: Enemy, def: EnemyDef, map: GameMap, dx: number, dy: number): boolean {
    if (def.flies) {
      e.x += dx;
      e.y += dy;
      return true;
    }
    const next = moveWithCollision(map, e, dx, dy, { w: def.radius * 1.4, h: 6 });
    const moved = Math.hypot(next.x - e.x, next.y - e.y);
    e.x = next.x;
    e.y = next.y;
    return moved >= Math.hypot(dx, dy) * 0.5;
  }

  function face(e: Enemy, dx: number): void {
    if (Math.abs(dx) > 0.15) e.facing = dx < 0 ? 'left' : 'right';
  }

  function stepEnemy(e: Enemy, def: EnemyDef, map: GameMap, dt: number): boolean {
    const p = ctx.state.player;
    const me = centre(e, def);
    const pc = { x: p.x, y: p.y - 10 };
    const dx = pc.x - me.x;
    const dy = pc.y - me.y;
    const dist = Math.hypot(dx, dy);
    const toPlayer = { x: dx / (dist || 1), y: dy / (dist || 1) };
    const fainted = ctx.state.health.current <= 0;
    e.timer -= dt;

    if (e.knock) {
      move(e, def, map, e.knock.x * dt, e.knock.y * dt);
      e.knock.t -= dt;
      if (e.knock.t <= 0) e.knock = null;
    }
    if (e.mode !== 'idle' && e.mode !== 'wander' && e.mode !== 'leave' && e.mode !== 'dead') e.chase += dt;
    if (def.thief) return stepThief(e, def, def.thief, map, dt, dist, { x: -toPlayer.x, y: -toPlayer.y });
    // a pack without its leader runs
    const lead = inPack(e) ? leaderOf(e) : undefined;
    if (e.leader !== undefined && !lead && e.mode !== 'dead' && e.mode !== 'leave') flee(e);
    const pk = lead && packRules(lead);

    // a boss: the fight is in its arena; step out and it goes back to its den, whole again
    if (def.boss && e.fight && e.mode !== 'calm' && Math.hypot(p.x - e.homeX, p.y - e.homeY) / TILE > def.boss.arena + 2) {
      endFight(e, def, false);
      return true;
    }
    const atk = attackOf(e, def);

    switch (e.mode) {
      case 'dead':
        return e.timer > 0;
      case 'calm':
        return true;
      case 'tired':
        // panting: the moment to strike
        if (e.timer <= 0) {
          e.mode = 'approach';
          chooseAttack(e, def);
        }
        break;
      case 'idle':
      case 'wander': {
        if (!fainted && lead && (e.angry || dist <= def.aggro * TILE)) {
          rousePack(lead);
          break;
        }
        if (!fainted && (e.angry || dist <= def.aggro * TILE)) {
          e.mode = 'alert';
          e.timer = def.boss ? 1.1 : 0.35;
          // a boss keeps its den as home; the farmer's spot is where a retry starts
          if (def.boss) {
            e.fight = true;
            e.retryAt = { x: p.x, y: p.y };
            ctx.events.emit('bossStarted', { id: e.id, enemy: e.type });
          } else {
            e.homeX = e.x;
            e.homeY = e.y;
          }
          e.chase = 0;
          chooseAttack(e, def);
          face(e, dx);
          ctx.events.emit('enemyAlerted', { id: e.id, enemy: e.type });
          break;
        }
        wander(e, def, map, dt);
        break;
      }
      case 'alert':
        face(e, dx);
        if (e.timer <= 0) e.mode = pk ? 'circle' : 'approach';
        break;
      case 'hurt':
        if (e.timer <= 0) e.mode = pk ? 'circle' : 'approach';
        break;
      case 'circle': {
        // a pack goes round the farmer at a distance, each at its own angle, waiting for its turn
        face(e, dx);
        const tooFar = Math.hypot(e.x - e.homeX, e.y - e.homeY) / TILE > rules().leash + 6 || dist > (def.aggro + 8) * TILE;
        if (!pk || fainted || tooFar) {
          calmDown(e, def);
          break;
        }
        const ring = (e.ring ??= { a: Math.atan2(-dy, -dx), r: (pk.circle[0] + pk.circle[1]) / 2 });
        ring.a += pk.orbit * dt;
        if (ctx.rng.chance(dt * 0.3)) ring.r = pk.circle[0] + ctx.rng.next() * (pk.circle[1] - pk.circle[0]);
        const tx = pc.x + Math.cos(ring.a) * ring.r - me.x;
        const ty = pc.y + Math.sin(ring.a) * ring.r - me.y;
        const tl = Math.hypot(tx, ty);
        if (tl > 0.5) {
          const step = Math.min(tl, def.speed * dt);
          if (!move(e, def, map, (tx / tl) * step, (ty / tl) * step)) ring.a += 0.6 * dt; // blocked: try further round
        }
        break;
      }
      case 'approach': {
        face(e, dx);
        const tooFar = !def.boss && (Math.hypot(e.x - e.homeX, e.y - e.homeY) / TILE > rules().leash || dist > (def.aggro + 8) * TILE);
        const tired = def.chaseSeconds !== undefined && e.chase > def.chaseSeconds;
        if (fainted || tired || (tooFar && !def.flies) || (tooFar && def.flies && !e.nest)) {
          calmDown(e, def);
          break;
        }
        if (dist <= atk.range) {
          e.mode = 'windup';
          e.timer = atk.windup;
          e.dir = toPlayer;
          ctx.events.emit('enemyWindup', { id: e.id, enemy: e.type });
          break;
        }
        // a viper does not chase far: it waits coiled for the player to come closer
        if (atk.kind === 'strike' && dist > atk.range * 2.5) {
          calmDown(e, def);
          break;
        }
        // a boss keeps to its arena: past its edge it turns back towards its den
        if (def.boss && Math.hypot(e.x - e.homeX, e.y - e.homeY) > def.boss.arena * TILE - 16) {
          const hx = e.homeX - e.x;
          const hy = e.homeY - e.y;
          const hl = Math.hypot(hx, hy) || 1;
          move(e, def, map, (hx / hl) * def.speed * dt, (hy / hl) * def.speed * dt);
          break;
        }
        move(e, def, map, toPlayer.x * def.speed * dt, toPlayer.y * def.speed * dt);
        break;
      }
      case 'windup':
        // the warning: it holds still; a sting or lunge keeps turning, a charge is already aimed
        if (atk.kind !== 'charge') e.dir = toPlayer;
        face(e, e.dir.x);
        if (e.timer <= 0) {
          e.mode = 'attack';
          e.timer = atk.active;
          ctx.events.emit('enemyAttack', { id: e.id, enemy: e.type, kind: atk.kind });
        }
        break;
      case 'attack': {
        const k = atk.kind;
        const hit = atk.damage ?? def.damage;
        if (k === 'swipe') {
          // everything in front of it within reach, while the paw comes down
          if (dist < atk.range + 7 && toPlayer.x * e.dir.x + toPlayer.y * e.dir.y > 0.25) hurtPlayer(ctx, hit, e.type, me, def.poison ?? 0);
          if (e.timer <= 0) afterAttack(e, def, atk);
          break;
        }
        let reachPoint: { x: number; y: number };
        if (k === 'charge' || k === 'sting') {
          let ok = move(e, def, map, e.dir.x * atk.speed * dt, e.dir.y * atk.speed * dt);
          // a boss's charge ends at the edge of its arena, as if against a wall
          if (def.boss && Math.hypot(e.x - e.homeX, e.y - e.homeY) > def.boss.arena * TILE - 8) ok = false;
          // what it runs into on the way is hit, even if it stops right there
          const c = centre(e, def);
          if (!ok && Math.hypot(pc.x - c.x, pc.y - c.y) < def.radius + 7) hurtPlayer(ctx, hit, e.type, me, def.poison ?? 0);
          // a charging boar that runs into a tree is stunned for longer (a boss tires at once)
          if (!ok && k === 'charge') {
            if (def.boss) {
              e.series = 0;
              afterAttack(e, def, atk);
            } else {
              e.mode = 'recover';
              e.timer = atk.recover * 1.8;
            }
            break;
          }
          reachPoint = centre(e, def);
        } else {
          const progress = 1 - Math.max(0, e.timer) / atk.active;
          reachPoint = { x: me.x + e.dir.x * atk.range * progress, y: me.y + e.dir.y * atk.range * progress };
        }
        if (Math.hypot(pc.x - reachPoint.x, pc.y - reachPoint.y) < def.radius + 7) hurtPlayer(ctx, hit, e.type, me, def.poison ?? 0);
        if (e.timer <= 0) afterAttack(e, def, atk);
        break;
      }
      case 'recover':
        // a wasp backs off after stinging
        if (def.flies) move(e, def, map, -toPlayer.x * def.speed * 0.6 * dt, -toPlayer.y * def.speed * 0.6 * dt);
        if (e.timer <= 0) {
          // back into the ring (from where it stands now)
          if (pk) {
            e.mode = 'circle';
            e.ring = { a: Math.atan2(-dy, -dx), r: pk.circle[0] + ctx.rng.next() * (pk.circle[1] - pk.circle[0]) };
            break;
          }
          e.mode = 'approach';
          chooseAttack(e, def);
        }
        break;
      case 'leave': {
        // a fleeing animal runs faster than it walks, and round what stands in its way
        const sp = (def.flies ? def.speed : def.speed * 1.5) * dt;
        if (!move(e, def, map, -toPlayer.x * sp, -toPlayer.y * sp)) move(e, def, map, -toPlayer.y * sp, toPlayer.x * sp);
        return dist < (def.aggro + 10) * TILE;
      }
    }
    return true;
  }

  /** After an attack it rests; a boss that has made its series tires instead. */
  function afterAttack(e: Enemy, def: EnemyDef, atk: AttackDef): void {
    if (def.boss) {
      e.series = (e.series ?? 1) - 1;
      if (e.series <= 0) {
        e.mode = 'tired';
        e.timer = def.boss.tired;
        e.series = seriesOf(def);
        ctx.events.emit('bossTired', { id: e.id, enemy: e.type });
        return;
      }
    }
    e.mode = 'recover';
    e.timer = atk.recover;
  }

  function wander(e: Enemy, def: EnemyDef, map: GameMap, dt: number): void {
    if (e.mode === 'wander') {
      if (!move(e, def, map, e.dir.x * def.speed * 0.5 * dt, e.dir.y * def.speed * 0.5 * dt)) e.timer = 0;
    }
    if (e.timer <= 0) {
      const ang = ctx.rng.next() * Math.PI * 2;
      const walk = def.speed > 0 && ctx.rng.chance(0.5);
      e.mode = walk ? 'wander' : 'idle';
      e.dir = walk ? { x: Math.cos(ang), y: Math.sin(ang) * 0.6 } : { x: 0, y: 0 };
      face(e, e.dir.x);
      e.timer = 1 + ctx.rng.next() * 2.5;
    }
  }

  function calmDown(e: Enemy, def: EnemyDef): void {
    e.angry = false;
    e.chase = 0;
    // wasps fly off; the others go back to grazing or lying coiled
    e.mode = def.flies ? 'leave' : 'idle';
    e.timer = 1 + ctx.rng.next() * 2;
  }

  return {
    id: 'enemies',
    init(c) {
      ctx = c;
      ctx.state.enemies = { actors: [], nextId: 1, spawnIn: 2 };
      placed = -1;
      const morning = () => {
        thievesGone();
        ctx.state.enemies.actors = [];
        if (placed !== ctx.state.time.day) {
          placed = ctx.state.time.day;
          placeNests();
        }
      };
      ctx.events.on('dayStarted', morning);
      ctx.events.on('mapChanged', () => {
        thievesGone();
        ctx.state.enemies.actors = [];
        ctx.state.enemies.spawnIn = 2;
      });
      ctx.events.on('mapRegenerated', () => (placed = -1));

      // a nest is hit once per swing
      const struckNests = new Set<number>();
      ctx.events.on('attackStarted', () => struckNests.size > 64 && struckNests.clear());
      ctx.events.on('playerStrike', (s) => {
        const p = ctx.state.player;
        const half = (s.arc / 2) * (Math.PI / 180);
        const inArc = (x: number, y: number, r: number) => {
          const dx = x - s.x;
          const dy = y - s.y;
          const d = Math.hypot(dx, dy);
          if (d > s.reach + r) return false;
          if (d < r + 4) return true;
          const cos = (dx * s.dir.x + dy * s.dir.y) / d;
          return Math.acos(Math.max(-1, Math.min(1, cos))) <= half;
        };
        for (const e of ctx.state.enemies.actors) {
          if (e.mapId !== p.mapId || e.mode === 'dead' || e.hitBy.includes(s.swing)) continue;
          const def = ctx.content.enemies.byId.get(e.type);
          if (!def) continue;
          const c2 = centre(e, def);
          if (!inArc(c2.x, c2.y, def.radius)) continue;
          e.hitBy.push(s.swing);
          if (e.hitBy.length > 8) e.hitBy.shift();
          damage(e, s.damage, { x: s.x, y: s.y }, s.knockback);
        }
        for (const o of nestsOn(p.mapId)) {
          if (!inArc(o.x, o.y - 12, 8)) continue;
          const key = o.id * 1_000_003 + s.swing;
          if (struckNests.has(key)) continue;
          struckNests.add(key);
          hitNest(o, p.mapId);
        }
      });

      ctx.events.on('projectileMoved', (pr) => {
        if (pr.outcome.hit) return;
        for (const e of ctx.state.enemies.actors) {
          if (e.mapId !== pr.mapId || e.mode === 'dead') continue;
          const def = ctx.content.enemies.byId.get(e.type);
          if (!def) continue;
          const c2 = centre(e, def);
          if (Math.hypot(c2.x - pr.x, c2.y - pr.y) > def.radius + 4) continue;
          pr.outcome.hit = true;
          damage(e, pr.damage, { x: pr.x - pr.vx * 0.05, y: pr.y - pr.vy * 0.05 }, pr.knockback);
          return;
        }
        for (const o of nestsOn(pr.mapId)) {
          if (Math.hypot(o.x - pr.x, o.y - 12 - pr.y) > 9) continue;
          pr.outcome.hit = true;
          hitNest(o, pr.mapId);
          return;
        }
      });

      // fainting in a boss fight: back to where the fight began, with full health; the boss goes home whole
      ctx.events.on('playerFalling', ({ outcome }) => {
        const p = ctx.state.player;
        for (const e of ctx.state.enemies.actors) {
          const def = ctx.content.enemies.byId.get(e.type);
          if (!def?.boss || !e.fight || e.mapId !== p.mapId) continue;
          outcome.retry = true;
          if (e.retryAt) Object.assign(p, { x: e.retryAt.x, y: e.retryAt.y });
          endFight(e, def, true);
          return;
        }
      });

      ctx.commands.register('debugSpawnEnemy', ({ enemy, dx, dy }) => {
        const def = ctx.content.enemies.byId.get(enemy);
        if (!def) return reject('unknownEnemy');
        const p = ctx.state.player;
        const at = [p.mapId, p.x + (dx ?? 48), p.y + (dy ?? 0)] as const;
        // a pack leader comes with its pack
        const e = def.pack ? spawnPack(def, ...at) : spawn(def, ...at);
        e.angry = true;
        return OK;
      });
    },
    step(c, dt) {
      // the first step of a new or loaded game hangs the nests (only up to the number kept)
      if (placed === -1) {
        placed = c.state.time.day;
        placeNests();
      }
      const st = c.state.enemies;
      const r = rules();
      const p = c.state.player;
      st.spawnIn -= dt;
      if (st.spawnIn <= 0) {
        st.spawnIn = r.spawnEverySeconds;
        trySpawn();
      }
      keepBosses();
      // nests let out their swarm when the player comes close
      if (c.content.enemies.nests.some((n) => n.map === p.mapId))
        for (const o of nestsOn(p.mapId)) {
          const n = nestDef(o.type);
          if (n && o.stirredDay !== c.state.time.day && Math.hypot(o.x - p.x, o.y - p.y) < n.trigger * TILE) stirNest(o, p.mapId);
        }
      if (!st.actors.length) return;
      const map = c.maps.get(p.mapId);
      const keep: Enemy[] = [];
      const list = st.actors;
      for (const e of list) {
        // the player fainted during this step: the day ended and the forest emptied
        if (st.actors !== list) return;
        const def = c.content.enemies.byId.get(e.type);
        if (!def || e.mapId !== p.mapId) continue;
        if (def.pack && e.mode !== 'dead') drivePack(e, def.pack, dt);
        const alive = stepEnemy(e, def, map, dt);
        // a boss stays at its den while the farmer is on its map
        const far = !def.boss && Math.hypot(e.x - p.x, e.y - p.y) / TILE > r.despawnRadius;
        const calm = !def.boss && (e.mode === 'idle' || e.mode === 'wander');
        const late = calm && def.hours.length > 0 && !enemyAbout(def, c.state.time.minute) && Math.hypot(e.x - p.x, e.y - p.y) / TILE > r.spawnRadius[0];
        if (!alive || far || late) {
          if (alive && e.stolen) escapeThief(e);
          continue;
        }
        keep.push(e);
      }
      if (st.actors === list) st.actors = keep;
    },
  };
}
