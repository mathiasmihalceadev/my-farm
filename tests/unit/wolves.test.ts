import { describe, expect, it } from 'vitest';
import { loadContent } from '../../src/content';
import { countOf, createSimulation, generateRegion, loadSavedGame, serializeGame, type Enemy, type Simulation, type TilesetJson } from '../../src/sim';
import { RegionShape } from '../../src/sim/systems/worldgen';
import { asciiMap, caveSource, farmSource, hold, readAsset, record, runSeconds, simOn, standOn, testContent } from './helpers';

const OPEN = ['#'.repeat(44), ...Array.from({ length: 30 }, () => '#' + '.'.repeat(42) + '#'), '#'.repeat(44)];

function arena(x = 22, y = 16): Simulation {
  const sim = simOn(OPEN);
  standOn(sim, x, y, 'right');
  sim.state.wildlife.actors = [];
  // the farmer is untouchable unless a test says otherwise
  sim.state.health.invulnerable = 1e9;
  sim.step();
  return sim;
}

const actors = (sim: Simulation) => sim.state.enemies.actors;
const pack = (sim: Simulation, lead: Enemy) => actors(sim).filter((e) => e.id === lead.id || e.leader === lead.id);

function spawnPack(sim: Simulation, dx = 64, dy = 0): Enemy {
  expect(sim.dispatch({ type: 'debugSpawnEnemy', enemy: 'enemy.wolf-leader', dx, dy }).ok).toBe(true);
  return actors(sim).find((e) => e.type === 'enemy.wolf-leader')!;
}

const centreDist = (sim: Simulation, e: Enemy) => {
  const def = sim.content.enemies.byId.get(e.type)!;
  const p = sim.state.player;
  return Math.hypot(e.x - p.x, e.y - def.radius - (p.y - 10));
};

