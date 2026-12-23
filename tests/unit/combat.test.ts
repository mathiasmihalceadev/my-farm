import { describe, expect, it } from 'vitest';
import { loadContent } from '../../src/content';
import { countOf, createSimulation, generateRegion, objectsOf, type Simulation, type TilesetJson } from '../../src/sim';
import { RegionShape } from '../../src/sim/systems/worldgen';
import { caveSource, farmSource, hold, readAsset, record, runSeconds, simOn, standOn } from './helpers';

const ROWS = [
  '####################',
  '#..................#',
  '#..................#',
  '#..................#',
  '#........S.........#',
  '#..................#',
  '#..................#',
  '#..................#',
  '####################',
];

function arena(): Simulation {
  const sim = simOn(ROWS);
  standOn(sim, 6, 4, 'right');
  sim.step();
  return sim;
}

const enemies = (sim: Simulation) => sim.state.enemies.actors;
const spawn = (sim: Simulation, enemy: string, dx: number, dy = 0) => {
  expect(sim.dispatch({ type: 'debugSpawnEnemy', enemy, dx, dy }).ok).toBe(true);
  return enemies(sim)[enemies(sim).length - 1]!;
};

describe('health', () => {
  it('a hit takes half-hearts, pushes the player back and leaves a moment in which nothing hurts', () => {
    const sim = arena();
    const hurt = record(sim, 'playerHurt');
    const x0 = sim.state.player.x;
    sim.state.wildlife.actors = [];
    const e = spawn(sim, 'enemy.boar', -40);
    e.mode = 'attack';
    e.dir = { x: 1, y: 0 };
    e.timer = 0.9;
    runSeconds(sim, 0.4);
    expect(hurt).toHaveLength(1);
    expect(sim.state.health.current).toBe(sim.state.health.max - 2);
    expect(sim.state.player.x).toBeGreaterThan(x0);
  });

  it('poison wears the player down to the last half-heart but never further; herbal tea cures it', () => {
    const sim = arena();
    sim.state.health.current = 3;
    const v = spawn(sim, 'enemy.viper', 20);
    v.mode = 'attack';
    v.dir = { x: -1, y: 0 };
    v.timer = 0.16;
    runSeconds(sim, 0.3);
    expect(sim.state.health.poison).toBeGreaterThan(0);
    sim.state.enemies.actors = [];
    runSeconds(sim, 6);
    expect(sim.state.health.current).toBe(sim.content.balance.health.poisonFloor);
    sim.state.health.poison = 5;
    hold(sim, 'dish.herbal-tea', 1, 3);
    expect(sim.dispatch({ type: 'eat', slot: 3 }).ok).toBe(true);
    expect(sim.state.health.poison).toBe(0);
  });

  it('food heals by its own health or a little by its energy; a heart on the ground heals and is not carried', () => {
    const sim = arena();
    sim.state.health.current = 2;
    hold(sim, 'dish.mushroom-stew', 1, 2);
    sim.dispatch({ type: 'eat', slot: 2 });
    expect(sim.state.health.current).toBe(8);
    hold(sim, 'food.apple', 1, 2);
    sim.dispatch({ type: 'eat', slot: 2 });
    expect(sim.state.health.current).toBe(9);
    sim.state.health.current = 4;
    sim.state.inventory.ground.push({ id: 900, mapId: sim.state.player.mapId, item: 'pickup.heart', count: 1, x: sim.state.player.x, y: sim.state.player.y });
    sim.step();
    expect(sim.state.health.current).toBe(6);
    expect(countOf(sim.state.inventory.slots, 'pickup.heart')).toBe(0);
  });

  it('at zero health the player faints and wakes the next morning with half of it', () => {
    const sim = arena();
    const day = sim.state.time.day;
    const fainted = record(sim, 'playerFainted');
    sim.state.health.current = 2;
    const e = spawn(sim, 'enemy.boar', -40);
    Object.assign(e, { mode: 'attack', dir: { x: 1, y: 0 }, timer: 0.9 });
    runSeconds(sim, 0.4);
    expect(fainted).toHaveLength(1);
    expect(sim.state.time.day).toBe(day + 1);
    expect(sim.state.health.current).toBe(Math.round(sim.state.health.max * sim.content.balance.health.passOutFraction));
    expect(enemies(sim)).toHaveLength(0);
  });
});

