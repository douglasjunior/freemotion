import { createRateTracker } from './eta.js';
import type { Logger } from './logger.js';


type FrameProgress = { readonly phase: 'render' | 'encode'; readonly id: string; readonly done: number; readonly total: number };

export type ProgressEvent =
  | { readonly phase: 'bundle'; readonly status: 'start' | 'done' }
  | FrameProgress
  | { readonly phase: 'audio'; readonly id: string }
  | { readonly phase: 'mux'; readonly id: string }
  | { readonly phase: 'done'; readonly id: string; readonly output: string; readonly frames: number; readonly seconds: number }
  | { readonly phase: 'error'; readonly message: string };

export type ProgressMode = 'json';

export type Reporter = {
  readonly event: (e: ProgressEvent) => void;
};

export type ProgressStream = {
  write: (chunk: string) => unknown;
};

export type ReporterOptions = {
  readonly mode?: ProgressMode | string;
  readonly stdout?: ProgressStream;
  readonly stderr?: ProgressStream;
  readonly log?: Logger;
  readonly throttleMs?: number;
  readonly now?: () => number;
};

type ReportTime = { lastReported?: number };
type TerminalProgress = ReportTime & {
  phase: FrameProgress['phase'];
  tracker?: ReturnType<typeof createRateTracker>;
};

export function createReporter({
  mode,
  stdout = process.stdout,
  log,
  throttleMs = 250,
  now = Date.now,
}: ReporterOptions = {}): Reporter {
  const shouldReport = (state: ReportTime, event: FrameProgress, time: number) => {
    if (event.done === event.total || time - (state.lastReported ?? -Infinity) >= throttleMs) {
      state.lastReported = time;
      return true;
    }
    return false;
  };

  if (mode === 'json') {
    const compositions = new Map<string, Record<FrameProgress['phase'], ReportTime>>();
    return {
      event: (event) => {
        if (event.phase === 'render' || event.phase === 'encode') {
          let state = compositions.get(event.id);
          if (!state) {
            state = { render: {}, encode: {} };
            compositions.set(event.id, state);
          }
          if (!shouldReport(state[event.phase], event, now())) {
            return;
          }
        }
        stdout.write(`${JSON.stringify(event)}\n`);
      },
    };
  }

  const compositions = new Map<string, TerminalProgress>();
  return {
    event: (event) => {
      if (event.phase !== 'render' && event.phase !== 'encode') {
        return;
      }
      let state = compositions.get(event.id);
      if (!state) {
        state = { phase: event.phase };
        compositions.set(event.id, state);
      } else if (state.phase !== event.phase) {
        if (event.phase === 'render') {
          return;
        }
        state.phase = event.phase;
        state.tracker = undefined;
      }

      const time = now();
      if (event.done === event.total) {
        state.tracker = undefined;
      } else {
        state.tracker ??= createRateTracker();
      }
      const rate = state.tracker?.(time, event.done, event.total);
      if (!shouldReport(state, event, time)) {
        return;
      }
      const message = `${event.id} · ${event.done}/${event.total} frames${rate ? ` · ${rate}` : ''}`;
      if (log) {
        log.progress(message);
      } else if ('isTTY' in stdout && stdout.isTTY) {
        stdout.write(`\r\x1b[2K${message}`);
      }
    },
  };
}
