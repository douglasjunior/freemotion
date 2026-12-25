import type {
  CommandType,
  StudioComposition,
  StudioError,
  StudioEventData,
  StudioFrame,
  StudioMessage,
  StudioRange,
  StudioSequence,
  StudioState,
  StudioTimeline,
} from '../../embed/protocol.js';
import type { EmbedOptions } from '../../shared/embed-options.js';

import { CommandRefusal, COMMANDS, runCommand, type CommandHandlers } from './commands.js';


export type EmbeddedStudio = {
  readonly compositions: readonly StudioComposition[];
  /** The commands that the Studio does. The channel answers the ones that only ask for something. */
  readonly handlers: CommandHandlers<Exclude<CommandType, 'get-state' | 'get-timeline'>>;
};

/** While it plays, the frame is sent 10 times per second at most. */
const FRAME_INTERVAL_MS = 100;

type IncomingMessage = { readonly type: string; readonly data?: unknown; readonly requestId?: string | number };

function isForStudio(data: unknown): data is IncomingMessage {
  const message = data as Record<string, unknown> | null;
  return typeof message === 'object'
    && message?.target === 'freemotion-studio'
    && message.version === 1
    && typeof message.type === 'string'
    && ['undefined', 'string', 'number'].includes(typeof message.requestId);
}

const isSameRange = (a: StudioRange | null, b: StudioRange | null) => a?.from === b?.from && a?.to === b?.to;

const isSameError = (a: StudioError | null, b: StudioError | null) => a?.kind === b?.kind && a?.file === b?.file && a?.message === b?.message;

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
  private readonly errors = new Map<StudioError['kind'], StudioError>();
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
      this.send('state', state);
    }
    this.sendFrame(state);
  }

  setTimeline(timeline: StudioTimeline): void {
    this.timeline = timeline;
    this.send('timeline', timeline);
  }

  select(compositionId: string, sequence: StudioSequence): void {
    this.send('select', { compositionId, sequence });
  }

  /** With `null`, that problem is over. */
  setError(kind: StudioError['kind'], error: Omit<StudioError, 'kind'> | null): void {
    const previous = this.error;
    if (error) {
      this.errors.set(kind, { kind, ...error });
    } else {
      this.errors.delete(kind);
    }
    if (isSameError(this.error, previous)) {
      return;
    }
    if (this.studio) {
      this.send('error', this.error);
    } else {
      this.announce();
    }
  }

  /** The first problem to solve: what doesn't compile doesn't load, and what doesn't load isn't drawn. */
  private get error(): StudioError | null {
    return this.errors.get('build') ?? this.errors.get('load') ?? this.errors.get('render') ?? null;
  }

  private readonly onMessage = ({ source, origin, data }: MessageEvent<unknown>): void => {
    if (source !== window.parent || !this.options.origins.includes(origin) || !isForStudio(data)) {
      return;
    }
    if (data.type === 'hello') {
      this.pageOrigin = origin;
      this.isAnnounced = false;
      this.announce();
      if (this.state) {
        void this.studio?.handlers['cancel-pick'](undefined, this.state); // Nobody waits for it any more.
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
    this.send('ready', {
      freemotion: this.options.version,
      commands: COMMANDS,
      compositions: this.studio?.compositions ?? [],
      state: this.state,
      timeline: this.timeline,
      error: this.error,
    });
  }

  private async answer({ type, data, requestId }: IncomingMessage): Promise<void> {
    try {
      const value = await this.run(type, data) ?? null;
      if (requestId !== undefined) {
        this.send('result', { requestId, ok: true, value });
      }
    } catch (error) {
      if (!(error instanceof CommandRefusal)) {
        throw error;
      }
      if (requestId !== undefined) {
        this.send('result', { requestId, ok: false, reason: error.reason, message: error.message });
      }
    }
  }

  private async run(type: string, data: unknown): Promise<unknown> {
    if (!this.studio || !this.state) {
      throw new CommandRefusal('unavailable', this.error?.message ?? 'The project has no compositions.');
    }
    if (type === 'pick' && this.error) {
      throw new CommandRefusal('unavailable', `There is no picture: ${this.error.message}`);
    }
    const handlers: CommandHandlers = {
      ...this.studio.handlers,
      'get-state': (_, state) => state,
      'get-timeline': () => this.timeline,
    };
    return runCommand(handlers, this.state, type, data);
  }

  /** The frame where it stops is never skipped, because `playing` changes with it. */
  private sendFrame({ compositionId, frame, playing }: StudioState): void {
    const { sentFrame } = this;
    const now = performance.now();
    const isSame = sentFrame?.compositionId === compositionId && sentFrame.frame === frame && sentFrame.playing === playing;
    const isTooSoon = playing && sentFrame?.playing && now - sentFrame.at < FRAME_INTERVAL_MS;
    if (!isSame && !isTooSoon) {
      this.sentFrame = { compositionId, frame, playing, at: now };
      this.send('frame', { compositionId, frame, playing });
    }
  }

  private send<Type extends keyof StudioEventData>(type: Type, data: StudioEventData[Type]): void {
    if (this.pageOrigin && this.isAnnounced) {
      window.parent.postMessage({ source: 'freemotion-studio', version: 1, type, data } as StudioMessage, this.pageOrigin);
    }
  }
}
