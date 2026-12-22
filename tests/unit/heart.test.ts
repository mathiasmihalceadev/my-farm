import { describe, expect, it } from 'vitest';
import { loadContent } from '../../src/content';
import { countOf, createSimulation, objectsOf, enemyDefOf, enemyLook, generateRegion, ieleRing, loadSavedGame, placePosition, serializeGame, type Enemy, type Simulation, type TilesetJson } from '../../src/sim';
import { reachableTiles } from '../../src/sim/systems/npcs';
import { GENERATOR_VERSION, RegionShape } from '../../src/sim/systems/worldgen';
import { caveSource, farmSource, hold, readAsset, record, runSeconds, simOn, standOn } from './helpers';

const C = 'map.codru';
const T = 16;
const content = loadContent();
const tileset = readAsset('tilesets/ground.json') as TilesetJson;
const sources = new Map<number, ReturnType<typeof generateRegion>>();
const world = (seed: number) => {
  if (!sources.has(seed)) sources.set(seed, generateRegion(content, C, seed, tileset));
  return [farmSource(), sources.get(seed)!, caveSource()];
};
const shapeOf = (seed: number) => new RegionShape(content.regions.get(C)!, content.biomes.get('biome.codru')!, seed);
const HEART_PLACES = [...content.places.values()].filter((p) => p.spot?.where === 'oldForest').map((p) => p.id);
const MUMA = 'enemy.muma-padurii';

function game(seed = 5): Simulation {
  const sim = createSimulation(loadContent(), world(seed), seed);
  sim.dispatch({ type: 'debugTravel', mapId: C });
  sim.step();
  sim.step();
  return sim;
}

/** The farmer's tile. */
const tileOf = (sim: Simulation) => ({ x: Math.floor(sim.state.player.x / T), y: Math.floor((sim.state.player.y - 1) / T) });

describe('the old Codru', () => {
  it('lies in the north-west, west of the village, ringed by mist; its four places stand on their lots', { timeout: 30000 }, () => {
    for (const seed of [5, 42]) {
      const shape = shapeOf(seed);
      const of = shape.oldForest!;
      const v = shape.village!;
      expect(of.cx + of.rx + of.band).toBeLessThan(v.x0);
      expect(of.cy - of.ry - of.band).toBeGreaterThanOrEqual(2);
      // the mist goes all round: walking straight out from the middle always crosses it
      for (let a = 0; a < Math.PI * 2; a += Math.PI / 16) {
        let crossed = false;
        for (let r = 0; r < 60 && !crossed; r += 0.5) crossed = of.inMist(Math.floor(of.cx + Math.cos(a) * r), Math.floor(of.cy + Math.sin(a) * r));
        expect(crossed, `angle ${a}`).toBe(true);
      }
      // no water, no village inside
      for (let y = of.cy - of.ry; y <= of.cy + of.ry; y++)
        for (let x = of.cx - of.rx; x <= of.cx + of.rx; x++)
          if (of.inside(x, y)) {
            expect(shape.isWater(x, y)).toBe(false);
            expect(shape.zone(x, y)).toBe('old');
          }
      const sim = game(seed);
      for (const id of HEART_PLACES) expect(placePosition(sim, id), id).not.toBeNull();
      const idol = placePosition(sim, 'site.mist-idol')!;
      expect(of.inside(Math.floor(idol.x / T), Math.floor((idol.y - 1) / T))).toBe(false);
      for (const id of ['site.iele-clearing', 'site.muma-hut', 'site.stone-ring']) {
        const at = placePosition(sim, id)!;
        expect(of.inside(Math.floor(at.x / T), Math.floor((at.y - 1) / T)), id).toBe(true);
      }
    }
  });

  it('is reached on foot from the way in, and inside it the hut, the ring and her arena are reached from the idol', () => {
    const sim = game(5);
    const map = sim.maps.get(C);
    const reach = reachableTiles(map);
    const front = (id: string) => {
      const at = placePosition(sim, id)!;
      return (Math.floor((at.y - 1) / T) + 1) * map.width + Math.floor(at.x / T);
    };
    // the mist does not block: the whole old forest is one walk from the farm's way in
    for (const id of HEART_PLACES) expect(reach[front(id)], id).toBe(1);
    // her arena is open ground: no blocked tile within 6 tiles in front of the stones
    const ring = placePosition(sim, 'site.stone-ring')!;
    const hx = Math.floor(ring.x / T);
    const hy = Math.floor(ring.y / T) + 2;
    for (let y = hy; y < hy + 6; y++) for (let x = hx - 6; x <= hx + 6; x++) expect(map.blocked[y * map.width + x], `${x},${y}`).toBe(0);
  });

  it('nothing of the forest (places, spots, nests) stands in it or its mist', () => {
    const sim = game(5);
    const of = shapeOf(5).oldForest!;
    for (const p of content.places.values()) {
      if (!p.spot || p.spot.where === 'oldForest' || p.spot.where === 'village') continue;
      const at = placePosition(sim, p.id);
      if (at) expect(of.within(Math.floor(at.x / T), Math.floor((at.y - 1) / T), 1), p.id).toBe(false);
    }
    // spots: searchable things the generator does not put (an abandoned house, a hollow tree...)
    const spotTypes = new Set(content.spots.kinds.map((k) => k.object));
    for (const o of objectsOf(sim, C)) if (spotTypes.has(o.type)) expect(of.within(Math.floor(o.x / T), Math.floor((o.y - 1) / T), 0), o.type).toBe(false);
  });
});

