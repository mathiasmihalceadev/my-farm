import { describe, expect, it } from 'vitest';
import { loadContent } from '../../src/content';
import {
  calendarOf,
  countOf,
  createSimulation,
  generateRegion,
  lightAt,
  loadSavedGame,
  moonPhase,
  MOON_PHASES,
  serializeGame,
  type Enemy,
  type Simulation,
  type TilesetJson,
} from '../../src/sim';
import { hurtPlayer } from '../../src/sim/systems/health';
import { placePosition } from '../../src/sim/systems/places';
import { RegionShape } from '../../src/sim/systems/worldgen';
import { addObject, objectsOf } from '../../src/sim/systems/world';
import { caveSource, farmSource, hold, readAsset, record, runSeconds, simOn, standOn } from './helpers';

const C = 'map.codru';
const T = 16;
const OPEN = ['#'.repeat(44), ...Array.from({ length: 30 }, () => '#' + '.'.repeat(42) + '#'), '#'.repeat(44)];

/** An open test map at night with the farmer in the middle (untouchable unless a test says otherwise). */
function arena(): Simulation {
  const sim = simOn(OPEN);
  standOn(sim, 22, 16, 'right');
  sim.state.wildlife.actors = [];
  sim.state.time.minute = 22 * 60;
  sim.state.health.invulnerable = 1e9;
  sim.step();
  return sim;
}

const actors = (sim: Simulation) => sim.state.enemies.actors;
const first = (sim: Simulation, type: string) => actors(sim).find((e) => e.type === type)!;

function spawn(sim: Simulation, enemy: string, dx = 64, dy = 0): Enemy {
  expect(sim.dispatch({ type: 'debugSpawnEnemy', enemy, dx, dy }).ok).toBe(true);
  return actors(sim)[actors(sim).length - 1]!;
}

const reach = (sim: Simulation, e: Enemy) => {
  const def = sim.content.enemies.byId.get(e.type)!;
  const p = sim.state.player;
  return Math.hypot(e.x - p.x, e.y - def.radius - (p.y - 10));
};