describe('the wolf pack', () => {
  const content = loadContent();
  const tileset = readAsset('tilesets/ground.json') as TilesetJson;
  const codru = generateRegion(content, 'map.codru', 5, tileset);

  function codruGame(): Simulation {
    const sim = createSimulation(loadContent(), [farmSource(), codru, caveSource()], 5);
    // only wolves this time
    for (const d of sim.content.enemies.byId.values()) if (d.id !== 'enemy.wolf-leader') d.weight = 0;
    sim.step();
    sim.dispatch({ type: 'debugTravel', mapId: 'map.codru' });
    sim.state.health.invulnerable = 1e9;
    return sim;
  }

  /** A free spot in the given zone at least `from` tiles from the way in (or within `within` tiles of it). */
  function goTo(sim: Simulation, zones: string[], from: number, within = Infinity): boolean {
    const map = sim.maps.get('map.codru');
    const region = sim.content.regions.get('map.codru')!;
    const shape = new RegionShape(region, sim.content.biomes.get(region.biome)!, 5);
    const entry = map.zones.find((z) => z.name === region.entry.entryZone)!;
    for (let y = 10; y < map.height - 10; y += 3)
      for (let x = 10; x < map.width - 10; x += 3) {
        const d = Math.hypot(x * 16 - entry.x, y * 16 - entry.y) / 16;
        if (d < from || d > within || map.blocked[y * map.width + x] || !zones.includes(shape.zone(x, y) ?? '')) continue;
        if (sim.dispatch({ type: 'debugTeleport', x: x * 16 + 8, y: y * 16 + 12 }).ok) return true;
      }
    return false;
  }

  it('comes together at night deep in the forest, never by day nor near the way in', () => {
    const sim = codruGame();
    expect(goTo(sim, ['deep'], 90)).toBe(true);
    sim.state.time.minute = 11 * 60;
    runSeconds(sim, 60);
    expect(actors(sim)).toHaveLength(0);
    sim.state.time.minute = 21 * 60 + 30;
    for (let i = 0; i < 150 * 60 && !actors(sim).length; i++) sim.step();
    const lead = actors(sim).find((e) => e.type === 'enemy.wolf-leader');
    expect(lead).toBeDefined();
    const members = actors(sim).filter((e) => e.leader === lead!.id);
    expect(members.length).toBeGreaterThanOrEqual(2);
    expect(members.length).toBeLessThanOrEqual(3);
    for (const m of members) {
      expect(m.type).toBe('enemy.wolf');
      expect(Math.hypot(m.x - lead!.x, m.y - lead!.y)).toBeLessThan(48);
    }
    // near the way in, at night: nothing
    const near = codruGame();
    expect(goTo(near, ['forest', 'deep', 'clearing', 'thicket'], 26, 40)).toBe(true);
    near.state.time.minute = 21 * 60 + 30;
    runSeconds(near, 90);
    expect(actors(near).filter((e) => e.type.startsWith('enemy.wolf'))).toHaveLength(0);
  });

  it('howls, circles the farmer at a distance and only one of them lunges at a time', () => {
    const sim = arena();
    const howls = record(sim, 'packHowl');
    const attacks = record(sim, 'enemyAttack');
    const lead = spawnPack(sim);
    const ring = sim.content.enemies.byId.get('enemy.wolf-leader')!.pack!.circle;
    expect(pack(sim, lead).length).toBeGreaterThanOrEqual(3);
    const circling = new Map<number, number>();
    let most = 0;
    let checked = 0;
    for (let i = 0; i < 20 * 60; i++) {
      sim.step();
      const wolves = pack(sim, lead);
      most = Math.max(most, wolves.filter((e) => e.mode === 'approach' || e.mode === 'windup' || e.mode === 'attack').length);
      for (const w of wolves) {
        circling.set(w.id, w.mode === 'circle' ? (circling.get(w.id) ?? 0) + 1 / 60 : 0);
        if ((circling.get(w.id) ?? 0) < 2) continue;
        const d = centreDist(sim, w);
        expect(d).toBeGreaterThan(ring[0] - 14);
        expect(d).toBeLessThan(ring[1] + 14);
        checked++;
      }
    }
    expect(howls.length).toBeGreaterThanOrEqual(1);
    expect(howls[0]!.formed).toBe(true);
    expect(checked).toBeGreaterThan(100);
    expect(most).toBe(1);
    expect(new Set(attacks.map((a) => a.id)).size).toBeGreaterThanOrEqual(2);
  });

  it('a hurt wolf makes the leader howl; when the leader falls the rest flee and the pack is routed', () => {
    const sim = arena();
    const lead = spawnPack(sim, 40);
    runSeconds(sim, 1.5);
    const howls = record(sim, 'packHowl');
    const routed = record(sim, 'packRouted');
    const killed = record(sim, 'enemyKilled');
    const def = sim.content.enemies.byId.get('enemy.wolf-leader')!;
    const p = sim.state.player;
    // the others well away, the leader right in front, with one blow left
    for (const m of pack(sim, lead)) if (m !== lead) Object.assign(m, { x: p.x - 120, y: p.y, mode: 'circle' });
    lead.howlIn = 0;
    Object.assign(lead, { x: p.x + 18, y: p.y + def.radius - 10, mode: 'circle', hp: 1, knock: null });
    hold(sim, 'weapon.club');
    sim.dispatch({ type: 'attack', dir: { x: 1, y: 0 } });
    runSeconds(sim, 0.4);
    expect(killed.map((k) => k.enemy)).toContain('enemy.wolf-leader');
    expect(routed).toHaveLength(1);
    expect(routed[0]!.fled).toBe(pack(sim, lead).filter((m) => m !== lead).length);
    expect(routed[0]!.fled).toBeGreaterThanOrEqual(2);
    for (const m of actors(sim).filter((e) => e.leader === lead.id)) expect(m.mode).toBe('leave');
    const before = Math.min(...actors(sim).filter((e) => e.leader === lead.id).map((m) => Math.hypot(m.x - p.x, m.y - p.y)));
    runSeconds(sim, 1.5);
    const left = actors(sim).filter((e) => e.leader === lead.id);
    for (const m of left) expect(Math.hypot(m.x - p.x, m.y - p.y)).toBeGreaterThan(before);
    // a wolf of a living pack, hurt: the leader howls
    const sim2 = arena();
    const lead2 = spawnPack(sim2, 40);
    runSeconds(sim2, 1.5);
    lead2.howlIn = 0;
    const howls2 = record(sim2, 'packHowl');
    const m2 = actors(sim2).find((e) => e.leader === lead2.id)!;
    Object.assign(m2, { x: sim2.state.player.x + 18, y: sim2.state.player.y - 2, mode: 'circle', hp: 5, knock: null });
    hold(sim2, 'weapon.club');
    sim2.dispatch({ type: 'attack', dir: { x: 1, y: 0 } });
    runSeconds(sim2, 0.3);
    expect(howls2.some((h) => !h.formed && h.id === lead2.id)).toBe(true);
    expect(howls.length).toBe(0);
  });

  it('the leader drops a pelt and fangs', () => {
    const sim = arena();
    const lead = spawnPack(sim, 40);
    const killed = record(sim, 'enemyKilled');
    const p = sim.state.player;
    const def = sim.content.enemies.byId.get('enemy.wolf-leader')!;
    for (const m of pack(sim, lead)) if (m !== lead) Object.assign(m, { x: p.x - 140, y: p.y });
    Object.assign(lead, { x: p.x + 18, y: p.y + def.radius - 10, mode: 'circle', hp: 1, knock: null });
    hold(sim, 'weapon.club');
    sim.dispatch({ type: 'attack', dir: { x: 1, y: 0 } });
    runSeconds(sim, 0.4);
    const k = killed.find((e) => e.enemy === 'enemy.wolf-leader')!;
    expect(k).toBeDefined();
    sim.state.enemies.actors = [];
    Object.assign(sim.state.player, { x: k.x, y: k.y });
    runSeconds(sim, 0.6);
    expect(countOf(sim.state.inventory.slots, 'product.wolf-pelt')).toBe(1);
    expect(countOf(sim.state.inventory.slots, 'product.wolf-fang')).toBeGreaterThanOrEqual(1);
  });

  it('a pack in the middle of a fight survives a save and goes on the same', () => {
    const a = arena();
    spawnPack(a);
    runSeconds(a, 3);
    const { sim: b, warnings } = loadSavedGame(testContent(), [asciiMap(OPEN)], JSON.stringify(serializeGame(a)));
    expect(warnings).toEqual([]);
    expect(b.state.enemies).toEqual(a.state.enemies);
    for (const s of [a, b]) runSeconds(s, 3);
    expect(b.state.enemies).toEqual(a.state.enemies);
  });
});