describe('the mist', () => {
  /** Puts the farmer on the path just south of the mist, walking north into it. */
  function atTheMist(sim: Simulation): void {
    const of = shapeOf(5).oldForest!;
    const idol = of.lots.get('idol')!;
    standOn(sim, of.cx + 2, idol.y, 'up');
    sim.dispatch({ type: 'move', dir: { x: 0, y: -1 } });
  }

  it('turns back whoever walks into it without the moonstone', () => {
    const sim = game(5);
    const of = shapeOf(5).oldForest!;
    atTheMist(sim);
    const turned = record(sim, 'mistTurned');
    runSeconds(sim, 3);
    expect(turned.length).toBeGreaterThan(0);
    const t = tileOf(sim);
    expect(of.inside(t.x, t.y)).toBe(false);
    expect(sim.state.heart.turned).toBeGreaterThan(0);
  });

  it('parts for the moonstone: he walks through into the old forest', () => {
    const sim = game(5);
    const of = shapeOf(5).oldForest!;
    hold(sim, 'item.moonstone', 1, 9);
    atTheMist(sim);
    const turned = record(sim, 'mistTurned');
    const parted = record(sim, 'mistParted');
    runSeconds(sim, 3);
    expect(turned).toHaveLength(0);
    expect(parted).toHaveLength(1);
    const t = tileOf(sim);
    expect(of.inside(t.x, t.y)).toBe(true);
    expect(sim.state.heart.mistOpened).toBe(true);
  });
});

