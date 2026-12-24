import { describe, expect, it } from 'vitest';
import { countOf, drawPower, lightAt, loadSavedGame, serializeGame, type Enemy, type Projectile, type Simulation, type WildActor } from '../../src/sim';
import { addObject } from '../../src/sim/systems/world';
import { asciiMap, hold, record, runSeconds, simOn, standOn, testContent } from './helpers';

const T = 16;
const OPEN = ['#'.repeat(44), ...Array.from({ length: 30 }, () => '#' + '.'.repeat(42) + '#'), '#'.repeat(44)];
/** A tree 11 tiles right of the farmer, on his row. */
const TREE = OPEN.map((r, y) => (y === 16 ? r.slice(0, 33) + 'T' + r.slice(34) : r));

function field(rows = OPEN): Simulation {
  const sim = simOn(rows);
  standOn(sim, 22, 16, 'right');
  sim.state.wildlife.actors = [];
  sim.state.time.minute = 12 * 60;
  sim.state.health.invulnerable = 1e9;
  sim.step();
  return sim;
}

function bow(sim: Simulation, arrows = 10, weapon = 'weapon.bow'): void {
  hold(sim, weapon, 1, 0);
  sim.state.inventory.slots[1] = { item: weapon === 'weapon.sling' ? 'item.stone' : 'item.arrow', count: arrows };
}

const BOW = () => testContent().weapons.byItem.get('weapon.bow')!;
const RIGHT = { x: 1, y: 0 };
const ammo = (sim: Simulation) => countOf(sim.state.inventory.slots, 'item.arrow');
const lastShot = (sim: Simulation): Projectile => sim.state.combat.projectiles[sim.state.combat.projectiles.length - 1]!;

/** Draws toward `dir`, holds `seconds` (keeping the aim) and lets go. */
function drawAndRelease(sim: Simulation, seconds: number, dir = RIGHT): ReturnType<Simulation['dispatch']> {
  expect(sim.dispatch({ type: 'drawStart', dir }).ok).toBe(true);
  runSeconds(sim, seconds);
  return sim.dispatch({ type: 'release', dir });
}

function spawn(sim: Simulation, enemy: string, dx: number, dy = 0): Enemy {
  expect(sim.dispatch({ type: 'debugSpawnEnemy', enemy, dx, dy }).ok).toBe(true);
  return sim.state.enemies.actors[sim.state.enemies.actors.length - 1]!;
}

/** An arrow already in flight `back` px left of the enemy's middle, flying at it. */
function arrowAt(sim: Simulation, e: Enemy, damage = 3, back = 20): void {
  const def = sim.content.enemies.byId.get(e.type)!;
  const cs = sim.state.combat;
  cs.projectiles.push({ id: cs.nextId++, mapId: e.mapId, weapon: 'weapon.bow', x: e.x - back, y: e.y - def.radius, vx: 300, vy: 0, damage, knockback: 0, travelled: 0, range: 200 });
}

