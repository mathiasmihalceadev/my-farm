import { describe, expect, it } from 'vitest';
import { loadContent } from '../../src/content';
import { countOf, createSimulation, isBlocked, isWater, lightAt, loadSavedGame, placePosition, serializeGame, type Enemy, type Simulation } from '../../src/sim';
import { objectAt, objectsOf } from '../../src/sim/systems/world';
import { caveSource, farmSource, hold, readAsset, record, runSeconds, swing } from './helpers';

const T = 16;
const D = 'map.cave-deep';
const C = 'map.cave';
const VALVA = 'enemy.valva-bailor';

function deepSource() {
  return { id: D, map: readAsset('maps/cave-deep.json'), tilesets: { '../tilesets/deep-cave.json': readAsset('tilesets/deep-cave.json') } };
}
const maps = () => [farmSource(), caveSource(), deepSource()];

function game(): Simulation {
  const sim = createSimulation(loadContent(), maps(), 3);
  sim.step();
  return sim;
}

const actors = (sim: Simulation) => sim.state.enemies.actors;
const tileOf = (o: { x: number; y: number }) => ({ x: Math.floor(o.x / T), y: Math.floor((o.y - 1) / T) });
const objectOf = (sim: Simulation, mapId: string, type: string) => objectsOf(sim, mapId).find((o) => o.type === type)!;

/** Puts the farmer on a map at a point (px), facing up, with nothing slowing him. */
function goTo(sim: Simulation, mapId: string, x: number, y: number): void {
  if (sim.state.player.mapId !== mapId) sim.dispatch({ type: 'debugTravel', mapId });
  Object.assign(sim.state.player, { x, y, facing: 'up', moving: false });
}

/** How far the farmer walks in half a second (right, or down). */
function pace(sim: Simulation, dir = { x: 1, y: 0 }): number {
  const { x: x0, y: y0 } = sim.state.player;
  sim.dispatch({ type: 'move', dir, run: false });
  runSeconds(sim, 0.5);
  sim.dispatch({ type: 'move', dir: { x: 0, y: 0 }, run: false });
  runSeconds(sim, 0.05);
  return Math.hypot(sim.state.player.x - x0, sim.state.player.y - y0);
}

/** Stands on the floor of a lair zone's map, `dx`,`dy` tiles from its top-left corner, without waking it. */
function lairZone(sim: Simulation, mapId: string, name: string) {
  return sim.maps.get(mapId).zones.find((z) => z.name === name && z.type === 'lair')!;
}

