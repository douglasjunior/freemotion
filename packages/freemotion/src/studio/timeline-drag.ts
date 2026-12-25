import { useRef, type MouseEvent, type PointerEvent } from 'react';

import type { RangeDragAction } from './studio-view.js';


/** Turns dragging with Shift over the timeline into actions. Without `onDrag` it can't be dragged. */
export function useTimelineDrag(duration: number, onDrag?: (action: RangeDragAction) => void) {
  /** The element that goes from the first frame to the last. */
  const track = useRef<HTMLDivElement>(null);

  const frameAt = ({ clientX }: PointerEvent) => {
    const { left, width } = track.current!.getBoundingClientRect();
    return Math.min(Math.max(0, Math.floor(((clientX - left) / width) * duration)), duration - 1);
  };

  const handlers = onDrag && {
    onPointerDownCapture: (event: PointerEvent) => {
      if (event.shiftKey && event.button === 0) {
        event.currentTarget.setPointerCapture(event.pointerId);
        onDrag({ type: 'start-drag', frame: frameAt(event) });
      }
    },
    onPointerMove: (event: PointerEvent) => onDrag({ type: 'move-drag', frame: frameAt(event) }),
    onPointerUp: (event: PointerEvent) => onDrag({ type: 'end-drag', frame: frameAt(event) }),
    onPointerCancel: () => onDrag({ type: 'cancel-drag' }),
    // It may end on a sequence, which a click would go to.
    onClickCapture: (event: MouseEvent) => {
      if (event.shiftKey) {
        event.stopPropagation();
      }
    },
  };

  return { track, handlers };
}
