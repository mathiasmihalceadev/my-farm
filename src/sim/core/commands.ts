import type { Command, CommandOf, CommandResult, CommandType } from './types';

export type CommandHandler<K extends CommandType> = (command: CommandOf<K>) => CommandResult;

/** Routes each command type to the one system that owns it. */
export class CommandBus {
  private handlers = new Map<CommandType, CommandHandler<never>>();

  register<K extends CommandType>(type: K, handler: CommandHandler<K>): void {
    if (this.handlers.has(type)) throw new Error(`command "${type}" already has a handler`);
    this.handlers.set(type, handler as CommandHandler<never>);
  }

  has(type: CommandType): boolean {
    return this.handlers.has(type);
  }

  dispatch(command: Command): CommandResult {
    const handler = this.handlers.get(command.type) as CommandHandler<CommandType> | undefined;
    if (!handler) return { ok: false, reason: 'unknownCommand' };
    return handler(command as CommandOf<CommandType>);
  }
}