describe('the strigoi', () => {
  it('will not step into a lantern post’s light, and comes no closer than its edge', () => {
    const sim = arena();
    const p = sim.state.player;
    addObject(sim, 'map.test', 'object.lantern-post', { x: 22, y: 15 });
    const s = spawn(sim, 'enemy.strigoi', 120);
    const grabbed = record(sim, 'playerGrabbed');
    sim.state.health.invulnerable = 0;
    let brightest = 0;
    for (let i = 0; i < 60 * 12; i++) {
      sim.step();
      sim.state.health.invulnerable = 0;
      if (s.mode !== 'recoil') brightest = Math.max(brightest, lightAt(sim, 'map.test', s.x, s.y - 7).level);
    }
    expect(brightest).toBeLessThan(sim.content.enemies.byId.get('enemy.strigoi')!.night!.light!);
    expect(grabbed).toHaveLength(0);
    expect(Math.hypot(s.x - p.x, s.y - p.y)).toBeGreaterThan(30);
  });

  it('caught in blessed light it backs off and burns', () => {
    const sim = arena();
    hold(sim, 'gear.lantern-blessed', 1, 4);
    const recoiled = record(sim, 'enemyRecoiled');
    const burned = record(sim, 'enemyBurned');
    const s = spawn(sim, 'enemy.strigoi', 24);
    const hp = s.hp;
    runSeconds(sim, 0.5);
    expect(recoiled.length).toBeGreaterThan(0);
    expect(burned.length).toBeGreaterThan(0);
    expect(s.hp).toBeLessThan(hp);
    // it keeps burning while it stays in it: held there, it falls
    for (let i = 0; i < 60 * 8 && s.mode !== 'dead'; i++) {
      Object.assign(s, { x: sim.state.player.x + 20, y: sim.state.player.y });
      sim.step();
    }
    expect(s.mode).toBe('dead');
  });

  it('grabs a farmer without light: he cannot move and weakens until he struggles free', () => {
    const sim = arena();
    const p = sim.state.player;
    const grabbed = record(sim, 'playerGrabbed');
    const released = record(sim, 'grabReleased');
    const s = spawn(sim, 'enemy.strigoi', 18);
    sim.state.health.invulnerable = 0;
    for (let i = 0; i < 60 * 10 && !grabbed.length; i++) sim.step();
    expect(grabbed).toHaveLength(1);
    expect(s.mode).toBe('hold');
    const before = { x: p.x, y: p.y };
    const health = sim.state.health.current;
    sim.dispatch({ type: 'move', dir: { x: 1, y: 0 } });
    runSeconds(sim, 3.2);
    expect({ x: p.x, y: p.y }).toEqual(before);
    expect(sim.state.health.current).toBeLessThan(health);
    // a roll or a swing is a struggle now
    expect(sim.dispatch({ type: 'dodge' })).toEqual({ ok: false, reason: 'held' });
    const mashes = sim.content.enemies.byId.get('enemy.strigoi')!.grab!.mashes;
    for (let i = 0; i < mashes - 1; i++) expect(sim.dispatch({ type: 'struggle' }).ok).toBe(true);
    expect(sim.state.enemies.hold).not.toBeNull();
    sim.dispatch({ type: 'struggle' });
    expect(sim.state.enemies.hold).toBeNull();
    expect(released).toEqual([{ id: s.id, enemy: 'enemy.strigoi', broken: true }]);
    expect(s.mode).toBe('recoil');
    expect(sim.dispatch({ type: 'struggle' })).toEqual({ ok: false, reason: 'notHeld' });
    runSeconds(sim, 0.2);
    expect(Math.hypot(p.x - before.x, p.y - before.y)).toBeGreaterThan(0);
  });

  it('a hit makes it let go', () => {
    const sim = arena();
    const s = spawn(sim, 'enemy.strigoi', 18);
    sim.state.health.invulnerable = 0;
    for (let i = 0; i < 60 * 10 && !sim.state.enemies.hold; i++) sim.step();
    expect(sim.state.enemies.hold).toBeTruthy();
    sim.events.emit('playerStrike', { swing: 9001, weapon: 'weapon.club', x: s.x, y: s.y - 7, dir: { x: 1, y: 0 }, reach: 40, arc: 360, damage: 2, knockback: 0 });
    expect(sim.state.enemies.hold).toBeNull();
  });

  it('garlic keeps it off: it hovers out of reach and never grabs', () => {
    const sim = arena();
    const gained = record(sim, 'wardGained');
    hold(sim, 'crop.garlic', 2, 0);
    expect(sim.dispatch({ type: 'eat', slot: 0 }).ok).toBe(true);
    expect(gained).toEqual([{ ward: 'garlic', minutes: 240 }]);
    const grabbed = record(sim, 'playerGrabbed');
    const s = spawn(sim, 'enemy.strigoi', 40);
    let closest = Infinity;
    for (let i = 0; i < 60 * 10; i++) {
      sim.step();
      sim.state.health.invulnerable = 0;
      closest = Math.min(closest, reach(sim, s));
    }
    expect(grabbed).toHaveLength(0);
    expect(closest).toBeGreaterThan(sim.content.enemies.byId.get('enemy.strigoi')!.attack.range);
    // the garlic wears off after its hours
    const lost = record(sim, 'wardLost');
    sim.dispatch({ type: 'debugAdvanceTime', minutes: 250 });
    expect(lost).toEqual([{ ward: 'garlic' }]);
  });

  it('turns to dust by daylight, and at dawn', () => {
    const sim = arena();
    const dust = record(sim, 'enemyCrumbled');
    spawn(sim, 'enemy.strigoi', 90);
    sim.dispatch({ type: 'debugNextDay' });
    expect(dust).toHaveLength(1);
    expect(actors(sim)).toHaveLength(0);
    // noon: one called up falls to dust at once
    sim.state.time.minute = 12 * 60;
    const s = spawn(sim, 'enemy.strigoi', 90);
    sim.step();
    expect(dust).toHaveLength(2);
    expect(s.mode).toBe('dead');
    runSeconds(sim, 2);
    expect(actors(sim)).toHaveLength(0);
  });
});

