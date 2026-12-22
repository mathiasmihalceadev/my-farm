import { describe, expect, it } from 'vitest';
import { loadContent } from '../../src/content';
import {
  countOf,
  createSimulation,
  generateRegion,
  heartsOf,
  isRecipeKnown,
  loadSavedGame,
  objectsOf,
  questMarker,
  serializeGame,
  type Simulation,
  type TilesetJson,
} from '../../src/sim';
import { RegionShape } from '../../src/sim/systems/worldgen';
import { spotFits } from '../../src/sim/systems/npcs';
import { farmSource, readAsset, record } from './helpers';

const content = loadContent();
const tileset = readAsset('tilesets/ground.json') as TilesetJson;
const C = 'map.codru';
const sources = new Map<number, ReturnType<typeof generateRegion>>();
const world = (seed: number) => {
  if (!sources.has(seed)) sources.set(seed, generateRegion(content, C, seed, tileset));
  return [farmSource(), sources.get(seed)!];
};

/** A new game on a given weekday (0 = Monday) and minute, the player in the Codru. */
function game(seed = 5, weekday = 0, minute = 600): Simulation {
  const sim = createSimulation(loadContent(), world(seed), seed);
  sim.state.time.day = 1 + weekday;
  sim.state.time.minute = minute;
  sim.dispatch({ type: 'debugTravel', mapId: C });
  sim.step();
  return sim;
}

/** Puts the player on a free tile next to someone and right-clicks them. */
function talkTo(sim: Simulation, npc: string) {
  const a = sim.state.npcs.actors[npc]!;
  expect(a, npc).toBeTruthy();
  const map = sim.maps.get(a.mapId);
  const tx = Math.floor(a.x / 16);
  const ty = Math.floor((a.y - 0.001) / 16);
  for (const [dx, dy] of [
    [0, 1],
    [1, 0],
    [-1, 0],
    [0, -1],
    [1, 1],
    [-1, 1],
  ] as const) {
    if (map.blocked[(ty + dy) * map.width + tx + dx]) continue;
    if (sim.dispatch({ type: 'debugTeleport', x: (tx + dx) * 16 + 8, y: (ty + dy) * 16 + 12 }).ok) break;
  }
  return sim.dispatch({ type: 'interact', tile: { x: tx, y: ty } });
}

/** Chooses the option with this label in the open conversation. */
function choose(sim: Simulation, label: string) {
  const i = sim.state.npcs.talking?.options.findIndex((o) => o.label === label) ?? -1;
  expect(i, `${label} in ${JSON.stringify(sim.state.npcs.talking?.options.map((o) => o.label))}`).toBeGreaterThanOrEqual(0);
  return sim.dispatch({ type: 'chooseOption', index: i });
}

describe('npcs: places and hours', () => {
  it('everyone with hours gets a place of their kind, reachable and the same for the same seed; the merchant sets up a stall', () => {
    const sim = game(5, 4, 600);
    const region = content.regions.get(C)!;
    const shape = new RegionShape(region, content.biomes.get(region.biome)!, 5);
    for (const n of content.npcs.values()) {
      if (!n.schedule.length) continue;
      const h = sim.state.npcs.homes[n.id]!;
      expect(h, n.id).toBeTruthy();
      expect(spotFits(shape, n.spot.where, h.x, h.y), n.id).toBe(true);
    }
    expect(game(5, 4, 600).state.npcs.homes).toEqual(sim.state.npcs.homes);
    expect(objectsOf(sim, C).filter((o) => o.type === 'object.merchant-stall')).toHaveLength(1);
  });

  it('people keep their hours and days', () => {
    const mon = game(5, 0, 600);
    expect(Object.keys(mon.state.npcs.actors).sort()).toEqual(['npc.fisherman', 'npc.forester', 'npc.herbwoman', 'npc.hermit']);
    const sun = game(5, 6, 600);
    expect(Object.keys(sun.state.npcs.actors).sort()).toEqual(['npc.fisherman', 'npc.hermit', 'npc.merchant', 'npc.shepherd']);
    mon.state.time.minute = 1250;
    mon.dispatch({ type: 'debugAdvanceTime', minutes: 10 });
    expect(mon.state.npcs.actors['npc.fisherman']).toBeUndefined();
  });

  it('they stroll around their place', () => {
    const sim = game(5, 0, 600);
    const a = sim.state.npcs.actors['npc.forester']!;
    const h = sim.state.npcs.homes['npc.forester']!;
    const seen = new Set<string>();
    for (let i = 0; i < 60 * 40; i++) {
      sim.step();
      seen.add(`${Math.round(a.x)},${Math.round(a.y)}`);
      expect(Math.abs(a.x / 16 - h.x)).toBeLessThan(6);
      expect(Math.abs(a.y / 16 - h.y)).toBeLessThan(6);
    }
    expect(seen.size).toBeGreaterThan(5);
  });
});

