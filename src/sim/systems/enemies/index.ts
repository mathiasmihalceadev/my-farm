import type { Content, EnemyDef, NestDef } from '../../../content';
import type { SimContext, System } from '../../core/system';
import { OK, reject, type Vec2 } from '../../core/types';
import { changeMoney } from '../economy';
import { isWarded } from '../folklore';
import { hurtPlayer } from '../health';
import { dropOnGround, giveItems, takeItems, type ItemStack } from '../inventory';
import { carriedLight, daylightOf, lightAt } from '../light';
import { isBlocked, isWater, type GameMap } from '../map/map';
import { spotFits } from '../npcs';
import { moveWithCollision } from '../player';
import { webPlayer } from '../underground';
import { placePosition } from '../places';
import { bossBeaten, recordBoss } from '../story';
import { moonPhase } from '../time';
import { clearLine, wayPoint } from './pathing';
import { addObject, objectAt, objectsOf, removeObject, replaceObject, touchObject, type WorldObject } from '../world';
import { RegionShape } from '../worldgen';

export type EnemyMode =
  | 'idle'
  | 'wander'
  | 'alert'
  | 'approach'
  | 'windup'
  | 'attack'
  | 'recover'
  | 'hurt'
  | 'dead'
  | 'leave'
  | 'tired'
  | 'calm'
  | 'circle'
  // v0.4 stage 4: backing off from light, holding the farmer, gone into mist, calling its bats
  | 'recoil'
  | 'hold'
  | 'mist'
  | 'call'
  // v0.4 stage 6: a boss changing into its next phase (nothing touches it)
  | 'phase'
  // v0.4 stage 5: hanging asleep in its lair, scattered by light, changing form, rising out of the water
  | 'roost'
  | 'scatter'
  | 'change'
  | 'emerge';

type AttackDef = EnemyDef['attack'];
type PackDef = NonNullable<EnemyDef['pack']>;
type ThiefDef = NonNullable<EnemyDef['thief']>;
type NightDef = NonNullable<EnemyDef['night']>;
type BossDef = NonNullable<EnemyDef['boss']>;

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
  /** v0.4 stage 4. Called by a boss (its bats): the boss's id. */
  summoner?: number;
  /** A boss with lamps: seconds until it puts one out; the lamp it is going to (in mist). */
  snuffIn?: number;
  lampTarget?: number | undefined;
  /** Seconds since it last showed it burning (blessed light). */
  burnShown?: number;
  /** Seconds until the next "only in light" notice may come. */
  wardShown?: number;
  /** v0.4 stage 6. A boss's phase (0: the first; its `boss.phases` in order after it). */
  phase?: number;
  /** Roots: where they will burst (px), shown while it winds up. */
  marks?: Vec2[] | undefined;
  /** v0.4 stage 5. A flock creature: its flock (the first one's id); seconds until light may scatter it again. */
  flock?: number;
  scatterCd?: number;
  /** The lair it came out of (`map:zone`). */
  lair?: string;
  /** A boss in another form (index into `boss.forms`); none: its first form. */
  form?: number | undefined;
  /** This attack already struck (a spit's web, the gold dust): it lands once. A slam's hop: px left. */
  landed?: boolean;
  hop?: number | undefined;
  /** v0.4 combat tuning. A sidestep from a drawn bow under way (heading, seconds left); seconds before the next. */
  dash?: { x: number; y: number; t: number } | undefined;
  evadeIn?: number;
  /** Shot from afar, it charges harder (a boar's `enrage`) until the charge is over. */
  enraged?: boolean | undefined;
  /** Seconds in reach of the farmer without a clear line, getting nowhere (within 24 px of `anchor`). */
  blockedFor?: number;
  anchor?: Vec2 | undefined;
}

/** A rock brought down from the ceiling (v0.4 stage 5): its shadow warns for `t` seconds, then it lands. */
export interface FallingRock {
  mapId: string;
  x: number;
  y: number;
  t: number;
  area: number;
  damage: number;
  by: string;
}

/** The farmer held by a strigoi: by whom, presses still needed to break free, seconds to the next drain. */
export interface HoldState {
  id: number;
  left: number;
  tick: number;
}

export interface EnemiesState {
  actors: Enemy[];
  nextId: number;
  spawnIn: number;
  /** v0.4 stage 4: a strigoi has the farmer in its grip (missing in older saves). */
  hold?: HoldState | null;
  /** v0.4 stage 5: seconds the farmer stays blinded by gold dust; rocks on their way down; lairs emptied today (`map:zone` -> day). */
  blind?: number;
  rocks?: FallingRock[];
  lairs?: Record<string, number>;
}

