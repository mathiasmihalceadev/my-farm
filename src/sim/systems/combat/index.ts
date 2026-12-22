import type { WeaponDef } from '../../../content';
import type { SimContext, System } from '../../core/system';
import { OK, reject, type Vec2 } from '../../core/types';
import { shieldPlayer } from '../health';
import { countOf, takeItems } from '../inventory';
import { isBlocked } from '../map/map';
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
  }
  interface EventMap {
    attackStarted: { weapon: string; kind: 'melee' | 'ranged'; dir: Vec2; combo: number };
    /**
     * A blade or club is cutting the air this step: whatever stands in the arc (enemies, nests,
     * later game) takes the hit once per swing. Emitted every step while the swing hurts.
     */
    playerStrike: { swing: number; weapon: string; x: number; y: number; dir: Vec2; reach: number; arc: number; damage: number; knockback: number };
    /** A stone or arrow moved: a system that is hit sets `outcome.hit` and the shot stops. */
    projectileMoved: { id: number; mapId: string; x: number; y: number; vx: number; vy: number; damage: number; knockback: number; outcome: { hit: boolean } };
    projectileGone: { id: number };
    dodgeStarted: { dir: Vec2 };
  }
}

/** The weapon in the selected hotbar slot, if any. */
export function heldWeapon(ctx: SimContext): WeaponDef | undefined {
  const stack = ctx.state.inventory.slots[ctx.state.inventory.selected];
  return stack ? ctx.content.weapons.byItem.get(stack.item) : undefined;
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
    if (ctx.state.tools?.action || ctx.state.fishing?.action) return 'busy';
    if (ctx.state.health && ctx.state.health.current <= 0) return 'fainted';
    // held by a strigoi: presses go to `struggle`
    if (ctx.state.enemies?.hold || ctx.state.heart?.dance) return 'held';
    return null;
  }

  return {
    id: 'combat',
    init(c) {
      ctx = c;
      ctx.state.combat = { swing: null, dodge: null, dodgeCooldown: 0, comboStep: 0, sinceSwing: 99, projectiles: [], nextId: 1 };
      // a new map or day: nothing from before is still in the air
      const clear = () => Object.assign(ctx.state.combat, { swing: null, dodge: null, projectiles: [], comboStep: 0 });
      ctx.events.on('mapChanged', clear);
      ctx.events.on('dayStarted', clear);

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
          takeItems(ctx, [{ item: w.ammo!, count: 1 }]);
          cs.projectiles.push({
            id: cs.nextId++,
            mapId: p.mapId,
            weapon: w.item,
            x: p.x + d.x * 8,
            y: p.y - 10 + d.y * 8,
            vx: d.x * w.speed!,
            vy: d.y * w.speed!,
            damage: w.damage,
            knockback: w.knockback,
            travelled: 0,
            range: w.range!,
          });
          cs.swing = { id: cs.nextId++, weapon: w.item, dir: d, t: 0, combo: 1 };
          ctx.events.emit('attackStarted', { weapon: w.item, kind: 'ranged', dir: d, combo: 1 });
          return OK;
        }
        const combo = cs.sinceSwing <= rules().comboWindow && cs.comboStep < w.combo ? cs.comboStep + 1 : 1;
        cs.comboStep = combo;
        cs.swing = { id: cs.nextId++, weapon: w.item, dir: d, t: 0, combo };
        ctx.events.emit('attackStarted', { weapon: w.item, kind: 'melee', dir: d, combo });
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
          pr.x += pr.vx * dt;
          pr.y += pr.vy * dt;
          pr.travelled += Math.hypot(pr.vx, pr.vy) * dt;
          const outcome = { hit: false };
          c.events.emit('projectileMoved', { id: pr.id, mapId: pr.mapId, x: pr.x, y: pr.y, vx: pr.vx, vy: pr.vy, damage: pr.damage, knockback: pr.knockback, outcome });
          const wall = isBlocked(map, Math.floor(pr.x / map.tileSize), Math.floor((pr.y + 8) / map.tileSize));
          if (outcome.hit || wall || pr.travelled >= pr.range) {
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