describe('the iele', () => {
  /** The ring at night, the farmer a few steps south of it. */
  function night(sim: Simulation, minute = 23 * 60): { x: number; y: number } {
    sim.state.time.minute = minute;
    const ring = ieleRing(sim)!;
    sim.state.player.mapId = C;
    Object.assign(sim.state.player, { x: ring.x, y: ring.y + 70, facing: 'up' });
    sim.step();
    return ring;
  }

  it('a troiță blesses one candle at a time', () => {
    const sim = game(5);
    hold(sim, 'item.candle', 3, 8);
    const blessed = record(sim, 'candleBlessed');
    sim.events.emit('placeBlessed', { place: 'site.troita-1' });
    expect(blessed).toHaveLength(1);
    expect(countOf(sim.state.inventory.slots, 'item.candle-blessed')).toBe(1);
    expect(countOf(sim.state.inventory.slots, 'item.candle')).toBe(2);
    sim.events.emit('placeAsked', { place: 'site.troita-1', question: 'travel', cost: [] });
    expect(countOf(sim.state.inventory.slots, 'item.candle-blessed')).toBe(1);
  });

  it('dance round their ring only at night', () => {
    const sim = game(5);
    night(sim, 12 * 60);
    expect(sim.state.heart.iele).toHaveLength(0);
    night(sim);
    expect(sim.state.heart.iele).toHaveLength(content.heart!.iele.count);
    // close by they beckon
    const ring = ieleRing(sim)!;
    Object.assign(sim.state.player, { x: ring.x, y: ring.y + 40 });
    sim.step();
    expect(sim.state.heart.iele.every((d) => d.mode === 'beckon')).toBe(true);
  });

  it('cannot be hurt; stepping into their ring catches him in the dance until he breaks free', () => {
    const sim = game(5);
    const ring = night(sim);
    const caught = record(sim, 'ieleCaught');
    const released = record(sim, 'ieleReleased');
    Object.assign(sim.state.player, { x: ring.x, y: ring.y + 6 });
    sim.step();
    expect(caught).toHaveLength(1);
    expect(sim.state.heart.dance).not.toBeNull();
    // spun round: no walking, no swinging, energy going
    const e0 = sim.state.energy.current;
    hold(sim, 'weapon.sword-iron', 1, 0);
    expect(sim.dispatch({ type: 'attack', dir: { x: 1, y: 0 } }).ok).toBe(false);
    sim.dispatch({ type: 'move', dir: { x: 0, y: 1 } });
    runSeconds(sim, 3);
    expect(sim.state.energy.current).toBeLessThan(e0 - 8);
    expect(Math.hypot(sim.state.player.x - ring.x, sim.state.player.y - ring.y)).toBeLessThan(30);
    sim.dispatch({ type: 'move', dir: { x: 0, y: 0 } });
    // nothing to hit: they are no enemies
    expect(sim.state.enemies.actors.some((a) => a.type.includes('iele'))).toBe(false);
    for (let i = 0; i < content.heart!.iele.dance.mashes; i++) sim.dispatch({ type: 'danceStruggle' });
    expect(released).toEqual([{ broken: true }]);
    expect(sim.state.heart.dance).toBeNull();
    // set outside the ring and left alone a while
    runSeconds(sim, 1);
    expect(sim.state.heart.dance).toBeNull();
  });

  it('the dance ends when the night does', () => {
    const sim = game(5);
    const ring = night(sim, 26 * 60 - 20);
    Object.assign(sim.state.player, { x: ring.x, y: ring.y + 6 });
    sim.step();
    expect(sim.state.heart.dance).not.toBeNull();
    const released = record(sim, 'ieleReleased');
    sim.dispatch({ type: 'debugNextDay' });
    expect(released).toEqual([{ broken: false }]);
    expect(sim.state.heart.dance).toBeNull();
  });

  it('with the blessed candle they cannot catch him; standing in their ring passes their trial: their blessing, one heart more', () => {
    const sim = game(5);
    const ring = night(sim);
    hold(sim, 'item.candle-blessed', 1, 9);
    const warded = record(sim, 'ieleWarded');
    const blessed = record(sim, 'ieleBlessed');
    const max = sim.state.health.max;
    Object.assign(sim.state.player, { x: ring.x, y: ring.y + 6 });
    runSeconds(sim, content.heart!.iele.trial - 1);
    expect(sim.state.heart.dance).toBeNull();
    expect(warded).toHaveLength(1);
    expect(blessed).toHaveLength(0);
    runSeconds(sim, 1.5);
    expect(blessed).toEqual([{ hearts: content.heart!.iele.blessing.hearts }]);
    expect(sim.state.health.max).toBe(max + content.heart!.iele.blessing.hearts);
    expect(sim.state.health.current).toBe(sim.state.health.max);
    expect(sim.state.heart.blessed).toBe(true);
    expect(sim.state.heart.iele.every((d) => d.mode === 'vanish')).toBe(true);
    // blessed, they never catch him again, candle or not
    sim.dispatch({ type: 'debugNextDay' });
    night(sim);
    sim.state.inventory.slots[9] = null;
    Object.assign(sim.state.player, { x: ring.x, y: ring.y + 6 });
    runSeconds(sim, 1);
    expect(sim.state.heart.dance).toBeNull();
    expect(sim.state.health.max).toBe(max + content.heart!.iele.blessing.hearts);
  });
});

// ------------------------------------------------------------------ Muma Pădurii
const OPEN = ['#'.repeat(50), ...Array.from({ length: 36 }, () => '#' + '.'.repeat(48) + '#'), '#'.repeat(50)];

