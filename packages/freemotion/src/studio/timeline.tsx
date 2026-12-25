import { memo, useCallback, useEffect, useMemo, useState } from 'react';

import type { StudioRange } from '../embed/protocol.js';
import type { AnyComposition } from '../runtime/composition.js';
import type { SequenceTrack, TimelineEntry } from '../runtime/timeline-registry.js';

import { Scrubber, SCRUBBER_HEIGHT } from './scrubber.js';
import type { RangeDragAction } from './studio-view.js';
import { font, ui } from './theme.js';
import { useTimelineDrag } from './timeline-drag.js';
import { layoutTimeline, type TimelineEntries, type TimelineLane } from './timeline-layout.js';
import { watchTimeline } from './timeline-watch.js';


const ROW_HEIGHT = 26;
const BAR_HEIGHT = 22;
const LABEL_WIDTH = 60;
const SIDE = 16;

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
  readonly onSeek: (frame: number) => void;
  /** Called with the sequences of the composition, and again when they change. */
  readonly onDiscover: (composition: AnyComposition, entries: readonly TimelineEntry[]) => void;
  /** Called with the sequence that someone clicks. */
  readonly onSelect: (composition: AnyComposition, entry: TimelineEntry) => void;
  /** The part to highlight. */
  readonly range: StudioRange | null;
  /** Lets the person select a part, by dragging with Shift. */
  readonly onRangeDrag?: (action: RangeDragAction) => void;
};

/** The frames of a composition and its named sequences, in a lane per track. */
export function Timeline({ composition, frame, range, onSeek, onDiscover, onSelect, onRangeDrag }: TimelineProps) {
  const [entries, setEntries] = useState<TimelineEntries>({ discovered: [], late: [] });
  useEffect(() => watchTimeline(composition, (found) => {
    setEntries(found);
    onDiscover(composition, [...found.discovered, ...found.late]);
  }), [composition, onDiscover]);
  const lanes = useMemo(() => layoutTimeline(entries), [entries]);
  const duration = composition.durationInFrames;
  const select = useCallback((entry: TimelineEntry) => onSelect(composition, entry), [composition, onSelect]);
  const { track, handlers } = useTimelineDrag(duration, onRangeDrag);

  // Without sequences there is still a place to drag over.
  const hasLanes = lanes.length > 0 || onRangeDrag !== undefined;
  const labelWidth = lanes.some(({ track }) => track) ? LABEL_WIDTH : 0;
  return (
    <div style={{ maxHeight: SCRUBBER_HEIGHT + ROW_HEIGHT * 7, padding: '4px 0 8px', overflowY: 'auto', background: ui.panel, borderTop: `1px solid ${ui.line}` }}>
      <div style={{ position: 'sticky', top: -4, zIndex: 1, display: 'flex', padding: `0 ${SIDE}px 0 ${SIDE + labelWidth}px`, background: ui.panel }}>
        <Scrubber frame={frame} duration={duration} onSeek={onSeek} hasLanes={hasLanes} />
      </div>
      {hasLanes && (
        <section aria-label="Sequences" {...handlers} style={{ position: 'relative', minHeight: ROW_HEIGHT, padding: `0 ${SIDE}px`, userSelect: onRangeDrag && 'none' }}>
          <Lanes lanes={lanes} labelWidth={labelWidth} duration={duration} onSelect={select} />
          <div ref={track} style={{ position: 'absolute', inset: `0 ${SIDE}px 0 ${SIDE + labelWidth}px`, pointerEvents: 'none' }}>
            {range && (
              <div
                data-freemotion-range
                style={{
                  position: 'absolute',
                  left: `${(range.from / duration) * 100}%`,
                  width: `${((range.to - range.from) / duration) * 100}%`,
                  height: '100%',
                  boxSizing: 'border-box',
                  border: `1px solid ${ui.accent}`,
                  borderRadius: 4,
                  background: `${ui.accent}26`,
                }}
              />
            )}
            <div data-freemotion-playhead style={{ position: 'absolute', left: `${(frame / duration) * 100}%`, height: '100%', borderLeft: `1px solid ${ui.accent}` }} />
          </div>
        </section>
      )}
    </div>
  );
}