describe('the way down', () => {
  it('the deep cave is its own dark map: a lake of water, crystals that give light', () => {
    const sim = game();
    const map = sim.maps.get(D);
    expect(sim.content.world.maps.find((m) => m.id === D)?.dark).toBe(true);
    let water = 0;
    for (let i = 0; i < map.water.length; i++) water += map.water[i]!;
    expect(water).toBeGreaterThan(100);
    // dark everywhere but by the crystals
    const crystal = objectOf(sim, D, 'object.deep-crystal-big');
    expect(lightAt(sim, D, crystal.x, crystal.y - 12, { carried: false }).level).toBeGreaterThan(0.7);
    expect(lightAt(sim, D, crystal.x + 7 * T, crystal.y - 12, { carried: false }).level).toBe(0);
  });

  it('a rock fall chokes the tunnel down: only the iron pickaxe breaks it; then the hole leads into the deep and the ladder back', () => {
    const sim = game();
    const rock = objectOf(sim, C, 'object.rock-fall');
    const t = tileOf(rock);
    expect(isBlocked(sim.maps.get(C), t.x, t.y)).toBe(true);
    expect(isBlocked(sim.maps.get(C), t.x, t.y - 1)).toBe(true);
    goTo(sim, C, rock.x - 8, rock.y + 12);
    const resisted = record(sim, 'obstacleResisted');
    hold(sim, 'tool.pickaxe');
    swing(sim, t);
    expect(resisted).toHaveLength(1);
    expect(sim.content.obstacles.get('object.rock-fall')?.hint).toBe('notice.rockFallNeedsIron');
    hold(sim, 'tool.pickaxe-iron');
    for (let i = 0; i < 4 && objectAt(sim, C, t)?.type === 'object.rock-fall'; i++) swing(sim, t);
    expect(objectsOf(sim, C).some((o) => o.type === 'object.rock-fall')).toBe(false);
    expect(isBlocked(sim.maps.get(C), t.x, t.y - 1)).toBe(false);
    // the hole below: right click, and the farmer is in the deep cave
    const hole = objectOf(sim, C, 'object.deep-hole');
    const entered = record(sim, 'darknessEntered');
    goTo(sim, C, hole.x, hole.y - 20);
    expect(sim.dispatch({ type: 'interact', tile: tileOf(hole) }).ok).toBe(true);
    expect(sim.state.player.mapId).toBe(D);
    expect(entered).toEqual([{ mapId: D, lit: false }]);
    // and the rope ladder takes him back up beside the hole
    const ladder = objectOf(sim, D, 'object.rope-ladder');
    goTo(sim, D, ladder.x, ladder.y + 14);
    expect(sim.dispatch({ type: 'interact', tile: tileOf(ladder) }).ok).toBe(true);
    expect(sim.state.player.mapId).toBe(C);
    expect(Math.hypot(sim.state.player.x - hole.x, sim.state.player.y - hole.y)).toBeLessThan(3 * T);
  });

  it('the miner’s bundle by the rock fall holds the chapter’s first page', () => {
    const sim = game();
    const bundle = objectOf(sim, C, 'object.bundle');
    goTo(sim, C, bundle.x - T, bundle.y - 4);
    expect(sim.dispatch({ type: 'interact', tile: tileOf(bundle) }).ok).toBe(true);
    expect(sim.state.story.pages).toContain('page.deep-cave');
  });

  it('in the pitch dark a farmer without a light feels his way slowly; a lantern lets him walk', () => {
    const sim = game();
    const entry = sim.maps.get(D).zones.find((z) => z.name === 'entry')!;
    goTo(sim, D, entry.x - 5 * T, entry.y + 12);
    const dark = pace(sim);
    goTo(sim, D, entry.x - 5 * T, entry.y + 12);
    hold(sim, 'tool.lantern', 1, 8);
    const lit = pace(sim);
    expect(dark / lit).toBeCloseTo(sim.content.underground.dark[0]!.slow, 1);
  });
});

