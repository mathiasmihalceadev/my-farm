import { describe, expect, it } from 'vitest';
import { loadContent } from '../../src/content';
import { countOf, createSimulation, generateRegion, loadSavedGame, objectsOf, placePosition, serializeGame, type Simulation, type TilesetJson } from '../../src/sim';
import { RegionShape } from '../../src/sim/systems/worldgen';
import { caveSource, farmSource, hold, interact, readAsset, record, runSeconds, standOn, swing } from './helpers';

const C = 'map.codru';
const content = loadContent();
const tileset = readAsset('tilesets/ground.json') as TilesetJson;
const codru = generateRegion(content, C, 5, tileset);
const shape = new RegionShape(content.regions.get(C)!, content.biomes.get('biome.codru')!, 5);

function game(): Simulation {
  const sim = createSimulation(loadContent(), [farmSource(), codru, caveSource()], 5);
  sim.step();
  sim.step();
  return sim;
}

function inCodru(sim: Simulation, x: number, y: number, facing: 'down' | 'up' | 'left' | 'right' = 'up'): void {
  sim.state.player.mapId = C;
  standOn(sim, x, y, facing);
}

/** Tile of a place's object (its anchor's tile). */
function placeTile(sim: Simulation, id: string): { x: number; y: number } {
  const p = placePosition(sim, id)!;
  return { x: Math.floor(p.x / 16), y: Math.floor((p.y - 1) / 16) };
}

describe('the journal', () => {
  it('a new game starts with the first page, unread until it is opened', () => {
    const sim = game();
    expect(sim.state.story.pages).toEqual(['page.leaving']);
    expect(sim.state.story.unread).toEqual(['page.leaving']);
    expect(sim.dispatch({ type: 'readPage', page: 'page.leaving' }).ok).toBe(true);
    expect(sim.state.story.unread).toEqual([]);
    expect(sim.dispatch({ type: 'readPage', page: 'page.bear' })).toEqual({ ok: false, reason: 'unknownPage' });
  });

  it('a page given as a reward goes into the journal, not into a slot, and only once', () => {
    const sim = game();
    const found = record(sim, 'pageFound');
    sim.dispatch({ type: 'debugGiveItems', items: [{ item: 'page.stana', count: 1 }] });
    sim.dispatch({ type: 'debugGiveItems', items: [{ item: 'page.stana', count: 1 }] });
    expect(found).toEqual([{ page: 'page.stana', chapter: 'chapter.journal', quiet: false }]);
    expect(countOf(sim.state.inventory.slots, 'page.stana')).toBe(0);
    expect(sim.state.story.unread).toContain('page.stana');
  });

  it('an old save without a journal gets the pages of the places it had already found', () => {
    const sim = game();
    sim.state.places.visited.push('site.stana');
    const save = serializeGame(sim) as { global: Record<string, unknown> };
    delete save.global.story;
    const { sim: b } = loadSavedGame(loadContent(), [farmSource(), codru, caveSource()], save);
    expect(b.state.story.pages).toEqual(['page.leaving', 'page.stana']);
  });
});

describe('the swamp and the east bank', () => {
  it('the swamp crosses the whole east bank in an unbroken strip; the bridge, the hunter\'s house and the den lie in order', () => {
    for (let x = 0; x < shape.width; x++) {
      const band = shape.swampBand(x)!;
      // any column east of the stream at the strip's middle row is swamp from top to bottom
      const mid = Math.round((band.top + band.bottom) / 2);
      if (!shape.eastOfStream(x, mid) || x >= shape.width - 1) continue;
      for (let y = band.top; y <= band.bottom; y++) if (shape.eastOfStream(x, y)) expect(shape.isSwamp(x, y)).toBe(true);
    }
    const sim = game();
    const bridge = placeTile(sim, 'site.bridge');
    const house = placeTile(sim, 'site.east-house');
    const den = placeTile(sim, 'site.bear-den');
    expect(bridge.y).toBeGreaterThan(shape.swampBand(bridge.x)!.bottom);
    expect(shape.eastOfStream(house.x, house.y) && house.y > shape.swampBand(house.x)!.bottom).toBe(true);
    expect(shape.beyondSwamp(den.x, den.y)).toBe(true);
  });

  it('without swamp boots the farmer stops at the swamp; with them he wades in', () => {
    const sim = game();
    // a column where dry ground meets the strip from the south
    let at: { x: number; y: number } | null = null;
    for (let x = shape.width - 20; x > shape.width / 2 && !at; x--) {
      const band = shape.swampBand(x)!;
      const y = band.bottom + 1;
      if (shape.eastOfStream(x, y) && !shape.isSwamp(x, y) && !sim.maps.get(C).blocked[y * shape.width + x] && !sim.maps.get(C).blocked[(y + 1) * shape.width + x])
        at = { x, y: y + 1 };
    }
    expect(at).not.toBeNull();
    const blocked = record(sim, 'swampBlocked');
    inCodru(sim, at!.x, at!.y);
    const walkUp = (s: number) => {
      sim.dispatch({ type: 'move', dir: { x: 0, y: -1 } });
      runSeconds(sim, s);
      sim.dispatch({ type: 'move', dir: { x: 0, y: 0 } });
    };
    walkUp(1.5);
    const top = (at!.y - 1) * 16; // the swamp's bottom row ends here
    expect(sim.state.player.y).toBeGreaterThanOrEqual(top);
    expect(blocked.length).toBeGreaterThan(0);
    sim.dispatch({ type: 'debugGiveItems', items: [{ item: 'gear.swamp-boots', count: 1 }] });
    walkUp(1);
    expect(sim.state.player.y).toBeLessThan(top - 8);
  });
});