function arena(): Simulation {
  const sim = simOn(OPEN);
  standOn(sim, 25, 22, 'up');
  sim.state.wildlife.actors = [];
  sim.state.time.minute = 12 * 60;
  sim.step();
  return sim;
}

function spawnMuma(sim: Simulation): Enemy {
  expect(sim.dispatch({ type: 'debugSpawnEnemy', enemy: MUMA, dx: 0, dy: -80 }).ok).toBe(true);
  return sim.state.enemies.actors.find((a) => a.type === MUMA)!;
}

const strike = (sim: Simulation, e: Enemy, swing: number, damage = 3) =>
  sim.events.emit('playerStrike', { swing, weapon: 'weapon.sword-iron', x: e.x, y: e.y - 10, dir: { x: 0, y: -1 }, reach: 80, arc: 360, damage, knockback: 0 });

describe('Muma Pădurii', () => {
  it('waits before her standing stones in the old Codru, by day and by night', () => {
    const sim = game(5);
    const at = placePosition(sim, 'site.stone-ring')!;
    Object.assign(sim.state.player, { x: at.x, y: at.y + 9 * T });
    sim.state.time.minute = 10 * 60;
    runSeconds(sim, 0.3);
    const m = sim.state.enemies.actors.find((a) => a.type === MUMA);
    expect(m).toBeDefined();
    expect(Math.hypot(m!.x - at.x, m!.y - at.y)).toBeLessThan(40);
  });

  it('phase 1: roots come up where the marks warned, in a line or a ring; a step aside is enough', () => {
    const sim = arena();
    const m = spawnMuma(sim);
    const def = enemyDefOf(sim.content, m)!;
    runSeconds(sim, 1.3);
    // she winds up: the marks show where the roots will burst
    let tries = 0;
    while (m.mode !== 'windup' && tries++ < 600) sim.step();
    expect(m.mode).toBe('windup');
    expect(m.marks!.length).toBeGreaterThan(3);
    const atk = (m.attackIx ?? -1) >= 0 ? def.attacks[m.attackIx!]! : def.attack;
    expect(atk.kind).toBe('roots');
    // the farmer stands on a mark: hurt when they burst
    const mark = m.marks![Math.floor(m.marks!.length / 2)]!;
    Object.assign(sim.state.player, { x: mark.x, y: mark.y + 3 });
    const hurt = record(sim, 'playerHurt');
    runSeconds(sim, atk.windup + 0.1);
    expect(hurt.length).toBe(1);
    // the next one: he steps well away from every mark and is not touched
    sim.state.health.invulnerable = 0;
    tries = 0;
    while (m.mode !== 'windup' && tries++ < 900) sim.step();
    const p = sim.state.player;
    const away = { x: p.x + 60, y: p.y + 40 };
    expect(m.marks!.every((q) => Math.hypot(q.x - away.x, q.y - 3 - away.y) > 20)).toBe(true);
    Object.assign(p, away);
    const hurt2 = record(sim, 'playerHurt');
    runSeconds(sim, 1.5);
    expect(hurt2).toHaveLength(0);
  });

  it('after each series she leans on her staff: a blow lands in full only then', () => {
    const sim = arena();
    sim.state.health.invulnerable = 1e9;
    const m = spawnMuma(sim);
    const def = sim.content.enemies.byId.get(MUMA)!;
    runSeconds(sim, 1.3);
    const tired = record(sim, 'bossTired');
    let n = 0;
    while (!tired.length && n++ < 60 * 40) sim.step();
    expect(tired).toHaveLength(1);
    expect(enemyLook(sim.content, m)!.rows.tired).toBe('tired');
    const hp = m.hp;
    strike(sim, m, 9001);
    expect(hp - m.hp).toBeCloseTo(3);
    Object.assign(m, { mode: 'approach' });
    const hp2 = m.hp;
    strike(sim, m, 9002);
    expect(hp2 - m.hp).toBeCloseTo(3 * def.boss!.guard);
  });

  it('three phases: she calls wolves and a spiriduș, then grows into a forest giant with warned sweeps and slams', () => {
    const sim = arena();
    sim.state.health.invulnerable = 1e9;
    const m = spawnMuma(sim);
    const def = sim.content.enemies.byId.get(MUMA)!;
    const phases = def.boss!.phases;
    runSeconds(sim, 1.3);
    const phase = record(sim, 'bossPhase');
    const called = record(sim, 'bossCalled');
    // down past two thirds: she stops to change (nothing touches her), then calls her helpers
    Object.assign(m, { mode: 'tired', timer: 5 });
    m.hp = def.hp * phases[0]!.below + 1;
    strike(sim, m, 9100);
    expect(phase).toEqual([expect.objectContaining({ phase: 1 })]);
    expect(m.mode).toBe('phase');
    const hp = m.hp;
    strike(sim, m, 9101);
    expect(m.hp).toBe(hp);
    runSeconds(sim, phases[0]!.transition + phases[0]!.call!.seconds + 0.2);
    expect(called.length).toBeGreaterThan(0);
    const helpers = sim.state.enemies.actors.filter((a) => a.summoner === m.id && a.mode !== 'dead');
    expect(helpers.filter((a) => a.type === 'enemy.wolf')).toHaveLength(phases[0]!.call!.count);
    expect(helpers.filter((a) => a.type === 'enemy.spiridus')).toHaveLength(1);
    // down past a third: the forest giant
    Object.assign(m, { mode: 'tired', timer: 5 });
    m.hp = def.hp * phases[1]!.below + 1;
    strike(sim, m, 9102);
    expect(m.phase).toBe(2);
    const giant = enemyDefOf(sim.content, m)!;
    expect(giant.sprite).toBe('enemy/muma-giant');
    expect(giant.radius).toBeGreaterThan(def.radius);
    expect(enemyLook(sim.content, m)!.sprite).toBe('enemy/muma-giant');
    expect([giant.attack.kind, ...giant.attacks.map((a) => a.kind)]).toEqual(expect.arrayContaining(['swipe', 'slam']));
    // the giant warns before it strikes
    runSeconds(sim, phases[1]!.transition + 0.1);
    const windups = record(sim, 'enemyWindup');
    const attacks = record(sim, 'enemyAttack');
    runSeconds(sim, 8);
    expect(windups.length).toBeGreaterThan(0);
    expect(attacks.length).toBeGreaterThan(0);
  });

  it('beaten: she kneels, frees the people, walks away into the trees and fades; v0.4\'s ending begins', () => {
    const sim = arena();
    sim.state.health.invulnerable = 1e9;
    const m = spawnMuma(sim);
    const def = sim.content.enemies.byId.get(MUMA)!;
    runSeconds(sim, 1.3);
    const ended = record(sim, 'bossEnded');
    const ending = record(sim, 'endingStarted');
    m.phase = 2;
    Object.assign(m, { mode: 'tired', timer: 5, hp: 1 });
    strike(sim, m, 9200);
    expect(ended).toEqual([expect.objectContaining({ beaten: true })]);
    expect(ending).toEqual([{ boss: MUMA }]);
    expect(sim.state.heart.ending).toBe('playing');
    expect(sim.state.story.bosses).toContain(MUMA);
    expect(sim.state.story.pages).toContain('page.muma');
    // her wolves leave with the fight
    expect(sim.state.enemies.actors.filter((a) => a.summoner === m.id && a.mode !== 'dead')).toHaveLength(0);
    expect(enemyLook(sim.content, m)).toMatchObject({ sprite: 'enemy/muma-peace', rows: { calm: 'kneel' } });
    const y0 = m.y;
    runSeconds(sim, def.boss!.peace!.kneel + 1);
    expect(enemyLook(sim.content, m)!.rows.calm).toBe('leave');
    expect(m.y).toBeLessThan(y0);
    runSeconds(sim, def.boss!.fade!);
    expect(sim.state.enemies.actors.some((a) => a.type === MUMA)).toBe(false);
    // the scene was shown: done, and free play goes on
    const done = record(sim, 'storyCompleted');
    expect(sim.dispatch({ type: 'endingSeen' }).ok).toBe(true);
    expect(done).toHaveLength(1);
    expect(sim.state.heart.ending).toBe('done');
    expect(sim.dispatch({ type: 'endingSeen' }).ok).toBe(false);
  });

  it('fainting in the fight: back at the arena\'s edge, she goes home whole and in her first phase', () => {
    const sim = arena();
    const m = spawnMuma(sim);
    const def = sim.content.enemies.byId.get(MUMA)!;
    runSeconds(sim, 1.3);
    expect(m.fight).toBe(true);
    m.phase = 2;
    m.hp = 10;
    sim.state.health.current = 1;
    sim.state.health.invulnerable = 0;
    const ended = record(sim, 'bossEnded');
    sim.events.emit('playerFalling', { source: MUMA, outcome: { retry: false } });
    expect(ended).toEqual([expect.objectContaining({ retry: true })]);
    expect(m.hp).toBe(def.hp);
    expect(m.phase).toBe(0);
  });
});