describe('the bow: draw and release', () => {
  it('power, damage, range and speed grow with the time held, up to the full draw', () => {
    const w = BOW();
    const d = w.draw!;
    expect(drawPower(w, d.min).power).toBe(0);
    expect(drawPower(w, d.full).power).toBe(1);
    expect(drawPower(w, d.full + 1).damage).toBe(d.damageFull);
    const half = drawPower(w, (d.min + d.full) / 2);
    expect(half.power).toBeCloseTo(0.5);
    expect(half.damage).toBeCloseTo((d.damageMin + d.damageFull) / 2);
    expect(half.range).toBeCloseTo((d.rangeMin + d.rangeFull) / 2);
    expect(half.speed).toBeCloseTo((d.speedMin + d.speedFull) / 2);

    const sim = field();
    bow(sim);
    const shots = record(sim, 'attackStarted');
    expect(drawAndRelease(sim, 0.4).ok).toBe(true);
    const weak = lastShot(sim);
    expect(weak.damage).toBeCloseTo(drawPower(w, 0.4).damage, 1);
    runSeconds(sim, 1);
    expect(drawAndRelease(sim, 1).ok).toBe(true);
    const strong = lastShot(sim);
    expect(strong.damage).toBe(d.damageFull);
    expect(strong.range).toBe(d.rangeFull);
    expect(Math.hypot(strong.vx, strong.vy)).toBeCloseTo(d.speedFull);
    expect(shots.map((s) => s.power! > 0.99)).toEqual([false, true]);
    expect(ammo(sim)).toBe(8);
  });

  it('let go before the least draw, the shot is called off: no arrow, none used', () => {
    const sim = field();
    bow(sim, 3);
    const cancelled = record(sim, 'drawCancelled');
    expect(drawAndRelease(sim, 0.05).ok).toBe(true);
    expect(sim.state.combat.projectiles).toHaveLength(0);
    expect(ammo(sim)).toBe(3);
    expect(cancelled).toEqual([{ weapon: 'weapon.bow', reason: 'early' }]);
    expect(sim.state.combat.draw).toBeNull();
    // without arrows there is nothing to draw
    sim.state.inventory.slots[1] = null;
    expect(sim.dispatch({ type: 'drawStart', dir: RIGHT })).toEqual({ ok: false, reason: 'noAmmo' });
  });

  it('the aim cone narrows standing still, widens walking and again once the arm shakes', () => {
    const sim = field();
    bow(sim);
    const d = BOW().draw!;
    sim.dispatch({ type: 'drawStart', dir: RIGHT });
    const spread = () => sim.state.combat.draw!.spread;
    expect(spread()).toBe(d.spreadMax);
    runSeconds(sim, d.full / 2);
    expect(spread()).toBeLessThan(d.spreadMax);
    expect(spread()).toBeGreaterThan(d.spreadMin);
    runSeconds(sim, d.full / 2 + 0.05);
    expect(spread()).toBeCloseTo(d.spreadMin);
    // held too long: it trembles
    runSeconds(sim, d.shake - sim.state.combat.draw!.held + 1);
    expect(spread()).toBeGreaterThan(d.spreadMin + d.shakeGrow * 0.5);
    sim.dispatch({ type: 'release', dir: RIGHT });
    runSeconds(sim, 1);
    // walking: wider, and narrow again once he stands
    sim.dispatch({ type: 'drawStart', dir: RIGHT });
    runSeconds(sim, d.full);
    sim.dispatch({ type: 'move', dir: { x: 0, y: 1 } });
    runSeconds(sim, 0.5);
    expect(spread()).toBeGreaterThan(d.spreadMin + d.moveSpread * 0.9);
    sim.dispatch({ type: 'move', dir: { x: 0, y: 0 } });
    runSeconds(sim, d.full / 2);
    expect(sim.state.combat.draw!.held).toBeLessThan(d.shake);
    expect(spread()).toBeLessThan(d.spreadMin + d.moveSpread / 2 + 0.5);
  });

  it('the arrow flies somewhere inside the cone, the same way for the same seed', () => {
    const angles = (seed: number) => {
      const sim = simOn(OPEN, seed);
      standOn(sim, 22, 16, 'right');
      sim.step();
      bow(sim);
      const out: number[] = [];
      for (let i = 0; i < 6; i++) {
        sim.dispatch({ type: 'attack', dir: RIGHT });
        out.push((Math.atan2(lastShot(sim).vy, lastShot(sim).vx) * 180) / Math.PI);
        runSeconds(sim, 1);
      }
      return out;
    };
    const a = angles(7);
    expect(angles(7)).toEqual(a);
    const max = BOW().draw!.spreadMax;
    for (const x of a) expect(Math.abs(x)).toBeLessThanOrEqual(max / 2 + 1e-9);
    expect(new Set(a.map((x) => x.toFixed(3))).size).toBeGreaterThan(1);
  });

  it('while drawing he walks at a sneak, cannot run and cannot roll', () => {
    const sim = field();
    bow(sim);
    const p = sim.state.player;
    const cfg = sim.content.balance.player;
    sim.dispatch({ type: 'drawStart', dir: RIGHT });
    expect(sim.dispatch({ type: 'dodge', dir: { x: 0, y: 1 } })).toEqual({ ok: false, reason: 'drawing' });
    expect(sim.dispatch({ type: 'attack', dir: RIGHT })).toEqual({ ok: false, reason: 'drawing' });
    const y0 = p.y;
    sim.dispatch({ type: 'move', dir: { x: 0, y: 1 }, run: true });
    runSeconds(sim, 1);
    expect(p.y - y0).toBeCloseTo(cfg.speed * cfg.sneakMultiplier, 0);
    // he keeps facing where he aims
    expect(p.facing).toBe('right');
  });

  it('a plain attack with the bow (a pad, tests) shoots a quick weak shot from the widest cone', () => {
    const sim = field();
    bow(sim);
    const d = BOW().draw!;
    const shots = record(sim, 'attackStarted');
    expect(sim.dispatch({ type: 'attack', dir: RIGHT }).ok).toBe(true);
    const q = drawPower(BOW(), d.min + d.quick * (d.full - d.min));
    expect(lastShot(sim).damage).toBeCloseTo(q.damage);
    expect(lastShot(sim).damage).toBeLessThan(d.damageFull);
    expect(lastShot(sim).range).toBeCloseTo(q.range);
    expect(shots[0]!.spread).toBe(d.spreadMax);
    expect(ammo(sim)).toBe(9);
  });

  it('a hit spoils the draw; putting the bow away calls it off', () => {
    const sim = field();
    bow(sim);
    const cancelled = record(sim, 'drawCancelled');
    sim.dispatch({ type: 'drawStart', dir: RIGHT });
    runSeconds(sim, 0.5);
    sim.dispatch({ type: 'selectSlot', index: 2 });
    sim.step();
    expect(sim.state.combat.draw).toBeNull();
    expect(cancelled).toEqual([{ weapon: 'weapon.bow', reason: 'interrupted' }]);
    expect(ammo(sim)).toBe(10);
  });

  it('a game saved while drawing loads with nothing drawn, and the bow works on', () => {
    const sim = field();
    bow(sim);
    sim.dispatch({ type: 'drawStart', dir: RIGHT });
    runSeconds(sim, 0.5);
    const { sim: b } = loadSavedGame(testContent(), [asciiMap(OPEN)], JSON.stringify(serializeGame(sim)));
    expect(b.state.combat.draw ?? null).toBeNull();
    expect(b.dispatch({ type: 'release', dir: RIGHT })).toEqual({ ok: false, reason: 'notDrawing' });
    expect(countOf(b.state.inventory.slots, 'item.arrow')).toBe(10);
    expect(drawAndRelease(b, 1).ok).toBe(true);
    expect(b.state.combat.projectiles).toHaveLength(1);
  });
});

