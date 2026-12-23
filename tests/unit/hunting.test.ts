import { describe, expect, it } from 'vitest';
import { loadContent } from '../../src/content';
import { isHuntNight, noticeRadius, windRelation, type Simulation, type WildActor } from '../../src/sim';
import { hold, nextDay, record, runSeconds, simOn, standOn } from './helpers';

const ROWS = [
  '##############################',
  '#............................#',
  '#............................#',
  '#............................#',
  '#....S.......................#',
  '#............................#',
  '#............................#',
  '#............................#',
  '##############################',
];

const hunting = loadContent().wildlife.rules.hunting!;
const d = hunting.detect;
/** Wind directions (where it blows from). */
const EAST = 2;
const WEST = 6;

function field(): Simulation {
  const sim = simOn(ROWS);
  standOn(sim, 3, 4, 'right');
  sim.step();
  // the farmer has the wind in his face (it blows from the game toward him) unless a test says otherwise
  sim.dispatch({ type: 'debugSetWind', from: EAST });
  return sim;
}

/** A wild animal `dx` px right of the farmer, grazing. */
function loose(sim: Simulation, species: string, dx: number, extra: Partial<WildActor> = {}): WildActor {
  const p = sim.state.player;
  const w = sim.state.wildlife;
  const a: WildActor = { id: w.nextId++, species, mapId: p.mapId, x: p.x + dx, y: p.y, facing: 'left', mode: 'eat', timer: 30, dx: 0, dy: 0, startled: false, ...extra };
  w.actors.push(a);
  return a;
}

/** Draws the bow to full (a second, in the sweet spot) and lets go to the right. */
function shoot(sim: Simulation): void {
  expect(sim.dispatch({ type: 'drawStart', dir: { x: 1, y: 0 } }).ok).toBe(true);
  runSeconds(sim, 1);
  expect(sim.dispatch({ type: 'release', dir: { x: 1, y: 0 } }).ok).toBe(true);
}

/** Runs until the bow can shoot again. */
function reload(sim: Simulation): void {
  runSeconds(sim, sim.content.weapons.byItem.get('weapon.bow')!.seconds + 0.05);
}

function bow(sim: Simulation): void {
  hold(sim, 'weapon.bow', 1, 0);
  sim.state.inventory.slots[1] = { item: 'item.arrow', count: 10 };
}

describe('hunting: how game notices the farmer', () => {
  it('the notice radius grows with running, shrinks when sneaking, with the wind and at night', () => {
    const base = 4;
    expect(noticeRadius(base, d, { gait: 'walk', wind: 'across', night: false })).toBeCloseTo(4);
    expect(noticeRadius(base, d, { gait: 'run', wind: 'across', night: false })).toBeCloseTo(8);
    expect(noticeRadius(base, d, { gait: 'sneak', wind: 'across', night: false })).toBeCloseTo(1.8);
    expect(noticeRadius(base, d, { gait: 'walk', wind: 'upwind', night: false })).toBeCloseTo(6.4);
    expect(noticeRadius(base, d, { gait: 'walk', wind: 'downwind', night: false })).toBeCloseTo(2.4);
    expect(noticeRadius(base, d, { gait: 'walk', wind: 'across', night: true })).toBeCloseTo(2.8);
    expect(noticeRadius(base, d, { gait: 'sneak', wind: 'downwind', night: true })).toBeCloseTo(4 * 0.45 * 0.6 * 0.7);
  });

  it('upwind means the wind blows from the farmer to the animal', () => {
    const farmer = { x: 0, y: 0 };
    // wind from the north blows south
    expect(windRelation(0, farmer, { x: 0, y: 50 }, d.windCone)).toBe('upwind');
    expect(windRelation(0, farmer, { x: 0, y: -50 }, d.windCone)).toBe('downwind');
    expect(windRelation(0, farmer, { x: 50, y: 0 }, d.windCone)).toBe('across');
    // wind from the east: it carries the farmer's scent away from an animal east of him
    expect(windRelation(EAST, farmer, { x: 50, y: 0 }, d.windCone)).toBe('downwind');
    expect(windRelation(WEST, farmer, { x: 50, y: 0 }, d.windCone)).toBe('upwind');
    // the diagonal north-east wind still counts a south-west line as upwind
    expect(windRelation(1, farmer, { x: -50, y: 50 }, d.windCone)).toBe('upwind');
    expect(windRelation(0, farmer, farmer, d.windCone)).toBe('across');
  });

  it('night runs from nightFrom past midnight to nightTo', () => {
    expect(isHuntNight(d.nightFrom, d)).toBe(true);
    expect(isHuntNight(60, d)).toBe(true);
    expect(isHuntNight(12 * 60, d)).toBe(false);
    expect(isHuntNight(d.nightTo, d)).toBe(false);
  });

  it('in the game: walking with the wind at his back scares a hare that a sneaking farmer with the wind in his face can pass', () => {
    const sim = field();
    sim.state.time.minute = 12 * 60;
    sim.dispatch({ type: 'debugSetWind', from: WEST });
    const hare = loose(sim, 'wild.hare', 64);
    sim.step();
    expect(hare.mode).toBe('flee');

    const calm = field();
    calm.state.time.minute = 12 * 60;
    calm.dispatch({ type: 'sneak', on: true });
    const hare2 = loose(calm, 'wild.hare', 64);
    runSeconds(calm, 1);
    expect(hare2.mode).not.toBe('flee');
  });
});

