import type { SimContext, System } from '../../core/system';
import { OK, reject, type Vec2 } from '../../core/types';

export interface HealthState {
  /** Half-hearts (2 = one heart). */
  current: number;
  max: number;
  /** Seconds left when nothing can hurt the player (after a hit, during a dodge roll). */
  invulnerable: number;
  /** Seconds of poison left, and time to the next poison tick. */
  poison: number;
  poisonTick: number;
  /** A push from the last hit: px/s and seconds left (the combat system moves the player). */
  knock: { x: number; y: number; t: number } | null;
}

declare module '../../core/types' {
  interface GameState {
    health: HealthState;
  }
  interface CommandMap {
    /** Developer menu and tests: set the player's health in half-hearts. */
    debugSetHealth: { value: number };
  }
  interface EventMap {
    healthChanged: { current: number; max: number };
    /** The player was hit: half-hearts taken, by what, from where. */
    playerHurt: { amount: number; source: string; x: number; y: number };
    /** A hit is about to land: a system may set `outcome.absorbed` (the troiță's shield takes it instead). */
    playerHitting: { amount: number; source: string; outcome: { absorbed: boolean } };
    playerHealed: { amount: number };
    poisoned: { seconds: number };
    curedOf: { condition: 'poison' };
    /**
     * Health is about to run out. A system may set `outcome.retry` (a boss fight: back to the arena's
     * entrance with full health, nothing lost); otherwise the player faints.
     */
    playerFalling: { source: string; outcome: { retry: boolean } };
    /** Health ran out: the player faints and wakes at home the next morning. */
    playerFainted: { source: string };
  }
}

/** Sets health within 0..max and tells the interface; returns the change. */
function setHealth(ctx: SimContext, value: number): number {
  const h = ctx.state.health;
  const next = Math.max(0, Math.min(h.max, Math.round(value)));
  const change = next - h.current;
  if (change === 0) return 0;
  h.current = next;
  ctx.events.emit('healthChanged', { current: h.current, max: h.max });
  return change;
}

/** Restores half-hearts (food, a heart on the ground). */
export function healPlayer(ctx: SimContext, amount: number): void {
  if (amount <= 0) return;
  const gained = setHealth(ctx, ctx.state.health.current + amount);
  if (gained > 0) ctx.events.emit('playerHealed', { amount: gained });
}

/** True while hits pass the player by (after a hit, during a roll). */
export function isInvulnerable(ctx: SimContext): boolean {
  return ctx.state.health.invulnerable > 0;
}

/**
 * Hurts the player unless they are briefly invulnerable: takes half-hearts, pushes them away from
 * `from`, and may poison. Returns whether the hit landed.
 */
export function hurtPlayer(ctx: SimContext, amount: number, source: string, from: Vec2, poison = 0): boolean {
  const h = ctx.state.health;
  const cfg = ctx.content.balance.health;
  if (h.invulnerable > 0 || h.current <= 0 || amount <= 0) return false;
  const guard = { absorbed: false };
  ctx.events.emit('playerHitting', { amount, source, outcome: guard });
  if (guard.absorbed) {
    h.invulnerable = cfg.invulnerableSeconds;
    return false;
  }
  const p = ctx.state.player;
  setHealth(ctx, h.current - amount);
  h.invulnerable = cfg.invulnerableSeconds;
  const dx = p.x - from.x;
  const dy = p.y - 8 - from.y;
  const len = Math.hypot(dx, dy) || 1;
  h.knock = { x: (dx / len) * cfg.knockbackSpeed, y: (dy / len) * cfg.knockbackSpeed, t: cfg.knockbackSeconds };
  ctx.events.emit('playerHurt', { amount, source, x: from.x, y: from.y });
  if (poison > 0 && h.current > 0) {
    h.poison = Math.max(h.poison, poison);
    h.poisonTick = cfg.poisonTickSeconds;
    ctx.events.emit('poisoned', { seconds: poison });
  }
  if (h.current <= 0) {
    h.poison = 0;
    const outcome = { retry: false };
    ctx.events.emit('playerFalling', { source, outcome });
    if (outcome.retry) {
      setHealth(ctx, h.max);
      h.knock = null;
      h.invulnerable = Math.max(h.invulnerable, 1.5);
    } else ctx.events.emit('playerFainted', { source });
  }
  return true;
}

/** Makes the player briefly impossible to hit (a dodge roll). */
export function shieldPlayer(ctx: SimContext, seconds: number): void {
  ctx.state.health.invulnerable = Math.max(ctx.state.health.invulnerable, seconds);
}

/** Health in half-hearts: hits, poison, food, sleep; at zero the player faints. */
export function createHealthSystem(): System {
  let ctx: SimContext;
  const cfg = () => ctx.content.balance.health;

  return {
    id: 'health',
    init(c) {
      ctx = c;
      const max = cfg().startMax;
      ctx.state.health = { current: max, max, invulnerable: 0, poison: 0, poisonTick: 0, knock: null };

      // food heals: its own `health`, or a little by its energy
      ctx.events.on('itemEaten', ({ item, energy }) => {
        const def = ctx.content.items.get(item);
        const amount = def?.health ?? (energy > 0 ? Math.max(1, Math.round(energy / cfg().foodEnergyPerHalfHeart)) : 0);
        healPlayer(ctx, amount);
        if (def?.cures?.includes('poison') && ctx.state.health.poison > 0) {
          ctx.state.health.poison = 0;
          ctx.events.emit('curedOf', { condition: 'poison' });
        }
      });
      // a heart on the ground
      ctx.events.on('pickupCollected', ({ item }) => healPlayer(ctx, ctx.content.items.get(item)?.health ?? 0));

      // a night's sleep heals; waking after fainting, only part of it
      ctx.events.on('dayStarted', ({ cause }) => {
        const h = ctx.state.health;
        Object.assign(h, { invulnerable: 0, poison: 0, poisonTick: 0, knock: null });
        setHealth(ctx, cause === 'passOut' ? Math.max(2, Math.round(h.max * cfg().passOutFraction)) : h.max);
      });

      ctx.commands.register('debugSetHealth', ({ value }) => {
        if (!Number.isFinite(value)) return reject('invalidValue');
        setHealth(ctx, value);
        return OK;
      });
    },
    step(c, dt) {
      const h = c.state.health;
      if (h.invulnerable > 0) h.invulnerable = Math.max(0, h.invulnerable - dt);
      if (h.poison > 0) {
        h.poison = Math.max(0, h.poison - dt);
        h.poisonTick -= dt;
        if (h.poisonTick <= 0) {
          h.poisonTick += cfg().poisonTickSeconds;
          // poison weakens but never takes the last half-hearts
          if (h.current > cfg().poisonFloor) setHealth(c, h.current - 1);
        }
        if (h.poison === 0) c.events.emit('curedOf', { condition: 'poison' });
      }
    },
  };
}
