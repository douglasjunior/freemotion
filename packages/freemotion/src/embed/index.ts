// `freemotion/embed`: controls a Studio that the page shows in an iframe. This file runs in the browser
// as it is, without a bundler, so it can only import types.
import type {
  CommandData,
  CommandType,
  CommandValue,
  PageMessage,
  PickMode,
  RefusalReason,
  StudioError,
  StudioFrame,
  StudioMessage,
  StudioPick,
  StudioRange,
  StudioResult,
  StudioSelection,
  StudioSnapshot,
  StudioState,
  StudioTimeline,
} from './protocol.js';


export type * from './protocol.js';

export type ConnectStudioOptions = {
  /** Origin of the Studio, such as `http://localhost:3000`. */
  readonly origin: string;
  /** The Studio is connected. It is called again when the Studio reloads, as when the list of compositions changes. */
  readonly onReady?: (snapshot: StudioSnapshot) => void;
  /** The state, when it connects and when something other than the frame changes. */
  readonly onState?: (state: StudioState) => void;
  /** The frame changed: up to 10 times per second while it plays, and always for the one where it stops. */
  readonly onFrame?: (frame: StudioFrame) => void;
  /** The named sequences, once the Studio finds them and when they change. */
  readonly onTimeline?: (timeline: StudioTimeline) => void;
  /** Someone clicked a sequence of the timeline. */
  readonly onSelect?: (selection: StudioSelection) => void;
  /** The problem of the project or `null` without one, when it connects and when it changes. */
  readonly onError?: (error: StudioError | null) => void;
};

/** Commands work once the Studio is connected. They fail with a `StudioCommandError` before, and when the Studio refuses them. */
export type StudioConnection = {
  readonly getState: () => Promise<StudioState>;
  /** `null` while the Studio is still looking for the sequences. */
  readonly getTimeline: () => Promise<StudioTimeline | null>;
  /** Pauses and shows a frame, the closest one that exists. */
  readonly seek: (frame: number, compositionId?: string) => Promise<void>;
  readonly selectComposition: (compositionId: string, frame?: number) => Promise<void>;
  /**
   * Plays from the current frame, or from `from`. With `to` it stops right before that frame, so the
   * `from` and `to` of a sequence play all of it. The browser may not allow sound before the person
   * uses the Studio: then it plays without it.
   */
  readonly play: (range?: Partial<StudioRange>) => Promise<{ readonly audioBlocked: boolean }>;
  readonly pause: () => Promise<void>;
  /** `range` highlights a part of the timeline, as dragging with Shift does. `null` clears it. */
  readonly set: (options: CommandData['set']) => Promise<void>;
  /**
   * Pauses and waits for the person to click a point of the picture, or to drag over an area. It fails with
   * the reason `cancelled` if they press Esc, or after `cancelPick` or another `pick`.
   */
  readonly pick: (mode: PickMode) => Promise<StudioPick>;
  readonly cancelPick: () => Promise<void>;
  /** Gives the keyboard to the Studio. */
  readonly focus: () => Promise<void>;
  /** Stops listening to the Studio. */
  readonly close: () => void;
};

export class StudioCommandError extends Error {
  /** `disconnected`: the Studio is not connected, or reloaded before it answered. */
  constructor(readonly reason: RefusalReason | 'disconnected', message: string) {
    super(message);
    this.name = 'StudioCommandError';
  }
}

type Request = {
  readonly type: CommandType;
  readonly resolve: (value: never) => void;
  readonly reject: (error: StudioCommandError) => void;
};

/** Connects to the Studio of an iframe, now and every time it loads. Connect once to each iframe. */
export function connectStudio(iframe: HTMLIFrameElement, options: ConnectStudioOptions): StudioConnection {
  const { origin } = options;
  const requests = new Map<string | number, Request>();
  // The answers to a connection that was closed may still arrive, and this one must not take them as its own.
  const connectionId = Math.random().toString(36).slice(2);
  let lastRequest = 0;
  let isConnected = false;

  const post = (message: Omit<PageMessage, 'target' | 'version'>) => {
    iframe.contentWindow?.postMessage({ target: 'freemotion-studio', version: 1, ...message } satisfies PageMessage, origin);
  };

  const send = <Type extends CommandType>(type: Type, data: CommandData[Type]) => new Promise<CommandValue[Type]>((resolve, reject) => {
    if (!isConnected || !iframe.contentWindow) {
      reject(new StudioCommandError('disconnected', 'The Studio is not connected.'));
      return;
    }
    lastRequest += 1;
    const requestId = `${connectionId}-${lastRequest}`;
    requests.set(requestId, { type, resolve, reject });
    post({ type, data, requestId });
  });

  const settle = (result: StudioResult) => {
    const request = requests.get(result.requestId);
    requests.delete(result.requestId);
    if (result.ok) {
      request?.resolve(result.value as never);
    } else {
      request?.reject(new StudioCommandError(result.reason, result.message));
    }
  };

  const receive = ({ type, data }: StudioMessage) => {
    switch (type) {
      case 'ready':
        isConnected = true;
        options.onReady?.(data);
        if (data.state) {
          options.onState?.(data.state);
        }
        if (data.timeline) {
          options.onTimeline?.(data.timeline);
        }
        options.onError?.(data.error);
        break;
      case 'state':
        options.onState?.(data);
        break;
      case 'frame':
        options.onFrame?.(data);
        break;
      case 'timeline':
        options.onTimeline?.(data);
        break;
      case 'select':
        options.onSelect?.(data);
        break;
      case 'error':
        options.onError?.(data);
        break;
      case 'result':
        settle(data);
        break;
    }
  };

  const onMessage = (event: MessageEvent<Partial<StudioMessage> | null>) => {
    const isFromStudio = event.source === iframe.contentWindow && event.origin === origin;
    if (isFromStudio && event.data?.source === 'freemotion-studio' && event.data.version === 1) {
      receive(event.data as StudioMessage);
    }
  };

  const disconnect = () => {
    isConnected = false;
    requests.forEach(({ reject }) => reject(new StudioCommandError('disconnected', 'The Studio reloaded before it answered.')));
    requests.clear();
  };

  const connect = () => {
    disconnect();
    post({ type: 'hello' });
  };

  window.addEventListener('message', onMessage);
  iframe.addEventListener('load', connect);
  // The Studio may have loaded before. Until it does, the iframe has an empty page that nobody can answer from.
  if (iframe.contentDocument?.URL !== 'about:blank') {
    connect();
  }

  return {
    getState: () => send('get-state', undefined),
    getTimeline: () => send('get-timeline', undefined),
    seek: (frame, compositionId) => send('seek', { frame, compositionId }),
    selectComposition: (compositionId, frame) => send('select-composition', { compositionId, frame }),
    play: (range = {}) => send('play', range),
    pause: () => send('pause', undefined),
    set: changes => send('set', changes),
    pick: mode => send('pick', { mode }),
    cancelPick: () => send('cancel-pick', undefined),
    focus: () => send('focus', undefined),
    close: () => {
      if ([...requests.values()].some(({ type }) => type === 'pick')) {
        post({ type: 'cancel-pick' });
      }
      window.removeEventListener('message', onMessage);
      iframe.removeEventListener('load', connect);
      disconnect();
    },
  };
}
