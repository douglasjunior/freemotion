import type { SequenceTrack, TimelineEntry } from '../runtime/timeline-registry.js';


export type TimelineEntries = {
  /** Found in the whole composition. */
  readonly discovered: readonly TimelineEntry[];
  /** The others, found when the playhead reached them: they depend on the frame or on something that loads. */
  readonly late: readonly TimelineEntry[];
};

export type TimelineLane = {
  readonly track?: SequenceTrack;
  /** Sequences that overlap go in different rows. */
  readonly rows: readonly (readonly TimelineEntry[])[];
};

const TRACKS: readonly SequenceTrack[] = ['scene', 'clip', 'text', 'sound'];

function stack(entries: readonly TimelineEntry[]) {
  const rows: TimelineEntry[][] = [];
  for (const entry of [...entries].sort((a, b) => a.from - b.from || a.depth - b.depth)) {
    const row = rows.find(others => others.at(-1)!.to <= entry.from);
    if (row) {
      row.push(entry);
    } else {
      rows.push([entry]);
    }
  }
  return rows;
}

/**
 * Arranges the sequences in a lane per track, after the ones without a track. The late ones go above
 * them all: the timeline sits at the bottom of the page, so it grows upwards and no bar moves.
 */
export function layoutTimeline({ discovered, late }: TimelineEntries): TimelineLane[] {
  const lanes: TimelineLane[] = [
    { rows: stack(late) },
    { rows: stack(discovered.filter(({ track }) => !track || !TRACKS.includes(track))) },
    ...TRACKS.map(track => ({ track, rows: stack(discovered.filter(entry => entry.track === track)) })),
  ];
  return lanes.filter(({ rows }) => rows.length > 0);
}
