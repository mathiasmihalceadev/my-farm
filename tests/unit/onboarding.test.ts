import { describe, expect, it } from 'vitest';
import en from '../../src/i18n/en.json';
import ro from '../../src/i18n/ro.json';
import { createSimulation, currentStep, loadSavedGame, serializeGame, shownTutorial, type Simulation } from '../../src/sim';
import { asciiMap, hold, record, runSeconds, standOn, testContent } from './helpers';

const POND = ['#########', '#S......#', '#.......#', '#..~~~~.#', '#..~~~~.#', '#########'];

/** A new game on a test map with a pond (fish live in it), the opening seen. */
function game(mapId = 'map.test', introSeen = true): Simulation {
  const content = testContent(mapId);
  content.fishing.waters.unshift({ map: mapId, kind: 'pond' });
  const sim = createSimulation(content, [asciiMap(POND, mapId)], 3);
  standOn(sim, 1, 1, 'down');
  if (introSeen) sim.dispatch({ type: 'finishIntro', skipped: false });
  return sim;
}

const status = (sim: Simulation, id: string) => sim.state.onboarding.tutorials[id]?.status;

/** Reads a save back (JSON round trip, as the game stores it). */
function reload(sim: Simulation, edit?: (save: ReturnType<typeof serializeGame>) => void): Simulation {
  const save = JSON.parse(JSON.stringify(serializeGame(sim))) as ReturnType<typeof serializeGame>;
  edit?.(save);
  return loadSavedGame(sim.content, [asciiMap(POND, sim.state.player.mapId)], save).sim;
}

describe('onboarding: the opening story', () => {
  it('a new game waits for it; seen or skipped, it is never shown again', () => {
    const sim = game('map.test', false);
    expect(sim.state.onboarding.intro).toBe('pending');
    const done = record(sim, 'introFinished');
    expect(sim.dispatch({ type: 'finishIntro', skipped: true }).ok).toBe(true);
    expect(done).toEqual([{ skipped: true }]);
    expect(sim.state.onboarding.intro).toBe('seen');
    expect(sim.dispatch({ type: 'finishIntro', skipped: false })).toEqual({ ok: false, reason: 'introSeen' });
  });

  it('a loaded save does not replay it, even one saved before it was seen, and an old save without the slice', () => {
    const fresh = game('map.test', false);
    expect(reload(fresh).state.onboarding.intro).toBe('seen');
    const old = reload(fresh, (s) => delete s.global.onboarding);
    expect(old.state.onboarding.intro).toBe('seen');
    expect(old.state.onboarding.active).toBeNull();
  });

  it('after it, the first day tip: the letter, then the weeds, then a closing word that goes by itself', () => {
    const sim = game('map.test', false);
    const started = record(sim, 'tutorialStarted');
    sim.dispatch({ type: 'finishIntro', skipped: false });
    expect(started).toEqual([{ tutorial: 'tutorial.first-day' }]);
    expect(shownTutorial(sim)).toBe('tutorial.first-day');
    expect(currentStep(sim, 'tutorial.first-day')?.id).toBe('letter');
    expect(sim.dispatch({ type: 'readPage', page: 'page.leaving' }).ok).toBe(true);
    expect(currentStep(sim, 'tutorial.first-day')?.id).toBe('tasks');
    sim.events.emit('obstacleCleared', { type: 'object.stone' } as never);
    expect(currentStep(sim, 'tutorial.first-day')?.id).toBe('tasks');
    sim.events.emit('obstacleCleared', { type: 'object.weed' } as never);
    expect(currentStep(sim, 'tutorial.first-day')?.id).toBe('more');
    runSeconds(sim, 15);
    expect(status(sim, 'tutorial.first-day')).toBe('done');
    expect(shownTutorial(sim)).toBeNull();
  });
});