describe('hunting: sneaking', () => {
  it('C toggles sneaking: the farmer walks at the sneaking pace; running ends it', () => {
    const walk = field();
    walk.dispatch({ type: 'move', dir: { x: 1, y: 0 } });
    const x0 = walk.state.player.x;
    runSeconds(walk, 1);
    const walked = walk.state.player.x - x0;

    const sneak = field();
    const changed = record(sneak, 'sneakChanged');
    expect(sneak.dispatch({ type: 'sneak' }).ok).toBe(true);
    expect(sneak.state.player.sneaking).toBe(true);
    sneak.dispatch({ type: 'move', dir: { x: 1, y: 0 } });
    const x1 = sneak.state.player.x;
    runSeconds(sneak, 1);
    const crept = sneak.state.player.x - x1;
    expect(crept).toBeCloseTo(walked * sneak.content.balance.player.sneakMultiplier, 0);

    sneak.dispatch({ type: 'move', dir: { x: 1, y: 0 }, run: true });
    expect(sneak.state.player.sneaking).toBe(false);
    expect(changed).toEqual([{ on: true }, { on: false }]);
  });
});

describe('hunting: the bow', () => {
  it('one arrow brings a hare down: it lies there and leaves meat and its pelt', () => {
    const sim = field();
    sim.state.time.minute = 12 * 60;
    sim.dispatch({ type: 'sneak', on: true });
    bow(sim);
    const hare = loose(sim, 'wild.hare', 48);
    const hunted = record(sim, 'animalHunted');
    shoot(sim);
    runSeconds(sim, 0.4);
    expect(hunted).toHaveLength(1);
    expect(hunted[0]).toMatchObject({ species: 'wild.hare' });
    expect(hare.mode).toBe('down');
    const ground = sim.state.inventory.ground.map((g) => g.item);
    expect(ground).toContain('food.hare-meat');
    expect(ground).toContain('product.hare-pelt');
    // it counts as seen; it lies a while and is gone
    expect(sim.state.wildlife.seen).toContain('wild.hare');
    runSeconds(sim, 3.5);
    expect(sim.state.wildlife.actors.find((a) => a.id === hare.id)).toBeUndefined();
  });

  it('a roe deer takes two arrows, unless the first is a well-placed one from close by before it noticed', () => {
    const sim = field();
    sim.state.time.minute = 12 * 60;
    sim.dispatch({ type: 'sneak', on: true });
    bow(sim);
    // beyond aimed range: a plain hit, it is hurt and bolts
    const deer = loose(sim, 'wild.deer', (hunting.aimedRange + 1.5) * 16);
    const hits = record(sim, 'animalHit');
    shoot(sim);
    runSeconds(sim, 0.6);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.aimed).toBe(false);
    expect(deer.mode).not.toBe('down');
    expect(deer.hp).toBeGreaterThan(0);
    // it is caught again in the line of the next arrow (still beyond aimed range)
    Object.assign(deer, { x: sim.state.player.x + (hunting.aimedRange + 1.5) * 16, y: sim.state.player.y, mode: 'flee', timer: 5, dx: 0, dy: 0, zig: undefined });
    reload(sim);
    shoot(sim);
    runSeconds(sim, 0.6);
    expect(deer.mode).toBe('down');
    expect(sim.state.inventory.ground.map((g) => g.item)).toEqual(expect.arrayContaining(['food.venison', 'product.deer-hide']));

    const close = field();
    close.state.time.minute = 12 * 60;
    close.dispatch({ type: 'sneak', on: true });
    bow(close);
    const doe = loose(close, 'wild.deer', 40);
    const aimed = record(close, 'animalHit');
    shoot(close);
    runSeconds(close, 0.4);
    expect(aimed[0]!.aimed).toBe(true);
    expect(doe.mode).toBe('down');
  });

  it('an arrow that flies past a grazing hare sends it running', () => {
    const sim = field();
    sim.state.time.minute = 12 * 60;
    sim.dispatch({ type: 'sneak', on: true });
    bow(sim);
    const hare = loose(sim, 'wild.hare', 64, { y: sim.state.player.y + 16 });
    shoot(sim);
    runSeconds(sim, 0.4);
    expect(['flee', 'gone']).toContain(sim.state.wildlife.actors.find((a) => a.id === hare.id)?.mode ?? 'gone');
  });
});

