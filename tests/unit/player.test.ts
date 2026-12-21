import { describe, expect, it, vi } from 'vitest';
import { loadContent } from '../../src/content';
import { parseTiledMap, serializeGame, targetTile } from '../../src/sim';
import { facingFromDir, moveWithCollision, normalizeDir } from '../../src/sim/systems/player';
import { asciiMap, farmSim, runSeconds, simOn } from './helpers';

const objects = loadContent().objects;
const C = { w: 10, h: 6 };
const map = (rows: string[]) => parseTiledMap(asciiMap(rows), objects);

describe('player: collision', () => {
  const room = map(['#####', '#...#', '#...#', '#...#', '#####']);

  it('stops flush against walls', () => {
    const p = moveWithCollision(room, { x: 24, y: 40 }, 38, 0, C);
    expect(p.x).toBe(64 - C.w / 2);
    const q = moveWithCollision(room, { x: 40, y: 40 }, 0, 40, C);
    expect(q.y).toBe(64);
    const r = moveWithCollision(room, { x: 40, y: 40 }, 0, -40, C);
    expect(r.y).toBe(16 + C.h);
    const l = moveWithCollision(room, { x: 40, y: 40 }, -40, 0, C);
    expect(l.x).toBe(16 + C.w / 2);
  });

  it('slides along a wall when moving diagonally', () => {
    const p = moveWithCollision(room, { x: 40, y: 64 }, 3, 3, C);
    expect(p).toEqual({ x: 43, y: 64 });
  });

  it('cannot squeeze between diagonal corners', () => {
    const m = map(['......', '..#...', '...#..', '......']);
    // Start in tile (3,1) and push down-left through the pinch point (48, 32).
    let pos = { x: 56, y: 30 };
    for (let i = 0; i < 40; i++) pos = moveWithCollision(m, pos, -1, 1, C);
    expect(pos.x - C.w / 2).toBeGreaterThanOrEqual(48);
    expect(pos.y).toBeLessThanOrEqual(32);
  });

  it('treats the map edge as a wall', () => {
    const open = map(['...', '...']);
    expect(moveWithCollision(open, { x: 24, y: 20 }, -100, 0, C).x).toBeGreaterThanOrEqual(C.w / 2);
  });
});