describe('bats', () => {
  function atRoost(sim: Simulation, sneaking = false): Enemy[] {
    const z = lairZone(sim, D, 'roost');
    // south of the roost, out of the wake radius but near enough to stir the lair
    goTo(sim, D, z.x + z.width / 2, z.y + z.height + 8 * T);
    sim.state.player.sneaking = sneaking;
    sim.state.health.invulnerable = 1e9;
    runSeconds(sim, 0.1);
    return actors(sim).filter((a) => a.type === 'enemy.bat');
  }

  it('a flock of 3 to 6 hangs asleep in its roost until the farmer comes near; then all wake at once', () => {
    const sim = game();
    const stirred = record(sim, 'lairStirred');
    const bats = atRoost(sim);
    expect(stirred).toHaveLength(1);
    expect(bats.length).toBeGreaterThanOrEqual(3);
    expect(bats.length).toBeLessThanOrEqual(6);
    expect(bats.every((b) => b.mode === 'roost')).toBe(true);
    expect(new Set(bats.map((b) => b.flock)).size).toBe(1);
    runSeconds(sim, 1);
    expect(bats.every((b) => b.mode === 'roost')).toBe(true);
    const woke = record(sim, 'flockWoke');
    const first = bats[0]!;
    Object.assign(sim.state.player, { x: first.x, y: first.y + 2 * T });
    runSeconds(sim, 0.1);
    expect(woke).toHaveLength(1);
    expect(woke[0]!.count).toBe(bats.length);
    expect(bats.every((b) => b.mode !== 'roost')).toBe(true);
  });

  it('sneaking, he gets twice as close before they wake; a blow on one wakes them all', () => {
    const sim = game();
    const bats = atRoost(sim, true);
    const b = bats[0]!;
    const wake = sim.content.enemies.byId.get('enemy.bat')!.flock!.wake;
    Object.assign(sim.state.player, { x: b.x, y: b.y - 14 + 10 + wake * T * 0.75 });
    runSeconds(sim, 0.2);
    expect(bats.every((q) => q.mode === 'roost')).toBe(true);
    sim.events.emit('playerStrike', { swing: 777, weapon: 'weapon.club', x: b.x, y: b.y - 14, dir: { x: 0, y: -1 }, reach: 30, arc: 360, damage: 0.5, knockback: 0 });
    runSeconds(sim, 0.05);
    expect(bats.every((q) => q.mode !== 'roost')).toBe(true);
  });

  it('the lantern’s light scatters a bat that comes close, and not again for a while', () => {
    const sim = game();
    const bats = atRoost(sim);
    hold(sim, 'tool.lantern', 1, 8);
    const b = bats[0]!;
    const fl = sim.content.enemies.byId.get('enemy.bat')!.flock!;
    const p = sim.state.player;
    const scattered = record(sim, 'enemyScattered');
    Object.assign(b, { mode: 'approach', angry: true, x: p.x + 6, y: p.y + 6, scatterCd: 0 });
    sim.step();
    expect(b.mode).toBe('scatter');
    expect(scattered).toHaveLength(1);
    runSeconds(sim, fl.scatter + 0.05);
    expect(b.mode).not.toBe('scatter');
    Object.assign(b, { mode: 'approach', x: p.x + 6, y: p.y + 6 });
    sim.step();
    expect(b.mode).not.toBe('scatter');
    expect(scattered).toHaveLength(1);
  });

  it('beaten, the roost stays empty until the next day; the Mayor still calls bats that fly at once', () => {
    const sim = game();
    const bats = atRoost(sim);
    for (const b of bats) {
      b.angry = true;
      sim.events.emit('playerStrike', { swing: 900 + b.id, weapon: 'weapon.sword-iron', x: b.x, y: b.y - 14, dir: { x: 0, y: -1 }, reach: 20, arc: 360, damage: 9, knockback: 0 });
    }
    runSeconds(sim, 2);
    expect(actors(sim).filter((a) => a.type === 'enemy.bat' && a.mode !== 'dead')).toHaveLength(0);
    runSeconds(sim, 1);
    expect(actors(sim).filter((a) => a.type === 'enemy.bat')).toHaveLength(0);
    // a bat called by a boss comes out flying, never asleep
    expect(sim.dispatch({ type: 'debugSpawnEnemy', enemy: 'enemy.bat', dx: 40 }).ok).toBe(true);
    runSeconds(sim, 0.5);
    expect(actors(sim).find((a) => a.type === 'enemy.bat')!.mode).not.toBe('roost');
  });
});

