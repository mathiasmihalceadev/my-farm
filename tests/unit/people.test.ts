import { describe, expect, it } from 'vitest';
import en from '../../src/i18n/en.json';
import ro from '../../src/i18n/ro.json';
import { loadContent } from '../../src/content';
import {
  buyPriceFor,
  countOf,
  createSimulation,
  generateRegion,
  heartsOf,
  isRequestOfferable,
  loadSavedGame,
  placePosition,
  requestDaysLeft,
  requestMarker,
  routineNow,
  serializeGame,
  type Simulation,
  type TilesetJson,
} from '../../src/sim';
import { addFriendship } from '../../src/sim/systems/npcs';
import { RegionShape } from '../../src/sim/systems/worldgen';
import { farmSource, readAsset, record } from './helpers';

const content = loadContent();
const tileset = readAsset('tilesets/ground.json') as TilesetJson;
const C = 'map.codru';
const sources = new Map<number, ReturnType<typeof generateRegion>>();
const world = (seed: number) => {
  if (!sources.has(seed)) sources.set(seed, generateRegion(content, C, seed, tileset));
  return [farmSource(), sources.get(seed)!];
};

/** A new game on a given weekday (0 = Monday) and minute, the player at the Codru's way in. */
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

function choose(sim: Simulation, label: string) {
  const i = sim.state.npcs.talking?.options.findIndex((o) => o.label === label) ?? -1;
  expect(i, `${label} in ${JSON.stringify(sim.state.npcs.talking?.options.map((o) => o.label))}`).toBeGreaterThanOrEqual(0);
  return sim.dispatch({ type: 'chooseOption', index: i });
}

const tileOf = (a: { x: number; y: number }) => ({ x: Math.floor(a.x / 16), y: Math.floor((a.y - 0.001) / 16) });
const tiles = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

/** Gives someone a request directly (as the Monday round would). */
function offerTo(sim: Simulation, npc: string, request: string) {
  const day = sim.state.time.day;
  const days = sim.content.requests.get(request)!.days;
  sim.state.requests.byNpc[npc] = { request, status: 'offered', offered: day, deadline: day + days - 1, progress: 0 };
}

/** Finishes someone's quests so their conversation is free for requests. */
function questsDone(sim: Simulation, npc: string) {
  for (const q of sim.content.quests.values()) if (q.giver === npc && !sim.state.quests.done.includes(q.id)) sim.state.quests.done.push(q.id);
}

describe('people: routines', () => {
  it('the forester walks the trail in the morning and chops in the forest in the afternoon', () => {
    const sim = game(5, 0, 600);
    const forester = content.npcs.get('npc.forester')!;
    expect(routineNow(sim, forester)).toBe(0);
    const a = sim.state.npcs.actors['npc.forester']!;
    expect(a.activity).toBe('walk');
    sim.state.time.minute = 890;
    sim.dispatch({ type: 'debugAdvanceTime', minutes: 10 });
    const stop = sim.state.npcs.stops['npc.forester#1']!;
    expect(stop, 'the chopping place is found once').toBeTruthy();
    const region = content.regions.get(C)!;
    expect(new RegionShape(region, content.biomes.get(region.biome)!, 5).zone(stop.x, stop.y)).toBe('forest');
    // far from the player, he is simply there
    expect(a.activity).toBe('chop');
    expect(tiles(tileOf(a), stop)).toBeLessThanOrEqual(1);
    // the player comes close: now and then a chop shows
    const worked = record(sim, 'npcWorked');
    sim.dispatch({ type: 'debugTeleport', x: a.x + 32, y: a.y + 16 });
    for (let i = 0; i < 60 * 8; i++) sim.step();
    expect(worked.length).toBeGreaterThan(0);
    expect(worked.every((e) => e.npc === 'npc.forester' && e.activity === 'chop')).toBe(true);
  });

  it('the fisherman fishes at the lake from dawn; in the evening everyone gathers at the camp fire', () => {
    const dawn = game(5, 0, 370);
    expect(dawn.state.npcs.actors['npc.fisherman']!.activity).toBe('fish');
    const sim = game(5, 0, 1100);
    const camp = placePosition(sim, 'site.camp')!;
    expect(camp).toBeTruthy();
    const fire = tileOf({ x: camp.x, y: camp.y });
    for (const id of ['npc.forester', 'npc.herbwoman', 'npc.fisherman']) {
      const a = sim.state.npcs.actors[id]!;
      expect(a.activity, id).toBe('rest');
      expect(tiles(tileOf(a), fire), id).toBeLessThanOrEqual(4);
    }
    // they spread round the fire, each facing it
    const spots = new Set(['npc.forester', 'npc.herbwoman', 'npc.fisherman'].map((id) => JSON.stringify(tileOf(sim.state.npcs.actors[id]!))));
    expect(spots.size).toBe(3);
  });

  it('seen by the player they walk to the next stop, and get there', () => {
    const sim = game(5, 0, 700);
    const a = sim.state.npcs.actors['npc.forester']!;
    sim.dispatch({ type: 'debugTeleport', x: a.x + 24, y: a.y });
    sim.state.time.minute = 710;
    sim.dispatch({ type: 'debugAdvanceTime', minutes: 10 });
    expect(a.stop).toBe(1);
    const stop = sim.state.npcs.stops['npc.forester#1']!;
    if (tiles(tileOf(a), stop) > 1) {
      expect(a.travel).toBe(true);
      const start = { x: a.x, y: a.y };
      for (let i = 0; i < 60 && a.travel; i++) sim.step();
      expect(Math.hypot(a.x - start.x, a.y - start.y)).toBeGreaterThan(0);
    }
    for (let i = 0; i < 60 * 60 && a.travel; i++) sim.step();
    expect(a.travel).toBe(false);
    expect(tiles(tileOf(a), stop)).toBeLessThanOrEqual(1);
  });
});

