// The messages between the Studio and a page that shows it in an iframe. Every time is in whole frames.
import type { SequenceTrack } from '../runtime/timeline-registry.js';


export type StudioComposition = {
  readonly id: string;
  readonly folder?: string;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly durationInFrames: number;
};

/** Part of a composition: from its first frame to the one after the last. */
export type StudioRange = { readonly from: number; readonly to: number };

export type StudioState = {
  readonly compositionId: string;
  readonly frame: number;
  readonly fps: number;
  readonly durationInFrames: number;
  readonly playing: boolean;
  readonly loop: boolean;
  readonly muted: boolean;
  /** The part of the timeline that is selected, by the person or by the page. */
  readonly range: StudioRange | null;
};

/** A bar of the timeline, in the frames that show it. */
export type StudioSequence = StudioRange & {
  readonly name: string;
  readonly track?: SequenceTrack;
};

export type StudioTimeline = {
  readonly compositionId: string;
  readonly sequences: readonly StudioSequence[];
};

export type StudioFrame = {
  readonly compositionId: string;
  readonly frame: number;
  readonly playing: boolean;
};

/** The sequence that someone clicked. */
export type StudioSelection = {
  readonly compositionId: string;
  readonly sequence: StudioSequence;
};

export type PickMode = 'point' | 'area';

/** A point or an area of the picture, from 0 to 1 of its width and height. */
export type PickedArea = {
  readonly x: number;
  readonly y: number;
  readonly width?: number;
  readonly height?: number;
};

export type StudioPick = PickedArea & { readonly compositionId: string; readonly frame: number };

export type StudioError = {
  /** `build` when the project does not compile, `render` when a composition fails to draw. */
  readonly kind: 'build' | 'render';
  readonly compositionId?: string;
  readonly message: string;
  readonly stack?: string;
};

/** Everything there is to know when a page connects. What is not ready yet is `null`, and comes later. */
export type StudioSnapshot = {
  /** Version of freemotion. */
  readonly freemotion: string;
  /** The commands that this Studio accepts. */
  readonly commands: readonly StudioCommand['type'][];
  readonly compositions: readonly StudioComposition[];
  readonly state: StudioState | null;
  readonly timeline: StudioTimeline | null;
  readonly error: StudioError | null;
};

export type StudioCommand =
  | { readonly type: 'get-state' }
  | { readonly type: 'get-timeline' }
  | { readonly type: 'seek'; readonly frame: number; readonly compositionId?: string }
  | { readonly type: 'select-composition'; readonly compositionId: string; readonly frame?: number }
  | { readonly type: 'play'; readonly from?: number; readonly to?: number }
  | { readonly type: 'pause' }
  | { readonly type: 'set'; readonly loop?: boolean; readonly muted?: boolean; readonly range?: StudioRange | null }
  | { readonly type: 'focus' }
  | { readonly type: 'pick'; readonly mode: PickMode }
  | { readonly type: 'cancel-pick' };

/** What the commands that answer with a value give. The others give `null`. */
export type StudioCommandValues = {
  readonly 'get-state': StudioState;
  readonly 'get-timeline': StudioTimeline | null;
  readonly play: { readonly audioBlocked: boolean };
  readonly pick: StudioPick;
};

export type RefusalReason =
  /** This version of the Studio does not have the command. */
  | 'unsupported'
  /** A field is missing or has a wrong value. */
  | 'invalid'
  | 'unknown-composition'
  /** The person pressed Esc, or the page asked for something else to be picked. */
  | 'cancelled'
  /** There is nothing to control: the project has no compositions or does not compile. */
  | 'unavailable';

export type StudioResult = { readonly requestId: string | number } & (
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly reason: RefusalReason; readonly message: string }
);

export type StudioEvent =
  | ({ readonly type: 'ready' } & StudioSnapshot)
  | ({ readonly type: 'state' } & StudioState)
  | ({ readonly type: 'frame' } & StudioFrame)
  | ({ readonly type: 'timeline' } & StudioTimeline)
  | ({ readonly type: 'select' } & StudioSelection)
  | { readonly type: 'error'; readonly error: StudioError | null }
  | ({ readonly type: 'result' } & StudioResult);

/** From the Studio to the page. */
export type StudioMessage = { readonly source: 'freemotion-studio'; readonly version: 1 } & StudioEvent;

/** From the page to the Studio, which says nothing until it receives a `hello`. */
export type PageMessage = {
  readonly target: 'freemotion-studio';
  readonly version: 1;
  readonly requestId?: string | number;
} & (StudioCommand | { readonly type: 'hello' });