describe('the bow: arrows in the world', () => {
  it('an arrow stops at a tree and may be left on the ground short of it', () => {
    for (const recover of [1, 0]) {
      const sim = field(TREE);
      sim.content.weapons.byItem.get('weapon.bow')!.draw!.recover = recover;
      bow(sim);
      const landed = record(sim, 'projectileLanded');
      const ground = sim.state.inventory.ground.length;
      drawAndRelease(sim, 1);
      runSeconds(sim, 1);
      expect(sim.state.combat.projectiles).toHaveLength(0);
      expect(landed).toHaveLength(1);
      expect(landed[0]!.wall).toBe(true);
      expect(landed[0]!.left).toBe(recover === 1);
      // it went no further than the tree's tile
      expect(landed[0]!.x).toBeLessThan(34 * T + 4);
      expect(landed[0]!.x).toBeGreaterThan(32 * T);
      const left = sim.state.inventory.ground.slice(ground).filter((g) => g.item === 'item.arrow');
      expect(left).toHaveLength(recover);
      if (recover) expect(left[0]!.x).toBeLessThan(33 * T);
    }
  });

  it('a spent arrow falls past its range', () => {
    const sim = field();
    bow(sim);
    const landed = record(sim, 'projectileLanded');
    drawAndRelease(sim, 0.3);
    const range = lastShot(sim).range;
    const x0 = sim.state.player.x;
    runSeconds(sim, 2);
    expect(landed).toHaveLength(1);
    expect(landed[0]!.wall).toBe(false);
    expect(landed[0]!.x - x0).toBeGreaterThan(range - 10);
    expect(landed[0]!.x - x0).toBeLessThan(range + 20);
  });

  it('the twang of the bowstring makes a nearby hare bolt; a roe deer flees in a zigzag', () => {
    const sim = field();
    bow(sim);
    const p = sim.state.player;
    const w = sim.state.wildlife;
    const loose = (species: string, dx: number, dy: number): WildActor => {
      const a: WildActor = { id: w.nextId++, species, mapId: p.mapId, x: p.x + dx, y: p.y + dy, facing: 'left', mode: 'eat', timer: 30, dx: 0, dy: 0, startled: false };
      w.actors.push(a);
      return a;
    };
    const hare = loose('wild.hare', 0, 5 * T);
    sim.dispatch({ type: 'sneak', on: true });
    runSeconds(sim, 0.5);
    expect(hare.mode).toBe('eat');
    // shot the other way: it still hears it
    sim.dispatch({ type: 'attack', dir: { x: 0, y: -1 } });
    runSeconds(sim, 0.4);
    expect(hare.mode).toBe('flee');

    const deer = loose('wild.deer', 2 * T, 0);
    deer.mode = 'hurt';
    deer.timer = 0.01;
    const headings: number[] = [];
    for (let i = 0; i < 70; i++) {
      sim.step();
      if ((deer.mode as string) === 'flee') headings.push(Math.atan2(deer.dy, deer.dx));
    }
    const away = 0;
    expect(headings.some((h) => h > away + 0.3)).toBe(true);
    expect(headings.some((h) => h < away - 0.3)).toBe(true);
  });
});