describe('people: weekly requests', () => {
  it('on Monday everyone met offers a request; accepted, delivered and rewarded', () => {
    const sim = game(5, 6, 600);
    talkTo(sim, 'npc.fisherman');
    sim.dispatch({ type: 'endTalk' });
    const offered = record(sim, 'requestsOffered');
    sim.dispatch({ type: 'debugNextDay' });
    expect(offered).toEqual([{ count: 1 }]);
    const e = sim.state.requests.byNpc['npc.fisherman']!;
    expect(e.status).toBe('offered');
    expect(content.requests.get(e.request)!.giver).toBe('npc.fisherman');
    expect(Object.keys(sim.state.requests.byNpc)).toEqual(['npc.fisherman']);
    // a deliver request, handed through the conversation
    offerTo(sim, 'npc.fisherman', 'request.fisherman-bait');
    questsDone(sim, 'npc.fisherman');
    sim.state.time.minute = 600;
    sim.dispatch({ type: 'debugTravel', mapId: C });
    sim.step();
    expect(requestMarker(sim, 'npc.fisherman')).toBe('offer');
    talkTo(sim, 'npc.fisherman');
    expect(sim.state.npcs.talking!.lines.map((l) => l.key)).toContain('requests.request.fisherman-bait.offer');
    expect(choose(sim, 'dialog.request.accept').ok).toBe(true);
    choose(sim, 'dialog.bye');
    expect(sim.state.requests.byNpc['npc.fisherman']!.status).toBe('active');
    expect(requestDaysLeft(sim, sim.state.requests.byNpc['npc.fisherman']!)).toBe(5);
    sim.state.inventory.slots[6] = { item: 'item.bait', count: 12 };
    expect(requestMarker(sim, 'npc.fisherman')).toBe('turnIn');
    const money = sim.state.economy.money;
    const friendship = sim.state.npcs.friendship['npc.fisherman']!;
    const done = record(sim, 'requestCompleted');
    talkTo(sim, 'npc.fisherman');
    expect(choose(sim, 'dialog.request.give').ok).toBe(true);
    expect(done).toEqual([{ npc: 'npc.fisherman', request: 'request.fisherman-bait', money: 180 }]);
    expect(sim.state.economy.money).toBe(money + 180);
    expect(countOf(sim.state.inventory.slots, 'item.bait')).toBe(2);
    expect(countOf(sim.state.inventory.slots, 'fish.trout')).toBe(1);
    expect(sim.state.npcs.friendship['npc.fisherman']).toBe(friendship + 10);
    expect(sim.state.requests.byNpc['npc.fisherman']!.status).toBe('done');
    expect(sim.state.requests.completed).toBe(1);
  });

  it('a count request: only a pike over 60 cm counts', () => {
    const sim = game(5, 0, 600);
    questsDone(sim, 'npc.fisherman');
    offerTo(sim, 'npc.fisherman', 'request.fisherman-pike');
    talkTo(sim, 'npc.fisherman');
    choose(sim, 'dialog.request.accept');
    choose(sim, 'dialog.bye');
    const catchFish = (item: string, size: number) => sim.events.emit('fishCaught', { mapId: C, tile: { x: 0, y: 0 }, item, size, junk: false, record: false, first: false });
    catchFish('fish.pike', 55);
    catchFish('fish.carp', 80);
    expect(sim.state.requests.byNpc['npc.fisherman']!.progress).toBe(0);
    catchFish('fish.pike', 64);
    expect(sim.state.requests.byNpc['npc.fisherman']!.progress).toBe(1);
    talkTo(sim, 'npc.fisherman');
    expect(choose(sim, 'dialog.request.done').ok).toBe(true);
    expect(sim.state.requests.byNpc['npc.fisherman']!.status).toBe('done');
  });

  it('past the deadline an accepted request fails and costs friendship; an offer nobody took lapses', () => {
    const sim = game(5, 0, 600);
    questsDone(sim, 'npc.fisherman');
    sim.state.npcs.friendship['npc.fisherman'] = 30;
    offerTo(sim, 'npc.fisherman', 'request.fisherman-carp');
    offerTo(sim, 'npc.forester', 'request.forester-wood');
    talkTo(sim, 'npc.fisherman');
    choose(sim, 'dialog.request.accept');
    choose(sim, 'dialog.bye');
    const before = sim.state.npcs.friendship['npc.fisherman']!;
    const failed = record(sim, 'requestFailed');
    for (let d = 0; d < 5; d++) sim.dispatch({ type: 'debugNextDay' });
    expect(failed).toEqual([]);
    expect(sim.state.requests.byNpc['npc.forester']).toBeUndefined();
    sim.dispatch({ type: 'debugNextDay' });
    expect(failed).toEqual([{ npc: 'npc.fisherman', request: 'request.fisherman-carp', penalty: 8 }]);
    expect(sim.state.requests.byNpc['npc.fisherman']!.status).toBe('failed');
    expect(sim.state.npcs.friendship['npc.fisherman']).toBe(before - 8);
    expect(sim.state.requests.failed).toBe(1);
  });

  it('the developer menu makes everyone offer now; a request about an enemy not in the game yet waits', () => {
    const sim = game(5, 2, 600);
    sim.dispatch({ type: 'debugOfferRequests' });
    const givers = new Set([...content.requests.values()].map((r) => r.giver));
    expect(new Set(Object.keys(sim.state.requests.byNpc))).toEqual(givers);
    for (const e of Object.values(sim.state.requests.byNpc)) expect(isRequestOfferable(sim, content.requests.get(e.request)!)).toBe(true);
    const wolves = content.requests.get('request.shepherd-wolves')!;
    expect(isRequestOfferable(sim, wolves)).toBe(content.enemies.byId.has('enemy.wolf'));
    // the same request is not offered twice running
    const first = sim.state.requests.byNpc['npc.forester']!.request;
    sim.dispatch({ type: 'debugOfferRequests' });
    expect(sim.state.requests.byNpc['npc.forester']!.request).not.toBe(first);
  });
});

