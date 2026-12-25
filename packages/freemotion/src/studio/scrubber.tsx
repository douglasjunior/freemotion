import { ui } from './theme.js';


export const SCRUBBER_HEIGHT = 24;
const THUMB_SIZE = 12;

const THUMB = `width: ${THUMB_SIZE}px; height: ${THUMB_SIZE}px; border: 0; border-radius: 50%; background: ${ui.accent};`;
const CSS = `
.freemotion-scrubber { appearance: none; background: none; cursor: pointer; }
.freemotion-scrubber::-webkit-slider-thumb { appearance: none; ${THUMB} }
.freemotion-scrubber::-moz-range-thumb { ${THUMB} }
`;

export type ScrubberProps = {
  readonly frame: number;
  readonly duration: number;
  /** Called with a frame, or with the duration at the very end. */
  readonly onSeek: (frame: number) => void;
  /** Whether the playhead goes on in the lanes below. */
  readonly hasLanes: boolean;
};

/** Goes to any frame. Each one is where it starts in the lanes below, so that both playheads are the same line. */
export const Scrubber = ({ frame, duration, onSeek, hasLanes }: ScrubberProps) => {
  const playhead = `${(frame / duration) * 100}%`;
  return (
    <div style={{ position: 'relative', flex: 1, height: SCRUBBER_HEIGHT }}>
      <style href="freemotion-scrubber" precedence="freemotion">{CSS}</style>
      <div style={{ position: 'absolute', top: '50%', width: '100%', height: 4, marginTop: -2, borderRadius: 2, background: ui.raised }}>
        <div style={{ width: playhead, height: '100%', borderRadius: 2, background: ui.accent }} />
      </div>
      {hasLanes && <div style={{ position: 'absolute', top: '50%', bottom: 0, left: playhead, borderLeft: `1px solid ${ui.accent}` }} />}
      <input
        className="freemotion-scrubber"
        type="range"
        aria-label="Timeline"
        min={0}
        max={duration}
        value={frame}
        aria-valuetext={`Frame ${frame} of ${duration - 1}`}
        onChange={event => onSeek(Number(event.target.value))}
        // Half a thumb wider on each side, which is how far from the edges the browser keeps the center of the thumb.
        style={{ position: 'absolute', left: -THUMB_SIZE / 2, width: `calc(100% + ${THUMB_SIZE}px)`, height: '100%', margin: 0 }}
      />
    </div>
  );
};
