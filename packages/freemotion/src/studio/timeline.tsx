import { memo, useEffect, useMemo, useState } from 'react';

import type { StudioRange } from '../embed/protocol.js';
import type { AnyComposition } from '../runtime/composition.js';
import type { SequenceTrack, TimelineEntry } from '../runtime/timeline-registry.js';

import { font, ui } from './theme.js';
import { layoutTimeline, type TimelineEntries, type TimelineLane } from './timeline-layout.js';
import { useRangeDrag } from './timeline-range.js';
import { watchTimeline } from './timeline-watch.js';


const ROW_HEIGHT = 26;
const BAR_HEIGHT = 22;
const LABEL_WIDTH = 60;

const TRACK_STYLES: Record<SequenceTrack, { readonly label: string; readonly color: string }> = {
  scene: { label: 'Scene', color: '#8b7bff' },
  clip: { label: 'Clip', color: '#35c2a5' },
  text: { label: 'Text', color: ui.accent2 },
  sound: { label: 'Sound', color: '#4da3ff' },
};
const styleOf = (track?: SequenceTrack) => (track && TRACK_STYLES[track]) ?? { label: '', color: ui.muted };

type BarProps = {
  readonly entry: TimelineEntry;
  readonly duration: number;
  readonly onSelect: (entry: TimelineEntry) => void;
};

const Bar = ({ entry, duration, onSelect }: BarProps) => {
  const { name, track, from, to } = entry;
  const { color } = styleOf(track);
  return (
    <button
      type="button"
      title={`${name} · ${from}–${to}`}
      onClick={() => onSelect(entry)}
      style={{
        position: 'absolute',
        left: `${(from / duration) * 100}%`,
        width: `${((to - from) / duration) * 100}%`,
        minWidth: 3,
        height: BAR_HEIGHT,
        padding: 0,
        overflow: 'hidden',
        background: `${color}33`,
        border: 0,
        borderLeft: `3px solid ${color}`,
        borderRadius: 4,
        cursor: 'pointer',
      }}
    >
      <span style={{ ...font, display: 'block', padding: '0 6px', overflow: 'hidden', fontSize: 12, textAlign: 'left', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {name}
      </span>
    </button>
  );
};

type LanesProps = {
  readonly lanes: readonly TimelineLane[];
  readonly labelWidth: number;
  readonly duration: number;
  readonly onSelect: (entry: TimelineEntry) => void;
};

/** Apart from the playhead, so that the bars are not drawn again on every frame. */
const Lanes = memo(({ lanes, labelWidth, duration, onSelect }: LanesProps) => lanes.map(({ track, rows }, lane) => (
  <div key={lane} style={{ display: 'flex' }}>
    <div style={{ width: labelWidth, fontSize: 11, lineHeight: `${BAR_HEIGHT}px`, color: ui.muted }}>{styleOf(track).label}</div>
    <div style={{ flex: 1 }}>
      {rows.map((row, i) => (
        <div key={i} style={{ position: 'relative', height: ROW_HEIGHT }}>
          {row.map(entry => <Bar key={entry.id} entry={entry} duration={duration} onSelect={onSelect} />)}
        </div>
      ))}
    </div>
  </div>
)));

export type TimelineProps = {
  readonly composition: AnyComposition;
  readonly frame: number;
  /** Called with the sequences of the composition, and again when they change. */
  readonly onDiscover: (entries: readonly TimelineEntry[]) => void;
  readonly onSelect: (entry: TimelineEntry) => void;
  /** The part that is selected. */
  readonly range: StudioRange | null;
  /** Lets the person select a part. */
  readonly onRange?: (range: StudioRange) => void;
};

/** The named sequences of a composition, in a lane per track. */
export function Timeline({ composition, frame, range, onDiscover, onSelect, onRange }: TimelineProps) {
  const [entries, setEntries] = useState<TimelineEntries>({ discovered: [], late: [] });
  useEffect(() => watchTimeline(composition, (found) => {
    setEntries(found);
    onDiscover([...found.discovered, ...found.late]);
  }), [composition, onDiscover]);
  const lanes = useMemo(() => layoutTimeline(entries), [entries]);
  const duration = composition.durationInFrames;
  const { track, draft, handlers } = useRangeDrag(duration, onRange);
  if (lanes.length === 0 && !onRange) {
    return null;
  }

  const selected = draft ?? range;
  const labelWidth = lanes.some(({ track }) => track) ? LABEL_WIDTH : 0;
  return (
    <section
      aria-label="Sequences"
      {...handlers}
      style={{ userSelect: onRange && 'none', maxHeight: ROW_HEIGHT * 7, padding: '8px 16px', overflowY: 'auto', background: ui.panel, borderTop: `1px solid ${ui.line}` }}
    >
      <div style={{ position: 'relative', minHeight: ROW_HEIGHT }}>
        <Lanes lanes={lanes} labelWidth={labelWidth} duration={duration} onSelect={onSelect} />
        <div ref={track} style={{ position: 'absolute', inset: `0 0 0 ${labelWidth}px`, pointerEvents: 'none' }}>
          {selected && (
            <div
              data-freemotion-range
              style={{
                position: 'absolute',
                left: `${(selected.from / duration) * 100}%`,
                width: `${((selected.to - selected.from) / duration) * 100}%`,
                height: '100%',
                boxSizing: 'border-box',
                border: `1px solid ${ui.accent}`,
                borderRadius: 4,
                background: `${ui.accent}26`,
              }}
            />
          )}
          <div style={{ position: 'absolute', left: `${(frame / duration) * 100}%`, height: '100%', borderLeft: `1px solid ${ui.accent}` }} />
        </div>
      </div>
    </section>
  );
}