describe('spiders and webs', () => {
  it('a web on the floor slows the farmer; a web across a tunnel blocks it', () => {
    const sim = game();
    hold(sim, 'tool.lantern', 1, 8);
    // the web on the main way south (two tiles by two in a tunnel going down)
    const floor = objectsOf(sim, D).find((o) => o.type === 'object.web-floor' && tileOf(o).x === 18)!;
    const down = { x: 0, y: 1 };
    goTo(sim, D, floor.x, floor.y - 5 * T);
    const free = pace(sim, down);
    goTo(sim, D, floor.x, floor.y - 26);
    const webbed = pace(sim, down);
    expect(webbed).toBeLessThan(free * 0.75);
    const tunnel = objectOf(sim, D, 'object.web-tunnel');
    const tt = tileOf(tunnel);
    expect(isBlocked(sim.maps.get(D), tt.x, tt.y)).toBe(true);
    expect(isBlocked(sim.maps.get(D), tt.x - 1, tt.y)).toBe(true);
  });

  it('bare hands cannot tear a web; a lantern burns it, a sword cuts it for silk', () => {
    const sim = game();
    const [a, b] = objectsOf(sim, D).filter((o) => o.type === 'object.web-tunnel');
    const touched = record(sim, 'webTouched');
    const burned = record(sim, 'webBurned');
    goTo(sim, D, a!.x - 8, a!.y + 12);
    sim.dispatch({ type: 'interact', tile: tileOf(a!) });
    expect(touched).toHaveLength(1);
    hold(sim, 'tool.lantern', 1, 8);
    sim.dispatch({ type: 'interact', tile: tileOf(a!) });
    expect(burned).toHaveLength(1);
    expect(objectsOf(sim, D).some((o) => o.id === a!.id)).toBe(false);
    // the sword
    const cut = record(sim, 'webCut');
    goTo(sim, D, b!.x - 8, b!.y + 14);
    sim.events.emit('playerStrike', { swing: 501, weapon: 'weapon.sword-iron', x: b!.x - 8, y: b!.y + 4, dir: { x: 0, y: -1 }, reach: 27, arc: 120, damage: 3, knockback: 0 });
    expect(cut).toHaveLength(1);
    expect(sim.state.inventory.ground.some((g) => g.item === 'product.spider-silk')).toBe(true);
    // a club is no blade
    const floor = objectOf(sim, D, 'object.web-floor');
    sim.events.emit('playerStrike', { swing: 502, weapon: 'weapon.club', x: floor.x, y: floor.y - 4, dir: { x: 0, y: -1 }, reach: 27, arc: 360, damage: 3, knockback: 0 });
    expect(cut).toHaveLength(1);
  });

  it('spiders lurk in their den; a spit webs the farmer (slowed), strong light makes them back off', () => {
    const sim = game();
    const z = lairZone(sim, D, 'spider-den');
    goTo(sim, D, 8 * T + 8, 37 * T + 12);
    runSeconds(sim, 0.1);
    const spiders = actors(sim).filter((a) => a.type === 'enemy.spider' && a.lair === `${D}:spider-den`);
    expect(spiders.length).toBeGreaterThanOrEqual(2);
    expect(spiders.every((s) => s.x >= z.x && s.x <= z.x + z.width)).toBe(true);
    const s = spiders[0]!;
    const p = sim.state.player;
    sim.state.health.invulnerable = 0;
    // the spit: aimed, it flies and webs him
    const def = sim.content.enemies.byId.get('enemy.spider')!;
    const spit = def.attacks.findIndex((a) => a.kind === 'spit');
    Object.assign(s, { x: p.x + 40, y: p.y, mode: 'windup', attackIx: spit, timer: 0.01, angry: true });
    const web = record(sim, 'playerWebbed');
    runSeconds(sim, def.attacks[spit]!.active + 0.1);
    expect(web).toHaveLength(1);
    expect(sim.state.underground.webbed).toBeGreaterThan(0);
    // blessed light close by: it rears back
    hold(sim, 'gear.lantern-blessed', 1, 8);
    Object.assign(s, { x: p.x + 18, y: p.y, mode: 'approach' });
    sim.step();
    expect(s.mode).toBe('recoil');
  });
});