describe('barriers', () => {
  it('a ring of thorns closes round the old oak; a plain sickle bounces off, a copper one cuts through', () => {
    const sim = game();
    const oak = placePosition(sim, 'site.oak')!;
    const thorns = objectsOf(sim, C).filter((o) => o.type === 'object.thorn-hedge');
    expect(thorns.length).toBeGreaterThan(20);
    for (const t of thorns) expect(Math.abs(Math.hypot(t.x - oak.x, t.y - oak.y) / 16 - 5)).toBeLessThan(1.6);
    const t = thorns[0]!;
    const tile = { x: Math.floor(t.x / 16), y: Math.floor((t.y - 1) / 16) };
    inCodru(sim, tile.x, tile.y + 1, 'up');
    const resisted = record(sim, 'obstacleResisted');
    hold(sim, 'tool.scythe');
    swing(sim, tile);
    expect(resisted).toHaveLength(1);
    expect(content.obstacles.get('object.thorn-hedge')!.hint).toBe('notice.thornsNeedCopper');
    hold(sim, 'tool.scythe-copper');
    swing(sim, tile);
    swing(sim, tile);
    expect(objectsOf(sim, C).some((o) => o.type === 'object.thorn-hedge' && o.x === t.x && o.y === t.y)).toBe(false);
  });

  it('the hunter\'s house gives the swamp boots and a page once', () => {
    const sim = game();
    const h = placeTile(sim, 'site.east-house');
    inCodru(sim, h.x, h.y + 1, 'up');
    expect(interact(sim, h).ok).toBe(true);
    expect(countOf(sim.state.inventory.slots, 'gear.swamp-boots')).toBe(1);
    expect(sim.state.story.pages).toContain('page.east-house');
  });
});

describe('spots to search', () => {
  it('nearly every square of the Codru has one; searching gives something once', () => {
    const sim = game();
    const spots = objectsOf(sim, C).filter((o) => o.spot);
    expect(spots.length).toBeGreaterThan(110);
    const squares = new Set(spots.map((o) => o.square));
    expect(squares.size).toBe(spots.length);
    const s = spots.find((o) => o.spot === 'spot.stones')!;
    const tile = { x: Math.floor(s.x / 16), y: Math.floor((s.y - 1) / 16) };
    inCodru(sim, tile.x, tile.y + 1, 'up');
    const found = record(sim, 'spotSearched');
    const empty = record(sim, 'spotEmpty');
    expect(interact(sim, tile).ok).toBe(true);
    expect(found).toHaveLength(1);
    expect(found[0]!.items.length).toBeGreaterThan(0);
    interact(sim, tile);
    expect(empty).toHaveLength(1);
  });

  it('the lost page hides in exactly one hollow tree, the same after loading', { timeout: 30_000 }, () => {
    const sim = game();
    const hollows = objectsOf(sim, C).filter((o) => o.spot === 'spot.hollow');
    const search = (s: Simulation, o: (typeof hollows)[number]) => {
      const tile = { x: Math.floor(o.x / 16), y: Math.floor((o.y - 1) / 16) };
      inCodru(s, tile.x, tile.y + 1, 'up');
      interact(s, tile);
    };
    const loaded = loadSavedGame(loadContent(), [farmSource(), codru, caveSource()], serializeGame(sim)).sim;
    const whereIn = (s: Simulation) => {
      let at = -1;
      hollows.forEach((o, i) => {
        search(s, o);
        if (at < 0 && s.state.story.pages.includes('page.lost')) at = i;
      });
      return at;
    };
    const here = whereIn(sim);
    expect(here).toBeGreaterThanOrEqual(0);
    expect(sim.state.story.pages.filter((p) => p === 'page.lost')).toHaveLength(1);
    // the loaded game finds it in the same tree
    expect(whereIn(loaded)).toBe(here);
  });
});

