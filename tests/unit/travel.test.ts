import { describe, expect, it } from 'vitest';
import { loadContent } from '../../src/content';
import { createSimulation, generateRegion, loadSavedGame, objectAt, serializeGame, type Simulation, type TilesetJson } from '../../src/sim';
import { farmSource, hold, nextDay, readAsset, record, runSeconds, standOn, swing } from './helpers';

const content = loadContent();
const tileset = readAsset('tilesets/ground.json') as TilesetJson;
const world = (seed: number) => [farmSource(), generateRegion(content, 'map.codru', seed, tileset)];
const zone = (sim: Simulation, mapId: string, name: string) => sim.maps.get(mapId).zones.find((z) => z.name === name)!;
const tileOf = (sim: Simulation) => ({ x: Math.floor(sim.state.player.x / 16), y: Math.floor((sim.state.player.y - 1) / 16) });

/** Walks in a direction for some seconds. */
function walk(sim: Simulation, dir: { x: number; y: number }, seconds: number): void {
  sim.dispatch({ type: 'move', dir });
  runSeconds(sim, seconds);
  sim.dispatch({ type: 'move', dir: { x: 0, y: 0 } });
}

describe('travel between the farm and the Codru', () => {
  it('the north trail leads into the Codru, and its south exit leads back', () => {
    const sim = createSimulation(content, world(3), 3);
    const changes = record(sim, 'mapChanged');
    const exit = zone(sim, 'map.farm', 'trail-north');
    standOn(sim, exit.x / 16, exit.y / 16 + 2, 'up');
    walk(sim, { x: 0, y: -1 }, 1.5);
    expect(sim.state.player.mapId).toBe('map.codru');
    const entry = zone(sim, 'map.codru', 'from-farm');
    // arrived on the entry tile, facing into the forest, and kept walking up the trail
    expect(tileOf(sim).x).toBe(entry.x / 16);
    expect(tileOf(sim).y).toBeLessThanOrEqual(entry.y / 16);
    expect(sim.state.player.facing).toBe('up');
    // and back down the trail
    const teleports = record(sim, 'playerTeleported');
    walk(sim, { x: 0, y: 1 }, 3);
    expect(sim.state.player.mapId).toBe('map.farm');
    const back = zone(sim, 'map.farm', 'from-codru');
    expect(teleports[0]).toMatchObject({ mapId: 'map.farm', x: back.x + 8 });
    expect(changes.map((c) => c.to)).toEqual(['map.codru', 'map.farm']);
  });

  it('without the generated region (tests, old content) the exit is just the edge', () => {
    const sim = createSimulation(content, [farmSource()], 3);
    const exit = zone(sim, 'map.farm', 'trail-north');
    standOn(sim, exit.x / 16, exit.y / 16 + 2, 'up');
    walk(sim, { x: 0, y: -1 }, 1.5);
    expect(sim.state.player.mapId).toBe('map.farm');
  });

  it('passing out in the Codru wakes you up at home', () => {
    const sim = createSimulation(content, world(4), 4);
    expect(sim.dispatch({ type: 'debugTravel', mapId: 'map.codru' }).ok).toBe(true);
    nextDay(sim);
    expect(sim.state.player.mapId).toBe('map.farm');
  });

  it('a tree cut in the Codru stays cut after save and load (the map is rebuilt from the seed)', () => {
    const sim = createSimulation(content, world(9), 9);
    sim.dispatch({ type: 'debugTravel', mapId: 'map.codru' });
    const map = sim.maps.get('map.codru');
    const here = tileOf(sim);
    // the nearest tree to the arrival point
    const tree = sim.state.world.maps['map.codru']!.objects
      .filter((o) => o.type.startsWith('object.tree-'))
      .map((o) => ({ o, t: { x: Math.floor(o.x / 16), y: Math.floor((o.y - 1) / 16) } }))
      .filter(({ t }) => !map.blocked[(t.y + 1) * map.width + t.x])
      .sort((a, b) => Math.hypot(a.t.x - here.x, a.t.y - here.y) - Math.hypot(b.t.x - here.x, b.t.y - here.y))[0]!;
    standOn(sim, tree.t.x, tree.t.y + 1, 'up');
    hold(sim, 'tool.axe', 1, 0);
    sim.dispatch({ type: 'debugSetEnergy', value: 999 });
    for (let i = 0; i < 20 && objectAt(sim, 'map.codru', tree.t)?.type === tree.o.type; i++) swing(sim, tree.t);
    expect(objectAt(sim, 'map.codru', tree.t)?.type).not.toBe(tree.o.type);
    const save = JSON.parse(JSON.stringify(serializeGame(sim)));
    expect(save.seed).toBe(9);
    const { sim: b, warnings } = loadSavedGame(content, world(save.seed as number), save);
    expect(warnings).toEqual([]);
    expect(b.state.player.mapId).toBe('map.codru');
    expect(objectAt(b, 'map.codru', tree.t)?.type).toBe(objectAt(sim, 'map.codru', tree.t)?.type);
  });

  it('a save from an older world generator drops its changes in the Codru (with a warning) and wakes up at home', () => {
    const sim = createSimulation(content, world(9), 9);
    sim.dispatch({ type: 'debugTravel', mapId: 'map.codru' });
    hold(sim, 'place.chest', 1, 9);
    const at = tileOf(sim);
    // a free tile beside the farmer (the generated ground around the way in varies)
    const here = [1, -1].map((dx) => ({ x: at.x + dx, y: at.y })).find((t) => sim.dispatch({ type: 'useItem', tile: { x: t.x, y: t.y } }).ok)!;
    expect(here).toBeTruthy();
    here.x -= 1; // the chest stands at here.x + 1
    const save = JSON.parse(JSON.stringify(serializeGame(sim)));
    expect(save.worldgen).toBeGreaterThan(0);
    expect(save.world['map.codru']).toBeDefined();
    save.worldgen = 999; // made by another generator
    const { sim: b, warnings } = loadSavedGame(content, world(9), save);
    expect(warnings.some((w) => w.includes('map.codru'))).toBe(true);
    expect(b.state.player.mapId).toBe('map.farm');
    expect(objectAt(b, 'map.codru', { x: here.x + 1, y: here.y })?.type).not.toBe('object.chest');
  });
});