describe('Vâlva Băilor', () => {
  const def = (sim: Simulation) => sim.content.enemies.byId.get(VALVA)!;
  const strike = (sim: Simulation, e: Enemy, swing: number, damage = 2) =>
    sim.events.emit('playerStrike', { swing, weapon: 'weapon.sword-iron', x: e.x, y: e.y - 10, dir: { x: 0, y: -1 }, reach: 60, arc: 360, damage, knockback: 0 });

  /** On the lake shore a few steps from her lantern: she waits there, and the fight begins. */
  function shore(sim: Simulation): Enemy {
    const at = placePosition(sim, 'site.valva')!;
    expect(at.mapId).toBe(D);
    hold(sim, 'gear.lantern-blessed', 1, 8);
    goTo(sim, D, at.x, at.y + 26 + 5 * T);
    sim.state.health.invulnerable = 1e9;
    runSeconds(sim, 1.5);
    const v = actors(sim).find((a) => a.type === VALVA)!;
    expect(v).toBeDefined();
    return v;
  }

  it('waits on the shore of the underground lake: the arena holds water and the fight starts', () => {
    const sim = game();
    const started = record(sim, 'bossStarted');
    const v = shore(sim);
    expect(started).toEqual([{ id: v.id, enemy: VALVA }]);
    const map = sim.maps.get(D);
    const r = def(sim).boss!.arena;
    let water = 0;
    for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (Math.hypot(x, y) <= r && isWater(map, Math.floor(v.homeX / T) + x, Math.floor(v.homeY / T) + y)) water++;
    expect(water).toBeGreaterThan(5);
  });

  it('gold dust blinds the farmer; rocks fall where their shadows lie and hurt him', () => {
    const sim = game();
    const v = shore(sim);
    const p = sim.state.player;
    const blinded = record(sim, 'playerBlinded');
    Object.assign(v, { x: p.x, y: p.y - 30, mode: 'windup', attackIx: -1, timer: 0.01, dir: { x: 0, y: 1 } });
    runSeconds(sim, 0.2);
    expect(blinded).toHaveLength(1);
    expect(sim.state.enemies.blind).toBeGreaterThan(0);
    // rocks: warned, then down; the one on his spot hurts
    const rocks = def(sim).attacks.findIndex((a) => a.kind === 'rocks');
    const warned = record(sim, 'rocksWarned');
    const fell = record(sim, 'rockFell');
    Object.assign(v, { mode: 'windup', attackIx: rocks, timer: 0.01 });
    sim.step();
    sim.step();
    expect(warned).toHaveLength(1);
    expect(warned[0]!.rocks.length).toBeGreaterThan(1);
    expect(fell).toHaveLength(0);
    sim.state.health.invulnerable = 0;
    const hp = sim.state.health.current;
    runSeconds(sim, def(sim).attacks[rocks]!.delay! + 0.1);
    expect(fell.length).toBe(warned[0]!.rocks.length);
    expect(fell.some((f) => f.hit)).toBe(true);
    expect(sim.state.health.current).toBeLessThan(hp);
  });

  it('tired, she sinks into the lake and rises on its shore, where a blow lands in full', () => {
    const sim = game();
    const v = shore(sim);
    const misted = record(sim, 'bossMisted');
    Object.assign(v, { mode: 'tired', timer: 0.01 });
    sim.step();
    expect(v.mode).toBe('mist');
    expect(misted).toHaveLength(1);
    const hp0 = v.hp;
    strike(sim, v, 1);
    expect(v.hp).toBe(hp0);
    runSeconds(sim, def(sim).boss!.mist!.seconds + 0.05);
    expect(v.mode).toBe('emerge');
    const map = sim.maps.get(D);
    const tx = Math.floor(v.x / T);
    const ty = Math.floor((v.y - 1) / T);
    expect([isWater(map, tx + 1, ty), isWater(map, tx - 1, ty), isWater(map, tx, ty + 1), isWater(map, tx, ty - 1)]).toContain(true);
    strike(sim, v, 2);
    expect(hp0 - v.hp).toBeCloseTo(2);
    // later, guarded again
    Object.assign(v, { mode: 'approach' });
    const hp1 = v.hp;
    strike(sim, v, 3);
    expect(hp1 - v.hp).toBeCloseTo(2 * def(sim).boss!.guard);
  });

  it('worn down to half, she rises as a stone toad that hops and slams; tired, she kneels as a woman again', () => {
    const sim = game();
    const v = shore(sim);
    const changed = record(sim, 'bossChanged');
    Object.assign(v, { hp: def(sim).hp * 0.45, mode: 'tired', timer: 0.01 });
    sim.step();
    expect(v.mode).toBe('change');
    const hp = v.hp;
    strike(sim, v, 10);
    expect(v.hp).toBe(hp);
    runSeconds(sim, def(sim).boss!.forms[0]!.change + 0.05);
    expect(v.form).toBe(0);
    expect(changed.at(-1)).toEqual({ id: v.id, enemy: VALVA, form: 0 });
    // the slam: a hop at the farmer and a landing that hurts round it
    const p = sim.state.player;
    const slammed = record(sim, 'bossSlammed');
    Object.assign(v, { x: p.x, y: p.y - 50, mode: 'windup', attackIx: -1, timer: 0.01, series: 1 });
    sim.state.health.invulnerable = 0;
    const life = sim.state.health.current;
    runSeconds(sim, def(sim).boss!.forms[0]!.attack.active + 0.1);
    expect(slammed).toHaveLength(1);
    expect(sim.state.health.current).toBeLessThan(life);
    // that was its series: tired, back in her first form
    expect(v.mode).toBe('tired');
    expect(v.form).toBeUndefined();
    expect(changed.at(-1)).toEqual({ id: v.id, enemy: VALVA, form: null });
  });

  it('calmed, she lets the miners go: the moonstone, gold nuggets and the chapter’s last page', () => {
    const sim = game();
    const v = shore(sim);
    const done = record(sim, 'chapterCompleted');
    Object.assign(v, { mode: 'tired', timer: 9, hp: 1 });
    strike(sim, v, 20);
    expect(v.mode).toBe('calm');
    expect(countOf(sim.state.inventory.slots, 'item.moonstone')).toBe(1);
    expect(countOf(sim.state.inventory.slots, 'item.gold-nugget')).toBe(5);
    expect(sim.state.story.pages).toContain('page.valva');
    expect(sim.state.story.bosses).toContain(VALVA);
    expect(done).toEqual([{ chapter: 'chapter.deep-cave' }]);
    runSeconds(sim, def(sim).boss!.fade! + 0.2);
    expect(actors(sim).some((a) => a.type === VALVA)).toBe(false);
    // she does not come back
    runSeconds(sim, 1);
    expect(actors(sim).some((a) => a.type === VALVA)).toBe(false);
  });
});

