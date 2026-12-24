import { createContext } from 'react';


/** What a sequence holds. The Studio shows each kind on its own track of the timeline. */
export type SequenceTrack = 'scene' | 'clip' | 'text' | 'sound';

/** A named sequence, in frames of the composition: from the first one that shows it to the one after the last. */
export type TimelineEntry = {
  readonly id: string;
  readonly name: string;
  readonly track?: SequenceTrack;
  readonly from: number;
  readonly to: number;
  /** How many sequences it is inside of. */
  readonly depth: number;
};

export type TimelineScope = {
  readonly depth: number;
  /** Frames of the composition in which the enclosing sequence is shown. */
  readonly from: number;
  readonly to: number;
  /**
   * Set while the Studio looks for the sequences of a composition. They report themselves here and
   * draw their children whatever the frame is, so that the ones inside them do the same.
   */
  readonly discover?: (entry: TimelineEntry) => void;
};

export const TimelineContext = createContext<TimelineScope>({ depth: 0, from: 0, to: Infinity });

let snapshot: readonly TimelineEntry[] = [];
const listeners = new Set<() => void>();

/** The named sequences mounted now. */
export const getTimelineSnapshot = () => snapshot;

export function subscribeTimeline(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function addTimelineEntry(entry: TimelineEntry) {
  snapshot = [...snapshot.filter(item => item.id !== entry.id), entry];
  listeners.forEach(listener => listener());
  return () => {
    snapshot = snapshot.filter(item => item.id !== entry.id);
    listeners.forEach(listener => listener());
  };
}