describe('the bow: creatures fight back', () => {
  it('wolves dash aside from a bow drawn on them; nothing drawn, they do not', () => {
    const watch = (drawn: boolean) => {
      const sim = field();
      bow(sim);
      spawn(sim, 'enemy.wolf-leader', 80);
      const lead = sim.state.enemies.actors.find((e) => e.type === 'enemy.wolf-leader')!;
      runSeconds(sim, 1.5);
      const evaded = record(sim, 'enemyEvaded');
      const p = sim.state.player;
      if (drawn) sim.dispatch({ type: 'drawStart', dir: { x: lead.x - p.x, y: lead.y - p.y } });
      for (let i = 0; i < 60 * 2; i++) {
        if (drawn) sim.dispatch({ type: 'drawAim', dir: { x: lead.x - p.x, y: lead.y - 9 - (p.y - 10) } });
        sim.step();
      }
      return { evaded, lead };
    };
    const { evaded, lead } = watch(true);
    expect(evaded.some((e) => e.id === lead.id)).toBe(true);
    expect(watch(false).evaded).toHaveLength(0);
  });

  it('a wolf shot makes the pack close in at once', () => {
    const sim = field();
    spawn(sim, 'enemy.wolf-leader', 80);
    const lead = sim.state.enemies.actors.find((e) => e.type === 'enemy.wolf-leader')!;
    runSeconds(sim, 1.5);
    const pack = sim.state.enemies.actors.filter((e) => e.leader === lead.id);
    const m = pack[0]!;
    m.mode = 'circle';
    lead.lungeIn = 5;
    const rings = pack.map((w) => w.ring?.r ?? 0);
    arrowAt(sim, m, 1);
    sim.step();
    sim.step();
    const rush = sim.content.enemies.byId.get('enemy.wolf-leader')!.pack!.shotRush!;
    expect(lead.lungeIn).toBeLessThanOrEqual(rush.lunge);
    expect(pack.some((w, i) => w.ring && w.ring.r < rings[i]!)).toBe(true);
  });

  it('a boar shot from afar turns and charges at once, faster; its hide takes less from arrows', () => {
    const sim = field();
    const def = sim.content.enemies.byId.get('enemy.boar')!;
    const boar = spawn(sim, 'enemy.boar', 160);
    Object.assign(boar, { mode: 'idle', timer: 99, angry: false });
    const hits = record(sim, 'enemyHit');
    arrowAt(sim, boar, 3);
    for (let i = 0; i < 10 && !hits.length; i++) sim.step();
    expect(hits[0]!.damage).toBe(Math.max(1, Math.ceil(3 * def.arrowResist!)));
    expect(hits[0]!.damage).toBeLessThan(3);
    expect(boar.mode).toBe('windup');
    expect(boar.enraged).toBe(true);
    expect(boar.timer).toBeLessThan(def.attack.windup * def.enrage!.windupMul + 1e-6);
    // the charge, faster than its usual one
    for (let i = 0; i < 60 && boar.mode === 'windup'; i++) sim.step();
    expect(boar.mode).toBe('attack');
    const x0 = boar.x;
    sim.step();
    expect(Math.abs(boar.x - x0) * 60).toBeGreaterThan(def.attack.speed * 1.2);
    // a sword's blow goes through in full
    const other = field();
    hold(other, 'weapon.sword-iron');
    const b2 = spawn(other, 'enemy.boar', 18);
    Object.assign(b2, { mode: 'idle', timer: 99, x: other.state.player.x + 18, y: other.state.player.y + 9 });
    const blows = record(other, 'enemyHit');
    other.dispatch({ type: 'attack', dir: RIGHT });
    runSeconds(other, 0.3);
    expect(blows[0]!.damage).toBe(3);
  });

  it('a boar already charging takes the arrow and runs on', () => {
    const sim = field();
    const boar = spawn(sim, 'enemy.boar', 100);
    Object.assign(boar, { mode: 'attack', dir: { x: 1, y: 0 }, timer: 0.9 });
    arrowAt(sim, boar, 3, 30);
    runSeconds(sim, 0.1);
    expect(boar.enraged).toBeFalsy();
  });

  it('an arrow passes through a strigoi in the dark; in light it strikes', () => {
    const sim = field();
    sim.state.time.minute = 23 * 60;
    sim.step();
    const def = sim.content.enemies.byId.get('enemy.strigoi')!;
    const s = spawn(sim, 'enemy.strigoi', 12 * T);
    Object.assign(s, { mode: 'idle', timer: 99, angry: false });
    const hits = record(sim, 'enemyHit');
    const warded = record(sim, 'shotWarded');
    const hp = s.hp;
    arrowAt(sim, s);
    runSeconds(sim, 0.3);
    expect(hits).toHaveLength(0);
    expect(warded).toHaveLength(1);
    expect(s.hp).toBe(hp);

    // a lantern post a few tiles off: it stands in its dim edge (not bright enough to drive it back)
    addObject(sim, 'map.test', 'object.lantern-post', { x: Math.floor(s.x / T), y: Math.floor(s.y / T) - 4 });
    let lit = -1;
    for (let dy = 0; dy <= 6 * T; dy += 2) {
      const l = lightAt(sim, 'map.test', s.x, s.y + dy - def.radius).level;
      if (l >= def.arrowLight! + 0.05 && l < def.night!.light! - 0.05) {
        lit = dy;
        break;
      }
    }
    expect(lit).toBeGreaterThanOrEqual(0);
    Object.assign(s, { y: s.y + lit, mode: 'idle', timer: 99, angry: false });
    arrowAt(sim, s);
    runSeconds(sim, 0.15);
    expect(hits).toHaveLength(1);
    expect(s.hp).toBeLessThan(hp);
  });
});