describe('the ending and saves', () => {
  it('the developer menu skips to the ending: every chapter done; seen once, it stays done after a reload', () => {
    const sim = game(5);
    expect(sim.dispatch({ type: 'debugHeart', what: 'ending' }).ok).toBe(true);
    expect(sim.state.heart.ending).toBe('playing');
    for (const c of content.story.chapters) if (c.boss) expect(sim.state.story.bosses).toContain(c.boss);
    // saved while due, it is still due after loading (the scene plays again)
    const { sim: b } = loadSavedGame(loadContent(), world(5), JSON.parse(JSON.stringify(serializeGame(sim))));
    expect(b.state.heart.ending).toBe('playing');
    b.dispatch({ type: 'endingSeen' });
    const { sim: c } = loadSavedGame(loadContent(), world(5), JSON.parse(JSON.stringify(serializeGame(b))));
    expect(c.state.heart.ending).toBe('done');
  });

  it('the developer menu takes him to the mist, the iele and her arena', () => {
    const sim = game(5);
    const of = shapeOf(5).oldForest!;
    sim.dispatch({ type: 'debugHeart', what: 'mist' });
    expect(countOf(sim.state.inventory.slots, 'item.moonstone')).toBe(1);
    let t = tileOf(sim);
    expect(Math.hypot(t.x - of.lots.get('idol')!.x, t.y - of.lots.get('idol')!.y)).toBeLessThan(4);
    sim.dispatch({ type: 'debugHeart', what: 'iele' });
    expect(countOf(sim.state.inventory.slots, 'item.candle-blessed')).toBe(1);
    expect(sim.state.time.minute).toBeGreaterThanOrEqual(22 * 60);
    sim.step();
    expect(sim.state.heart.iele.length).toBeGreaterThan(0);
    sim.dispatch({ type: 'debugHeart', what: 'boss' });
    runSeconds(sim, 0.5);
    t = tileOf(sim);
    expect(of.inside(t.x, t.y)).toBe(true);
    expect(sim.state.enemies.actors.some((a) => a.type === MUMA && a.fight)).toBe(true);
  });

  it('the heart\'s state goes into the save; an old save without it loads with a fresh one', () => {
    const sim = game(5);
    Object.assign(sim.state.heart, { mistOpened: true, blessed: true, turned: 3 });
    const save = JSON.parse(JSON.stringify(serializeGame(sim))) as { global: Record<string, unknown> };
    const { sim: b } = loadSavedGame(loadContent(), world(5), save);
    expect(b.state.heart).toMatchObject({ mistOpened: true, blessed: true, turned: 3, ending: 'none' });
    delete save.global.heart;
    const { sim: c } = loadSavedGame(loadContent(), world(5), save);
    expect(c.state.heart).toMatchObject({ mistOpened: false, blessed: false, ending: 'none' });
  });

  it('a save of generator 8 loads: the Codru is made anew with the old forest; what was found stays found', () => {
    const sim = game(5);
    sim.state.places.visited.push('site.stana', 'site.village-gate');
    const save = JSON.parse(JSON.stringify(serializeGame(sim))) as { worldgen: number; global: { places: { at: Record<string, unknown> } } };
    expect(save.worldgen).toBe(GENERATOR_VERSION);
    save.worldgen = 8;
    for (const id of HEART_PLACES) delete save.global.places.at[id];
    const { sim: b, warnings } = loadSavedGame(loadContent(), world(5), save);
    expect(warnings.some((w) => w.includes('generated anew'))).toBe(true);
    b.step();
    for (const id of HEART_PLACES) expect(placePosition(b, id), id).not.toBeNull();
    expect(b.state.places.visited).toEqual(expect.arrayContaining(['site.stana', 'site.village-gate']));
  });
});
