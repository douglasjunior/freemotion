import type { CommandData, CommandType, CommandValue, RefusalReason, StudioState } from '../../embed/protocol.js';


/** The Studio understood a command, or part of it, but can't do it. */
export class CommandRefusal extends Error {
  constructor(readonly reason: RefusalReason, message: string) {
    super(message);
  }
}

/** Does one command, in the state that the page knows, and gives its answer. Throws a `CommandRefusal` when it can't. */
export type CommandHandler<Type extends CommandType> = (data: CommandData[Type], state: StudioState) => CommandValue[Type] | Promise<CommandValue[Type]>;
export type CommandHandlers<Types extends CommandType = CommandType> = { readonly [Type in Types]: CommandHandler<Type> };

type Check = (value: unknown) => boolean;

const isFrame: Check = Number.isFinite;
const isString: Check = value => typeof value === 'string';
const isBoolean: Check = value => typeof value === 'boolean';
const isRange: Check = (value) => {
  const { from, to } = (value ?? {}) as Record<string, unknown>;
  return value === null || (isFrame(from) && isFrame(to));
};
const isPickMode: Check = value => value === 'point' || value === 'area';
const optional = (check: Check): Check => value => value === undefined || check(value);

/** The fields of each command. */
const FIELDS: { readonly [Type in CommandType]: { readonly [Name in keyof CommandData[Type]]-?: Check } } = {
  'get-state': {},
  'get-timeline': {},
  seek: { frame: isFrame, compositionId: optional(isString) },
  'select-composition': { compositionId: isString, frame: optional(isFrame) },
  play: { from: optional(isFrame), to: optional(isFrame) },
  pause: {},
  set: { loop: optional(isBoolean), muted: optional(isBoolean), range: optional(isRange) },
  focus: {},
  pick: { mode: isPickMode },
  'cancel-pick': {},
};

export const COMMANDS = Object.keys(FIELDS) as CommandType[];

const isCommand = (type: string): type is CommandType => Object.hasOwn(FIELDS, type);

/** Does the command of a message of the page, which can be anything. */
export async function runCommand(handlers: CommandHandlers, state: StudioState, type: string, data: unknown): Promise<unknown> {
  if (!isCommand(type)) {
    throw new CommandRefusal('unsupported', `This version of the Studio has no "${type}" command.`);
  }
  const values = (data ?? {}) as Record<string, unknown>;
  const wrong = Object.entries<Check>(FIELDS[type]).find(([name, check]) => !check(values[name]));
  if (wrong) {
    throw new CommandRefusal('invalid', `"${wrong[0]}" is missing or wrong in the "${type}" command.`);
  }
  return (handlers[type] as CommandHandler<CommandType>)(values as CommandData[CommandType], state);
}