describe('onboarding: tutorials', () => {
  it('fishing starts with a rod in hand near water, advances on a real cast and the catch, and never restarts', () => {
    const sim = game();
    sim.dispatch({ type: 'skipTutorial' });
    runSeconds(sim, 1);
    expect(status(sim, 'tutorial.fishing')).toBeUndefined();
    hold(sim, 'tool.fishing-rod');
    runSeconds(sim, 1);
    // the pond is two tiles away
    expect(status(sim, 'tutorial.fishing')).toBe('active');
    standOn(sim, 4, 2, 'down');
    const steps = record(sim, 'tutorialStep');
    expect(sim.dispatch({ type: 'fish' }).ok).toBe(true);
    runSeconds(sim, sim.content.fishing.rules.castSeconds + 0.1);
    expect(steps[0]).toMatchObject({ tutorial: 'tutorial.fishing', step: 'cast', next: 'strike' });
    sim.events.emit('fishHooked', { mapId: 'map.test', tile: { x: 4, y: 4 } });
    sim.events.emit('fishCaught', { mapId: 'map.test', tile: { x: 4, y: 4 }, item: 'fish.carp', size: 30, junk: false, record: true, first: true });
    expect(currentStep(sim, 'tutorial.fishing')?.id).toBe('tip');
    const done = record(sim, 'tutorialCompleted');
    runSeconds(sim, 15);
    expect(done).toEqual([{ tutorial: 'tutorial.fishing' }]);
    expect(status(sim, 'tutorial.fishing')).toBe('done');
    runSeconds(sim, 2);
    expect(status(sim, 'tutorial.fishing')).toBe('done');
    expect(sim.state.onboarding.active).toBeNull();
  });

  it('a rod far from water does not start fishing', () => {
    const content = testContent();
    const sim = createSimulation(content, [asciiMap(['##########', '#S.......#', '#........#', '#........#', '#........#', '#........#', '##########'])], 3);
    sim.dispatch({ type: 'finishIntro', skipped: true });
    sim.dispatch({ type: 'skipTutorial' });
    standOn(sim, 1, 1);
    hold(sim, 'tool.fishing-rod');
    runSeconds(sim, 1);
    expect(status(sim, 'tutorial.fishing')).toBeUndefined();
  });

  it('hunting starts with the bow in the Codru only; its steps tick in any order', () => {
    const farm = game();
    hold(farm, 'weapon.bow');
    runSeconds(farm, 1);
    expect(status(farm, 'tutorial.hunting')).toBeUndefined();
    const sim = game('map.codru');
    sim.dispatch({ type: 'skipTutorial' });
    hold(sim, 'weapon.bow');
    runSeconds(sim, 1);
    expect(sim.state.onboarding.active).toBe('tutorial.hunting');
    sim.events.emit('attackStarted', { weapon: 'weapon.bow', kind: 'ranged', dir: { x: 1, y: 0 }, combo: 1 });
    expect(currentStep(sim, 'tutorial.hunting')?.id).toBe('sneak');
    sim.events.emit('sneakChanged', { on: false });
    expect(currentStep(sim, 'tutorial.hunting')?.id).toBe('sneak');
    sim.events.emit('sneakChanged', { on: true });
    expect(currentStep(sim, 'tutorial.hunting')?.id).toBe('down');
    sim.events.emit('animalHunted', { id: 1, species: 'wild.hare', mapId: 'map.codru', x: 0, y: 0 });
    expect(currentStep(sim, 'tutorial.hunting')?.id).toBe('tip');
  });

  it('combat starts when an enemy notices the farmer and takes the card; the tutorial it pushed aside comes back', () => {
    const sim = game();
    expect(sim.state.onboarding.active).toBe('tutorial.first-day');
    sim.events.emit('enemyAlerted', { id: 1, enemy: 'enemy.boar' });
    expect(sim.state.onboarding.active).toBe('tutorial.combat');
    expect(status(sim, 'tutorial.first-day')).toBe('waiting');
    // a waiting tutorial still ticks what the player does
    sim.dispatch({ type: 'readPage', page: 'page.leaving' });
    expect(currentStep(sim, 'tutorial.first-day')?.id).toBe('tasks');
    sim.events.emit('attackStarted', { weapon: 'weapon.club', kind: 'melee', dir: { x: 1, y: 0 }, combo: 1 });
    sim.events.emit('dodgeStarted', { dir: { x: 1, y: 0 } });
    sim.events.emit('enemyKilled', { id: 1, enemy: 'enemy.boar', x: 0, y: 0 });
    runSeconds(sim, 15);
    expect(status(sim, 'tutorial.combat')).toBe('done');
    expect(sim.state.onboarding.active).toBe('tutorial.first-day');
  });

  it('a melee weapon in hand also starts combat', () => {
    const sim = game();
    hold(sim, 'weapon.club');
    runSeconds(sim, 1);
    expect(sim.state.onboarding.active).toBe('tutorial.combat');
  });

  it('skipping ends a tutorial for good', () => {
    const sim = game();
    const skipped = record(sim, 'tutorialSkipped');
    expect(sim.dispatch({ type: 'skipTutorial' }).ok).toBe(true);
    expect(skipped).toEqual([{ tutorial: 'tutorial.first-day' }]);
    expect(status(sim, 'tutorial.first-day')).toBe('skipped');
    expect(sim.dispatch({ type: 'skipTutorial' })).toEqual({ ok: false, reason: 'noTutorial' });
    sim.dispatch({ type: 'readPage', page: 'page.leaving' });
    expect(sim.state.onboarding.tutorials['tutorial.first-day']!.ticked).toEqual([]);
  });

  it('with tips off nothing starts or advances; back on, it goes on', () => {
    const sim = game();
    sim.dispatch({ type: 'setTips', on: false });
    expect(shownTutorial(sim)).toBeNull();
    hold(sim, 'weapon.club');
    runSeconds(sim, 1);
    expect(status(sim, 'tutorial.combat')).toBeUndefined();
    sim.dispatch({ type: 'readPage', page: 'page.leaving' });
    expect(currentStep(sim, 'tutorial.first-day')?.id).toBe('letter');
    sim.dispatch({ type: 'setTips', on: true });
    runSeconds(sim, 1);
    expect(shownTutorial(sim)).toBe('tutorial.combat');
  });

  it('reset lets every tutorial be taught again', () => {
    const sim = game();
    sim.dispatch({ type: 'skipTutorial' });
    hold(sim, 'weapon.club');
    runSeconds(sim, 1);
    sim.dispatch({ type: 'skipTutorial' });
    expect(status(sim, 'tutorial.combat')).toBe('skipped');
    expect(sim.dispatch({ type: 'resetTutorials' }).ok).toBe(true);
    expect(sim.state.onboarding.tutorials).toEqual({});
    runSeconds(sim, 1);
    expect(status(sim, 'tutorial.combat')).toBe('active');
  });
});

