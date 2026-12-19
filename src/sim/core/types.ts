// Core types shared by every system. Systems extend CommandMap, EventMap and
// GameState through declaration merging (`declare module '../../core/types'`),
// so a new system never has to edit this file or another system.

export interface Vec2 {
  x: number;
  y: number;
}

/** Integer tile coordinates. */
export interface TilePos {
  x: number;
  y: number;
}

export type Facing = 'down' | 'up' | 'left' | 'right';

/** Serializable RNG state (saved with the game). */
export interface RngState {
  s: number;
}

export interface GameState {
  /** Save format version; bump with a migration when the shape changes. */
  version: number;
  seed: number;
  rng: RngState;
  /** Reasons the simulation is paused (menu ids). Empty = running. */
  pause: string[];
}

export interface CommandMap {
  pause: { reason: string };
  resume: { reason: string };
}

export interface EventMap {
  paused: { reasons: string[] };
  resumed: NoPayload;
  commandRejected: { command: string; reason: string };
  /**
   * The state was replaced by a loaded save. Systems that keep derived data (collision,
   * occupancy, soil cover, placed paths) rebuild it from the state.
   */
  stateLoaded: NoPayload;
  /** Loading: a generated map was made anew by a newer world generator; what pointed into it must be found again. */
  mapRegenerated: { mapId: string };
}

/** Payload of a command or event that carries no data. */
export type NoPayload = Record<never, never>;

export type CommandType = keyof CommandMap;
export type CommandOf<K extends CommandType> = { type: K } & CommandMap[K];
export type Command = { [K in CommandType]: CommandOf<K> }[CommandType];

export type CommandResult = { ok: true } | { ok: false; reason: string };

export const OK: CommandResult = Object.freeze({ ok: true });
export function reject(reason: string): CommandResult {
  return { ok: false, reason };
}
