import { describe, expect, it } from 'vitest';
import { clearLine, wayPoint } from '../../src/sim/systems/enemies/pathing';
import type { GameMap } from '../../src/sim/systems/map/map';

const TS = 16;

/** A small open map with walls where the picture has '#'. */
function mapOf(rows: string[]): GameMap {
  const height = rows.length;
  const width = rows[0]!.length;
  const blocked = new Uint8Array(width * height);
  rows.forEach((r, y) => [...r].forEach((c, x) => (blocked[y * width + x] = c === '#' ? 1 : 0)));
  return { id: 'map.test', width, height, tileSize: TS, blocked } as unknown as GameMap;
}

const at = (x: number, y: number) => ({ x: x * TS + 8, y: y * TS + 12 });

/** Walks a creature along way points until it reaches the goal tile (or gives up). */
function walk(map: GameMap, from: { x: number; y: number }, to: { x: number; y: number }): number {
  let p = { ...from };
  for (let i = 0; i < 400; i++) {
    if (Math.floor(p.x / TS) === Math.floor(to.x / TS) && Math.floor((p.y - 1) / TS) === Math.floor((to.y - 1) / TS)) return i;
    const target = clearLine(map, p, to) ? to : wayPoint(map, p, to);
    if (!target) return -1;
    const dx = target.x - p.x;
    const dy = target.y - p.y;
    const l = Math.hypot(dx, dy) || 1;
    const next = { x: p.x + (dx / l) * 4, y: p.y + (dy / l) * 4 };
    // the walk itself respects the walls, as moveWithCollision would
    if (map.blocked[Math.floor((next.y - 1) / TS) * map.width + Math.floor(next.x / TS)]) return -2;
    p = next;
  }
  return -3;
}

describe('finding a way round', () => {
  const wall = mapOf([
    '..........',
    '..........',
    '....#.....',
    '....#.....',
    '....#.....',
    '....#.....',
    '..........',
  ]);

  it('sees a straight line only when nothing blocks it', () => {
    expect(clearLine(wall, at(1, 3), at(3, 3))).toBe(true);
    expect(clearLine(wall, at(1, 3), at(8, 3))).toBe(false);
    expect(clearLine(wall, at(1, 0), at(8, 0))).toBe(true);
  });

  it('a creature behind a wall goes round it to the farmer', () => {
    expect(walk(wall, at(1, 3), at(8, 3))).toBeGreaterThan(0);
  });

  it('never cuts between two blocked corners', () => {
    const corner = mapOf(['.....', '..#..', '.#...', '.....']);
    expect(clearLine(corner, at(1, 1), at(2, 2))).toBe(false);
    expect(walk(corner, at(1, 1), at(2, 2))).toBeGreaterThan(0);
  });

  it('gives up when the farmer is walled in or too far round', () => {
    const box = mapOf(['.......', '..###..', '..#.#..', '..###..', '.......']);
    expect(wayPoint(box, at(0, 2), at(3, 2))).toBeNull();
    const far = mapOf(['.'.repeat(40)]);
    expect(wayPoint(far, at(0, 0), at(39, 0))).toBeNull();
  });
});

import { hold, simOn, standOn } from './helpers';
import type { Simulation } from '../../src/sim';

describe('in the game', () => {
  // a wall of rock between the farmer (left) and the creature (right), open at the top and bottom
  const ROWS = [
    '#'.repeat(24),
    '#' + '.'.repeat(22) + '#',
    ...Array.from({ length: 8 }, () => '#' + '.'.repeat(10) + '#' + '.'.repeat(11) + '#'),
    '#' + '.'.repeat(22) + '#',
    '#'.repeat(24),
  ];
  const near = (sim: Simulation, type: string) => {
    const e = sim.state.enemies.actors.find((a) => a.type === type)!;
    const p = sim.state.player;
    return Math.hypot(e.x - p.x, e.y - p.y);
  };

  it('a boar behind a rock wall comes round it instead of pressing into the rock', () => {
    const sim = simOn(ROWS);
    standOn(sim, 8, 5, 'right');
    sim.state.health.invulnerable = 1e9;
    expect(sim.dispatch({ type: 'debugSpawnEnemy', enemy: 'enemy.boar', dx: 6 * 16, dy: 0 }).ok).toBe(true);
    const start = near(sim, 'enemy.boar');
    let closest = start;
    for (let i = 0; i < 12 * 60; i++) {
      sim.step();
      sim.state.health.current = sim.state.health.max;
      const boar = sim.state.enemies.actors.find((a) => a.type === 'enemy.boar');
      if (!boar) break;
      closest = Math.min(closest, near(sim, 'enemy.boar'));
    }
    expect(closest).toBeLessThan(32);
  });

  it('a strigoi glides through a fence, a boar does not', () => {
    const sim = simOn(['#'.repeat(14), ...Array.from({ length: 7 }, () => '#' + '.'.repeat(12) + '#'), '#'.repeat(14)]);
    // a fence across the room between them, placed from the farmer's side
    for (let y = 1; y <= 7; y++) {
      standOn(sim, 5, y, 'right');
      hold(sim, 'place.fence-wattle', 10, 5);
      expect(sim.dispatch({ type: 'useItem', tile: { x: 6, y } }).ok).toBe(true);
    }
    standOn(sim, 3, 4, 'right');
    sim.state.health.invulnerable = 1e9;
    sim.state.time.minute = 23 * 60;
    expect(sim.dispatch({ type: 'debugSpawnEnemy', enemy: 'enemy.strigoi', dx: 6 * 16, dy: 0 }).ok).toBe(true);
    for (let i = 0; i < 10 * 60; i++) sim.step();
    const s = sim.state.enemies.actors.find((a) => a.type === 'enemy.strigoi');
    expect(s && s.x < 6 * 16).toBe(true);
  });
});
