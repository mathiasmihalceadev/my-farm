import type { WeaponDef } from '../../../content';
import type { SimContext, System } from '../../core/system';
import { OK, reject, type Vec2 } from '../../core/types';
import { shieldPlayer } from '../health';
import { countOf, dropOnGround, takeItems } from '../inventory';
import { isBlocked, isWater, type GameMap } from '../map/map';
import { canWade, facingFromDir, inSwamp, moveWithCollision } from '../player';

export interface Swing {
  /** Unique per swing: what it hits is hit once. */
  id: number;
  weapon: string;
  dir: Vec2;
  /** Seconds since it began. */
  t: number;
  /** Place in the combo (1 = first swing). */
  combo: number;
}

export interface Projectile {
  id: number;
  mapId: string;
  weapon: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  damage: number;
  knockback: number;
  travelled: number;
  range: number;
}

/**
 * The bow or sling drawn and held (v0.4 combat tuning): seconds held, where it points and the aim cone's
 * width now (degrees). Not saved, like the rest of the fight: a loaded game starts with nothing drawn.
 */
export interface Draw {
  weapon: string;
  dir: Vec2;
  held: number;
  spread: number;
}

/** The player's fighting: a swing or shot under way, a roll, stones in the air. Not saved. */
export interface CombatState {
  swing: Swing | null;
  dodge: { dir: Vec2; t: number } | null;
  /** Seconds until the next roll may start. */
  dodgeCooldown: number;
  /** Combo: the step reached and the seconds since the last swing ended. */
  comboStep: number;
  sinceSwing: number;
  projectiles: Projectile[];
  nextId: number;
  /** A ranged weapon being drawn (v0.4 combat tuning; missing before it). */
  draw?: Draw | null;
}

declare module '../../core/types' {
  interface GameState {
    combat: CombatState;
  }
  interface CommandMap {
    /** Left click with a weapon: swing or shoot toward `dir` (from the farmer toward the pointer). */
    attack: { dir: Vec2 };
    /** Space: roll toward `dir` (or the way the farmer faces), briefly impossible to hit. */
    dodge: { dir?: Vec2 };
    /** Pressing the button with a bow or sling: start drawing toward `dir`. */
    drawStart: { dir: Vec2 };
    /** The pointer moved while drawn: aim toward `dir`. */
    drawAim: { dir: Vec2 };
    /** Letting go: shoot toward `dir` (or where it was aimed); before the draw's `min` the shot is called off. */
    release: { dir?: Vec2 };
  }
  interface EventMap {
    /** A swing or a shot; a shot's `power` (0–1) and the cone it flew from (degrees). */
    attackStarted: { weapon: string; kind: 'melee' | 'ranged'; dir: Vec2; combo: number; power?: number; spread?: number };
    /** Drawing a bow or sling began; it was called off (let go too soon, hurt, the weapon put away). */
    drawStarted: { weapon: string; dir: Vec2 };
    drawCancelled: { weapon: string; reason: 'early' | 'interrupted' };
    /**
     * A blade or club is cutting the air this step: whatever stands in the arc (enemies, nests,
     * later game) takes the hit once per swing. Emitted every step while the swing hurts.
     */
    playerStrike: { swing: number; weapon: string; x: number; y: number; dir: Vec2; reach: number; arc: number; damage: number; knockback: number };
    /** A stone or arrow moved: a system that is hit sets `outcome.hit` and the shot stops. */
    projectileMoved: { id: number; mapId: string; weapon: string; x: number; y: number; vx: number; vy: number; damage: number; knockback: number; outcome: { hit: boolean } };
    projectileGone: { id: number };
    /**
     * A shot that hit nothing came down: in a tree, wall or rock (`wall`) or spent past its range. `left`:
     * it lies on the ground as a pickup (else it broke). (x, y): where it stopped, in the air (px).
     */
    projectileLanded: { id: number; mapId: string; weapon: string; x: number; y: number; vx: number; vy: number; wall: boolean; left: boolean };
    dodgeStarted: { dir: Vec2 };
  }
}

/** The weapon in the selected hotbar slot, if any. */
export function heldWeapon(ctx: SimContext): WeaponDef | undefined {
  const stack = ctx.state.inventory.slots[ctx.state.inventory.selected];
  return stack ? ctx.content.weapons.byItem.get(stack.item) : undefined;
}

/** True while a bow or sling is drawn (the farmer walks slowly, no running or rolling). */
export function isDrawing(ctx: Pick<SimContext, 'state'>): boolean {
  return !!ctx.state.combat?.draw;
}

