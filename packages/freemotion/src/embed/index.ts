// `freemotion/embed`: controls a Studio that the page shows in an iframe. This file runs in the browser
// as it is, without a bundler, so it can only import types.
import type {
  PageMessage,
  PickMode,
  RefusalReason,
  StudioCommand,
  StudioCommandValues,
  StudioError,
  StudioEvent,
  StudioMessage,
  StudioFrame,
  StudioPick,
  StudioRange,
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
  /** Something other than the frame changed. */
  readonly onState?: (state: StudioState) => void;
  /** Up to 10 times per second while it plays, and always for the frame where it stops. */
  readonly onFrame?: (frame: StudioFrame) => void;
  readonly onTimeline?: (timeline: StudioTimeline) => void;
  /** Someone clicked a sequence of the timeline. */
  readonly onSelect?: (selection: StudioSelection) => void;
  /** The project stopped working or, with `null`, works again. */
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
  readonly set: (options: { readonly loop?: boolean; readonly muted?: boolean; readonly range?: StudioRange | null }) => Promise<void>;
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
  readonly command: StudioCommand['type'];
  readonly resolve: (value: never) => void;
  readonly reject: (error: StudioCommandError) => void;
};

export function connectStudio(iframe: HTMLIFrameElement, options: ConnectStudioOptions): StudioConnection {
  const { origin } = options;
  const requests = new Map<string | number, Request>();
  // Other connections to the same iframe receive the answers too, and must not take them as theirs.
  const connectionId = Math.random().toString(36).slice(2);
  let lastRequest = 0;
  let isConnected = false;

  const post = (message: StudioCommand | { readonly type: 'hello' }, requestId?: string) => {
    iframe.contentWindow?.postMessage({ target: 'freemotion-studio', version: 1, requestId, ...message } satisfies PageMessage, origin);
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

  const send = <Value = void>(command: StudioCommand) => new Promise<Value>((resolve, reject) => {
    if (!isConnected || !iframe.contentWindow) {
      reject(new StudioCommandError('disconnected', 'The Studio is not connected.'));
      return;
    }
    lastRequest += 1;
    const requestId = `${connectionId}-${lastRequest}`;
    requests.set(requestId, { command: command.type, resolve, reject });
    post(command, requestId);
  });

  const receive = (event: StudioEvent) => {
    switch (event.type) {
      case 'ready':
        isConnected = true;
        options.onReady?.(event);
        if (event.state) {
          options.onState?.(event.state);
        }
        if (event.timeline) {
          options.onTimeline?.(event.timeline);
        }
        options.onError?.(event.error);
        break;
      case 'state':
        options.onState?.(event);
        break;
      case 'frame':
        options.onFrame?.(event);
        break;
      case 'timeline':
        options.onTimeline?.(event);
        break;
      case 'select':
        options.onSelect?.(event);
        break;
      case 'error':
        options.onError?.(event.error);
        break;
      case 'result': {
        const request = requests.get(event.requestId);
        requests.delete(event.requestId);
        if (event.ok) {
          request?.resolve(event.value as never);
        } else {
          request?.reject(new StudioCommandError(event.reason, event.message));
        }
        break;
      }
    }
  };

  const onMessage = (event: MessageEvent<Partial<StudioMessage> | null>) => {
    const isFromStudio = event.source === iframe.contentWindow && event.origin === origin;
    if (isFromStudio && event.data?.source === 'freemotion-studio' && event.data.version === 1) {
      const { source: _source, version: _version, ...studioEvent } = event.data as StudioMessage;
      receive(studioEvent);
    }
  };

  window.addEventListener('message', onMessage);
  iframe.addEventListener('load', connect);
  // The Studio may have loaded before. Until it does, the iframe has an empty page that nobody can answer from.
  if (iframe.contentDocument?.URL !== 'about:blank') {
    connect();
  }

  return {
    getState: () => send<StudioCommandValues['get-state']>({ type: 'get-state' }),
    getTimeline: () => send<StudioCommandValues['get-timeline']>({ type: 'get-timeline' }),
    seek: (frame, compositionId) => send({ type: 'seek', frame, compositionId }),
    selectComposition: (compositionId, frame) => send({ type: 'select-composition', compositionId, frame }),
    play: range => send<StudioCommandValues['play']>({ type: 'play', ...range }),
    pause: () => send({ type: 'pause' }),
    set: changes => send({ type: 'set', ...changes }),
    pick: mode => send<StudioCommandValues['pick']>({ type: 'pick', mode }),
    cancelPick: () => send({ type: 'cancel-pick' }),
    focus: () => send({ type: 'focus' }),
    close: () => {
      if ([...requests.values()].some(({ command }) => command === 'pick')) {
        post({ type: 'cancel-pick' });
      }
      window.removeEventListener('message', onMessage);
      iframe.removeEventListener('load', connect);
      disconnect();
    },
  };
}