describe('onboarding: saves', () => {
  it('a save keeps where every tutorial is', () => {
    const sim = game();
    sim.events.emit('enemyAlerted', { id: 1, enemy: 'enemy.boar' });
    sim.events.emit('dodgeStarted', { dir: { x: 1, y: 0 } });
    const back = reload(sim);
    expect(back.state.onboarding).toEqual(sim.state.onboarding);
    expect(currentStep(back, 'tutorial.combat')?.id).toBe('strike');
  });

  it('an old save: what the player already did is not taught again, the rest still is', () => {
    const sim = game();
    const back = reload(sim, (s) => {
      delete s.global.onboarding;
      (s.global.fishing as { records: Record<string, unknown> }).records = { 'fish.carp': { caught: 2, biggest: 31 } };
      (s.global.encyclopedia as { found: string[] }).found = ['enemy.boar'];
    });
    expect(status(back, 'tutorial.fishing')).toBe('done');
    expect(status(back, 'tutorial.combat')).toBe('done');
    expect(status(back, 'tutorial.hunting')).toBeUndefined();
    expect(status(back, 'tutorial.first-day')).toBeUndefined();
  });
});

describe('onboarding: content', () => {
  it('every text it shows exists in both languages', () => {
    const c = testContent();
    const keys = [
      ...c.onboarding.intro.panels.map((p) => `intro.${p.id}`),
      ...c.onboarding.tutorials.flatMap((t) => {
        const name = t.id.replace(/^tutorial\./, '');
        return [`tutorial.${name}.title`, ...t.steps.map((s) => `tutorial.${name}.${s.id}`)];
      }),
      ...c.onboarding.guide.flatMap((g) => [`guide.${g.id}.tab`, `guide.${g.id}.title`, ...g.entries.map((e) => e.text)]),
      ...c.onboarding.guide.flatMap((g) => g.entries.flatMap((e) => (e.icon && 'key' in e.icon && e.icon.key.startsWith('guide.') ? [e.icon.key] : []))),
    ];
    for (const k of keys) {
      expect(ro).toHaveProperty([k]);
      expect(en).toHaveProperty([k]);
    }
  });
});
