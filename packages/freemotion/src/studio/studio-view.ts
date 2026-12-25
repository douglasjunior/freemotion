import type { StudioRange } from '../embed/protocol.js';
import type { AnyComposition } from '../runtime/composition.js';


/** What the Studio shows: a composition, where it is, how it plays and the part of it that is selected. */
export type StudioView = {
  /** Undefined when the project has none. */
  readonly composition: AnyComposition | undefined;
  readonly frame: number;
  readonly playing: boolean;
  /** Set while only a part plays: it stops right before this frame, even with `loop`. */
  readonly stopAt: number | null;
  readonly loop: boolean;
  readonly muted: boolean;
  readonly range: StudioRange | null;
  /** The frames where a drag that selects a range started and where it is now. */
  readonly drag: { readonly start: number; readonly end: number } | null;
};

/** The person drags over the timeline to select a range. */
export type RangeDragAction =
  | { readonly type: 'start-drag'; readonly frame: number }
  | { readonly type: 'move-drag'; readonly frame: number }
  | { readonly type: 'end-drag'; readonly frame: number }
  | { readonly type: 'cancel-drag' };

export type StudioViewAction =
  | RangeDragAction
  /** Goes to a composition, at the same frame unless there is another. What plays goes on in it. */
  | { readonly type: 'show'; readonly composition: AnyComposition; readonly frame?: number }
  | { readonly type: 'seek'; readonly frame: number }
  /** Without `from` it plays from the current frame or, on the last one, from the start. */
  | { readonly type: 'play'; readonly from?: number; readonly to?: number }
  | { readonly type: 'pause' }
  | { readonly type: 'toggle-play' }
  /** Some frames went by while it plays. */
  | { readonly type: 'advance'; readonly frames: number }
  | { readonly type: 'toggle-loop' }
  | { readonly type: 'toggle-mute' }
  | { readonly type: 'set'; readonly loop?: boolean; readonly muted?: boolean; readonly range?: StudioRange | null }
  /** Esc: gives up the drag or, without one, the range. */
  | { readonly type: 'cancel' };

/** The closest frame that a composition has. */
export function closestFrame({ durationInFrames }: { readonly durationInFrames: number }, frame: number): number {
  return Math.min(Math.max(0, Math.round(frame)), durationInFrames - 1);
}

/** Where to play from: the last frame has nothing after it, so it starts over. */
function playableFrame({ durationInFrames }: AnyComposition, frame: number): number {
  return frame === durationInFrames - 1 ? 0 : frame;
}

/** A drag that ends in the frame where it started selects nothing, as it may be only a click. */
function draggedRange({ drag }: StudioView): StudioRange | null {
  return drag && drag.start !== drag.end
    ? { from: Math.min(drag.start, drag.end), to: Math.max(drag.start, drag.end) + 1 }
    : null;
}

/** The range to highlight: the one that is being selected or, without one, the one that is. */
export const highlightedRange = (view: StudioView): StudioRange | null => draggedRange(view) ?? view.range;

export const initialView = (composition: AnyComposition | undefined, frame: number): StudioView => ({
  composition,
  frame,
  playing: false,
  stopAt: null,
  loop: true,
  muted: false,
  range: null,
  drag: null,
});

export function updateView(view: StudioView, action: StudioViewAction): StudioView {
  const { composition, frame, drag } = view;
  if (!composition) {
    return view;
  }

  switch (action.type) {
    case 'show': {
      const shown = closestFrame(action.composition, action.frame ?? frame);
      return {
        ...view,
        composition: action.composition,
        frame: view.playing ? playableFrame(action.composition, shown) : shown,
        stopAt: null,
        range: action.composition === composition ? view.range : null,
        drag: null,
      };
    }
    case 'seek':
      return { ...view, frame: closestFrame(composition, action.frame), playing: false };
    case 'play': {
      const { to = null, from = to === null ? playableFrame(composition, frame) : frame } = action;
      return { ...view, frame: from, playing: true, stopAt: to };
    }
    case 'pause':
      return { ...view, playing: false };
    case 'toggle-play':
      return updateView(view, { type: view.playing ? 'pause' : 'play' });
    case 'advance': {
      const end = view.stopAt ?? composition.durationInFrames;
      const next = frame + action.frames;
      if (next < end) {
        return { ...view, frame: next };
      }
      const repeats = view.loop && view.stopAt === null;
      return repeats ? { ...view, frame: next % end } : { ...view, frame: end - 1, playing: false };
    }
    case 'toggle-loop':
      return { ...view, loop: !view.loop };
    case 'toggle-mute':
      return { ...view, muted: !view.muted };
    case 'set': {
      const { loop = view.loop, muted = view.muted, range = view.range } = action;
      return { ...view, loop, muted, range };
    }
    case 'start-drag':
      return { ...view, drag: { start: action.frame, end: action.frame } };
    case 'move-drag':
      return drag ? { ...view, drag: { ...drag, end: action.frame } } : view;
    case 'end-drag': {
      if (!drag) {
        return view;
      }
      const dragged = { ...view, drag: { ...drag, end: action.frame } };
      return { ...view, range: highlightedRange(dragged), drag: null };
    }
    case 'cancel-drag':
      return { ...view, drag: null };
    case 'cancel':
      return drag ? { ...view, drag: null } : { ...view, range: null };
  }
}