describe('npcs: talking and quests', () => {
  it('a right click opens the conversation with time paused; the first talk of a day adds friendship', () => {
    const sim = game();
    const started = record(sim, 'talkStarted');
    expect(talkTo(sim, 'npc.forester').ok).toBe(true);
    expect(started).toEqual([{ npc: 'npc.forester' }]);
    expect(sim.paused).toBe(true);
    expect(sim.state.npcs.talking!.lines[0]!.key).toBe('quests.quest.forester-wood.offer');
    expect(sim.state.npcs.friendship['npc.forester']).toBe(2);
    choose(sim, 'dialog.later');
    expect(sim.paused).toBe(false);
    talkTo(sim, 'npc.forester');
    expect(sim.state.npcs.friendship['npc.forester']).toBe(2);
  });

  it('bring-me quests: accept, bring the items, hand them in for the reward', () => {
    const sim = game();
    expect(questMarker(sim, 'npc.fisherman')).toBe('offer');
    talkTo(sim, 'npc.fisherman');
    expect(choose(sim, 'dialog.accept').ok).toBe(true);
    expect(sim.state.npcs.talking!.lines[0]!.key).toBe('npc.npc.fisherman.thanks');
    choose(sim, 'dialog.bye');
    expect(sim.state.quests.active['quest.fisherman-worms']).toEqual({ progress: 0 });
    expect(questMarker(sim, 'npc.fisherman')).toBeNull();
    sim.state.inventory.slots[5] = { item: 'item.bait', count: 7 };
    expect(questMarker(sim, 'npc.fisherman')).toBe('turnIn');
    const done = record(sim, 'questCompleted');
    talkTo(sim, 'npc.fisherman');
    expect(choose(sim, 'dialog.give').ok).toBe(true);
    expect(sim.state.npcs.talking!.mood).toBe('happy');
    expect(done).toEqual([{ quest: 'quest.fisherman-worms', giver: 'npc.fisherman', money: 0 }]);
    expect(countOf(sim.state.inventory.slots, 'item.bait')).toBe(2);
    expect(countOf(sim.state.inventory.slots, 'tool.fishing-rod')).toBe(1);
    // the next quest is offered now
    choose(sim, 'dialog.bye');
    talkTo(sim, 'npc.fisherman');
    expect(sim.state.npcs.talking!.lines[0]!.key).toBe('quests.quest.fisherman-pike.offer');
  });

  it('count quests count events after accepting and can teach a recipe', () => {
    const sim = game();
    sim.state.quests.done.push('quest.fisherman-worms');
    talkTo(sim, 'npc.fisherman');
    choose(sim, 'dialog.accept');
    choose(sim, 'dialog.bye');
    const recipe = sim.content.recipes.get('recipe.fish-brine')!;
    expect(isRecipeKnown(sim, recipe)).toBe(false);
    sim.events.emit('fishCaught', { mapId: C, tile: { x: 0, y: 0 }, item: 'fish.carp', size: 40, junk: false, record: true, first: true });
    expect(sim.state.quests.active['quest.fisherman-pike']!.progress).toBe(0);
    sim.events.emit('fishCaught', { mapId: C, tile: { x: 0, y: 0 }, item: 'fish.pike', size: 60, junk: false, record: true, first: true });
    expect(sim.state.quests.active['quest.fisherman-pike']!.progress).toBe(1);
    talkTo(sim, 'npc.fisherman');
    choose(sim, 'dialog.done');
    expect(isRecipeKnown(sim, recipe)).toBe(true);
    expect(sim.state.economy.money).toBe(sim.content.balance.economy.startMoney + 500);
  });

  it('escort quests: the one to find appears, follows when asked and is handed in near the giver', () => {
    const sim = game(5, 1, 600); // Tuesday: the shepherd is out
    talkTo(sim, 'npc.shepherd');
    choose(sim, 'dialog.accept');
    choose(sim, 'dialog.bye');
    const goat = sim.state.npcs.actors['npc.goat']!;
    expect(goat).toBeTruthy();
    expect(questMarker(sim, 'npc.shepherd')).toBeNull();
    talkTo(sim, 'npc.goat');
    expect(sim.state.npcs.talking!.lines[0]!.key).toBe('quests.quest.shepherd-goat.found');
    expect(choose(sim, 'dialog.follow').ok).toBe(true);
    expect(goat.follow).toBe(true);
    // the goat keeps up with the player
    const p = sim.state.player;
    const start = Math.hypot(goat.x - p.x, goat.y - p.y);
    sim.dispatch({ type: 'move', dir: { x: 0, y: 1 } });
    for (let i = 0; i < 60; i++) sim.step();
    sim.dispatch({ type: 'move', dir: { x: 0, y: 0 } });
    for (let i = 0; i < 120; i++) sim.step();
    expect(Math.hypot(goat.x - p.x, goat.y - p.y)).toBeLessThan(Math.max(start, 30));
    // walked back to the shepherd
    const sh = sim.state.npcs.actors['npc.shepherd']!;
    Object.assign(goat, { x: sh.x + 16, y: sh.y });
    expect(questMarker(sim, 'npc.shepherd')).toBe('turnIn');
    talkTo(sim, 'npc.shepherd');
    expect(choose(sim, 'dialog.done').ok).toBe(true);
    choose(sim, 'dialog.bye');
    expect(sim.state.npcs.actors['npc.goat']).toBeUndefined();
    expect(countOf(sim.state.inventory.slots, 'product.goat-milk')).toBe(3);
    expect(heartsOf(sim, 'npc.shepherd')).toBe(1);
  });

  it('a parcel given by one person is handed in to another', () => {
    const sim = game(5, 4, 600); // Friday: the merchant and the forester are out
    talkTo(sim, 'npc.merchant');
    choose(sim, 'dialog.accept');
    choose(sim, 'dialog.bye');
    expect(countOf(sim.state.inventory.slots, 'item.parcel')).toBe(1);
    expect(questMarker(sim, 'npc.forester')).toBe('turnIn');
    talkTo(sim, 'npc.forester');
    expect(choose(sim, 'dialog.give').ok).toBe(true);
    expect(countOf(sim.state.inventory.slots, 'item.parcel')).toBe(0);
    expect(isRecipeKnown(sim, sim.content.recipes.get('recipe.sarmale')!)).toBe(true);
    expect(sim.state.quests.done).toEqual(['quest.merchant-parcel']);
  });

  it("the merchant's wares open from the conversation, and his stall talks for him", () => {
    const sim = game(5, 4, 600);
    sim.state.quests.done.push('quest.merchant-parcel');
    const stall = objectsOf(sim, C).find((o) => o.type === 'object.merchant-stall')!;
    const st = { x: Math.floor(stall.x / 16), y: Math.floor((stall.y - 1) / 16) };
    // stand by any free tile around the stall and right-click the stall tile next to it
    let ok = false;
    for (const dx of [-1, 0, 1])
      for (const dy of [1, -1]) {
        if (ok) break;
        if (!sim.dispatch({ type: 'debugTeleport', x: (st.x + dx) * 16 + 8, y: (st.y + dy) * 16 + 12 }).ok) continue;
        ok = sim.dispatch({ type: 'interact', tile: { x: st.x + dx, y: st.y } }).ok;
      }
    expect(ok).toBe(true);
    expect(sim.state.npcs.talking?.npc).toBe('npc.merchant');
    expect(choose(sim, 'dialog.shop').ok).toBe(true);
    expect(sim.state.npcs.talking).toBeNull();
    expect(sim.state.shop.open).toBe('shop.merchant');
  });

  it('quests, friendship and places are saved; who is out is worked out again', () => {
    const sim = game();
    talkTo(sim, 'npc.fisherman');
    choose(sim, 'dialog.accept');
    choose(sim, 'dialog.bye');
    const save = serializeGame(sim);
    const loaded = loadSavedGame(sim.content, world(5), save).sim;
    expect(loaded.state.quests.active).toEqual({ 'quest.fisherman-worms': { progress: 0 } });
    expect(loaded.state.npcs.friendship).toEqual(sim.state.npcs.friendship);
    expect(loaded.state.npcs.homes).toEqual(sim.state.npcs.homes);
    expect(Object.keys(loaded.state.npcs.actors).sort()).toEqual(Object.keys(sim.state.npcs.actors).sort());
    expect(loaded.state.npcs.talking).toBeNull();
  });

  it('locked recipes cannot be cooked until learned', () => {
    const sim = game();
    expect(sim.dispatch({ type: 'cook', recipe: 'recipe.herbal-tea' }).ok).toBe(false);
    expect([...sim.content.recipes.values()].filter((r) => r.locked).map((r) => r.id).sort()).toEqual(['recipe.fish-brine', 'recipe.herbal-tea', 'recipe.sarmale']);
  });
});
