import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';

import type { StudioRange } from '../embed/protocol.js';


type Drag = { readonly from: number; readonly to: number };

/** From the first frame of the drag to the one after the last. A click does not select anything. */
function rangeOf({ from, to }: Drag): StudioRange | null {
  return from === to ? null : { from: Math.min(from, to), to: Math.max(from, to) + 1 };
}

/** Selects part of the timeline by dragging with Shift. Without `onRange` the timeline has no ranges. */
export function useRangeDrag(duration: number, onRange?: (range: StudioRange) => void) {
  const track = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);

  const isDragging = drag !== null;
  useEffect(() => {
    if (!isDragging) {
      return;
    }
    const onEscape = ({ key }: KeyboardEvent) => key === 'Escape' && setDrag(null);
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [isDragging]);

  const frameAt = ({ clientX }: PointerEvent) => {
    const { left, width } = track.current!.getBoundingClientRect();
    return Math.min(Math.max(0, Math.floor(((clientX - left) / width) * duration)), duration - 1);
  };

  const handlers = onRange && {
    onPointerDownCapture: (event: PointerEvent) => {
      if (event.shiftKey && event.button === 0) {
        event.currentTarget.setPointerCapture(event.pointerId);
        setDrag({ from: frameAt(event), to: frameAt(event) });
      }
    },
    onPointerMove: (event: PointerEvent) => {
      if (drag) {
        setDrag({ from: drag.from, to: frameAt(event) });
      }
    },
    onPointerUp: (event: PointerEvent) => {
      const range = drag && rangeOf({ from: drag.from, to: frameAt(event) });
      setDrag(null);
      if (range) {
        onRange(range);
      }
    },
    onPointerCancel: () => setDrag(null),
    // It may end on a sequence, which a click would go to.
    onClickCapture: (event: MouseEvent) => {
      if (event.shiftKey) {
        event.stopPropagation();
      }
    },
  };

  return {
    /** The element that goes from the first frame to the last. */
    track,
    /** What is being selected now. */
    draft: drag && rangeOf(drag),
    handlers,
  };
}
