import { describe, expect, it } from 'vitest';
import { loadContent, type TaskDef } from '../../src/content';
import { taskAmount, taskProgress } from '../../src/sim';
import { farmSim, hold, noRegrowth, record, runSeconds, simOn, standOn, swing, farmPlaces } from './helpers';

describe('tasks content', () => {
  it('has the six v0.1 tasks, then the v0.2 animal tasks and the v0.3 Codru tasks, all with money rewards', () => {
    const tasks = [...loadContent().tasks.values()];
    expect(tasks.map((t) => t.id)).toEqual([
      'task.clear-weeds',
      'task.plant-seeds',
      'task.first-harvest',
      'task.sell-goods',
      'task.place-fences',
      'task.build-chest',
      'task.first-animal',
      'task.animal-products',
      'task.codru-forage',
      'task.porcini',
      'task.catch-fish',
      'task.fallen-tree',
      'task.catch-swarm',
      'task.first-honey',
      'task.wild-animals',
      'task.special-places',
    ]);
    for (const t of tasks) expect(t.reward).toBeGreaterThan(0);
  });
});

describe('task counters', () => {
  const task: TaskDef = { id: 'task.x', goal: { event: 'itemSold', where: { item: 'crop.radish', 'meta.kind': 'a' }, sum: 'price', count: 100 }, reward: 1 };

  it('matches payload fields (dot paths) and sums a field', () => {
    expect(taskAmount(task, { item: 'crop.radish', meta: { kind: 'a' }, price: 35 })).toBe(35);
    expect(taskAmount(task, { item: 'crop.potato', meta: { kind: 'a' }, price: 35 })).toBe(0);
    expect(taskAmount(task, { item: 'crop.radish', price: 35 })).toBe(0);
    expect(taskAmount({ ...task, goal: { event: 'x', count: 1 } }, {})).toBe(1);
  });

  it('clearing 10 weeds completes the task once and pays the reward', () => {
    const sim = noRegrowth(simOn(['S...........', 'wwwwwwwwwww.', '............', '...D........']));
    const done = record(sim, 'taskCompleted');
    const money = sim.state.economy.money;
    hold(sim, 'tool.scythe', 1, 3);
    for (let x = 0; x < 11; x++) {
      standOn(sim, x, 2, 'up');
      swing(sim, { x, y: 1 });
    }
    expect(sim.state.world.maps['map.test']!.objects.filter((o) => o.type === 'object.weed')).toHaveLength(0);
    const reward = sim.content.tasks.get('task.clear-weeds')!.reward;
    expect(done).toEqual([{ task: 'task.clear-weeds', reward }]);
    expect(sim.state.economy.money).toBe(money + reward);
    expect(taskProgress(sim, 'task.clear-weeds')).toEqual({ progress: 10, goal: 10, done: true });
    expect(sim.state.tasks.done).toEqual(['task.clear-weeds']);
  });

  it('counts planted seeds, placed fences and a crafted chest', () => {
    const sim = noRegrowth(simOn(['S...........', '............', '............', '............', '...D........']));
    const progressed = record(sim, 'taskProgressed');
    standOn(sim, 2, 2);
    hold(sim, 'place.fence-wattle', 10, 5);
    for (const tile of [
      { x: 1, y: 1 },
      { x: 2, y: 1 },
    ])
      sim.dispatch({ type: 'useItem', tile });
    expect(taskProgress(sim, 'task.place-fences')).toEqual({ progress: 2, goal: 10, done: false });
    hold(sim, 'tool.hoe', 1, 0);
    swing(sim, { x: 3, y: 3 });
    hold(sim, 'seed.radish', 3, 4);
    sim.dispatch({ type: 'useItem', tile: { x: 3, y: 3 } });
    expect(taskProgress(sim, 'task.plant-seeds').progress).toBe(1);
    sim.state.inventory.slots[10] = { item: 'item.wood', count: 50 };
    const money = sim.state.economy.money;
    expect(sim.dispatch({ type: 'craft', recipe: 'recipe.chest' }).ok).toBe(true);
    expect(taskProgress(sim, 'task.build-chest').done).toBe(true);
    expect(sim.state.economy.money).toBe(money + sim.content.tasks.get('task.build-chest')!.reward);
    expect(progressed.map((p) => p.task)).toEqual(['task.place-fences', 'task.place-fences', 'task.plant-seeds', 'task.build-chest']);
    runSeconds(sim, 1);
  });

  it('sums coins of goods sold', () => {
    const sim = farmSim();
    const { cart, atCart } = farmPlaces();
    standOn(sim, atCart.x, atCart.y, 'up');
    sim.dispatch({ type: 'debugAdvanceTime', minutes: 180 });
    sim.state.inventory.slots[8] = { item: 'crop.potato', count: 7 };
    sim.dispatch({ type: 'interact', tile: cart });
    expect(sim.dispatch({ type: 'sell', slot: 8 }).ok).toBe(true);
    const sold = 7 * sim.content.items.get('crop.potato')!.sellPrice!;
    expect(taskProgress(sim, 'task.sell-goods').progress).toBe(Math.min(500, sold));
    expect(taskProgress(sim, 'task.sell-goods').done).toBe(sold >= 500);
  });

  it('debug command completes a task once', () => {
    const sim = farmSim();
    expect(sim.dispatch({ type: 'debugCompleteTask', task: 'task.first-harvest' }).ok).toBe(true);
    expect(sim.dispatch({ type: 'debugCompleteTask', task: 'task.first-harvest' }).ok).toBe(false);
    expect(sim.dispatch({ type: 'debugCompleteTask', task: 'task.nope' }).ok).toBe(false);
  });
});