describe('the Old Bear', () => {
  function atDen(sim: Simulation) {
    const den = placePosition(sim, 'site.bear-den')!;
    sim.state.player.mapId = C;
    Object.assign(sim.state.player, { x: den.x, y: den.y + 26 + 6 * 16, facing: 'up' });
    sim.state.time.minute = 12 * 60;
    runSeconds(sim, 0.2);
    return den;
  }
  const bear = (sim: Simulation) => sim.state.enemies.actors.find((a) => a.type === 'enemy.old-bear')!;

  it('waits at its den; the fight starts in its arena and a blow barely hurts it until it tires', () => {
    const sim = game();
    const started = record(sim, 'bossStarted');
    atDen(sim);
    const b = bear(sim);
    expect(b).toBeDefined();
    runSeconds(sim, 0.5);
    expect(started).toHaveLength(1);
    sim.state.health.invulnerable = 999;
    const hp = b.hp;
    // a hit from the club outside its rest: a fifth of the damage
    b.mode = 'approach';
    sim.events.emit('playerStrike', { swing: 9001, weapon: 'weapon.club', x: b.x, y: b.y - 15, dir: { x: 0, y: -1 }, reach: 60, arc: 360, damage: 2, knockback: 0 });
    expect(hp - b.hp).toBeCloseTo(0.4);
    b.mode = 'tired';
    b.timer = 2;
    sim.events.emit('playerStrike', { swing: 9002, weapon: 'weapon.club', x: b.x, y: b.y - 15, dir: { x: 0, y: -1 }, reach: 60, arc: 360, damage: 2, knockback: 0 });
    expect(hp - b.hp).toBeCloseTo(2.4);
  });

  it('tires after a series of attacks', () => {
    const sim = game();
    const tired = record(sim, 'bossTired');
    atDen(sim);
    sim.state.health.invulnerable = 999;
    runSeconds(sim, 15);
    expect(tired.length).toBeGreaterThan(0);
  });

  it('fainting in its arena sends the farmer back to where the fight began, whole, and the day goes on', () => {
    const sim = game();
    atDen(sim);
    runSeconds(sim, 0.5);
    const b = bear(sim);
    const day = sim.state.time.day;
    const start = { ...b.retryAt! };
    sim.state.health.current = 1;
    sim.state.health.invulnerable = 0;
    b.mode = 'attack';
    b.attackIx = -1;
    b.dir = { x: 0, y: 1 };
    b.timer = 0.5;
    Object.assign(b, { x: sim.state.player.x, y: sim.state.player.y });
    runSeconds(sim, 0.3);
    expect(sim.state.time.day).toBe(day);
    expect(sim.state.health.current).toBe(sim.state.health.max);
    expect({ x: sim.state.player.x, y: sim.state.player.y }).toEqual(start);
    expect(b.hp).toBe(content.enemies.byId.get('enemy.old-bear')!.hp);
  });

  it('beaten, it calms down: the bow, arrows, its claw and the last page; the chapter is done and it never comes back', () => {
    const sim = game();
    const done = record(sim, 'chapterCompleted');
    atDen(sim);
    runSeconds(sim, 0.5);
    const b = bear(sim);
    b.mode = 'tired';
    b.timer = 5;
    b.hp = 1;
    sim.events.emit('playerStrike', { swing: 9003, weapon: 'weapon.club', x: b.x, y: b.y - 15, dir: { x: 0, y: -1 }, reach: 60, arc: 360, damage: 2, knockback: 0 });
    expect(b.mode).toBe('calm');
    expect(countOf(sim.state.inventory.slots, 'weapon.bow')).toBe(1);
    expect(countOf(sim.state.inventory.slots, 'item.arrow')).toBe(20);
    expect(countOf(sim.state.inventory.slots, 'product.bear-claw')).toBe(1);
    expect(sim.state.story.pages).toContain('page.bear');
    expect(sim.state.story.bosses).toEqual(['enemy.old-bear']);
    expect(done).toEqual([{ chapter: 'chapter.east-bank' }]);
    sim.dispatch({ type: 'debugTravel', mapId: 'map.farm' });
    runSeconds(sim, 0.2);
    atDen(sim);
    expect(sim.state.enemies.actors.some((a) => a.type === 'enemy.old-bear')).toBe(false);
  });

  it('the bow shoots arrows and uses them up', () => {
    const sim = game();
    inCodru(sim, 40, 300, 'right');
    hold(sim, 'weapon.bow');
    sim.state.inventory.slots[5] = { item: 'item.arrow', count: 3 };
    expect(sim.dispatch({ type: 'attack', dir: { x: 1, y: 0 } }).ok).toBe(true);
    expect(sim.state.combat.projectiles).toHaveLength(1);
    expect(countOf(sim.state.inventory.slots, 'item.arrow')).toBe(2);
  });
});