describe('hunting: the measure', () => {
  function killHare(sim: Simulation, dx = 48): void {
    bow(sim);
    loose(sim, 'wild.hare', dx);
    shoot(sim);
    runSeconds(sim, 0.4);
    reload(sim);
  }

  it('a species hunted in a place does not appear around there for a few days', () => {
    const sim = field();
    sim.state.time.minute = 12 * 60;
    sim.dispatch({ type: 'sneak', on: true });
    killHare(sim);
    expect(sim.state.hunting.kills).toHaveLength(1);
    const p = sim.state.player;
    const ask = (species: string, dx: number) => {
      const outcome = { cancel: false };
      sim.events.emit('wildSpawning', { species, mapId: p.mapId, x: p.x + dx, y: p.y, outcome });
      return outcome.cancel;
    };
    expect(ask('wild.hare', 64)).toBe(true);
    expect(ask('wild.deer', 64)).toBe(false);
    expect(ask('wild.hare', (hunting.cooldown.radius + 4) * 16)).toBe(false);
    nextDay(sim, hunting.cooldown.days - 1);
    expect(ask('wild.hare', 64)).toBe(true);
    nextDay(sim);
    expect(ask('wild.hare', 64)).toBe(false);
  });

  it('hunting too much in one part of the forest upsets the forester', () => {
    const sim = field();
    sim.state.time.minute = 12 * 60;
    sim.state.npcs.friendship[hunting.overhunt.npc] = 50;
    const upset = record(sim, 'overhunted');
    for (let i = 0; i < hunting.overhunt.kills; i++) {
      sim.dispatch({ type: 'sneak', on: true });
      killHare(sim);
    }
    expect(upset).toHaveLength(0);
    expect(sim.state.npcs.friendship[hunting.overhunt.npc]).toBe(50);
    sim.dispatch({ type: 'sneak', on: true });
    killHare(sim);
    expect(upset).toEqual([{ npc: hunting.overhunt.npc, delta: -hunting.overhunt.friendship, kills: hunting.overhunt.kills + 1 }]);
    expect(sim.state.npcs.friendship[hunting.overhunt.npc]).toBe(50 - hunting.overhunt.friendship);
    // old kills are forgotten after a while
    nextDay(sim, hunting.overhunt.days + hunting.cooldown.days);
    expect(sim.state.hunting.kills).toHaveLength(0);
  });
});

describe('hunting: the wind and the debug kit', () => {
  it('the wind changes from day to day, the same way for the same seed', () => {
    const a = field();
    const b = field();
    const seen = new Set<number>();
    for (let i = 0; i < 12; i++) {
      nextDay(a);
      nextDay(b);
      expect(a.state.hunting.wind).toBe(b.state.hunting.wind);
      seen.add(a.state.hunting.wind);
    }
    expect(seen.size).toBeGreaterThan(2);
  });

  it('F3 hunting gives the bow and arrows and lets a hare loose nearby', () => {
    const sim = field();
    expect(sim.dispatch({ type: 'debugHunt' }).ok).toBe(true);
    const slots = sim.state.inventory.slots.filter((s) => s);
    expect(slots.some((s) => s!.item === 'weapon.bow')).toBe(true);
    expect(slots.filter((s) => s!.item === 'item.arrow').reduce((n, s) => n + s!.count, 0)).toBeGreaterThanOrEqual(30);
    expect(sim.state.wildlife.actors.some((a) => a.species === hunting.debug.species)).toBe(true);
  });
});