describe('player: movement', () => {
  const ROOM = ['##########', '#S.......#', '#........#', '#========#', '##########'];

  it('moves in 8 directions at constant speed, diagonals normalised', () => {
    expect(Math.hypot(normalizeDir({ x: 1, y: 1 }).x, normalizeDir({ x: 1, y: 1 }).y)).toBeCloseTo(1);
    const sim = simOn(ROOM);
    const start = { ...sim.state.player };
    sim.dispatch({ type: 'move', dir: { x: 1, y: 0 } });
    runSeconds(sim, 0.5);
    expect(sim.state.player.x - start.x).toBeCloseTo(36, 0);
    expect(sim.state.player.facing).toBe('right');
    expect(sim.state.player.moving).toBe(true);
    sim.dispatch({ type: 'move', dir: { x: 0, y: 0 } });
    sim.step();
    expect(sim.state.player.moving).toBe(false);
  });

  it('is 25% faster on path tiles', () => {
    const sim = simOn(ROOM);
    sim.state.player.y = 3 * 16 + 12;
    const x0 = sim.state.player.x;
    sim.dispatch({ type: 'move', dir: { x: 1, y: 0 } });
    runSeconds(sim, 0.5);
    expect(sim.state.player.x - x0).toBeCloseTo(45, 0);
  });

  it('runs 30% faster while Shift is held, but not when exhausted; running is not saved', () => {
    const sim = simOn(ROOM);
    const x0 = sim.state.player.x;
    sim.dispatch({ type: 'move', dir: { x: 1, y: 0 }, run: true });
    runSeconds(sim, 0.5);
    expect(sim.state.player.x - x0).toBeCloseTo(36 * 1.3, 0);
    expect(sim.state.player.running).toBe(true);
    expect(JSON.stringify(serializeGame(sim))).not.toContain('running');
    expect(JSON.stringify(serializeGame(sim))).not.toContain('runTime');
    // letting go of Shift walks again
    sim.dispatch({ type: 'move', dir: { x: -1, y: 0 } });
    expect(sim.state.player.running).toBe(false);
    // exhausted: the exhausted pace wins over running
    if (sim.state.energy) {
      sim.state.energy.current = 0;
      const x1 = sim.state.player.x;
      sim.dispatch({ type: 'move', dir: { x: -1, y: 0 }, run: true });
      runSeconds(sim, 0.25);
      expect(x1 - sim.state.player.x).toBeCloseTo(36 * 0.5 * 0.5, 0);
    }
  });

  it('running costs 1 energy every 2 seconds and pauses regeneration; walking costs nothing', () => {
    const sim = farmSim();
    const e0 = sim.state.energy.current;
    sim.dispatch({ type: 'move', dir: { x: 1, y: 0 } });
    runSeconds(sim, 3);
    expect(sim.state.energy.current).toBe(e0);
    sim.dispatch({ type: 'move', dir: { x: 0, y: 0 }, run: true });
    runSeconds(sim, 3);
    expect(sim.state.energy.current).toBe(e0); // standing still with Shift held is not running
    sim.state.energy.current = 100;
    sim.dispatch({ type: 'move', dir: { x: -1, y: 0 }, run: true });
    runSeconds(sim, 4.05);
    expect(sim.state.energy.current).toBe(98);
    expect(sim.state.energy.restedTicks).toBe(0);
  });

  it('uses the nearest of 4 facings', () => {
    expect(facingFromDir({ x: 0.2, y: -1 }, 'down')).toBe('up');
    expect(facingFromDir({ x: -1, y: 0.3 }, 'down')).toBe('left');
    expect(facingFromDir({ x: 1, y: 1 }, 'down')).toBe('down');
    expect(facingFromDir({ x: 1, y: 1 }, 'up')).toBe('right');
    expect(facingFromDir({ x: 0, y: 0 }, 'left')).toBe('left');
  });

  it('does not move while paused', () => {
    const sim = simOn(ROOM);
    const x0 = sim.state.player.x;
    sim.dispatch({ type: 'pause', reason: 'menu' });
    sim.dispatch({ type: 'move', dir: { x: 1, y: 0 } });
    runSeconds(sim, 1);
    expect(sim.state.player.x).toBe(x0);
  });

  it('walks on the real farm from the door along the path', () => {
    const sim = farmSim();
    const y0 = sim.state.player.y;
    sim.dispatch({ type: 'move', dir: { x: 0, y: 1 } });
    runSeconds(sim, 0.3);
    expect(sim.state.player.y).toBeGreaterThan(y0);
  });
});

describe('player: targeting', () => {
  const pos = { x: 40, y: 44 }; // tile (2,2)

  it('uses the mouse tile when it is one of the 8 neighbours', () => {
    expect(targetTile(pos, 'down', 16, { x: 3, y: 1 })).toEqual({ x: 3, y: 1 });
    expect(targetTile(pos, 'down', 16, { x: 1, y: 3 })).toEqual({ x: 1, y: 3 });
  });

  it('falls back to the tile in front otherwise', () => {
    expect(targetTile(pos, 'down', 16, { x: 5, y: 5 })).toEqual({ x: 2, y: 3 });
    expect(targetTile(pos, 'left', 16, null)).toEqual({ x: 1, y: 2 });
    expect(targetTile(pos, 'up', 16, { x: 2, y: 2 })).toEqual({ x: 2, y: 1 });
  });
});

describe('player: interact', () => {
  const ROOM = ['#####', '##D##', '#.S.#', '#...#', '#####'];

  it('interacting with the door emits doorInteracted', () => {
    const sim = simOn(ROOM);
    const fn = vi.fn();
    sim.events.on('doorInteracted', fn);
    expect(sim.dispatch({ type: 'interact', tile: { x: 2, y: 1 } }).ok).toBe(true);
    expect(fn).toHaveBeenCalledWith({ mapId: 'map.test', zone: 'door' });
  });

  it('rejects tiles out of reach or with nothing on them', () => {
    const sim = simOn(ROOM);
    expect(sim.dispatch({ type: 'interact', tile: { x: 2, y: 4 } })).toEqual({ ok: false, reason: 'outOfReach' });
    expect(sim.dispatch({ type: 'interact', tile: { x: 1, y: 3 } })).toEqual({ ok: false, reason: 'nothingToInteract' });
  });
});