describe('the spiriduș', () => {
  function thiefGame(x = 22, y = 16): Simulation {
    const sim = arena(x, y);
    sim.state.inventory.slots = sim.state.inventory.slots.map(() => null);
    hold(sim, 'tool.hoe', 1, 2);
    hold(sim, 'item.wood', 12, 1);
    hold(sim, 'weapon.club', 1, 0);
    return sim;
  }
  const spawnThief = (sim: Simulation, dx: number, dy = 0) => {
    expect(sim.dispatch({ type: 'debugSpawnEnemy', enemy: 'enemy.spiridus', dx, dy }).ok).toBe(true);
    return actors(sim).find((e) => e.type === 'enemy.spiridus')!;
  };

  it('sneaks up and steals a stack that is not a tool or a weapon, then runs', () => {
    const sim = thiefGame();
    const stolen = record(sim, 'itemStolen');
    const alerted = record(sim, 'enemyAlerted');
    const t = spawnThief(sim, 48);
    for (let i = 0; i < 6 * 60 && !stolen.length; i++) sim.step();
    expect(stolen).toEqual([{ id: t.id, enemy: 'enemy.spiridus', item: 'item.wood', count: 12 }]);
    expect(alerted).toHaveLength(0);
    expect(countOf(sim.state.inventory.slots, 'item.wood')).toBe(0);
    expect(countOf(sim.state.inventory.slots, 'tool.hoe')).toBe(1);
    expect(countOf(sim.state.inventory.slots, 'weapon.club')).toBe(1);
    expect(t.mode).toBe('leave');
    expect(t.stolen).toEqual({ item: 'item.wood', count: 12 });
    // nothing it may take: it takes nothing
    const bare = arena();
    bare.state.inventory.slots = bare.state.inventory.slots.map(() => null);
    hold(bare, 'tool.hoe', 1, 0);
    const none = record(bare, 'itemStolen');
    spawnThief(bare, 48);
    runSeconds(bare, 4);
    expect(none).toHaveLength(0);
    expect(countOf(bare.state.inventory.slots, 'tool.hoe')).toBe(1);
  });

  it('hit once, it gives the stack back with a bonus and vanishes', () => {
    const sim = thiefGame();
    const stolen = record(sim, 'itemStolen');
    const caught = record(sim, 'thiefCaught');
    const killed = record(sim, 'enemyKilled');
    const t = spawnThief(sim, 48);
    for (let i = 0; i < 6 * 60 && !stolen.length; i++) sim.step();
    const money = sim.state.economy.money;
    const p = sim.state.player;
    Object.assign(t, { x: p.x + 16, y: p.y - 2 });
    sim.state.inventory.selected = 0;
    sim.dispatch({ type: 'attack', dir: { x: 1, y: 0 } });
    runSeconds(sim, 0.3);
    expect(caught).toHaveLength(1);
    expect(caught[0]).toMatchObject({ item: 'item.wood', count: 12 });
    expect(caught[0]!.money).toBeGreaterThan(0);
    expect(sim.state.economy.money).toBe(money + caught[0]!.money);
    expect(countOf(sim.state.inventory.slots, 'item.wood')).toBe(12);
    expect(killed.map((k) => k.enemy)).toContain('enemy.spiridus');
    runSeconds(sim, 1.5);
    expect(actors(sim)).toHaveLength(0);
  });

  it('cornered, it gives up as well', () => {
    const sim = simOn(['##########', '##########', '#........#', '##########', '##########']);
    standOn(sim, 2, 2, 'left');
    sim.state.health.invulnerable = 1e9;
    sim.state.inventory.slots = sim.state.inventory.slots.map(() => null);
    sim.step();
    const caught = record(sim, 'thiefCaught');
    const t = spawnThief(sim, -16);
    Object.assign(t, { x: 1 * 16 + 8, y: 2 * 16 + 12, mode: 'leave', stolen: { item: 'item.wood', count: 5 } });
    runSeconds(sim, 1.5);
    expect(caught).toHaveLength(1);
    expect(countOf(sim.state.inventory.slots, 'item.wood')).toBe(5);
  });

  it('if it gets away, the stack is gone', () => {
    const sim = thiefGame(4, 16);
    const stolen = record(sim, 'itemStolen');
    const escaped = record(sim, 'thiefEscaped');
    const t = spawnThief(sim, 40);
    for (let i = 0; i < 6 * 60 && !stolen.length; i++) sim.step();
    expect(stolen).toHaveLength(1);
    // the farmer stands still and it runs off across the clearing
    Object.assign(t, { x: 30 * 16, y: 16 * 16 });
    runSeconds(sim, 6);
    expect(escaped).toEqual([{ id: t.id, enemy: 'enemy.spiridus', item: 'item.wood', count: 12 }]);
    expect(actors(sim)).toHaveLength(0);
    expect(countOf(sim.state.inventory.slots, 'item.wood')).toBe(0);
  });
});

