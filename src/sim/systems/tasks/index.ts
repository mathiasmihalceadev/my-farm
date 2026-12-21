import type { TaskDef } from '../../../content';
import type { SimContext, System } from '../../core/system';
import { OK, reject, type EventMap } from '../../core/types';
import { changeMoney } from '../economy';

export interface TasksState {
  /** Progress per task ID (only tasks that have started counting). */
  progress: Record<string, number>;
  /** Completed task IDs, in completion order. Rewards are paid once. */
  done: string[];
}

declare module '../../core/types' {
  interface GameState {
    tasks: TasksState;
  }
  interface CommandMap {
    /** Developer menu: completes a task (pays the reward). */
    debugCompleteTask: { task: string };
  }
  interface EventMap {
    taskProgressed: { task: string; progress: number; goal: number };
    taskCompleted: { task: string; reward: number };
  }
}

/** Reads a dot path (`object.type`) from an event payload. */
function field(payload: unknown, path: string): unknown {
  let v: unknown = payload;
  for (const part of path.split('.')) {
    if (v === null || typeof v !== 'object') return undefined;
    v = (v as Record<string, unknown>)[part];
  }
  return v;
}

/** How much one event adds to a goal that counts events (0 if it does not match): tasks and quests. */
export function eventAmount(goal: { where?: Record<string, string | number | boolean> | undefined; sum?: string | undefined }, payload: unknown): number {
  for (const [path, value] of Object.entries(goal.where ?? {})) if (field(payload, path) !== value) return 0;
  if (!goal.sum) return 1;
  const n = field(payload, goal.sum);
  return typeof n === 'number' && n > 0 ? n : 0;
}

/** How much one event adds to a task's goal (0 if it does not match). */
export function taskAmount(task: TaskDef, payload: unknown): number {
  return eventAmount(task.goal, payload);
}

export function taskProgress(ctx: SimContext, taskId: string): { progress: number; goal: number; done: boolean } {
  const def = ctx.content.tasks.get(taskId);
  const goal = def?.goal.count ?? 0;
  const done = ctx.state.tasks.done.includes(taskId);
  return { progress: done ? goal : Math.min(goal, ctx.state.tasks.progress[taskId] ?? 0), goal, done };
}

/**
 * Optional goals with money rewards (tasks.json). Each task counts one kind of simulation
 * event, so any system's events can drive a task, and an NPC quest can reuse the same counter.
 */
export function createTasksSystem(): System {
  let ctx: SimContext;

  function complete(task: TaskDef): void {
    const t = ctx.state.tasks;
    if (t.done.includes(task.id)) return;
    t.done.push(task.id);
    delete t.progress[task.id];
    if (task.reward > 0) changeMoney(ctx, task.reward, 'task');
    ctx.events.emit('taskCompleted', { task: task.id, reward: task.reward });
  }

  function count(task: TaskDef, amount: number): void {
    const t = ctx.state.tasks;
    if (amount <= 0 || t.done.includes(task.id)) return;
    const progress = Math.min(task.goal.count, (t.progress[task.id] ?? 0) + amount);
    t.progress[task.id] = progress;
    ctx.events.emit('taskProgressed', { task: task.id, progress, goal: task.goal.count });
    if (progress >= task.goal.count) complete(task);
  }

  return {
    id: 'tasks',
    init(c) {
      ctx = c;
      ctx.state.tasks = { progress: {}, done: [] };
      const byEvent = new Map<string, TaskDef[]>();
      for (const task of ctx.content.tasks.values()) {
        const list = byEvent.get(task.goal.event) ?? [];
        list.push(task);
        byEvent.set(task.goal.event, list);
      }
      for (const [event, tasks] of byEvent)
        ctx.events.on(event as keyof EventMap, (payload: unknown) => {
          for (const task of tasks) count(task, taskAmount(task, payload));
        });
      ctx.commands.register('debugCompleteTask', ({ task }) => {
        const def = ctx.content.tasks.get(task);
        if (!def) return reject('unknownTask');
        if (ctx.state.tasks.done.includes(task)) return reject('alreadyDone');
        complete(def);
        return OK;
      });
    },
  };
}