describe('weapons', () => {
  it('a club hits what stands in its arc, once per swing, and not what is behind', () => {
    const sim = arena();
    hold(sim, 'weapon.club');
    const front = spawn(sim, 'enemy.boar', 20, 0);
    const back = spawn(sim, 'enemy.boar', -24, 0);
    front.angry = back.angry = false;
    Object.assign(front, { mode: 'idle', timer: 5 });
    Object.assign(back, { mode: 'idle', timer: 5 });
    const hits = record(sim, 'enemyHit');
    expect(sim.dispatch({ type: 'attack', dir: { x: 1, y: 0 } }).ok).toBe(true);
    expect(sim.dispatch({ type: 'attack', dir: { x: 1, y: 0 } }).ok).toBe(false);
    runSeconds(sim, 0.5);
    expect(hits.map((h) => h.id)).toEqual([front.id]);
    const full = sim.content.enemies.byId.get('enemy.boar')!.hp;
    expect(front.hp).toBe(full - 2);
    expect(back.hp).toBe(full);
  });

  it('no walking while swinging', () => {
    const sim = arena();
    hold(sim, 'weapon.club');
    sim.dispatch({ type: 'move', dir: { x: 1, y: 0 } });
    sim.dispatch({ type: 'attack', dir: { x: 1, y: 0 } });
    const x0 = sim.state.player.x;
    runSeconds(sim, 0.2);
    expect(sim.state.player.x).toBe(x0);
  });

  it('a sword chains three swings and the last one hits harder', () => {
    const sim = arena();
    hold(sim, 'weapon.sword-iron');
    const e = spawn(sim, 'enemy.boar', 20, 0);
    e.hp = 100;
    Object.assign(e, { mode: 'idle', timer: 50, angry: false });
    const combos = record(sim, 'attackStarted');
    const hits = record(sim, 'enemyHit');
    for (let i = 0; i < 3; i++) {
      expect(sim.dispatch({ type: 'attack', dir: { x: 1, y: 0 } }).ok).toBe(true);
      runSeconds(sim, 0.3);
      e.mode = 'idle';
      e.timer = 50;
      e.x = sim.state.player.x + 20;
      e.y = sim.state.player.y;
    }
    expect(combos.map((c) => c.combo)).toEqual([1, 2, 3]);
    expect(hits.map((h) => h.damage)).toEqual([3, 3, 4.5]);
  });

  it('the slingshot uses a stone and hits from afar; without stones it does not shoot', () => {
    const sim = arena();
    hold(sim, 'weapon.sling');
    expect(sim.dispatch({ type: 'attack', dir: { x: 1, y: 0 } })).toEqual({ ok: false, reason: 'noAmmo' });
    sim.state.inventory.slots[5] = { item: 'item.stone', count: 2 };
    const e = spawn(sim, 'enemy.viper', 90, -2);
    Object.assign(e, { mode: 'idle', timer: 50, angry: false });
    const hits = record(sim, 'enemyHit');
    expect(sim.dispatch({ type: 'attack', dir: { x: 1, y: 0 } }).ok).toBe(true);
    runSeconds(sim, 0.8);
    expect(hits).toHaveLength(1);
    expect(countOf(sim.state.inventory.slots, 'item.stone')).toBe(1);
  });

  it('a dodge roll carries the player, costs energy and cannot be hit', () => {
    const sim = arena();
    const energy = sim.state.energy.current;
    const x0 = sim.state.player.x;
    const e = spawn(sim, 'enemy.boar', -40);
    Object.assign(e, { mode: 'attack', dir: { x: 1, y: 0 }, timer: 0.9 });
    expect(sim.dispatch({ type: 'dodge', dir: { x: 1, y: 0 } }).ok).toBe(true);
    runSeconds(sim, 0.25);
    expect(sim.state.player.x).toBeGreaterThan(x0 + 30);
    expect(sim.state.health.current).toBe(sim.state.health.max);
    expect(sim.state.energy.current).toBe(energy - sim.content.weapons.rules.dodgeEnergy);
    expect(sim.dispatch({ type: 'dodge', dir: { x: 1, y: 0 } }).ok).toBe(false);
  });
});

