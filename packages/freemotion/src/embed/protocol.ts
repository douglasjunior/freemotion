// The messages between the Studio and a page that shows it in an iframe. Every time is in frames.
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
  /** `build` when the project does not compile, `load` when it fails to start and `render` when a composition fails to draw. */
  readonly kind: 'build' | 'load' | 'render';
  readonly compositionId?: string;
  /** In `build`, the file that has the error, from the folder of the project. A module that a plugin makes up has none. */
  readonly file?: string;
  readonly message: string;
  readonly stack?: string;
};

/** Everything there is to know when a page connects. What is not ready yet is `null`, and comes later. */
export type StudioSnapshot = {
  /** Version of freemotion. */
  readonly freemotion: string;
  /** The commands that this Studio accepts. */
  readonly commands: readonly CommandType[];
  readonly compositions: readonly StudioComposition[];
  readonly state: StudioState | null;
  readonly timeline: StudioTimeline | null;
  readonly error: StudioError | null;
};

type NoData = undefined;

/** What each command takes. */
export type CommandData = {
  readonly 'get-state': NoData;
  readonly 'get-timeline': NoData;
  readonly seek: { readonly frame: number; readonly compositionId?: string };
  readonly 'select-composition': { readonly compositionId: string; readonly frame?: number };
  readonly play: { readonly from?: number; readonly to?: number };
  readonly pause: NoData;
  readonly set: { readonly loop?: boolean; readonly muted?: boolean; readonly range?: StudioRange | null };
  readonly focus: NoData;
  readonly pick: { readonly mode: PickMode };
  readonly 'cancel-pick': NoData;
};

export type CommandType = keyof CommandData;

/** What the Studio answers to each command. */
export type CommandValue = {
  readonly 'get-state': StudioState;
  readonly 'get-timeline': StudioTimeline | null;
  readonly seek: void;
  readonly 'select-composition': void;
  readonly play: { readonly audioBlocked: boolean };
  readonly pause: void;
  readonly set: void;
  readonly focus: void;
  readonly pick: StudioPick;
  readonly 'cancel-pick': void;
};

export type RefusalReason =
  /** This version of the Studio does not have the command. */
  | 'unsupported'
  /** A field is missing or has a wrong value. */
  | 'invalid'
  | 'unknown-composition'
  /** The person pressed Esc, or the page asked for something else to be picked. */
  | 'cancelled'
  /** There is nothing to control: the project has no compositions or does not load. */
  | 'unavailable';

export type StudioResult = { readonly requestId: string | number } & (
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly reason: RefusalReason; readonly message: string }
);

/** What the Studio tells the page. */
export type StudioEventData = {
  readonly ready: StudioSnapshot;
  readonly state: StudioState;
  readonly frame: StudioFrame;
  readonly timeline: StudioTimeline;
  readonly select: StudioSelection;
  /** `null` when the project works again. */
  readonly error: StudioError | null;
  readonly result: StudioResult;
};

/** From the Studio to the page. */
export type StudioMessage = {
  [Type in keyof StudioEventData]: {
    readonly source: 'freemotion-studio';
    readonly version: 1;
    readonly type: Type;
    readonly data: StudioEventData[Type];
  };
}[keyof StudioEventData];

/** From the page to the Studio, which says nothing until it receives a `hello`. */
export type PageMessage = {
  readonly target: 'freemotion-studio';
  readonly version: 1;
  readonly type: CommandType | 'hello';
  readonly data?: CommandData[CommandType];
  /** Set to receive a `result`. */
  readonly requestId?: string | number;
};