describe('rare enemies and boss fights', () => {
  const content = loadContent();
  const tileset = readAsset('tilesets/ground.json') as TilesetJson;
  const codru = generateRegion(content, 'map.codru', 5, tileset);

  /** The Codru with only the spiriduș coming out on its own. */
  function thievesOnly(): Simulation {
    const sim = createSimulation(loadContent(), [farmSource(), codru, caveSource()], 5);
    for (const d of sim.content.enemies.byId.values()) if (d.id !== 'enemy.spiridus') d.weight = 0;
    sim.step();
    sim.dispatch({ type: 'debugTravel', mapId: 'map.codru' });
    sim.state.health.invulnerable = 1e9;
    sim.state.inventory.slots[8] = null;
    return sim;
  }

  it('a spiriduș comes alone and seldom, even where nothing else lives', () => {
    const sim = thievesOnly();
    const map = sim.maps.get('map.codru');
    // deep in the forest, far from the way in
    let placed = false;
    for (let y = 20; y < map.height - 20 && !placed; y += 5)
      for (let x = 20; x < map.width - 20 && !placed; x += 5) {
        if (map.blocked[y * map.width + x] || map.swamp[y * map.width + x]) continue;
        if (Math.hypot(x - map.width / 2, y - 20) < 60) continue;
        placed = sim.dispatch({ type: 'debugTeleport', x: x * 16 + 8, y: y * 16 + 12 }).ok;
      }
    expect(placed).toBe(true);
    let most = 0;
    const ids = new Set<number>();
    for (let i = 0; i < 180 * 60; i++) {
      sim.step();
      const thieves = sim.state.enemies.actors.filter((e) => e.type === 'enemy.spiridus');
      for (const t of thieves) ids.add(t.id);
      most = Math.max(most, thieves.length);
    }
    const seen = ids.size;
    expect(most).toBeLessThanOrEqual(1);
    // a spawn is tried every 5 s (36 tries); far fewer of them bring a thief
    expect(seen).toBeLessThan(18);
  });

  it('nothing else comes out while a boss fight is on', () => {
    const sim = thievesOnly();
    expect(sim.dispatch({ type: 'debugGoToPlace', place: 'site.bear-den' }).ok).toBe(true);
    sim.state.player.y += 16 * 5;
    for (let i = 0; i < 10 * 60 && !sim.state.enemies.actors.some((e) => e.fight); i++) sim.step();
    expect(sim.state.enemies.actors.some((e) => e.type === 'enemy.old-bear' && e.fight)).toBe(true);
    for (const d of sim.content.enemies.byId.values()) if (d.id === 'enemy.spiridus') d.chance = 1;
    for (let i = 0; i < 60 * 60; i++) {
      sim.step();
      sim.state.health.current = sim.state.health.max;
    }
    expect(sim.state.enemies.actors.filter((e) => e.type === 'enemy.spiridus')).toHaveLength(0);
  });

  it('the den has an open glade in front where the fight can happen', () => {
    const sim = thievesOnly();
    const at = sim.state.places.at['site.bear-den']!;
    const den = sim.state.world.maps[at.mapId]!.objects.find((o) => o.id === at.objectId)!;
    const near = sim.state.world.maps[at.mapId]!.objects.filter((o) => o.id !== den.id && o.y > den.y && Math.abs(o.x - den.x) <= 48 && o.y - den.y <= 64);
    expect(near.map((o) => o.type)).toEqual([]);
  });
});
