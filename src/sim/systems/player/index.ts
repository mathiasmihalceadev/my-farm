import type { SimContext, System } from '../../core/system';
import { OK, reject, type Facing, type Vec2 } from '../../core/types';
import { findZone, isBlocked, zonesAt, type Zone } from '../map/map';
import { facingFromDir, inSwamp, moveWithCollision, normalizeDir, speedMultiplier } from './movement';
import { isAdjacent, playerTile } from './targeting';

export interface PlayerState {
  mapId: string;
  /** Feet position in px (bottom-centre of the sprite). */
  x: number;
  y: number;
  facing: Facing;
  moving: boolean;
  /** Current movement intent from input, -1..1 per axis. */
  input: Vec2;
  /** Running (Shift held): faster walking that costs energy, not while exhausted. */
  running: boolean;
  /** Seconds run since energy was last taken for running. */
  runTime: number;
  /** Sneaking (C toggles): crouched, slower and quieter; running ends it. */
  sneaking?: boolean;
}

declare module '../../core/types' {
  interface GameState {
    player: PlayerState;
  }
  interface CommandMap {
    /** `run`: hold to run (Shift). Omitted = walk. */
    move: { dir: Vec2; run?: boolean };
    interact: { tile: TilePos };
    /** Developer tool and browser tests: put the player's feet at a position on the current map. */
    debugTeleport: { x: number; y: number };
    /** C: crouch and sneak (`on` omitted = toggle). */
    sneak: { on?: boolean };
  }
  interface EventMap {
    doorInteracted: { mapId: string; zone: string };
    /** The farmer walked into the swamp without swamp boots (at most once per clock tick). */
    swampBlocked: Record<string, never>;
    /**
     * Right click on a tile that is not a door. The first system that acts (harvest,
     * later gates and chests) sets `outcome.handled`; otherwise the command is rejected.
     */
    tileInteracted: { mapId: string; tile: TilePos; outcome: { handled: boolean } };
    /** v0.4 stage 5: emitted every step the farmer walks; a system that slows him multiplies `outcome.multiplier`. */
    playerPacing: { mapId: string; x: number; y: number; outcome: { multiplier: number } };
    playerTeleported: { mapId: string; x: number; y: number };
    /** Running used up energy (every `balance.player.runEnergyEverySeconds` of running). */
    playerExerted: { energyCost: number };
    /** The farmer crouched to sneak or stood up (also when he started running). */
    sneakChanged: { on: boolean };
  }
}

function spawnPoint(ctx: SimContext, mapId: string): Vec2 {
  const map = ctx.maps.get(mapId);
  const spawn = findZone(map, 'spawn');
  if (spawn) return { x: spawn.x, y: spawn.y };
  return { x: (map.width * map.tileSize) / 2, y: (map.height * map.tileSize) / 2 };
}

/** True if the player stands on or next to a zone of the given type. */
export function isPlayerNearZone(ctx: SimContext, type: string): boolean {
  const p = ctx.state.player;
  const map = ctx.maps.get(p.mapId);
  const here = playerTile(p, map.tileSize);
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) if (zonesAt(map, { x: here.x + dx, y: here.y + dy }).some((z) => z.type === type)) return true;
  return false;
}

/** Movement, facing, collision and interaction with the world. */
/** Carrying gear that lets the farmer wade (swamp boots). */
export function canWade(ctx: SimContext): boolean {
  return (ctx.state.inventory?.slots ?? []).some((s) => !!s && !!ctx.content.items.get(s.item)?.lets?.includes('wade'));
}

