import type { Content } from '../../content/schema';
import { MapRegistry, type MapSource } from '../systems/map/map';
import { FixedStepClock } from './clock';
import { CommandBus } from './commands';
import { EventBus } from './events';
import { Rng } from './rng';
import type { SimContext, System } from './system';
import { OK, reject, type Command, type CommandResult, type GameState } from './types';

export const SAVE_VERSION = 1;
/** Simulation step: 60 steps per real second. */
export const STEP_MS = 1000 / 60;

export interface SimulationOptions {
  content: Content;
  maps: readonly MapSource[];
  systems: readonly System[];
  seed?: number;
}

/** The whole game: state, rules and the fixed-step loop. Knows nothing about rendering. */
export class Simulation {
  readonly state: GameState;
  readonly events = new EventBus();
  readonly commands = new CommandBus();
  readonly rng: Rng;
  readonly content: Content;
  readonly maps: MapRegistry;
  readonly clock = new FixedStepClock(STEP_MS);
  private readonly systems: readonly System[];
  private readonly ctx: SimContext;

  constructor(options: SimulationOptions) {
    const seed = (options.seed ?? Date.now()) >>> 0;
    this.content = options.content;
    this.maps = new MapRegistry(options.maps, options.content.objects);
    // System slices are added by each system's init().
    this.state = { version: SAVE_VERSION, seed, rng: Rng.createState(seed), pause: [] } as unknown as GameState;
    this.rng = new Rng(this.state.rng);
    this.systems = options.systems;
    this.ctx = { state: this.state, events: this.events, commands: this.commands, rng: this.rng, content: this.content, maps: this.maps };

    this.commands.register('pause', ({ reason }) => {
      if (!reason) return reject('missingReason');
      if (!this.state.pause.includes(reason)) {
        this.state.pause.push(reason);
        this.events.emit('paused', { reasons: [...this.state.pause] });
      }
      return OK;
    });
    this.commands.register('resume', ({ reason }) => {
      const i = this.state.pause.indexOf(reason);
      if (i < 0) return reject('notPaused');
      this.state.pause.splice(i, 1);
      if (this.state.pause.length === 0) this.events.emit('resumed', {});
      return OK;
    });

    for (const system of this.systems) system.init(this.ctx);
  }

  get paused(): boolean {
    return this.state.pause.length > 0;
  }

  /** The only way to change the game: validate and apply a command. */
  dispatch(command: Command): CommandResult {
    const result = this.commands.dispatch(command);
    if (!result.ok) this.events.emit('commandRejected', { command: command.type, reason: result.reason });
    return result;
  }

  /** Feed real elapsed time; runs as many fixed steps as fit. */
  update(realDeltaMs: number): number {
    return this.clock.advance(realDeltaMs, () => this.step());
  }

  /** One fixed step. */
  step(): void {
    if (this.paused) return;
    const dt = STEP_MS / 1000;
    for (const system of this.systems) system.step?.(this.ctx, dt);
  }
}
