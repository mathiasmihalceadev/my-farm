import type { Content } from '../../content/schema';
import type { MapRegistry } from '../systems/map/map';
import type { CommandBus } from './commands';
import type { EventBus } from './events';
import type { Rng } from './rng';
import type { GameState } from './types';

/** Everything a system may use. Systems talk to each other only through commands, events and state. */
export interface SimContext {
  readonly state: GameState;
  readonly events: EventBus;
  readonly commands: CommandBus;
  readonly rng: Rng;
  readonly content: Content;
  readonly maps: MapRegistry;
}

export interface System {
  readonly id: string;
  /** Creates the system's state slice, registers its commands and subscribes to events. */
  init(ctx: SimContext): void;
  /** Called once per fixed step while the simulation is not paused. */
  step?(ctx: SimContext, dtSeconds: number): void;
}