declare module '../../core/types' {
  interface GameState {
    enemies: EnemiesState;
  }
  interface CommandMap {
    /** Developer menu and tests: an enemy of this kind a few steps from the player. */
    debugSpawnEnemy: { enemy: string; dx?: number; dy?: number };
    /** Held by a strigoi: one press of attack or roll to break free. */
    struggle: NoPayload;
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
    // v0.4 stage 4: creatures of the night
    /** It shrank back from light (a strigoi), or fled from blessed light (the pricolici). */
    enemyRecoiled: { id: number; enemy: string; x: number; y: number };
    /** It burns in blessed light (shown now and then while it does). */
    enemyBurned: { id: number; enemy: string; x: number; y: number };
    /** Daylight (or the end of its night) turned it to dust. */
    enemyCrumbled: { id: number; enemy: string; x: number; y: number };
    /** A strigoi has the farmer: `mashes` presses free him. */
    playerGrabbed: { id: number; enemy: string; mashes: number };
    grabStruggled: { id: number; left: number };
    /** The hold ended: broken free (`broken`), or it let go (light, garlic, time). */
    grabReleased: { id: number; enemy: string; broken: boolean };
    /** v0.4 combat tuning: it dashed aside from a drawn bow; an arrow passed through it (it was not in light). */
    enemyEvaded: { id: number; enemy: string; x: number; y: number };
    shotWarded: { id: number; enemy: string };
    /** A boss went into mist, came out of it elsewhere, called its bats. */
    bossMisted: { id: number; enemy: string; x: number; y: number };
    bossAppeared: { id: number; enemy: string; x: number; y: number };
    bossCalled: { id: number; enemy: string; count: number };
    /** A blow passed through a boss that stands in the dark. */
    bossWarded: { id: number; enemy: string };
    /** A lamp round a boss's arena was lit by the farmer, or put out by the boss; one could not be lit (no light). */
    lampLit: { mapId: string; objectId: number; x: number; y: number };
    lampSnuffed: { mapId: string; objectId: number; x: number; y: number };
    lampNeedsLight: { mapId: string; objectId: number };
    /** v0.4 stage 6: a boss changed into its next phase (1 = the first of `boss.phases`). */
    bossPhase: { id: number; enemy: string; phase: number; x: number; y: number };
    // v0.4 stage 5: the deep cave
    /** A lair let its creatures out (the farmer came near). */
    lairStirred: { mapId: string; zone: string; enemy: string; count: number };
    /** A sleeping flock woke (one of it saw the farmer, or was hit). */
    flockWoke: { id: number; enemy: string; count: number };
    /** Light scattered a flock creature. */
    enemyScattered: { id: number; enemy: string; x: number; y: number };
    /** Gold dust in the farmer's eyes: his light shrinks for `seconds`. */
    playerBlinded: { seconds: number };
    /** Rocks will come down where their shadows lie, in `delay` seconds; one landed (`hit`: on the farmer). */
    rocksWarned: { mapId: string; rocks: { x: number; y: number }[]; delay: number };
    rockFell: { mapId: string; x: number; y: number; hit: boolean };
    /** A boss landed from a hop (the stone toad), cracking the ground. */
    bossSlammed: { id: number; enemy: string; x: number; y: number };
    /** A boss began to change form, and changed (`form` null: back to its first form). */
    bossChanging: { id: number; enemy: string };
    bossChanged: { id: number; enemy: string; form: number | null };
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

/**
 * An enemy's entry as it fights now: a boss in a later phase (v0.4 stage 6) takes what that phase changes, and
 * then a boss in another form (stage 5) moves, fights and looks as that form says. The one way to ask.
 */
export function enemyDefOf(content: Content, e: Pick<Enemy, 'type' | 'phase' | 'form'>): EnemyDef | undefined {
  const base = content.enemies.byId.get(e.type);
  if (!base) return undefined;
  return enemyForm(phaseDef(base, e.phase ?? 0), e);
}

/** A boss's entry in phase `k` (0: its own entry; made once per phase). */
const phased = new WeakMap<EnemyDef, EnemyDef[]>();
function phaseDef(base: EnemyDef, k: number): EnemyDef {
  const phases = base.boss?.phases;
  if (!k || !phases?.length) return base;
  let list = phased.get(base);
  if (!list) phased.set(base, (list = []));
  const ph = phases[Math.min(k, phases.length) - 1]!;
  return (list[k] ??= {
    ...base,
    sprite: ph.sprite ?? base.sprite,
    radius: ph.radius ?? base.radius,
    speed: ph.speed ?? base.speed,
    attack: ph.attack ?? base.attack,
    attacks: ph.attacks ?? base.attacks,
    rows: { ...base.rows, ...(ph.rows ?? {}) } as EnemyDef['rows'],
    boss: { ...base.boss!, series: ph.series ?? base.boss!.series, tired: ph.tired ?? base.boss!.tired, call: ph.call ?? base.boss!.call },
  });
}

/**
 * How an enemy looks now (the view draws this): a boss in a later phase its phase's sheet; one at peace its
 * `peace` sheet, kneeling, then walking away.
 */
export function enemyLook(content: Content, e: Enemy): { sprite: string; rows: EnemyDef['rows'] } | null {
  const def = enemyDefOf(content, e);
  if (!def) return null;
  const pz = def.boss?.peace;
  if (pz && e.mode === 'calm') {
    const leaving = !!def.boss?.fade && e.timer < def.boss.fade - pz.kneel;
    const row = leaving ? 'leave' : 'kneel';
    return { sprite: pz.sprite, rows: { ...def.rows, idle: row, calm: row, dead: 'leave' } };
  }
  return { sprite: def.sprite, rows: def.rows };
}

/** Where roots will burst (px): a line through the farmer's feet from the boss, or a ring round them. */
export function rootMarks(atk: EnemyDef['attack'], from: Vec2, feet: Vec2): Vec2[] {
  const n = atk.count ?? 5;
  const sp = atk.spacing ?? 16;
  const out: Vec2[] = [];
  if (atk.pattern === 'ring') {
    out.push({ ...feet });
    for (let i = 0; i < n - 1; i++) {
      const a = (i / (n - 1)) * Math.PI * 2 + 0.3;
      out.push({ x: feet.x + Math.cos(a) * sp, y: feet.y + Math.sin(a) * sp * 0.8 });
    }
    return out;
  }
  const dx = feet.x - from.x;
  const dy = feet.y - from.y;
  const d = Math.hypot(dx, dy) || 1;
  for (let i = 0; i < n; i++) {
    const t = d + (i - (n - 1) / 2) * sp;
    if (t >= 14) out.push({ x: from.x + (dx / d) * t, y: from.y + (dy / d) * t });
  }
  return out;
}

const formCache = new WeakMap<EnemyDef, EnemyDef[]>();

/**
 * The enemy as it is now: a boss in another form (v0.4 stage 5) moves, fights and looks as that form says;
 * everything else (its strength, its boss block, its drops) stays its own.
 */
export function enemyForm(def: EnemyDef, e: { form?: number | undefined }): EnemyDef {
  const f = e.form === undefined ? undefined : def.boss?.forms[e.form];
  if (!f) return def;
  let list = formCache.get(def);
  if (!list) formCache.set(def, (list = []));
  return (list[e.form!] ??= { ...def, sprite: f.sprite, speed: f.speed, radius: f.radius, attack: f.attack, attacks: f.attacks, rows: f.rows });
}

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
        zone !== 'old' &&
        d.where.includes(zone) &&
        enemyAbout(d, ctx.state.time.minute) &&
        fromEntry >= d.minDistance &&
        (d.maxNear === undefined || near.filter((a) => a.type === d.id).length < d.maxNear) &&
        // creatures of the night: only under their moon, never out of a lit spot
        (!d.night?.moon || d.night.moon.includes(moonPhase(ctx))) &&
        !(d.night && shunned(d, p.mapId, tx * TILE + 8, ty * TILE + 12)),
    );
    if (!fits.length) return;
    let roll = ctx.rng.next() * fits.reduce((n, d) => n + d.weight, 0);
    const def = fits.find((d) => (roll -= d.weight) < 0) ?? fits[fits.length - 1]!;
    if (def.chance < 1 && ctx.rng.next() >= def.chance) return;
    if (def.pack) spawnPack(def, p.mapId, tx * TILE + 8, ty * TILE + 12);
    else spawn(def, p.mapId, tx * TILE + 8, ty * TILE + 12);
  }

  // ------------------------------------------------------------------ the night (v0.4 stage 4)

  /** A spot a creature of the night will not step into: light at least its `light`, or blessed light. */
  function shunned(def: EnemyDef, mapId: string, x: number, y: number): boolean {
    const n = def.night;
    if (!n || (n.light === undefined && !n.flee && !n.burn)) return false;
    const l = lightAt(ctx, mapId, x, y - def.radius);
    return l.blessed || (n.light !== undefined && l.level >= n.light);
  }

  /** Dust: daylight, or the end of its night. */
  function crumble(e: Enemy): void {
    if (ctx.state.enemies.hold?.id === e.id) release(e, false);
    e.mode = 'dead';
    e.timer = rules().corpseSeconds * 1.5;
    e.knock = null;
    ctx.events.emit('enemyCrumbled', { id: e.id, enemy: e.type, x: e.x, y: e.y });
  }

  /** It lets the farmer go and backs off (longer when he broke free). */
  function release(e: Enemy, broken: boolean): void {
    const st = ctx.state.enemies;
    if (st.hold?.id !== e.id) return;
    st.hold = null;
    if (e.mode === 'hold') {
      e.mode = 'recoil';
      e.timer = broken ? 1.2 : 0.6;
    }
    ctx.events.emit('grabReleased', { id: e.id, enemy: e.type, broken });
  }

  /** The grab reached the farmer: unless garlic keeps it off or he is rolling, it holds him. */
  function grab(e: Enemy, def: EnemyDef): boolean {
    const g = def.grab;
    const st = ctx.state.enemies;
    if (!g || st.hold || ctx.state.health.invulnerable > 0 || ctx.state.health.current <= 0) return false;
    if (def.night?.garlic && isWarded(ctx, 'garlic')) return false;
    st.hold = { id: e.id, left: g.mashes, tick: g.tick };
    e.mode = 'hold';
    e.timer = g.seconds;
    ctx.events.emit('playerGrabbed', { id: e.id, enemy: e.type, mashes: g.mashes });
    return true;
  }

  /**
   * What the night does to it before it acts: dust by day, backing off from light it fears (burning in
   * blessed light), fleeing blessed light. Returns whether it is still about, or undefined to go on.
   */
  function nightStep(e: Enemy, def: EnemyDef, n: NightDef, dt: number): boolean | undefined {
    if (e.mode === 'dead') return undefined;
    if (n.crumble && (daylightOf(ctx, e.mapId) >= 0.5 || (def.hours.length > 0 && !enemyAbout(def, ctx.state.time.minute)))) {
      crumble(e);
      return true;
    }
    if (n.light === undefined && !n.flee && !n.burn) return undefined;
    const l = lightAt(ctx, e.mapId, e.x, e.y - def.radius);
    const lit = l.blessed || (n.light !== undefined && l.level >= n.light);
    if (l.blessed && n.burn > 0) {
      e.hp -= n.burn * dt;
      e.burnShown = (e.burnShown ?? 0) - dt;
      if (e.burnShown <= 0) {
        e.burnShown = 0.4;
        ctx.events.emit('enemyBurned', { id: e.id, enemy: e.type, x: e.x, y: e.y });
      }
      if (e.hp <= 0) {
        if (ctx.state.enemies.hold?.id === e.id) release(e, false);
        kill(e, def);
        return true;
      }
    }
    if (l.blessed && n.flee && e.mode !== 'leave') {
      flee(e);
      ctx.events.emit('enemyRecoiled', { id: e.id, enemy: e.type, x: e.x, y: e.y });
      return true;
    }
    if (lit && n.light !== undefined && e.mode !== 'recoil' && e.mode !== 'leave') {
      if (ctx.state.enemies.hold?.id === e.id) release(e, false);
      e.mode = 'recoil';
      e.timer = n.recoil;
      e.knock = null;
      ctx.events.emit('enemyRecoiled', { id: e.id, enemy: e.type, x: e.x, y: e.y });
    }
    return undefined;
  }

  // ------------------------------------------------------------------ lamps (a boss's arena)

  /** The boss whose arena has lamps of this object type (unlit or lit). */
  function lampsOfType(type: string): { def: EnemyDef; lamps: NonNullable<BossDef['lamps']>; lit: boolean } | null {
    for (const def of ctx.content.enemies.byId.values()) {
      const l = def.boss?.lamps;
      if (l && (l.object === type || l.lit === type)) return { def, lamps: l, lit: l.lit === type };
    }
    return null;
  }

  /** The lamps standing round a home spot. */
  function arenaLamps(mapId: string, lamps: NonNullable<BossDef['lamps']>, home: Vec2): WorldObject[] {
    const r = (lamps.radius + 3) * TILE;
    return objectsOf(ctx, mapId).filter((o) => (o.type === lamps.object || o.type === lamps.lit) && Math.hypot(o.x - home.x, o.y - home.y) <= r);
  }

  /** The lamps round the arena, unlit, set up the first time the boss waits there (they stay, saved with the map). */
  function setUpLamps(def: EnemyDef, mapId: string, home: Vec2): void {
    const l = def.boss?.lamps;
    if (!l || !ctx.maps.has(mapId)) return;
    const have = arenaLamps(mapId, l, home);
    if (have.length >= l.count) return;
    for (let i = have.length; i < l.count; i++) {
      const a = Math.PI / 4 + (i * Math.PI * 2) / l.count;
      const tx = Math.round(home.x / TILE + Math.cos(a) * l.radius - 0.5);
      const ty = Math.round(home.y / TILE + Math.sin(a) * l.radius);
      // the spot itself, else the nearest free one round it
      for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]] as const)
        if (addObject(ctx, mapId, l.object, { x: tx + dx, y: ty + dy })) break;
    }
  }

  /** The fight ended without a winner: every lamp round the arena is out again. */
  function putOutLamps(e: Enemy, def: EnemyDef): void {
    const l = def.boss?.lamps;
    if (!l) return;
    for (const o of arenaLamps(e.mapId, l, { x: e.homeX, y: e.homeY })) if (o.type === l.lit) replaceObject(ctx, e.mapId, o.id, l.object);
  }

  function lightLamp(mapId: string, o: WorldObject, lamps: NonNullable<BossDef['lamps']>): void {
    // a lantern lights it; without one it takes a candle
    if (!carriedLight(ctx) && !takeItems(ctx, lamps.cost)) {
      ctx.events.emit('lampNeedsLight', { mapId, objectId: o.id });
      return;
    }
    replaceObject(ctx, mapId, o.id, lamps.lit);
    ctx.events.emit('lampLit', { mapId, objectId: o.id, x: o.x, y: o.y });
  }

  // ------------------------------------------------------------------ the deep cave (v0.4 stage 5)

  const baseDef = (e: Enemy) => ctx.content.enemies.byId.get(e.type)!;

  /** The form a boss should take at its strength now (the last whose threshold it is under), or none. */
  function formDue(e: Enemy, def: EnemyDef): number | undefined {
    const forms = def.boss?.forms ?? [];
    let due: number | undefined;
    forms.forEach((f, i) => {
      if (e.hp / def.hp <= f.hp) due = i;
    });
    return due;
  }

  /** The whole flock wakes at once (one of it saw the farmer or was hit). */
  function wakeFlock(e: Enemy): void {
    const id = e.flock ?? e.id;
    let count = 0;
    for (const m of ctx.state.enemies.actors) {
      if (m.mode !== 'roost' || (m.flock ?? m.id) !== id || m.mapId !== e.mapId) continue;
      count++;
      Object.assign(m, { mode: 'alert', timer: 0.2 + ctx.rng.next() * 0.5, angry: true, homeX: m.x, homeY: m.y, chase: 0 });
      chooseAttack(m, enemyDefOf(ctx.content, m)!);
      ctx.events.emit('enemyAlerted', { id: m.id, enemy: m.type });
    }
    if (count) ctx.events.emit('flockWoke', { id, enemy: e.type, count });
  }

  /**
   * A flock creature before it acts: asleep in its lair until disturbed; scattered by light (away for a
   * moment, then not again for a while); flying with a wobble. Returns whether it is still about, or
   * undefined to go on as usual.
   */
  function flockStep(e: Enemy, def: EnemyDef, fl: NonNullable<EnemyDef['flock']>, map: GameMap, dt: number, dist: number, to: Vec2): boolean | undefined {
    if (e.mode === 'dead') return undefined;
    e.scatterCd = Math.max(0, (e.scatterCd ?? 0) - dt);
    const p = ctx.state.player;
    if (e.mode === 'roost') {
      const wake = fl.wake * TILE * (p.sneaking ? 0.5 : 1);
      if (ctx.state.health.current > 0 && (e.angry || dist <= wake)) wakeFlock(e);
      return true;
    }
    if (e.mode === 'scatter') {
      face(e, e.dir.x);
      const sp = def.speed * 1.4 * dt;
      move(e, def, map, e.dir.x * sp, e.dir.y * sp);
      if (e.timer <= 0) {
        e.mode = 'approach';
        chooseAttack(e, def);
      }
      return true;
    }
    const busy = e.mode === 'approach' || e.mode === 'windup' || e.mode === 'attack' || e.mode === 'recover';
    if (busy && e.scatterCd <= 0) {
      const c = centre(e, def);
      if (lightAt(ctx, e.mapId, c.x, c.y).level >= fl.light) {
        // off and away from the light, each its own way
        const a = Math.atan2(-to.y, -to.x) + (ctx.rng.next() - 0.5) * 2.1;
        Object.assign(e, { mode: 'scatter', timer: fl.scatter, dir: { x: Math.cos(a), y: Math.sin(a) }, knock: null, scatterCd: fl.cooldown });
        ctx.events.emit('enemyScattered', { id: e.id, enemy: e.type, x: e.x, y: e.y });
        return true;
      }
    }
    // chaotic flight: a wobble across its way
    if (e.mode === 'approach' && fl.jitter > 0) {
      const w = Math.sin(e.chase * 6.3 + e.id * 1.7) * fl.jitter * dt;
      move(e, def, map, -to.y * w, to.x * w);
    }
    return undefined;
  }

  /** Gold dust in his eyes. */
  function blindFarmer(seconds: number): void {
    const st = ctx.state.enemies;
    st.blind = Math.max(st.blind ?? 0, seconds);
    ctx.events.emit('playerBlinded', { seconds });
  }

  /** Rocks from the ceiling: one where the farmer stands, the rest round him on open ground, inside the arena. */
  function dropRocks(e: Enemy, def: EnemyDef, atk: AttackDef, map: GameMap): void {
    const p = ctx.state.player;
    const st = ctx.state.enemies;
    const rocks: FallingRock[] = [];
    const n = atk.count ?? 3;
    const arena = def.boss ? def.boss.arena * TILE : Infinity;
    for (let i = 0, tries = 0; rocks.length < n && tries < n * 12; tries++) {
      const a = ctx.rng.next() * Math.PI * 2;
      const d = i === 0 ? 0 : 14 + ctx.rng.next() * 30;
      const x = p.x + Math.cos(a) * d;
      const y = p.y - 2 + Math.sin(a) * d * 0.8;
      const tx = Math.floor(x / TILE);
      const ty = Math.floor(y / TILE);
      if (isBlocked(map, tx, ty) || isWater(map, tx, ty) || Math.hypot(x - e.homeX, y - e.homeY) > arena) continue;
      if (rocks.some((r) => Math.hypot(r.x - x, r.y - y) < 14)) continue;
      rocks.push({ mapId: e.mapId, x, y, t: atk.delay ?? 1.2, area: atk.area ?? 12, damage: atk.damage ?? def.damage, by: e.type });
      i++;
    }
    (st.rocks ??= []).push(...rocks);
    ctx.events.emit('rocksWarned', { mapId: e.mapId, rocks: rocks.map((r) => ({ x: r.x, y: r.y })), delay: atk.delay ?? 1.2 });
  }

  /** The rocks on their way down: each lands when its time is up, hurting the farmer under it. */
  function stepRocks(dt: number): void {
    const st = ctx.state.enemies;
    if (!st.rocks?.length) return;
    const p = ctx.state.player;
    st.rocks = st.rocks.filter((r) => {
      if (r.mapId !== p.mapId) return false;
      r.t -= dt;
      if (r.t > 0) return true;
      const hit = Math.hypot(p.x - r.x, p.y - 4 - r.y) < r.area;
      if (hit) hurtPlayer(ctx, r.damage, r.by, { x: r.x, y: r.y - 30 });
      ctx.events.emit('rockFell', { mapId: r.mapId, x: r.x, y: r.y, hit });
      return false;
    });
  }

  /** A shore of the arena: open ground beside water, away from the farmer (where a boss rises from the lake). */
  function shoreSpot(e: Enemy, def: EnemyDef, map: GameMap): Vec2 | null {
    const p = ctx.state.player;
    const r = def.boss!.arena;
    const hx = Math.floor(e.homeX / TILE);
    const hy = Math.floor((e.homeY - 1) / TILE);
    const spots: Vec2[] = [];
    for (let ty = hy - r; ty <= hy + r; ty++)
      for (let tx = hx - r; tx <= hx + r; tx++) {
        if (tx < 1 || ty < 1 || tx >= map.width - 1 || ty >= map.height - 1 || Math.hypot(tx - hx, ty - hy) > r - 1) continue;
        if (isBlocked(map, tx, ty) || isWater(map, tx, ty)) continue;
        if (!(isWater(map, tx + 1, ty) || isWater(map, tx - 1, ty) || isWater(map, tx, ty + 1) || isWater(map, tx, ty - 1))) continue;
        const at = { x: tx * TILE + 8, y: ty * TILE + 14 };
        if (Math.hypot(at.x - p.x, at.y - p.y) < 56) continue;
        spots.push(at);
      }
    return spots.length ? spots[ctx.rng.int(0, spots.length - 1)]! : null;
  }

  const lairKey = (l: { map: string; zone: string }) => `${l.map}:${l.zone}`;

  /** Creatures come out of a lair when the farmer comes near it (none while a boss fight is on). */
  function keepLairs(): void {
    const lairs = ctx.content.enemies.lairs;
    if (!lairs.length) return;
    const p = ctx.state.player;
    const st = ctx.state.enemies;
    if (st.actors.some((a) => a.fight && a.mapId === p.mapId)) return;
    for (const l of lairs) {
      if (l.map !== p.mapId || !ctx.maps.has(l.map)) continue;
      const key = lairKey(l);
      if (st.lairs?.[key] === ctx.state.time.day) continue;
      if (st.actors.some((a) => a.lair === key && a.mode !== 'dead')) continue;
      const map = ctx.maps.get(l.map);
      const z = map.zones.find((q) => q.name === l.zone && q.type === 'lair');
      if (!z) continue;
      const nx = Math.max(z.x, Math.min(p.x, z.x + z.width));
      const ny = Math.max(z.y, Math.min(p.y, z.y + z.height));
      if (Math.hypot(p.x - nx, p.y - ny) / TILE > l.trigger) continue;
      const def = ctx.content.enemies.byId.get(l.enemy);
      if (!def) continue;
      const n = ctx.rng.int(l.count[0], l.count[1]);
      let flock: number | undefined;
      let made = 0;
      for (let tries = 0; made < n && tries < n * 20; tries++) {
        const tx = Math.floor(z.x / TILE) + ctx.rng.int(0, Math.max(0, Math.floor(z.width / TILE) - 1));
        const ty = Math.floor(z.y / TILE) + ctx.rng.int(0, Math.max(0, Math.floor(z.height / TILE) - 1));
        if (isBlocked(map, tx, ty) || isWater(map, tx, ty)) continue;
        const x = tx * TILE + 4 + ctx.rng.next() * 8;
        const y = ty * TILE + 12;
        if (Math.hypot(x - p.x, y - p.y) < 40) continue;
        const e = spawn(def, l.map, x, y, { lair: key, ...(def.flock ? { mode: 'roost' as const } : {}) });
        if (def.flock) {
          flock ??= e.id;
          e.flock = flock;
        }
        made++;
      }
      if (made) ctx.events.emit('lairStirred', { mapId: l.map, zone: l.zone, enemy: l.enemy, count: made });
    }
  }

  /** The last of a lair fell: it stays empty until tomorrow. */
  function lairBeaten(e: Enemy): void {
    if (!e.lair) return;
    const st = ctx.state.enemies;
    if (st.actors.some((a) => a !== e && a.lair === e.lair && a.mode !== 'dead')) return;
    (st.lairs ??= {})[e.lair] = ctx.state.time.day;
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
    Object.assign(e, { x: e.homeX, y: e.homeY, hp: def.hp, mode: 'idle', timer: 1, angry: false, fight: false, knock: null, chase: 0, series: seriesOf(def), retryAt: undefined, lampTarget: undefined, phase: 0, marks: undefined, form: undefined, hop: undefined });
    // its rocks stop falling, the dust settles
    ctx.state.enemies.rocks = [];
    ctx.state.enemies.blind = 0;
    // its bats go, its lamps go out
    dismissCalled(e);
    putOutLamps(e, def);
  }

  /** The creatures a boss called leave with the fight. */
  function dismissCalled(boss: Enemy): void {
    for (const a of ctx.state.enemies.actors)
      if (a.summoner === boss.id && a.mode !== 'dead') Object.assign(a, { mode: 'dead', timer: 0.3, knock: null });
  }

  const snuffDelay = (b: BossDef) => (b.lamps ? b.lamps.snuff[0] + ctx.rng.next() * (b.lamps.snuff[1] - b.lamps.snuff[0]) : Infinity);

  /** Into the mist: it cannot be touched until it comes out elsewhere (by `lampTarget`, to put it out). */
  function intoMist(e: Enemy, def: EnemyDef): void {
    e.mode = 'mist';
    e.timer = def.boss?.mist?.seconds ?? 1;
    e.knock = null;
    ctx.events.emit('bossMisted', { id: e.id, enemy: e.type, x: e.x, y: e.y });
  }

  /** Out of the mist: beside the lamp it went for (and puts it out), else somewhere dark in its arena. */
  function outOfMist(e: Enemy, def: EnemyDef, map: GameMap): void {
    const b = def.boss!;
    const p = ctx.state.player;
    const lamp = e.lampTarget !== undefined ? objectsOf(ctx, e.mapId).find((o) => o.id === e.lampTarget) : undefined;
    e.lampTarget = undefined;
    const free = (x: number, y: number) => {
      const tx = Math.floor(x / TILE);
      const ty = Math.floor((y - 1) / TILE);
      return tx > 0 && ty > 0 && tx < map.width - 1 && ty < map.height - 1 && !isBlocked(map, tx, ty) && !isWater(map, tx, ty);
    };
    let at: Vec2 | null = null;
    if (lamp && b.lamps && lamp.type === b.lamps.lit) {
      replaceObject(ctx, e.mapId, lamp.id, b.lamps.object);
      ctx.events.emit('lampSnuffed', { mapId: e.mapId, objectId: lamp.id, x: lamp.x, y: lamp.y });
      for (const [dx, dy] of [[0, 18], [18, 0], [-18, 0], [0, -14]] as const)
        if (free(lamp.x + dx, lamp.y + dy)) {
          at = { x: lamp.x + dx, y: lamp.y + dy };
          break;
        }
    }
    // somewhere in the dark, not on top of the farmer
    let best = -1;
    for (let i = 0; !at && i < 16; i++) {
      const a = ctx.rng.next() * Math.PI * 2;
      const d = (0.25 + ctx.rng.next() * 0.5) * b.arena * TILE;
      const x = e.homeX + Math.cos(a) * d;
      const y = e.homeY + Math.sin(a) * d;
      if (!free(x, y)) continue;
      const dark = b.lightOnly === undefined || lightAt(ctx, e.mapId, x, y - def.radius, { carried: false }).level < b.lightOnly;
      const score = (dark ? 1000 : 0) + Math.min(200, Math.hypot(x - p.x, y - p.y));
      if (score > best && Math.hypot(x - p.x, y - p.y) > 40) {
        best = score;
        if (i >= 15 || dark) at = { x, y };
      }
    }
    // v0.4 stage 5: out of the water, on a shore of its arena
    if (b.mist?.water) at = shoreSpot(e, def, map) ?? at;
    if (at) Object.assign(e, at);
    ctx.events.emit('bossAppeared', { id: e.id, enemy: e.type, x: e.x, y: e.y });
    // rising from the water it is open to a blow for a moment
    if (b.mist?.exposed) {
      e.mode = 'emerge';
      e.timer = b.mist.exposed;
      return;
    }
    // before its next series it may call its bats
    const c = b.call;
    if (c && callRoom(e, c).some((k) => k.n > 0) && ctx.rng.chance(c.chance)) {
      e.mode = 'call';
      e.timer = c.seconds;
      return;
    }
    e.mode = 'approach';
    chooseAttack(e, def);
  }

  function callBats(e: Enemy, def: EnemyDef): void {
    const c = def.boss?.call;
    if (!c) return;
    let total = 0;
    for (const { enemy, n } of callRoom(e, c)) {
      const kind = ctx.content.enemies.byId.get(enemy);
      if (!kind) continue;
      for (let i = 0; i < n; i++) {
        const a = ((total + i) / Math.max(1, n + total + 1)) * Math.PI * 2;
        const b = spawn(kind, e.mapId, e.x + Math.cos(a) * 14, e.y - (kind.flies ? 10 : 0) + Math.sin(a) * 8, { summoner: e.id, angry: true });
        // a thief sneaks up on its own; the rest come at once
        b.mode = kind.thief ? 'idle' : 'alert';
        b.timer = 0.3 + i * 0.15;
      }
      total += n;
    }
    ctx.events.emit('bossCalled', { id: e.id, enemy: e.type, count: total });
  }

  /** A boss whose health fell past its next phase's share stops to change (v0.4 stage 6). */
  function nextPhase(e: Enemy): void {
    const base = ctx.content.enemies.byId.get(e.type);
    const phases = base?.boss?.phases ?? [];
    if (!base || !phases.length || e.hp <= 0) return;
    let k = e.phase ?? 0;
    while (k < phases.length && e.hp / base.hp <= phases[k]!.below) k++;
    if (k === (e.phase ?? 0)) return;
    e.phase = k;
    const def = enemyDefOf(ctx.content, e)!;
    Object.assign(e, { mode: 'phase', timer: phases[k - 1]!.transition, marks: undefined, knock: null, series: seriesOf(def), attackIx: -1 });
    ctx.events.emit('bossPhase', { id: e.id, enemy: e.type, phase: k, x: e.x, y: e.y });
  }

  /** How many more a boss may call now: what its call allows of each kind, less those still about. */
  function callRoom(boss: Enemy, c: NonNullable<BossDef['call']>): { enemy: string; n: number }[] {
    const about = (type: string) => ctx.state.enemies.actors.filter((a) => a.summoner === boss.id && a.type === type && a.mode !== 'dead').length;
    return [{ enemy: c.enemy, count: c.count }, ...c.also].map((k) => ({ enemy: k.enemy, n: Math.max(0, k.count - about(k.enemy)) }));
  }

  function endFight(e: Enemy, def: EnemyDef, retry: boolean): void {
    const id = e.id;
    resetBoss(e, def);
    ctx.events.emit('bossEnded', { id, enemy: e.type, beaten: false, retry });
  }

  function calmBoss(e: Enemy, def: EnemyDef): void {
    e.mode = 'calm';
    // at peace in its first form; what it brought down stops
    e.form = undefined;
    ctx.state.enemies.rocks = [];
    e.fight = false;
    e.knock = null;
    e.timer = 0;
    for (const d of def.drops)
      if (ctx.rng.chance(d.chance)) dropOnGround(ctx, d.item, ctx.rng.int(d.min, d.max), { x: e.x + (ctx.rng.next() - 0.5) * 16, y: e.y + 6 });
    giveItems(ctx, def.boss?.reward ?? []);
    if (def.boss?.money) changeMoney(ctx, def.boss.money, 'boss');
    // a ghost: calm a while, then it fades away; its bats leave
    if (def.boss?.fade) e.timer = def.boss.fade;
    dismissCalled(e);
    recordBoss(ctx, def.id);
    ctx.events.emit('enemyKilled', { id: e.id, enemy: e.type, x: e.x, y: e.y });
    ctx.events.emit('bossEnded', { id: e.id, enemy: e.type, beaten: true, retry: false });
  }

  /** Where a boss's place stands, looked up again only when the world changed (a lookup reads every object). */
  const homes = new Map<string, { rev: number; at: ReturnType<typeof placePosition> }>();
  function homeOf(place: string): ReturnType<typeof placePosition> {
    const rev = ctx.state.world.rev;
    const c = homes.get(place);
    if (c && c.rev === rev) return c.at;
    const at = placePosition(ctx, place);
    homes.set(place, { rev, at });
    return at;
  }

  /** A boss not yet beaten waits at its place while the farmer is near it. */
  function keepBosses(): void {
    const p = ctx.state.player;
    for (const def of ctx.content.enemies.byId.values()) {
      if (!def.boss || bossBeaten(ctx, def.id)) continue;
      // a boss of the night waits only at night
      if (def.hours.length && !enemyAbout(def, ctx.state.time.minute)) continue;
      const at = homeOf(def.boss.place);
      if (!at || at.mapId !== p.mapId) continue;
      if (ctx.state.enemies.actors.some((a) => a.type === def.id && a.mapId === p.mapId)) continue;
      if (Math.hypot(at.x - p.x, at.y - p.y) / TILE > def.boss.arena + 12) continue;
      // it lies just in front of its den
      spawn(def, p.mapId, at.x, at.y + 26, { series: seriesOf(def), fight: false });
      setUpLamps(def, p.mapId, { x: at.x, y: at.y + 26 });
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
    const def = enemyDefOf(ctx.content, e);
    if (!def || e.mode === 'dead' || e.mode === 'calm') return;
    // a thief is caught by any blow
    if (def.thief) {
      ctx.events.emit('enemyHit', { id: e.id, enemy: e.type, damage: amount, x: e.x, y: e.y });
      catchThief(e, def.thief);
      return;
    }
    // in mist (or changing phase or form) nothing touches it; a boss that only light can hurt shrugs off a blow struck in the dark
    if (e.mode === 'mist' || e.mode === 'phase' || e.mode === 'change') return;
    if (def.boss?.lightOnly !== undefined && lightAt(ctx, e.mapId, e.x, e.y - def.radius, { carried: false }).level < def.boss.lightOnly) {
      if ((e.wardShown ?? 0) <= 0) {
        e.wardShown = 3;
        ctx.events.emit('bossWarded', { id: e.id, enemy: e.type });
      }
      return;
    }
    // a blow makes a strigoi let go
    if (ctx.state.enemies.hold?.id === e.id) release(e, true);
    // a boss shrugs off most of a blow until it tires
    if (def.boss && e.mode !== 'tired' && e.mode !== 'emerge') amount *= def.boss.guard;
    // a hit wakes the whole flock
    if (def.flock && e.mode === 'roost') wakeFlock(e);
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
    if (def.boss) {
      nextPhase(e);
      return; // a boss never flinches
    }
    if (e.hp <= 0) {
      kill(e, def);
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

  /**
   * An arrow or stone struck it (v0.4 combat tuning): a thick hide lets less through; a boar not already
   * charging turns and charges at once; a wolf's pack closes in faster.
   */
  function shotHit(e: Enemy, def: EnemyDef, pr: { x: number; y: number; vx: number; vy: number; damage: number; knockback: number }): void {
    const charging = e.mode === 'windup' || e.mode === 'attack';
    const amount = def.arrowResist !== undefined ? Math.max(1, Math.ceil(pr.damage * def.arrowResist - 1e-9)) : pr.damage;
    damage(e, amount, { x: pr.x - pr.vx * 0.05, y: pr.y - pr.vy * 0.05 }, pr.knockback);
    if (e.mode === 'dead' || def.boss || def.thief || !ctx.state.enemies.actors.includes(e)) return;
    const atk = attackOf(e, def);
    if (def.enrage && !charging && atk.kind === 'charge' && e.mode !== 'leave') {
      const p = ctx.state.player;
      const c = centre(e, def);
      const dx = p.x - c.x;
      const dy = p.y - 10 - c.y;
      const len = Math.hypot(dx, dy) || 1;
      e.mode = 'windup';
      e.timer = atk.windup * def.enrage.windupMul;
      e.dir = { x: dx / len, y: dy / len };
      e.knock = null;
      e.enraged = true;
      face(e, dx);
      ctx.events.emit('enemyWindup', { id: e.id, enemy: e.type });
    }
    const lead = leaderOf(e);
    const rush = lead && packRules(lead)?.shotRush;
    if (lead && rush && e.mode !== 'leave') {
      lead.lungeIn = Math.min(lead.lungeIn ?? rush.lunge, rush.lunge);
      for (const m of packOf(lead)) if (m.ring) m.ring.r = Math.max(24, m.ring.r * rush.ring);
    }
  }

  /** It reads a drawn bow (`evade`): a sidestep under way, or one begun now. True while it dashes. */
  function evadeStep(e: Enemy, def: EnemyDef, ev: NonNullable<EnemyDef['evade']>, map: GameMap, dt: number, dist: number, toPlayer: Vec2): boolean {
    e.evadeIn = Math.max(0, (e.evadeIn ?? 0) - dt);
    if (e.dash) {
      if (e.mode !== 'approach' && e.mode !== 'circle') e.dash = undefined;
      else {
        const step = ev.speed * dt;
        move(e, def, map, e.dash.x * step, e.dash.y * step);
        e.dash.t -= dt;
        if (e.dash.t <= 0) e.dash = undefined;
        return true;
      }
    }
    if (e.mode !== 'approach' && e.mode !== 'circle') return false;
    const dr = ctx.state.combat?.draw;
    if (!dr || dr.held < ev.react || e.evadeIn > 0 || dist > ev.sight * TILE) return false;
    // only when the bow points its way
    const cos = -(dr.dir.x * toPlayer.x + dr.dir.y * toPlayer.y);
    if (cos < Math.cos((ev.cone * Math.PI) / 180)) return false;
    let side = ctx.rng.chance(0.5) ? 1 : -1;
    // the side with room
    const probe = (sd: number) => !isBlocked(map, Math.floor((e.x - toPlayer.y * sd * 16) / TILE), Math.floor((e.y + toPlayer.x * sd * 16 - 2) / TILE));
    if (!def.ghost && !probe(side) && probe(-side)) side = -side;
    e.dash = { x: -toPlayer.y * side, y: toPlayer.x * side, t: ev.seconds };
    e.evadeIn = ev.cooldown[0] + ctx.rng.next() * (ev.cooldown[1] - ev.cooldown[0]);
    ctx.events.emit('enemyEvaded', { id: e.id, enemy: e.type, x: e.x, y: e.y });
    return true;
  }

  /** It falls: its drops on the ground; a pack whose leader fell runs. */
  function kill(e: Enemy, def: EnemyDef): void {
    e.mode = 'dead';
    e.timer = rules().corpseSeconds;
    e.knock = null;
    for (const d of def.drops)
      if (ctx.rng.chance(d.chance)) dropOnGround(ctx, d.item, ctx.rng.int(d.min, d.max), { x: e.x + (ctx.rng.next() - 0.5) * 10, y: e.y - 1 + (ctx.rng.next() - 0.5) * 6 });
    ctx.events.emit('enemyKilled', { id: e.id, enemy: e.type, x: e.x, y: e.y });
    if (def.pack) routPack(e);
    lairBeaten(e);
  }

  // ------------------------------------------------------------------ behaviour

  /** Attacks that come up from the ground or down from the roof: no clear line needed. */
  const RANGED_OVER = new Set<string>(['roots', 'rocks', 'dust']);

  /** `landOnly` views, one per map (rebuilt if the map's arrays change). */
  const landMaps = new WeakMap<GameMap, GameMap>();

  function centre(e: Enemy, def: EnemyDef): Vec2 {
    return { x: e.x, y: e.y - (def.flies ? 14 : def.radius) };
  }

  function move(e: Enemy, def: EnemyDef, map: GameMap, dx: number, dy: number): boolean {
    // a creature of the night stops at the edge of the light it fears (backing off or fleeing, it may cross it)
    if (def.night && e.mode !== 'recoil' && e.mode !== 'leave' && shunned(def, e.mapId, e.x + dx * 4, e.y + dy * 4) && !shunned(def, e.mapId, e.x, e.y)) return false;
    if (def.flies) {
      e.x += dx;
      e.y += dy;
      return true;
    }
    // a ghost glides through trees, rocks, bushes and fences, but the land itself (cliffs, deep water, the
    // map's edge) still stops it: only the map's own collision counts for it
    const next = moveWithCollision(def.ghost ? landOnly(map) : map, e, dx, dy, { w: def.radius * 1.4, h: 6 });
    const moved = Math.hypot(next.x - e.x, next.y - e.y);
    e.x = next.x;
    e.y = next.y;
    return moved >= Math.hypot(dx, dy) * 0.5;
  }

  /** The map as a ghost feels it: the land's own collision, without the world's objects. */
  function landOnly(map: GameMap): GameMap {
    let m = landMaps.get(map);
    if (!m || m.blocked !== map.baseBlocked) landMaps.set(map, (m = { ...map, blocked: map.baseBlocked }));
    return m;
  }

  /**
   * Comes at the farmer: straight when nothing stands between them, else the shortest way round on the
   * collision grid, so hiding behind a tree or a rock does not keep a wolf or a boar off.
   */
  function chase(e: Enemy, def: EnemyDef, map: GameMap, toPlayer: Vec2, dt: number): void {
    const p = ctx.state.player;
    const step = def.speed * dt;
    if (!def.flies && !def.ghost && !clearLine(map, e, p)) {
      const wp = wayPoint(map, e, p);
      if (wp) {
        const wx = wp.x - e.x;
        const wy = wp.y - e.y;
        const wl = Math.hypot(wx, wy);
        if (wl > 0.5) {
          face(e, wx);
          move(e, def, map, (wx / wl) * step, (wy / wl) * step);
          return;
        }
      }
    }
    move(e, def, map, toPlayer.x * step, toPlayer.y * step);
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
    // the "only in light" notice may come again a while later
    if (e.wardShown) e.wardShown = Math.max(0, e.wardShown - dt);

    if (e.knock) {
      move(e, def, map, e.knock.x * dt, e.knock.y * dt);
      e.knock.t -= dt;
      if (e.knock.t <= 0) e.knock = null;
    }
    if (e.mode !== 'idle' && e.mode !== 'wander' && e.mode !== 'leave' && e.mode !== 'dead') e.chase += dt;
    if (def.thief) return stepThief(e, def, def.thief, map, dt, dist, { x: -toPlayer.x, y: -toPlayer.y });
    if (def.night) {
      const r = nightStep(e, def, def.night, dt);
      if (r !== undefined) return r;
    }
    if (def.flock) {
      const r = flockStep(e, def, def.flock, map, dt, dist, toPlayer);
      if (r !== undefined) return r;
    }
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
    // a boss with lamps puts one out now and then: into the mist, to come out beside it
    const lamps = def.boss?.lamps;
    if (lamps && e.fight && (e.mode === 'approach' || e.mode === 'recover')) {
      e.snuffIn = (e.snuffIn ?? snuffDelay(def.boss!)) - dt;
      if (e.snuffIn <= 0) {
        e.snuffIn = snuffDelay(def.boss!);
        const lit = arenaLamps(e.mapId, lamps, { x: e.homeX, y: e.homeY }).filter((o) => o.type === lamps.lit);
        if (lit.length) {
          e.lampTarget = lit[ctx.rng.int(0, lit.length - 1)]!.id;
          intoMist(e, def);
        }
      }
    }
    // garlic keeps a strigoi off: it hovers out of reach
    const warded = !!def.night?.garlic && isWarded(ctx, 'garlic');
    if (warded && ctx.state.enemies.hold?.id === e.id) release(e, false);
    // a wolf steps aside from a drawn bow (v0.4 combat tuning)
    if (def.evade && !fainted && evadeStep(e, def, def.evade, map, dt, dist, toPlayer)) return true;

    switch (e.mode) {
      case 'dead':
        return e.timer > 0;
      case 'calm': {
        // at peace (v0.4 stage 6): it kneels a while, then walks off, away from the farmer, as it fades
        const pz = def.boss?.peace;
        if (pz && def.boss?.fade && e.timer < def.boss.fade - pz.kneel) {
          const ax = e.x - p.x;
          const ay = e.y - p.y - 30;
          const al = Math.hypot(ax, ay) || 1;
          e.x += (ax / al) * pz.walk * dt;
          e.y += (ay / al) * pz.walk * dt;
          face(e, ax);
        }
        // a ghost fades once its time is up; the bear stays
        return !(def.boss?.fade && e.timer <= 0);
      }
      case 'tired':
        // panting: the moment to strike (after it, one that can goes into the mist)
        if (e.timer <= 0) {
          // v0.4 stage 5: weak enough, it rises in its other form
          const due = formDue(e, def);
          if (due !== undefined) {
            e.mode = 'change';
            e.timer = def.boss!.forms[due]!.change;
            ctx.events.emit('bossChanging', { id: e.id, enemy: e.type });
            break;
          }
          if (def.boss?.mist) {
            intoMist(e, def);
            break;
          }
          // v0.4 stage 6: one that calls help (and has no mist) may call it before its next series
          const c = def.boss?.call;
          if (c && callRoom(e, c).some((k) => k.n > 0) && ctx.rng.chance(c.chance)) {
            e.mode = 'call';
            e.timer = c.seconds;
            break;
          }
          e.mode = 'approach';
          chooseAttack(e, def);
        }
        break;
      case 'phase':
        // changing: when done, the phase that calls help calls it at once
        face(e, dx);
        if (e.timer <= 0) {
          const c = def.boss?.call;
          if (c && callRoom(e, c).some((k) => k.n > 0)) {
            e.mode = 'call';
            e.timer = c.seconds;
            break;
          }
          e.mode = 'approach';
          chooseAttack(e, def);
        }
        break;
      case 'mist':
        if (e.timer <= 0) outOfMist(e, def, map);
        break;
      case 'change':
        face(e, dx);
        if (e.timer <= 0) {
          e.form = formDue(e, baseDef(e));
          ctx.events.emit('bossChanged', { id: e.id, enemy: e.type, form: e.form ?? null });
          e.mode = 'approach';
          chooseAttack(e, enemyDefOf(ctx.content, e)!);
        }
        break;
      case 'emerge':
        face(e, dx);
        if (e.timer <= 0) {
          e.mode = 'approach';
          chooseAttack(e, def);
        }
        break;
      case 'call':
        face(e, dx);
        if (e.timer <= 0) {
          callBats(e, def);
          e.mode = 'approach';
          chooseAttack(e, def);
        }
        break;
      case 'recoil': {
        // backs away from the farmer and his light; then it tries again
        face(e, dx);
        const sp = def.speed * 1.3 * dt;
        if (!move(e, def, map, -toPlayer.x * sp, -toPlayer.y * sp)) move(e, def, map, -toPlayer.y * sp, toPlayer.x * sp);
        if (e.timer <= 0) e.mode = 'approach';
        break;
      }
      case 'hold': {
        // the farmer is held fast and weakens until he breaks free or it lets go
        const h = ctx.state.enemies.hold;
        const g = def.grab;
        if (!h || h.id !== e.id || !g) {
          e.mode = 'recover';
          e.timer = atk.recover;
          break;
        }
        face(e, dx);
        h.tick -= dt;
        if (h.tick <= 0) {
          h.tick += g.tick;
          hurtPlayer(ctx, g.damage, e.type, me);
          ctx.state.health.knock = null;
        }
        if (e.timer <= 0 && ctx.state.enemies.hold?.id === e.id) release(e, false);
        break;
      }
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
            e.snuffIn = snuffDelay(def.boss);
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
        if (warded) {
          // it will not touch him: it keeps a few steps away
          if (dist < atk.range * 2.2) move(e, def, map, -toPlayer.x * def.speed * 0.6 * dt, -toPlayer.y * def.speed * 0.6 * dt);
          else if (dist > atk.range * 3) move(e, def, map, toPlayer.x * def.speed * dt, toPlayer.y * def.speed * dt);
          break;
        }
        // it only starts an attack it can land: a charge or a lunge into the rock in between waits for a clear line
        // (one that has got nowhere for 1.5 s, wedged in a gap too narrow for it or going back and forth at its
        // arena's edge, attacks as it stands, with the longest-reaching attack it has if that reaches the farmer)
        if (!e.anchor || Math.hypot(e.x - e.anchor.x, e.y - e.anchor.y) > 24) {
          e.anchor = { x: e.x, y: e.y };
          e.blockedFor = 0;
        } else e.blockedFor = (e.blockedFor ?? 0) + dt;
        const stuck = (e.blockedFor ?? 0) > 1.5;
        let a = atk;
        if (stuck && dist > a.range) {
          const far = def.attacks.reduce((best, x, i) => (x.range > (best < 0 ? def.attack.range : def.attacks[best]!.range) ? i : best), -1);
          const fa = far >= 0 ? def.attacks[far]! : def.attack;
          if (fa.range >= dist) {
            e.attackIx = far;
            a = fa;
          }
        }
        const lineOk = dist <= a.range && (def.flies || def.ghost || RANGED_OVER.has(a.kind) || clearLine(map, e, p));
        if (lineOk || (dist <= a.range && stuck)) {
          e.blockedFor = 0;
          e.anchor = undefined;
          e.mode = 'windup';
          e.timer = a.windup;
          e.dir = toPlayer;
          // roots: the marks show where they will come up (v0.4 stage 6)
          if (a.kind === 'roots') e.marks = rootMarks(a, { x: e.x, y: e.y }, { x: p.x, y: p.y - 3 });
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
        // with a bow drawn on it, it comes on in a zigzag
        const ev = def.evade;
        if (ev && ev.zigzag > 0 && ctx.state.combat?.draw && dist <= ev.sight * TILE) {
          const side = Math.floor(e.chase / ev.zigEvery) % 2 === 0 ? 1 : -1;
          const a = (side * ev.zigzag * Math.PI) / 180;
          chase(e, def, map, { x: toPlayer.x * Math.cos(a) - toPlayer.y * Math.sin(a), y: toPlayer.x * Math.sin(a) + toPlayer.y * Math.cos(a) }, dt);
          break;
        }
        chase(e, def, map, toPlayer, dt);
        break;
      }
      case 'windup':
        // the warning: it holds still; a sting or lunge keeps turning, a charge is already aimed
        if (atk.kind !== 'charge') e.dir = toPlayer;
        face(e, e.dir.x);
        if (warded) {
          e.mode = 'approach';
          break;
        }
        if (e.timer <= 0) {
          // the pricolici never leaps into blessed light: it turns and runs
          if (def.night?.flee && shunned(def, e.mapId, pc.x, pc.y + 10)) {
            flee(e);
            ctx.events.emit('enemyRecoiled', { id: e.id, enemy: e.type, x: e.x, y: e.y });
            break;
          }
          e.mode = 'attack';
          e.timer = atk.active * (e.enraged && def.enrage ? def.enrage.activeMul : 1);
          e.landed = false;
          // v0.4 stage 5: rocks start to fall now; a hop is aimed where the farmer stands
          if (atk.kind === 'rocks') dropRocks(e, def, atk, map);
          if (atk.kind === 'slam') {
            e.dir = toPlayer;
            e.hop = Math.min(dist, atk.range);
          }
          ctx.events.emit('enemyAttack', { id: e.id, enemy: e.type, kind: atk.kind });
        }
        break;
      case 'attack': {
        const k = atk.kind;
        const hit = atk.damage ?? def.damage;
        // v0.4 stage 6: roots burst where the marks were
        if (k === 'roots') {
          const feet = { x: p.x, y: p.y - 3 };
          if ((e.marks ?? []).some((m) => Math.hypot(feet.x - m.x, feet.y - m.y) < (atk.burst ?? 10))) hurtPlayer(ctx, hit, e.type, me);
          if (e.timer <= 0) {
            e.marks = undefined;
            afterAttack(e, def, atk);
          }
          break;
        }
        // v0.4 stage 5: gold dust blinds what is in front of it; rocks are on their way
        if (k === 'dust') {
          if (!e.landed && dist < atk.range + 7 && toPlayer.x * e.dir.x + toPlayer.y * e.dir.y > 0.2) {
            e.landed = true;
            blindFarmer(atk.blind ?? 3);
          }
          if (e.timer <= 0) afterAttack(e, def, atk);
          break;
        }
        if (k === 'rocks') {
          if (e.timer <= 0) afterAttack(e, def, atk);
          break;
        }
        if (k === 'slam') {
          // without an `area` (stage 6, Muma Pădurii): it stays put and everything round it within reach is hit
          if (atk.area === undefined) {
            if (dist < atk.range + 7) hurtPlayer(ctx, hit, e.type, me);
            if (e.timer <= 0) afterAttack(e, def, atk);
            break;
          }
          // with one (stage 5, the stone toad): a hop that lands hard
          const step = Math.min(e.hop ?? 0, atk.speed * dt);
          if (step > 0) {
            e.hop = (e.hop ?? 0) - step;
            const ok = move(e, def, map, e.dir.x * step, e.dir.y * step);
            if (!ok || (def.boss && Math.hypot(e.x - e.homeX, e.y - e.homeY) > def.boss.arena * TILE - 8)) e.hop = 0;
          }
          if (e.timer <= 0) {
            const c = centre(e, def);
            if (Math.hypot(pc.x - c.x, pc.y - c.y) < atk.area) hurtPlayer(ctx, hit, e.type, me, def.poison ?? 0);
            ctx.events.emit('bossSlammed', { id: e.id, enemy: e.type, x: e.x, y: e.y });
            afterAttack(e, def, atk);
          }
          break;
        }
        if (k === 'swipe') {
          // everything in front of it within reach, while the paw comes down
          if (dist < atk.range + 7 && toPlayer.x * e.dir.x + toPlayer.y * e.dir.y > 0.25) hurtPlayer(ctx, hit, e.type, me, def.poison ?? 0);
          if (e.timer <= 0) afterAttack(e, def, atk);
          break;
        }
        let reachPoint: { x: number; y: number };
        if (k === 'charge' || k === 'sting') {
          const sp = atk.speed * (e.enraged && def.enrage ? def.enrage.speedMul : 1);
          let ok = move(e, def, map, e.dir.x * sp * dt, e.dir.y * sp * dt);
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
              e.enraged = undefined;
            }
            break;
          }
          reachPoint = centre(e, def);
        } else {
          const progress = 1 - Math.max(0, e.timer) / atk.active;
          reachPoint = { x: me.x + e.dir.x * atk.range * progress, y: me.y + e.dir.y * atk.range * progress };
        }
        if (Math.hypot(pc.x - reachPoint.x, pc.y - reachPoint.y) < def.radius + 7) {
          // a grab holds the farmer instead of striking him; a spit's web slows him (once)
          if (k === 'grab') {
            if (grab(e, def)) break;
          } else if (k === 'spit') {
            if (!e.landed && atk.slow && ctx.state.health.invulnerable <= 0) {
              e.landed = true;
              webPlayer(ctx, atk.slow.seconds, atk.slow.multiplier);
            }
          } else hurtPlayer(ctx, hit, e.type, me, def.poison ?? 0);
        }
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
        // tired, it falls back to its first form (v0.4 stage 5: the toad becomes the kneeling woman)
        if (e.form !== undefined) {
          e.form = undefined;
          ctx.events.emit('bossChanged', { id: e.id, enemy: e.type, form: null });
        }
        e.mode = 'tired';
        e.timer = def.boss.tired;
        e.series = seriesOf(def);
        ctx.events.emit('bossTired', { id: e.id, enemy: e.type });
        return;
      }
    }
    e.mode = 'recover';
    e.timer = atk.recover;
    e.enraged = undefined;
    e.anchor = undefined;
    e.blockedFor = 0;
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
      ctx.state.enemies = { actors: [], nextId: 1, spawnIn: 2, hold: null };
      placed = -1;
      const morning = () => {
        thievesGone();
        // at dawn the creatures of the night fall to dust
        for (const e of ctx.state.enemies.actors)
          if (e.mode !== 'dead' && ctx.content.enemies.byId.get(e.type)?.night?.crumble) ctx.events.emit('enemyCrumbled', { id: e.id, enemy: e.type, x: e.x, y: e.y });
        ctx.state.enemies.hold = null;
        ctx.state.enemies.actors = [];
        // v0.4 stage 5: lairs fill again, nothing is falling
        ctx.state.enemies.lairs = {};
        ctx.state.enemies.rocks = [];
        ctx.state.enemies.blind = 0;
        if (placed !== ctx.state.time.day) {
          placed = ctx.state.time.day;
          placeNests();
        }
      };
      ctx.events.on('dayStarted', morning);
      ctx.events.on('mapChanged', () => {
        thievesGone();
        ctx.state.enemies.hold = null;
        ctx.state.enemies.actors = [];
        ctx.state.enemies.spawnIn = 2;
        ctx.state.enemies.rocks = [];
        ctx.state.enemies.blind = 0;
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
          const def = enemyDefOf(ctx.content, e);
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
          const def = enemyDefOf(ctx.content, e);
          if (!def) continue;
          const c2 = centre(e, def);
          if (Math.hypot(c2.x - pr.x, c2.y - pr.y) > def.radius + 4) continue;
          // a strigoi out of the light: the arrow passes through it
          if (def.arrowLight !== undefined && lightAt(ctx, e.mapId, e.x, e.y - def.radius).level < def.arrowLight) {
            if ((e.wardShown ?? 0) <= 0) {
              e.wardShown = 3;
              ctx.events.emit('shotWarded', { id: e.id, enemy: e.type });
            }
            continue;
          }
          pr.outcome.hit = true;
          shotHit(e, def, pr);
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
          ctx.state.enemies.hold = null;
          if (e.retryAt) Object.assign(p, { x: e.retryAt.x, y: e.retryAt.y });
          endFight(e, def, true);
          return;
        }
      });

      // held by a strigoi: each press of attack or roll loosens its grip
      ctx.commands.register('struggle', () => {
        const st = ctx.state.enemies;
        const h = st.hold;
        if (!h) return reject('notHeld');
        h.left--;
        ctx.events.emit('grabStruggled', { id: h.id, left: Math.max(0, h.left) });
        const e = st.actors.find((a) => a.id === h.id);
        if (h.left <= 0) {
          if (e) release(e, true);
          else st.hold = null;
        }
        return OK;
      });

      // the lamps round a boss's arena: right click lights one
      ctx.events.on('tileInteracted', ({ mapId, tile, outcome }) => {
        if (outcome.handled) return;
        const o = objectAt(ctx, mapId, tile);
        const l = o && lampsOfType(o.type);
        if (!o || !l || l.lit) return;
        outcome.handled = true;
        lightLamp(mapId, o, l.lamps);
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
      // v0.4 stage 5: lairs of the deep cave, rocks on their way down, gold dust in the eyes
      keepLairs();
      stepRocks(dt);
      if (st.blind) st.blind = Math.max(0, st.blind - dt);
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
        const def = enemyDefOf(c.content, e);
        if (!def || e.mapId !== p.mapId) continue;
        if (def.pack && e.mode !== 'dead') drivePack(e, def.pack, dt);
        const alive = stepEnemy(e, def, map, dt);
        // a boss stays at its den while the farmer is on its map
        const far = !def.boss && Math.hypot(e.x - p.x, e.y - p.y) / TILE > r.despawnRadius;
        const calm = !def.boss && (e.mode === 'idle' || e.mode === 'wander');
        const late = calm && def.hours.length > 0 && !enemyAbout(def, c.state.time.minute) && Math.hypot(e.x - p.x, e.y - p.y) / TILE > r.spawnRadius[0];
        // a boss of the night that is not fighting goes when its hours are over
        const over = !!def.boss && !e.fight && e.mode !== 'calm' && def.hours.length > 0 && !enemyAbout(def, c.state.time.minute);
        if (!alive || far || late || over) {
          if (alive && e.stolen) escapeThief(e);
          continue;
        }
        keep.push(e);
      }
      if (st.actors === list) st.actors = keep;
    },
  };
}
