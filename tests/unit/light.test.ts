import { describe, expect, it } from 'vitest';
import { daylightOf, lightAt, type Simulation } from '../../src/sim';
import { addObject, removeObject, replaceObject } from '../../src/sim/systems/world';
import { hold, simOn, standOn } from './helpers';

const OPEN = ['#'.repeat(40), ...Array.from({ length: 30 }, () => '#' + '.'.repeat(38) + '#'), '#'.repeat(40)];
const T = 16;
const M = 'map.test';

function night(): Simulation {
  const sim = simOn(OPEN);
  standOn(sim, 30, 25);
  sim.state.time.minute = 22 * 60;
  sim.step();
  return sim;
}

/** Centre of a tile, px. */
const at = (x: number, y: number) => [x * T + 8, y * T + 8] as const;

describe('light in the simulation', () => {
  it('is full by day, fading at dusk and gone at night', () => {
    const sim = simOn(OPEN);
    sim.state.time.minute = 12 * 60;
    expect(lightAt(sim, M, ...at(5, 5))).toEqual({ level: 1, blessed: false });
    sim.state.time.minute = 19 * 60 + 30;
    const dusk = lightAt(sim, M, ...at(5, 5)).level;
    expect(dusk).toBeGreaterThan(0);
    expect(dusk).toBeLessThan(1);
    sim.state.time.minute = 23 * 60;
    expect(lightAt(sim, M, ...at(5, 5)).level).toBe(0);
    // past midnight it stays dark until the day ends
    sim.state.time.minute = 25 * 60;
    expect(daylightOf(sim, M)).toBe(0);
  });

  it('a lantern post lights its radius, brightest at its heart, and the grid follows it coming and going', () => {
    const sim = night();
    const post = addObject(sim, M, 'object.lantern-post', { x: 10, y: 10 })!;
    expect(post).toBeTruthy();
    const r = sim.content.objects.get('object.lantern-post')!.lightRadius!;
    const near = lightAt(sim, M, post.x, post.y - 12).level;
    const mid = lightAt(sim, M, post.x + (r * T) / 2, post.y - 16).level;
    const out = lightAt(sim, M, post.x + (r + 1) * T, post.y - 16).level;
    expect(near).toBeGreaterThan(0.9);
    expect(mid).toBeGreaterThan(0.3);
    expect(mid).toBeLessThan(near);
    expect(out).toBe(0);
    expect(lightAt(sim, M, post.x, post.y - 12).blessed).toBe(false);
    removeObject(sim, M, post.id);
    expect(lightAt(sim, M, post.x, post.y - 12).level).toBe(0);
  });

  it('a campfire lit (an object changed in place) starts to light at once', () => {
    const sim = night();
    const fire = addObject(sim, M, 'object.campfire', { x: 8, y: 8 })!;
    expect(lightAt(sim, M, fire.x, fire.y - 8).level).toBe(0);
    replaceObject(sim, M, fire.id, 'object.campfire-lit');
    expect(lightAt(sim, M, fire.x, fire.y - 8).level).toBeGreaterThan(0.9);
  });

  it('a troiță sheds blessed light', () => {
    const sim = night();
    const cross = addObject(sim, M, 'object.troita', { x: 20, y: 10 })!;
    const l = lightAt(sim, M, cross.x + 16, cross.y);
    expect(l.blessed).toBe(true);
    expect(l.level).toBeGreaterThan(0.3);
    expect(lightAt(sim, M, cross.x + 10 * T, cross.y).blessed).toBe(false);
  });

  it('the lantern the farmer carries lights round him; blessed once blessed; never counted when asked not to', () => {
    const sim = night();
    const p = sim.state.player;
    expect(lightAt(sim, M, p.x, p.y).level).toBe(0);
    hold(sim, 'tool.lantern', 1, 3);
    const lit = lightAt(sim, M, p.x, p.y - 10);
    expect(lit.level).toBeCloseTo(sim.content.items.get('tool.lantern')!.light!.level, 5);
    expect(lit.blessed).toBe(false);
    expect(lightAt(sim, M, p.x + 2 * T, p.y).level).toBeGreaterThan(0);
    expect(lightAt(sim, M, p.x + 6 * T, p.y).level).toBe(0);
    expect(lightAt(sim, M, p.x, p.y - 10, { carried: false }).level).toBe(0);
    hold(sim, 'gear.lantern-blessed', 1, 3);
    expect(lightAt(sim, M, p.x + T, p.y).blessed).toBe(true);
  });

  it('underground it is dark even at noon', () => {
    const sim = simOn(OPEN);
    sim.state.time.minute = 12 * 60;
    (sim.content.world.maps[0] as { dark?: boolean }).dark = true;
    expect(lightAt(sim, M, ...at(5, 5)).level).toBe(0);
  });
});