/** What a draw held `held` seconds does: its power (0–1), damage, range and speed. */
export function drawPower(w: WeaponDef, held: number): { power: number; damage: number; range: number; speed: number } {
  const d = w.draw!;
  const power = Math.max(0, Math.min(1, (held - d.min) / (d.full - d.min)));
  const lerp = (a: number, b: number) => a + (b - a) * power;
  return { power, damage: lerp(d.damageMin, d.damageFull), range: lerp(d.rangeMin, d.rangeFull), speed: lerp(d.speedMin, d.speedFull) };
}

/** True while the player swings, shoots or rolls (no walking, no tools). */
export function isFighting(ctx: SimContext): boolean {
  const c = ctx.state.combat;
  return !!c && (c.swing !== null || c.dodge !== null);
}

function unit(v: Vec2): Vec2 | null {
  const len = Math.hypot(v.x, v.y);
  return Number.isFinite(len) && len > 1e-6 ? { x: v.x / len, y: v.y / len } : null;
}

const FACING_DIR: Record<string, Vec2> = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };

/** The player's half of a fight: weapon swings, sling shots, dodge rolls and being pushed by hits. */
export function createCombatSystem(): System {
  let ctx: SimContext;
  const rules = () => ctx.content.weapons.rules;

  function busy(): string | null {
    const c = ctx.state.combat;
    if (c.swing || c.dodge) return 'busy';
    if (c.draw) return 'drawing';
    if (ctx.state.tools?.action || ctx.state.fishing?.action) return 'busy';
    if (ctx.state.health && ctx.state.health.current <= 0) return 'fainted';
    // held by a strigoi: presses go to `struggle`
    if (ctx.state.enemies?.hold || ctx.state.heart?.dance) return 'held';
    return null;
  }

  function cancelDraw(reason: 'early' | 'interrupted'): void {
    const dr = ctx.state.combat?.draw;
    if (!dr) return;
    ctx.state.combat.draw = null;
    ctx.events.emit('drawCancelled', { weapon: dr.weapon, reason });
  }

  /** Lets an arrow or stone fly: one of the ammunition used, aimed somewhere inside the cone. */
  function shoot(w: WeaponDef, d: Vec2, shot: { power: number; damage: number; range: number; speed: number }, spread: number): void {
    const cs = ctx.state.combat;
    const p = ctx.state.player;
    takeItems(ctx, [{ item: w.ammo!, count: 1 }]);
    const off = ((ctx.rng.next() - 0.5) * spread * Math.PI) / 180;
    const a = Math.atan2(d.y, d.x) + off;
    const f = { x: Math.cos(a), y: Math.sin(a) };
    cs.projectiles.push({
      id: cs.nextId++,
      mapId: p.mapId,
      weapon: w.item,
      x: p.x + d.x * 8,
      y: p.y - 10 + d.y * 8,
      vx: f.x * shot.speed,
      vy: f.y * shot.speed,
      damage: shot.damage,
      knockback: w.knockback,
      travelled: 0,
      range: shot.range,
    });
    cs.swing = { id: cs.nextId++, weapon: w.item, dir: d, t: 0, combo: 1 };
    ctx.events.emit('attackStarted', { weapon: w.item, kind: 'ranged', dir: d, combo: 1, power: shot.power, spread });
  }

  /** The draw held another step: the cone narrows standing still, widens walking and once the arm shakes. */
  function holdDraw(dt: number): void {
    const dr = ctx.state.combat.draw;
    if (!dr) return;
    const w = ctx.content.weapons.byItem.get(dr.weapon);
    const held = heldWeapon(ctx);
    const why = ctx.state.health && ctx.state.health.current <= 0 ? 'fainted' : ctx.state.enemies?.hold || ctx.state.heart?.dance || ctx.state.tools?.action ? 'held' : null;
    if (!w?.draw || held?.item !== dr.weapon || why) {
      cancelDraw('interrupted');
      return;
    }
    const d = w.draw;
    dr.held += dt;
    let target = d.spreadMin + (ctx.state.player.moving ? d.moveSpread : 0);
    if (dr.held > d.shake) target += d.shakeGrow * (dr.held - d.shake);
    target = Math.min(d.spreadMax, target);
    const rate = (d.spreadMax - d.spreadMin) / d.full;
    dr.spread = dr.spread > target ? Math.max(target, dr.spread - rate * dt) : Math.min(target, dr.spread + rate * 3 * dt);
  }

  /** A shot that hit nothing comes down: maybe left on the ground short of what stopped it, else broken. */
  function land(pr: Projectile, map: GameMap, wall: boolean, back: Vec2): void {
    const w = ctx.content.weapons.byItem.get(pr.weapon);
    const at = wall ? back : { x: pr.x, y: pr.y + 8 };
    const tx = Math.floor(at.x / map.tileSize);
    const ty = Math.floor(at.y / map.tileSize);
    const left = !!w?.ammo && ctx.rng.chance(w.draw?.recover ?? 0) && !isWater(map, tx, ty) && !isBlocked(map, tx, ty);
    if (left) dropOnGround(ctx, w.ammo!, 1, at);
    ctx.events.emit('projectileLanded', { id: pr.id, mapId: pr.mapId, weapon: pr.weapon, x: pr.x, y: pr.y, vx: pr.vx, vy: pr.vy, wall, left });
  }

  return {
    id: 'combat',
    init(c) {
      ctx = c;
      ctx.state.combat = { swing: null, dodge: null, dodgeCooldown: 0, comboStep: 0, sinceSwing: 99, projectiles: [], nextId: 1, draw: null };
      // a new map or day: nothing from before is still in the air
      const clear = () => Object.assign(ctx.state.combat, { swing: null, dodge: null, projectiles: [], comboStep: 0, draw: null });
      ctx.events.on('mapChanged', clear);
      ctx.events.on('dayStarted', clear);
      // a blow spoils the shot
      ctx.events.on('playerHurt', () => cancelDraw('interrupted'));

      ctx.commands.register('attack', ({ dir }) => {
        const w = heldWeapon(ctx);
        if (!w) return reject('noWeapon');
        const d = unit(dir);
        if (!d) return reject('invalidDirection');
        const why = busy();
        if (why) return reject(why);
        const cs = ctx.state.combat;
        const p = ctx.state.player;
        p.facing = facingFromDir(d, p.facing);
        if (w.kind === 'ranged') {
          if (countOf(ctx.state.inventory.slots, w.ammo!) <= 0) return reject('noAmmo');
          // without drawing (tests, a pad): a quick, weak shot from the widest cone
          if (w.draw) {
            const q = w.draw.min + w.draw.quick * (w.draw.full - w.draw.min);
            shoot(w, d, drawPower(w, q), w.draw.spreadMax);
          } else shoot(w, d, { power: 1, damage: w.damage, range: w.range!, speed: w.speed! }, 0);
          return OK;
        }
        const combo = cs.sinceSwing <= rules().comboWindow && cs.comboStep < w.combo ? cs.comboStep + 1 : 1;
        cs.comboStep = combo;
        cs.swing = { id: cs.nextId++, weapon: w.item, dir: d, t: 0, combo };
        ctx.events.emit('attackStarted', { weapon: w.item, kind: 'melee', dir: d, combo });
        return OK;
      });

      ctx.commands.register('drawStart', ({ dir }) => {
        const w = heldWeapon(ctx);
        if (!w) return reject('noWeapon');
        if (w.kind !== 'ranged' || !w.draw) return reject('notRanged');
        const d = unit(dir);
        if (!d) return reject('invalidDirection');
        const why = busy();
        if (why) return reject(why);
        if (countOf(ctx.state.inventory.slots, w.ammo!) <= 0) return reject('noAmmo');
        const p = ctx.state.player;
        p.facing = facingFromDir(d, p.facing);
        ctx.state.combat.draw = { weapon: w.item, dir: d, held: 0, spread: w.draw.spreadMax };
        ctx.events.emit('drawStarted', { weapon: w.item, dir: d });
        return OK;
      });

      ctx.commands.register('drawAim', ({ dir }) => {
        const dr = ctx.state.combat.draw;
        if (!dr) return reject('notDrawing');
        const d = unit(dir);
        if (!d) return reject('invalidDirection');
        dr.dir = d;
        ctx.state.player.facing = facingFromDir(d, ctx.state.player.facing);
        return OK;
      });

      ctx.commands.register('release', ({ dir }) => {
        const cs = ctx.state.combat;
        const dr = cs.draw;
        if (!dr) return reject('notDrawing');
        const d = (dir && unit(dir)) ?? dr.dir;
        const w = ctx.content.weapons.byItem.get(dr.weapon);
        cs.draw = null;
        if (!w?.draw || dr.held < w.draw.min) {
          ctx.events.emit('drawCancelled', { weapon: dr.weapon, reason: 'early' });
          return OK;
        }
        if (countOf(ctx.state.inventory.slots, w.ammo!) <= 0) return reject('noAmmo');
        ctx.state.player.facing = facingFromDir(d, ctx.state.player.facing);
        shoot(w, d, drawPower(w, dr.held), dr.spread);
        return OK;
      });

      ctx.commands.register('dodge', ({ dir }) => {
        const why = busy();
        if (why) return reject(why);
        const cs = ctx.state.combat;
        if (cs.dodgeCooldown > 0) return reject('tooSoon');
        if (ctx.state.energy && ctx.state.energy.current <= 0) return reject('tooTired');
        const p = ctx.state.player;
        const d = (dir && unit(dir)) ?? FACING_DIR[p.facing]!;
        p.facing = facingFromDir(d, p.facing);
        cs.dodge = { dir: d, t: 0 };
        shieldPlayer(ctx, rules().dodgeSeconds);
        if (rules().dodgeEnergy > 0) ctx.events.emit('playerExerted', { energyCost: rules().dodgeEnergy });
        ctx.events.emit('dodgeStarted', { dir: d });
        return OK;
      });
    },
    step(c, dt) {
      const cs = c.state.combat;
      const p = c.state.player;
      const map = c.maps.get(p.mapId);
      const collider = c.content.balance.player.collider;
      cs.sinceSwing = Math.min(99, cs.sinceSwing + dt);
      if (cs.draw) holdDraw(dt);
      if (cs.dodgeCooldown > 0) cs.dodgeCooldown = Math.max(0, cs.dodgeCooldown - dt);

      // the swing: hurts only in its window, once per thing struck
      if (cs.swing) {
        const s = cs.swing;
        const w = c.content.weapons.byItem.get(s.weapon);
        s.t += dt;
        if (w?.kind === 'melee' && s.t >= w.activeFrom! && s.t - dt < w.activeTo!) {
          const damage = s.combo === w.combo && w.combo > 1 ? w.damage * w.finisher : w.damage;
          c.events.emit('playerStrike', { swing: s.id, weapon: s.weapon, x: p.x, y: p.y - 10, dir: s.dir, reach: w.reach!, arc: w.arc!, damage, knockback: w.knockback });
        }
        if (!w || s.t >= w.seconds) {
          cs.swing = null;
          cs.sinceSwing = 0;
        }
      }

      // the roll carries the farmer, through nothing solid (nor into the swamp without boots)
      const blockSwamp = !canWade(c) && !inSwamp(map, p, collider);
      if (cs.dodge) {
        const r = c.content.weapons.rules;
        const next = moveWithCollision(map, p, cs.dodge.dir.x * r.dodgeSpeed * dt, cs.dodge.dir.y * r.dodgeSpeed * dt, collider, blockSwamp);
        p.x = next.x;
        p.y = next.y;
        cs.dodge.t += dt;
        if (cs.dodge.t >= r.dodgeSeconds) {
          cs.dodge = null;
          cs.dodgeCooldown = r.dodgeCooldown;
        }
      }

      // pushed back by a hit
      const knock = c.state.health?.knock;
      if (knock) {
        const next = moveWithCollision(map, p, knock.x * dt, knock.y * dt, collider, blockSwamp);
        p.x = next.x;
        p.y = next.y;
        knock.t -= dt;
        if (knock.t <= 0) c.state.health.knock = null;
      }

      // stones and arrows: they stop at what they hit, at walls and trees, or when spent
      if (cs.projectiles.length) {
        const keep: Projectile[] = [];
        for (const pr of cs.projectiles) {
          if (pr.mapId !== p.mapId) continue;
          const back = { x: pr.x, y: pr.y + 8 };
          pr.x += pr.vx * dt;
          pr.y += pr.vy * dt;
          pr.travelled += Math.hypot(pr.vx, pr.vy) * dt;
          const outcome = { hit: false };
          c.events.emit('projectileMoved', { id: pr.id, mapId: pr.mapId, weapon: pr.weapon, x: pr.x, y: pr.y, vx: pr.vx, vy: pr.vy, damage: pr.damage, knockback: pr.knockback, outcome });
          // trees, rocks, walls and fences stop it (the whole collision layer, objects and all)
          const wall = isBlocked(map, Math.floor(pr.x / map.tileSize), Math.floor((pr.y + 8) / map.tileSize));
          if (outcome.hit || wall || pr.travelled >= pr.range) {
            if (!outcome.hit) land(pr, map, wall, back);
            c.events.emit('projectileGone', { id: pr.id });
            continue;
          }
          keep.push(pr);
        }
        cs.projectiles = keep;
      }
    },
  };
}