describe('people: friendship perks', () => {
  it('a perk is given once when friendship reaches its hearts', () => {
    const sim = game(5, 0, 600);
    const granted = record(sim, 'perkGranted');
    sim.state.npcs.friendship['npc.forester'] = 35;
    addFriendship(sim, 'npc.forester', 4);
    expect(granted).toEqual([]);
    addFriendship(sim, 'npc.forester', 2);
    expect(heartsOf(sim, 'npc.forester')).toBe(2);
    expect(granted).toHaveLength(1);
    expect(granted[0]).toMatchObject({ npc: 'npc.forester', hearts: 2 });
    expect(countOf(sim.state.inventory.slots, 'sapling.hazel')).toBe(2);
    addFriendship(sim, 'npc.forester', -10);
    addFriendship(sim, 'npc.forester', 10);
    sim.dispatch({ type: 'debugNextDay' });
    expect(granted).toHaveLength(1);
    expect(sim.state.perks.granted).toEqual(['npc.forester@2']);
  });

  it("the merchant's friendship makes his wares cheaper", () => {
    const sim = game(5, 4, 600);
    const shop = content.shops.get('shop.merchant')!;
    const item = shop.stock.find((i) => (content.items.get(i)?.buyPrice ?? 0) >= 50)!;
    const base = content.items.get(item)!.buyPrice!;
    expect(buyPriceFor(sim, shop, item)).toBe(base);
    addFriendship(sim, 'npc.merchant', 40);
    expect(buyPriceFor(sim, shop, item)).toBe(Math.round(base * 0.9));
    addFriendship(sim, 'npc.merchant', 40);
    expect(buyPriceFor(sim, shop, item)).toBe(Math.round(base * 0.8));
  });
});

