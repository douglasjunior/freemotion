import type {
  StudioCommand,
  StudioComposition,
  StudioError,
  StudioEvent,
  StudioFrame,
  StudioMessage,
  StudioRange,
  StudioSequence,
  StudioState,
  StudioTimeline,
} from '../../embed/protocol.js';
import type { EmbedOptions } from '../../shared/embed-options.js';

import { CommandRefusal, COMMANDS, parseCommand } from './commands.js';


/** The commands that change the Studio. The channel answers the others by itself. */
export type StudioAction = Exclude<StudioCommand, { type: 'get-state' | 'get-timeline' }>;

export type EmbeddedStudio = {
  readonly compositions: readonly StudioComposition[];
  /** Gives the value to answer with. Throws a `CommandRefusal` when it can't do it. */
  readonly run: (action: StudioAction, state: StudioState) => unknown;
};

/** While it plays, the frame is sent 10 times per second at most. */
const FRAME_INTERVAL_MS = 100;

type IncomingMessage = { readonly type: string; readonly requestId?: string | number };

function isForStudio(data: unknown): data is IncomingMessage {
  const message = data as Record<string, unknown> | null;
  return typeof message === 'object'
    && message?.target === 'freemotion-studio'
    && message.version === 1
    && typeof message.type === 'string'
    && ['undefined', 'string', 'number'].includes(typeof message.requestId);
}

const isSameRange = (a: StudioRange | null, b: StudioRange | null) => a?.from === b?.from && a?.to === b?.to;

const isSameState = (a: StudioState, b: StudioState) =>
  a.compositionId === b.compositionId && a.playing === b.playing && a.loop === b.loop && a.muted === b.muted && isSameRange(a.range, b.range);

/** Talks to the page that shows the Studio in an iframe. It says nothing until the page says hello. */
export class EmbedChannel {
  private pageOrigin: string | undefined;
  /** Whether the page already has the `ready` message, which comes before any other. */
  private isAnnounced = false;
  private studio: EmbeddedStudio | undefined;
  private state: StudioState | null = null;
  private timeline: StudioTimeline | null = null;
  private errors: { readonly build?: StudioError; readonly render?: StudioError } = {};
  private sentFrame: (StudioFrame & { readonly at: number }) | undefined;

  constructor(private readonly options: EmbedOptions) {
    window.addEventListener('message', this.onMessage);
  }

  /** The Studio is on the screen. */
  attach(studio: EmbeddedStudio): void {
    this.studio = studio;
    this.announce();
  }

  setState(state: StudioState): void {
    const previous = this.state;
    this.state = state;
    if (previous?.compositionId !== state.compositionId) {
      this.timeline = null;
    }
    if (!previous || !isSameState(previous, state)) {
      this.send({ type: 'state', ...state });
    }
    this.sendFrame(state);
  }

  setTimeline(timeline: StudioTimeline): void {
    this.timeline = timeline;
    this.send({ type: 'timeline', ...timeline });
  }

  select(compositionId: string, sequence: StudioSequence): void {
    this.send({ type: 'select', compositionId, sequence });
  }

  /** Without an error, it says that the project works again. */
  setError(kind: StudioError['kind'], error?: Omit<StudioError, 'kind'>): void {
    const previous = this.error;
    this.errors = { ...this.errors, [kind]: error && { kind, ...error } };
    if (this.error?.kind === previous?.kind && this.error?.message === previous?.message) {
      return;
    }
    if (this.studio) {
      this.send({ type: 'error', error: this.error });
    } else {
      this.announce();
    }
  }

  /** A project that doesn't compile may also fail to draw, and compiling comes first. */
  private get error(): StudioError | null {
    return this.errors.build ?? this.errors.render ?? null;
  }

  private readonly onMessage = ({ source, origin, data }: MessageEvent<unknown>): void => {
    if (source !== window.parent || !this.options.origins.includes(origin) || !isForStudio(data)) {
      return;
    }
    if (data.type === 'hello') {
      this.pageOrigin = origin;
      this.isAnnounced = false;
      this.announce();
      // Nobody waits any more for what the page asked before.
      if (this.state) {
        this.studio?.run({ type: 'cancel-pick' }, this.state);
      }
    } else if (origin === this.pageOrigin) {
      void this.answer(data);
    }
  };

  /** Tells the page everything, as soon as there is a Studio or a reason not to have one. */
  private announce(): void {
    if (!this.studio && !this.error) {
      return;
    }
    this.isAnnounced = true;
    this.send({
      type: 'ready',
      freemotion: this.options.version,
      commands: COMMANDS,
      compositions: this.studio?.compositions ?? [],
      state: this.state,
      timeline: this.timeline,
      error: this.error,
    });
  }

  private async answer(message: IncomingMessage): Promise<void> {
    const { requestId } = message;
    try {
      const value = await this.run(parseCommand(message)) ?? null;
      if (requestId !== undefined) {
        this.send({ type: 'result', requestId, ok: true, value });
      }
    } catch (error) {
      if (!(error instanceof CommandRefusal)) {
        throw error;
      }
      if (requestId !== undefined) {
        this.send({ type: 'result', requestId, ok: false, reason: error.reason, message: error.message });
      }
    }
  }

  private run(command: StudioCommand): unknown {
    if (!this.studio || !this.state) {
      throw new CommandRefusal('unavailable', this.error?.message ?? 'The project has no compositions.');
    }
    if (command.type === 'pick' && this.error) {
      throw new CommandRefusal('unavailable', `There is no picture: ${this.error.message}`);
    }
    switch (command.type) {
      case 'get-state':
        return this.state;
      case 'get-timeline':
        return this.timeline;
      default:
        return this.studio.run(command, this.state);
    }
  }

  /** The frame where it stops is never skipped, because `playing` changes with it. */
  private sendFrame({ compositionId, frame, playing }: StudioState): void {
    const { sentFrame } = this;
    const now = performance.now();
    const isSame = sentFrame?.compositionId === compositionId && sentFrame.frame === frame && sentFrame.playing === playing;
    const isTooSoon = playing && sentFrame?.playing && now - sentFrame.at < FRAME_INTERVAL_MS;
    if (!isSame && !isTooSoon) {
      this.sentFrame = { compositionId, frame, playing, at: now };
      this.send({ type: 'frame', compositionId, frame, playing });
    }
  }

  private send(event: StudioEvent): void {
    if (this.pageOrigin && this.isAnnounced) {
      window.parent.postMessage({ source: 'freemotion-studio', version: 1, ...event } satisfies StudioMessage, this.pageOrigin);
    }
  }
}