describe('enemies', () => {
  it('a boar warns before it charges, and stops stunned when it runs into a wall', () => {
    const sim = arena();
    const boar = spawn(sim, 'enemy.boar', 64, 0);
    const order: string[] = [];
    sim.events.on('enemyAlerted', () => order.push('alert'));
    sim.events.on('enemyWindup', () => order.push('windup'));
    sim.events.on('enemyAttack', () => order.push('attack'));
    runSeconds(sim, 1.6);
    expect(order.slice(0, 3)).toEqual(['alert', 'windup', 'attack']);
    // aimed at the wall: it hits it and rests longer
    Object.assign(sim.state.player, { x: 18 * 16, y: 7 * 16 + 12 });
    Object.assign(boar, { x: 16 * 16, y: 4 * 16 + 12, mode: 'attack', dir: { x: 1, y: 0 }, timer: 0.9 });
    runSeconds(sim, 0.4);
    expect(boar.mode).toBe('recover');
    expect(boar.timer).toBeGreaterThan(sim.content.enemies.byId.get('enemy.boar')!.attack.recover);
  });

  it('a killed enemy drops what it carries and is written in the bestiary', () => {
    const sim = arena();
    hold(sim, 'weapon.club');
    const e = spawn(sim, 'enemy.viper', 20, 0);
    Object.assign(e, { mode: 'idle', timer: 50, angry: false, hp: 1 });
    const killed = record(sim, 'enemyKilled');
    const entries = record(sim, 'encyclopediaEntry');
    sim.content.enemies.byId.get('enemy.viper')!.drops[0]!.chance = 1;
    sim.dispatch({ type: 'attack', dir: { x: 1, y: 0 } });
    runSeconds(sim, 1.5);
    expect(killed).toHaveLength(1);
    expect(enemies(sim)).toHaveLength(0);
    expect(entries.some((x) => x.entry === 'enemy.viper' && x.category === 'book.bestiary')).toBe(true);
    Object.assign(sim.state.player, { x: killed[0]!.x, y: killed[0]!.y });
    runSeconds(sim, 0.5);
    expect(countOf(sim.state.inventory.slots, 'product.viper-skin')).toBe(1);
  });
});

describe('enemies in the Codru', () => {
  const content = loadContent();
  const tileset = readAsset('tilesets/ground.json') as TilesetJson;
  const codru = generateRegion(content, 'map.codru', 5, tileset);
  const game = () => {
    const sim = createSimulation(loadContent(), [farmSource(), codru, caveSource()], 5);
    sim.step();
    return sim;
  };

  it('nothing hostile appears near the way in, nor on the farm; deeper in the evening boars do', () => {
    const sim = game();
    sim.state.time.minute = 21 * 60;
    runSeconds(sim, 30);
    expect(enemies(sim)).toHaveLength(0);
    sim.dispatch({ type: 'debugTravel', mapId: 'map.codru' });
    runSeconds(sim, 30);
    expect(enemies(sim)).toHaveLength(0);
    // deep in the forest, far from the way in
    const map = sim.maps.get('map.codru');
    const region = sim.content.regions.get('map.codru')!;
    const shape = new RegionShape(region, sim.content.biomes.get(region.biome)!, 5);
    let placed = false;
    for (let y = 80; y < 260 && !placed; y += 2)
      for (let x = 40; x < 340; x += 2) {
        if (map.blocked[y * map.width + x] || shape.zone(x, y) !== 'deep') continue;
        if (sim.dispatch({ type: 'debugTeleport', x: x * 16 + 8, y: y * 16 + 12 }).ok) {
          placed = true;
          break;
        }
      }
    expect(placed).toBe(true);
    // (untouchable, so a charging boar does not end the evening)
    sim.state.health.invulnerable = 1e9;
    for (let i = 0; i < 40 && !enemies(sim).length; i++) runSeconds(sim, 5);
    expect(enemies(sim).length).toBeGreaterThan(0);
    const entry = map.zones.find((z) => z.name === sim.content.regions.get('map.codru')!.entry.entryZone)!;
    for (const e of enemies(sim)) expect(Math.hypot(e.x - entry.x, e.y - entry.y) / 16).toBeGreaterThan(sim.content.enemies.rules.safeRadius - 1);
  });

  it('wasp nests hang in the forest; coming close lets out the swarm, two hits break the nest', () => {
    const sim = game();
    runSeconds(sim, 12);
    const nests = objectsOf(sim, 'map.codru').filter((o) => o.type === 'object.wasp-nest');
    expect(nests.length).toBe(sim.content.enemies.nests[0]!.perMap);
    sim.dispatch({ type: 'debugTravel', mapId: 'map.codru' });
    const n = nests[0]!;
    Object.assign(sim.state.player, { x: n.x - 20, y: n.y + 4, facing: 'right' });
    const stirred = record(sim, 'nestStirred');
    sim.step();
    expect(stirred).toHaveLength(1);
    expect(enemies(sim).filter((e) => e.type === 'enemy.wasp').length).toBeGreaterThanOrEqual(3);
    sim.state.health.invulnerable = 999;
    hold(sim, 'weapon.club');
    const broken = record(sim, 'nestBroken');
    for (let i = 0; i < 2; i++) {
      Object.assign(sim.state.player, { x: n.x - 18, y: n.y + 2 });
      sim.dispatch({ type: 'attack', dir: { x: 1, y: -0.4 } });
      runSeconds(sim, 0.5);
    }
    expect(broken).toHaveLength(1);
    expect(objectsOf(sim, 'map.codru').some((o) => o.id === n.id)).toBe(false);
  });
});