describe('people: the hermit', () => {
  it('his hut stands beyond the swamp, he lives beside it and tells of the grandfather, then hints at a missing page', () => {
    const sim = game(5, 0, 600);
    const hut = placePosition(sim, 'site.hermit-hut')!;
    expect(hut).toBeTruthy();
    const region = content.regions.get(C)!;
    const shape = new RegionShape(region, content.biomes.get(region.biome)!, 5);
    const ht = tileOf(hut);
    expect(shape.beyondSwamp(ht.x, ht.y)).toBe(true);
    const home = sim.state.npcs.homes['npc.hermit']!;
    expect(tiles(home, ht)).toBeLessThanOrEqual(4);
    const a = sim.state.npcs.actors['npc.hermit']!;
    expect(tiles(tileOf(a), home)).toBeLessThanOrEqual(2);
    expect(talkTo(sim, 'npc.hermit').ok).toBe(true);
    expect(sim.state.npcs.talking!.lines[0]!.key).toBe('npc.npc.hermit.tale.1');
    sim.dispatch({ type: 'endTalk' });
    talkTo(sim, 'npc.hermit');
    expect(sim.state.npcs.talking!.lines[0]!.key).not.toBe('npc.npc.hermit.tale.2');
    sim.dispatch({ type: 'endTalk' });
    sim.dispatch({ type: 'debugNextDay' });
    sim.state.time.minute = 600;
    sim.dispatch({ type: 'debugTravel', mapId: C });
    sim.step();
    talkTo(sim, 'npc.hermit');
    expect(sim.state.npcs.talking!.lines[0]!.key).toBe('npc.npc.hermit.tale.2');
    sim.dispatch({ type: 'endTalk' });
    // all told: the first page not found yet
    sim.state.npcs.tales['npc.hermit'] = 5;
    talkTo(sim, 'npc.hermit');
    const missing = content.story.chapters.flatMap((c) => c.pages).find((p) => !sim.state.story.pages.includes(p));
    expect(sim.state.npcs.talking!.lines[0]!.key).toBe(`npc.npc.hermit.hint.${missing}`);
  });

  it('every story page, tale, request and person has its text', () => {
    const keys = new Set(Object.keys(ro));
    const need: string[] = [];
    for (const n of content.npcs.values()) {
      for (let i = 1; i <= n.tales; i++) need.push(`npc.${n.id}.tale.${i}`);
      if (n.hints) for (const p of [...content.story.pages.map((x) => x.id), 'none']) need.push(`npc.${n.id}.hint.${p}`);
    }
    for (const r of content.requests.values()) for (const k of ['title', 'goal', 'offer']) need.push(`requests.${r.id}.${k}`);
    for (const p of content.places.keys()) need.push(`sites.${p}`);
    expect(need.filter((k) => !keys.has(k) || !(k in en))).toEqual([]);
  });
});

describe('people: saving', () => {
  it('requests, perks, tales and routine stops are saved; actors are worked out again', () => {
    const sim = game(5, 0, 900);
    questsDone(sim, 'npc.fisherman');
    offerTo(sim, 'npc.fisherman', 'request.fisherman-pike');
    talkTo(sim, 'npc.fisherman');
    choose(sim, 'dialog.request.accept');
    choose(sim, 'dialog.bye');
    sim.events.emit('fishCaught', { mapId: C, tile: { x: 0, y: 0 }, item: 'fish.pike', size: 70, junk: false, record: false, first: false });
    addFriendship(sim, 'npc.merchant', 40);
    talkTo(sim, 'npc.hermit');
    sim.dispatch({ type: 'endTalk' });
    const loaded = loadSavedGame(sim.content, world(5), serializeGame(sim)).sim;
    expect(loaded.state.requests).toEqual(sim.state.requests);
    expect(loaded.state.perks).toEqual(sim.state.perks);
    expect(loaded.state.npcs.tales).toEqual({ 'npc.hermit': 1 });
    expect(loaded.state.npcs.stops).toEqual(sim.state.npcs.stops);
    loaded.step();
    expect(loaded.state.npcs.actors['npc.forester']!.activity).toBe('chop');
  });
});