describe('the troiță’s blessing', () => {
  it('at dusk it blesses the lantern for good and shields the farmer from one hit until morning', () => {
    const sim = arena();
    const blessed = record(sim, 'troitaBlessed');
    hold(sim, 'tool.lantern', 1, 2);
    sim.events.emit('placeBlessed', { place: 'site.troita-1' });
    expect(blessed).toEqual([{ place: 'site.troita-1', lantern: 'gear.lantern-blessed', shield: true }]);
    expect(sim.state.inventory.slots[2]).toEqual({ item: 'gear.lantern-blessed', count: 1 });
    expect(sim.state.folklore.shield).toBe(1);
    // asked again (the way home) it blesses again, but the shield does not stack
    sim.events.emit('placeAsked', { place: 'site.troita-1', question: 'travel', cost: [] });
    expect(sim.state.folklore.shield).toBe(1);
    // the shield takes a hit, then is gone
    sim.state.health.invulnerable = 0;
    const broken = record(sim, 'shieldBroken');
    const h = sim.state.health.current;
    expect(hurtPlayer(sim, 3, 'enemy.strigoi', { x: 0, y: 0 })).toBe(false);
    expect(sim.state.health.current).toBe(h);
    expect(broken).toHaveLength(1);
    sim.state.health.invulnerable = 0;
    expect(hurtPlayer(sim, 1, 'enemy.strigoi', { x: 0, y: 0 })).toBe(true);
    expect(sim.state.health.current).toBe(h - 1);
    // by day it gives no shield; and morning takes away one it gave
    sim.events.emit('placeAsked', { place: 'site.troita-1', question: 'travel', cost: [] });
    expect(sim.state.folklore.shield).toBe(1);
    sim.dispatch({ type: 'debugNextDay' });
    expect(sim.state.folklore.shield).toBe(0);
    sim.state.time.minute = 10 * 60;
    sim.events.emit('placeAsked', { place: 'site.troita-1', question: 'travel', cost: [] });
    expect(sim.state.folklore.shield).toBe(0);
  });
});

describe('the moon', () => {
  it('goes through its eight phases, full on the fifth day of each round', () => {
    const content = loadContent();
    const n = content.balance.time.moonDays;
    const phases = Array.from({ length: n * 2 }, (_, i) => calendarOf(i + 1, content.balance.time).moon);
    expect(phases.slice(0, n)).toEqual([...MOON_PHASES]);
    expect(phases.slice(n)).toEqual([...MOON_PHASES]);
    expect(phases.indexOf('full')).toBe(4);
  });

  it('the developer menu makes tonight a full moon, and the round goes on from it', () => {
    const sim = arena();
    expect(moonPhase(sim)).toBe('new');
    expect(sim.dispatch({ type: 'debugSetMoon', phase: 'full' }).ok).toBe(true);
    expect(moonPhase(sim)).toBe('full');
    sim.dispatch({ type: 'debugNextDay' });
    expect(moonPhase(sim)).toBe('waning-gibbous');
    expect(sim.dispatch({ type: 'debugSetMoon', phase: 'blue' }).ok).toBe(false);
  });
});

describe('the pricolici', () => {
  it('flees blessed light and never leaps into it', () => {
    const sim = arena();
    hold(sim, 'gear.lantern-blessed', 1, 4);
    const pr = spawn(sim, 'enemy.pricolici', 160);
    const recoiled = record(sim, 'enemyRecoiled');
    sim.state.health.invulnerable = 0;
    const hurt = record(sim, 'playerHurt');
    runSeconds(sim, 6);
    expect(hurt).toHaveLength(0);
    expect(recoiled.length).toBeGreaterThan(0);
    expect(pr.mode).toBe('leave');
  });

  it('without blessed light it leaps', () => {
    const sim = arena();
    spawn(sim, 'enemy.pricolici', 100);
    const attacks = record(sim, 'enemyAttack');
    runSeconds(sim, 6);
    expect(attacks.length).toBeGreaterThan(0);
  });
});

// ------------------------------------------------------------------ the Codru