export function createPlayerSystem(): System {
  let ctx: SimContext;
  let lastSwampNotice = -1;

  function setSneaking(on: boolean): void {
    const p = ctx.state.player;
    if (!!p.sneaking === on) return;
    p.sneaking = on;
    ctx.events.emit('sneakChanged', { on });
  }

  function teleportHome(): void {
    const mapId = ctx.content.world.homeMap;
    const p = ctx.state.player;
    const at = spawnPoint(ctx, mapId);
    Object.assign(p, { mapId, x: at.x, y: at.y, facing: 'down' as Facing, moving: false });
    ctx.events.emit('playerTeleported', { mapId, x: p.x, y: p.y });
  }

  return {
    id: 'player',
    init(c) {
      ctx = c;
      const mapId = ctx.content.world.startMap;
      const at = spawnPoint(ctx, mapId);
      ctx.state.player = { mapId, x: at.x, y: at.y, facing: 'down', moving: false, input: { x: 0, y: 0 }, running: false, runTime: 0 };

      ctx.commands.register('move', ({ dir, run }) => {
        if (!Number.isFinite(dir.x) || !Number.isFinite(dir.y)) return reject('invalidDirection');
        ctx.state.player.input = { x: Math.max(-1, Math.min(1, dir.x)), y: Math.max(-1, Math.min(1, dir.y)) };
        ctx.state.player.running = run === true;
        if (run === true) setSneaking(false);
        return OK;
      });

      ctx.commands.register('sneak', ({ on }) => {
        setSneaking(on === undefined ? !ctx.state.player.sneaking : on === true);
        return OK;
      });

      ctx.commands.register('interact', ({ tile }) => {
        const p = ctx.state.player;
        const map = ctx.maps.get(p.mapId);
        const here = playerTile(p, map.tileSize);
        const reach = isAdjacent(here, tile) || (here.x === tile.x && here.y === tile.y);
        if (!reach) return reject('outOfReach');
        const zone: Zone | undefined = zonesAt(map, tile).find((z) => z.type === 'door');
        if (zone) {
          ctx.events.emit('doorInteracted', { mapId: map.id, zone: zone.name });
          return OK;
        }
        const outcome = { handled: false };
        ctx.events.emit('tileInteracted', { mapId: map.id, tile: { x: tile.x, y: tile.y }, outcome });
        return outcome.handled ? OK : reject('nothingToInteract');
      });

      ctx.commands.register('debugTeleport', ({ x, y }) => {
        const p = ctx.state.player;
        const map = ctx.maps.get(p.mapId);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return reject('invalidPosition');
        if (isBlocked(map, Math.floor(x / map.tileSize), Math.floor((y - 0.001) / map.tileSize))) return reject('blocked');
        Object.assign(p, { x, y, moving: false });
        ctx.events.emit('playerTeleported', { mapId: p.mapId, x, y });
        return OK;
      });

      // Turn towards the tile a tool is used on.
      ctx.events.on('toolSwung', ({ tile }) => {
        const p = ctx.state.player;
        const here = playerTile(p, ctx.maps.get(p.mapId).tileSize);
        p.facing = facingFromDir({ x: tile.x - here.x, y: tile.y - here.y }, p.facing);
      });

      // after a night at the camp the day starts where the player slept
      ctx.events.on('dayStarted', ({ cause }) => {
        setSneaking(false);
        if (cause !== 'camp') teleportHome();
      });
    },
    step(c, dt) {
      const p = c.state.player;
      const dir = normalizeDir(p.input);
      // No walking during a tool swing, while the fishing line is out, during a weapon swing or roll, or while pushed by a hit.
      // ... nor while a strigoi holds him (v0.4 stage 4), nor in the iele's dance (stage 6)
      const fighting = !!c.state.combat?.swing || !!c.state.combat?.dodge || !!c.state.health?.knock || !!c.state.enemies?.hold || !!c.state.heart?.dance;
      p.moving = (dir.x !== 0 || dir.y !== 0) && !c.state.tools?.action && !c.state.fishing?.action && !fighting;
      if (!p.moving) return;
      // drawing a bow or sling (v0.4 combat tuning): he faces where he aims and walks at a sneak, never runs
      const drawing = !!c.state.combat?.draw;
      if (!drawing) p.facing = facingFromDir(dir, p.facing);
      const map = c.maps.get(p.mapId);
      const cfg = c.content.balance.player;
      const exhausted = c.state.energy !== undefined && c.state.energy.current <= 0;
      const running = p.running && !exhausted && !drawing;
      const slow = p.sneaking || drawing;
      const pace = exhausted ? Math.min(c.content.balance.energy.exhaustedSpeedMultiplier, slow ? cfg.sneakMultiplier : 1) : running ? cfg.runMultiplier : slow ? cfg.sneakMultiplier : 1;
      if (running) {
        p.runTime += dt;
        if (p.runTime >= cfg.runEnergyEverySeconds) {
          p.runTime -= cfg.runEnergyEverySeconds;
          c.events.emit('playerExerted', { energyCost: cfg.runEnergyCost });
        }
      }
      // v0.4 stage 5: other systems may slow the farmer here (a web, the pitch dark)
      const pacing = { multiplier: 1 };
      c.events.emit('playerPacing', { mapId: p.mapId, x: p.x, y: p.y, outcome: pacing });
      const speed = cfg.speed * speedMultiplier(map, p, cfg.collider, cfg.pathSpeedMultiplier) * pace * pacing.multiplier;
      // the swamp stops a farmer without swamp boots (but never traps one already in it)
      const blockSwamp = !canWade(c) && !inSwamp(map, p, cfg.collider);
      const next = moveWithCollision(map, p, dir.x * speed * dt, dir.y * speed * dt, cfg.collider, blockSwamp);
      if (blockSwamp && next.x === p.x && next.y === p.y && inSwamp(map, { x: p.x + dir.x * 6, y: p.y + dir.y * 6 }, cfg.collider)) {
        if (c.state.time.minute !== lastSwampNotice) c.events.emit('swampBlocked', {});
        lastSwampNotice = c.state.time.minute;
      }
      p.x = next.x;
      p.y = next.y;
    },
  };
}

export * from './movement';
export * from './targeting';
