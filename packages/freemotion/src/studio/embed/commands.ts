import type { RefusalReason, StudioCommand } from '../../embed/protocol.js';


/** The Studio understood a command, or part of it, but can't do it. */
export class CommandRefusal extends Error {
  constructor(readonly reason: RefusalReason, message: string) {
    super(message);
  }
}

type Check = (value: unknown) => boolean;

const isFrame: Check = Number.isInteger;
const isString: Check = value => typeof value === 'string';
const isBoolean: Check = value => typeof value === 'boolean';
const isRange: Check = (value) => {
  const { from, to } = (value ?? {}) as Record<string, unknown>;
  return value === null || (isFrame(from) && isFrame(to));
};
const isPickMode: Check = value => value === 'point' || value === 'area';
const optional = (check: Check): Check => value => value === undefined || check(value);

/** The fields of each command. */
const FIELDS: { readonly [Type in StudioCommand['type']]: Record<Exclude<keyof Extract<StudioCommand, { type: Type }>, 'type'>, Check> } = {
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

export const COMMANDS = Object.keys(FIELDS) as StudioCommand['type'][];

/** Checks a message of the page, which can be anything. */
export function parseCommand(message: { readonly type: string }): StudioCommand {
  const { type } = message;
  if (!Object.hasOwn(FIELDS, type)) {
    throw new CommandRefusal('unsupported', `This version of the Studio has no "${type}" command.`);
  }
  const fields: Record<string, Check> = FIELDS[type as StudioCommand['type']];
  const values: Record<string, unknown> = message;
  const wrong = Object.keys(fields).find(name => !fields[name]!(values[name]));
  if (wrong) {
    throw new CommandRefusal('invalid', `"${wrong}" is missing or wrong in the "${type}" command.`);
  }
  return message as StudioCommand;
}