describe('in the Codru', () => {
  const content = loadContent();
  const tileset = readAsset('tilesets/ground.json') as TilesetJson;
  const codru = generateRegion(content, C, 5, tileset);

  function game(only?: string): Simulation {
    const sim = createSimulation(loadContent(), [farmSource(), codru, caveSource()], 5);
    if (only)
      for (const d of sim.content.enemies.byId.values()) {
        if (d.id !== only) d.weight = 0;
        else d.chance = 1;
      }
    sim.step();
    sim.step();
    return sim;
  }

  /** A free spot in the deep forest far from the way in. */
  function goDeep(sim: Simulation, from = 100): void {
    sim.dispatch({ type: 'debugTravel', mapId: C });
    sim.state.health.invulnerable = 1e9;
    const map = sim.maps.get(C);
    const region = sim.content.regions.get(C)!;
    const shape = new RegionShape(region, sim.content.biomes.get(region.biome)!, 5);
    const entry = map.zones.find((z) => z.name === region.entry.entryZone)!;
    for (let y = 10; y < map.height - 10; y += 3)
      for (let x = 10; x < map.width - 10; x += 3) {
        const d = Math.hypot(x * 16 - entry.x, y * 16 - entry.y) / 16;
        if (d < from || map.blocked[y * map.width + x] || shape.zone(x, y) !== 'deep') continue;
        if (sim.dispatch({ type: 'debugTeleport', x: x * 16 + 8, y: y * 16 + 12 }).ok) return;
      }
    throw new Error('no deep forest');
  }

  function waitFor(sim: Simulation, type: string, seconds: number): Enemy | undefined {
    for (let i = 0; i < seconds * 60; i++) {
      sim.step();
      const e = actors(sim).find((a) => a.type === type);
      if (e) return e;
    }
    return undefined;
  }

  it('strigoi come out in the deep forest at night only', () => {
    const sim = game('enemy.strigoi');
    goDeep(sim);
    sim.state.time.minute = 12 * 60;
    expect(waitFor(sim, 'enemy.strigoi', 40)).toBeUndefined();
    sim.state.time.minute = 22 * 60;
    expect(waitFor(sim, 'enemy.strigoi', 120)).toBeDefined();
  });

  it('the pricolici comes only at full moon', () => {
    const sim = game('enemy.pricolici');
    goDeep(sim);
    sim.state.time.minute = 22 * 60;
    expect(moonPhase(sim)).not.toBe('full');
    expect(waitFor(sim, 'enemy.pricolici', 60)).toBeUndefined();
    sim.dispatch({ type: 'debugSetMoon', phase: 'full' });
    expect(waitFor(sim, 'enemy.pricolici', 240)).toBeDefined();
  });

  // -------------------------------------------------------------- the Mayor Strigoi

  const MAYOR = 'enemy.strigoi-mayor';
  const mayor = (sim: Simulation) => first(sim, MAYOR);
  const strike = (sim: Simulation, e: Enemy, swing: number) =>
    sim.events.emit('playerStrike', { swing, weapon: 'weapon.club', x: e.x, y: e.y - 10, dir: { x: 0, y: -1 }, reach: 60, arc: 360, damage: 2, knockback: 0 });

  /** At night, a few steps in front of the church: the Mayor waits there with his lamps. */
  function atBelfry(sim: Simulation): { x: number; y: number } {
    const at = placePosition(sim, 'site.belfry')!;
    expect(at.mapId).toBe(C);
    sim.state.time.minute = 22 * 60;
    sim.state.player.mapId = C;
    Object.assign(sim.state.player, { x: at.x, y: at.y + 26 + 6 * T, facing: 'up' });
    runSeconds(sim, 0.3);
    return at;
  }
  const lampsOf = (sim: Simulation) => objectsOf(sim, C).filter((o) => o.type === 'object.belfry-lamp' || o.type === 'object.belfry-lamp-lit');

  it('waits at the church only at night, with four unlit lamps round his churchyard; the bell tolls when the fight starts', () => {
    const sim = game();
    const at = placePosition(sim, 'site.belfry')!;
    sim.state.player.mapId = C;
    Object.assign(sim.state.player, { x: at.x, y: at.y + 26 + 6 * T });
    sim.state.time.minute = 12 * 60;
    runSeconds(sim, 0.3);
    expect(actors(sim).some((a) => a.type === MAYOR)).toBe(false);
    const started = record(sim, 'bossStarted');
    atBelfry(sim);
    expect(mayor(sim)).toBeDefined();
    expect(lampsOf(sim)).toHaveLength(4);
    expect(lampsOf(sim).every((o) => o.type === 'object.belfry-lamp')).toBe(true);
    runSeconds(sim, 0.5);
    expect(started).toEqual([{ id: mayor(sim).id, enemy: MAYOR }]);
  });

  it('can be hurt only while he stands in light; the farmer lights the lamps one at a time', () => {
    const sim = game();
    atBelfry(sim);
    runSeconds(sim, 0.5);
    sim.state.health.invulnerable = 1e9;
    const m = mayor(sim);
    const warded = record(sim, 'bossWarded');
    // in the dark, even tired, a blow passes through him
    Object.assign(m, { mode: 'tired', timer: 9 });
    const hp = m.hp;
    strike(sim, m, 9001);
    expect(m.hp).toBe(hp);
    expect(warded).toHaveLength(1);
    // the farmer's own lantern does not count
    hold(sim, 'tool.lantern', 1, 6);
    Object.assign(m, { x: sim.state.player.x, y: sim.state.player.y - 4 });
    strike(sim, m, 9002);
    expect(m.hp).toBe(hp);
    // lighting a lamp: free with the lantern, else a candle; without either it stays dark
    sim.state.inventory.slots[6] = null;
    const [lamp, second] = lampsOf(sim);
    const tile = (o: { x: number; y: number }) => ({ x: Math.floor(o.x / T), y: Math.floor((o.y - 1) / T) });
    const goBeside = (o: { x: number; y: number }) => Object.assign(sim.state.player, { x: o.x, y: o.y + 14 });
    goBeside(lamp!);
    const needs = record(sim, 'lampNeedsLight');
    const lit = record(sim, 'lampLit');
    sim.dispatch({ type: 'interact', tile: tile(lamp!) });
    expect(needs).toHaveLength(1);
    hold(sim, 'item.candle', 2, 7);
    expect(sim.dispatch({ type: 'interact', tile: tile(lamp!) }).ok).toBe(true);
    expect(lit).toHaveLength(1);
    expect(lamp!.type).toBe('object.belfry-lamp-lit');
    expect(second!.type).toBe('object.belfry-lamp');
    expect(countOf(sim.state.inventory.slots, 'item.candle')).toBe(1);
    // beside the lit lamp, tired: the blow lands in full
    Object.assign(m, { x: lamp!.x + 10, y: lamp!.y + 8, mode: 'tired', timer: 9 });
    strike(sim, m, 9003);
    expect(hp - m.hp).toBeCloseTo(2);
    // in the lamp's light but not tired: only part of it
    Object.assign(m, { mode: 'approach' });
    const hp2 = m.hp;
    strike(sim, m, 9004);
    expect(hp2 - m.hp).toBeCloseTo(2 * sim.content.enemies.byId.get(MAYOR)!.boss!.guard);
  });

  it('puts out a lamp now and then, going into the mist and coming out beside it', () => {
    const sim = game();
    atBelfry(sim);
    runSeconds(sim, 0.5);
    sim.state.health.invulnerable = 1e9;
    const m = mayor(sim);
    const lamp = lampsOf(sim)[0]!;
    expect(sim.dispatch({ type: 'debugFolkloreKit' }).ok).toBe(true);
    Object.assign(sim.state.player, { x: lamp.x, y: lamp.y + 14 });
    sim.dispatch({ type: 'interact', tile: { x: Math.floor(lamp.x / T), y: Math.floor((lamp.y - 1) / T) } });
    expect(lamp.type).toBe('object.belfry-lamp-lit');
    const misted = record(sim, 'bossMisted');
    const snuffed = record(sim, 'lampSnuffed');
    Object.assign(m, { mode: 'approach', snuffIn: 0.01 });
    sim.step();
    expect(m.mode).toBe('mist');
    expect(misted).toHaveLength(1);
    // in the mist nothing touches him
    const hp = m.hp;
    strike(sim, m, 9010);
    expect(m.hp).toBe(hp);
    runSeconds(sim, sim.content.enemies.byId.get(MAYOR)!.boss!.mist!.seconds + 0.1);
    expect(snuffed).toEqual([{ mapId: C, objectId: lamp.id, x: lamp.x, y: lamp.y }]);
    expect(lamp.type).toBe('object.belfry-lamp');
    expect(Math.hypot(m.x - lamp.x, m.y - lamp.y)).toBeLessThan(24);
  });

  it('tires after a series, then goes into the mist; he may call his bats', () => {
    const sim = game();
    const tired = record(sim, 'bossTired');
    const called = record(sim, 'bossCalled');
    const misted = record(sim, 'bossMisted');
    atBelfry(sim);
    sim.state.health.invulnerable = 1e9;
    for (let i = 0; i < 60 * 60 && (!tired.length || !called.length); i++) {
      sim.step();
      sim.state.health.invulnerable = 1e9;
      sim.state.health.current = sim.state.health.max;
    }
    expect(tired.length).toBeGreaterThan(0);
    expect(misted.length).toBeGreaterThan(0);
    expect(called.length).toBeGreaterThan(0);
    const bats = actors(sim).filter((a) => a.type === 'enemy.bat' && a.summoner === mayor(sim).id);
    expect(bats.length).toBeGreaterThan(0);
    expect(bats.length).toBeLessThanOrEqual(3);
  });

  it('fainting in the churchyard: back at its edge, whole; he is whole too, his bats gone and his lamps out', () => {
    const sim = game();
    atBelfry(sim);
    runSeconds(sim, 0.5);
    const m = mayor(sim);
    const start = { ...m.retryAt! };
    const lamp = lampsOf(sim)[0]!;
    sim.dispatch({ type: 'debugFolkloreKit' });
    Object.assign(sim.state.player, { x: lamp.x, y: lamp.y + 14 });
    sim.dispatch({ type: 'interact', tile: { x: Math.floor(lamp.x / T), y: Math.floor((lamp.y - 1) / T) } });
    expect(lamp.type).toBe('object.belfry-lamp-lit');
    m.hp = 5;
    const day = sim.state.time.day;
    sim.state.health.current = 1;
    sim.state.health.invulnerable = 0;
    expect(hurtPlayer(sim, 2, MAYOR, { x: m.x, y: m.y })).toBe(true);
    expect(sim.state.time.day).toBe(day);
    expect(sim.state.health.current).toBe(sim.state.health.max);
    expect({ x: sim.state.player.x, y: sim.state.player.y }).toEqual(start);
    expect(m.hp).toBe(sim.content.enemies.byId.get(MAYOR)!.hp);
    expect(lamp.type).toBe('object.belfry-lamp');
  });

  it('beaten, he becomes a calm ghost and fades: the belfry key and money', () => {
    const sim = game();
    atBelfry(sim);
    runSeconds(sim, 0.5);
    const m = mayor(sim);
    const lamp = lampsOf(sim)[0]!;
    sim.dispatch({ type: 'debugFolkloreKit' });
    Object.assign(sim.state.player, { x: lamp.x, y: lamp.y + 14 });
    sim.dispatch({ type: 'interact', tile: { x: Math.floor(lamp.x / T), y: Math.floor((lamp.y - 1) / T) } });
    const money = sim.state.economy.money;
    const ended = record(sim, 'bossEnded');
    Object.assign(m, { x: lamp.x + 10, y: lamp.y + 8, mode: 'tired', timer: 9, hp: 1 });
    strike(sim, m, 9020);
    expect(m.mode).toBe('calm');
    expect(ended).toEqual([{ id: m.id, enemy: MAYOR, beaten: true, retry: false }]);
    expect(countOf(sim.state.inventory.slots, 'item.belltower-key')).toBe(1);
    expect(sim.state.economy.money - money).toBe(sim.content.enemies.byId.get(MAYOR)!.boss!.money);
    expect(sim.state.story.bosses).toContain(MAYOR);
    runSeconds(sim, sim.content.enemies.byId.get(MAYOR)!.boss!.fade! + 0.2);
    expect(actors(sim).some((a) => a.type === MAYOR)).toBe(false);
    // he never comes back
    runSeconds(sim, 1);
    expect(actors(sim).some((a) => a.type === MAYOR)).toBe(false);
  });

  it('a saved game keeps the blessing, the garlic, the moon, the lamps and a strigoi’s hold', () => {
    const sim = game();
    atBelfry(sim);
    runSeconds(sim, 0.5);
    const lamp = lampsOf(sim)[0]!;
    sim.dispatch({ type: 'debugFolkloreKit' });
    Object.assign(sim.state.player, { x: lamp.x, y: lamp.y + 14 });
    sim.dispatch({ type: 'interact', tile: { x: Math.floor(lamp.x / T), y: Math.floor((lamp.y - 1) / T) } });
    sim.state.folklore.shield = 1;
    sim.state.folklore.garlicUntil = sim.state.time.day * 1440 + 23 * 60;
    sim.dispatch({ type: 'debugSetMoon', phase: 'full' });
    const { sim: loaded } = loadSavedGame(loadContent(), [farmSource(), codru, caveSource()], JSON.stringify(serializeGame(sim)));
    expect(loaded.state.folklore).toEqual(sim.state.folklore);
    expect(moonPhase(loaded)).toBe('full');
    const lamps = objectsOf(loaded, C).filter((o) => o.type === 'object.belfry-lamp-lit');
    expect(lamps.map((o) => o.id)).toEqual([lamp.id]);
    // and the lit lamp lights in the loaded game
    loaded.state.time.minute = 22 * 60;
    expect(lightAt(loaded, C, lamp.x, lamp.y - 10, { carried: false }).level).toBeGreaterThan(0.5);
    expect(countOf(loaded.state.inventory.slots, 'gear.lantern-blessed')).toBe(1);
  });
});