describe('saves', () => {
  it('round trip: the broken rock fall, a burned web, the farmer below and the boss beaten stay so', () => {
    const sim = game();
    const rock = objectOf(sim, C, 'object.rock-fall');
    goTo(sim, C, rock.x - 8, rock.y + 12);
    hold(sim, 'tool.pickaxe-iron');
    for (let i = 0; i < 4 && objectsOf(sim, C).some((o) => o.type === 'object.rock-fall'); i++) swing(sim, tileOf(rock));
    const web = objectOf(sim, D, 'object.web-tunnel');
    goTo(sim, D, web.x - 8, web.y + 12);
    hold(sim, 'tool.lantern', 1, 8);
    sim.dispatch({ type: 'interact', tile: tileOf(web) });
    sim.state.story.bosses.push(VALVA);
    const { sim: b, warnings } = loadSavedGame(loadContent(), maps(), JSON.parse(JSON.stringify(serializeGame(sim))));
    expect(warnings).toEqual([]);
    expect(b.state.player.mapId).toBe(D);
    expect(objectsOf(b, C).some((o) => o.type === 'object.rock-fall')).toBe(false);
    expect(objectsOf(b, D).some((o) => o.id === web.id)).toBe(false);
    expect(b.state.story.bosses).toContain(VALVA);
  });

  it('a save from before the deep cave loads: no underground state, the rock fall and the hole appear in its cave', () => {
    const sim = game();
    const save = JSON.parse(JSON.stringify(serializeGame(sim))) as { global: Record<string, Record<string, unknown>> };
    delete save.global.underground;
    delete save.global.enemies!.lairs;
    delete save.global.enemies!.rocks;
    delete save.global.enemies!.blind;
    const { sim: b, warnings } = loadSavedGame(loadContent(), maps(), save);
    expect(warnings).toEqual([]);
    expect(b.state.underground.webbed).toBe(0);
    expect(objectsOf(b, C).some((o) => o.type === 'object.rock-fall')).toBe(true);
    expect(objectsOf(b, C).some((o) => o.type === 'object.deep-hole')).toBe(true);
    b.step();
  });
});
