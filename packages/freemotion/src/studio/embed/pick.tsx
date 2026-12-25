import { useCallback, useRef, useState, type MouseEvent, type PointerEvent } from 'react';

import type { PickedArea, PickMode, StudioPick } from '../../embed/protocol.js';
import { ui } from '../theme.js';

import { CommandRefusal } from './commands.js';


type Pick = {
  readonly id: number;
  readonly mode: PickMode;
  readonly resolve: (picked: StudioPick) => void;
  readonly reject: (refusal: CommandRefusal) => void;
};

export type PickControls = {
  readonly pick: Pick | null;
  readonly start: (mode: PickMode) => Promise<StudioPick>;
  readonly finish: (picked: StudioPick) => void;
  readonly cancel: () => void;
};

/** Lets the page ask for a point or an area of the picture, one at a time. */
export function usePick(): PickControls {
  const [pick, setPick] = useState<Pick | null>(null);
  const latest = useRef<Pick | null>(null);

  const change = useCallback((next: Pick | null) => {
    latest.current = next;
    setPick(next);
  }, []);

  const cancel = useCallback(() => {
    latest.current?.reject(new CommandRefusal('cancelled', 'Nothing was picked.'));
    change(null);
  }, [change]);

  const start = useCallback((mode: PickMode) => {
    const id = (latest.current?.id ?? 0) + 1;
    cancel();
    return new Promise<StudioPick>((resolve, reject) => change({ id, mode, resolve, reject }));
  }, [cancel, change]);

  const finish = useCallback((picked: StudioPick) => {
    latest.current?.resolve(picked);
    change(null);
  }, [change]);

  return { pick, start, finish, cancel };
}

type Point = { readonly x: number; readonly y: number };

/** Where the pointer is, from 0 to 1 in each direction. It can leave the picture while it drags. */
function pointOf({ currentTarget, clientX, clientY }: MouseEvent): Point {
  const { left, top, width, height } = currentTarget.getBoundingClientRect();
  const clamp = (value: number) => Math.min(Math.max(0, value), 1);
  return { x: clamp((clientX - left) / width), y: clamp((clientY - top) / height) };
}

const areaBetween = (a: Point, b: Point): Required<PickedArea> => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  width: Math.abs(a.x - b.x),
  height: Math.abs(a.y - b.y),
});

const percent = (value: number) => `${value * 100}%`;

export type PickLayerProps = {
  readonly mode: PickMode;
  readonly onPick: (area: PickedArea) => void;
};

/** Covers the picture, so that the composition does not receive the click. */
export const PickLayer = ({ mode, onPick }: PickLayerProps) => {
  const [drag, setDrag] = useState<{ readonly from: Point; readonly to: Point } | null>(null);
  const area = drag && areaBetween(drag.from, drag.to);

  const dragHandlers = {
    onPointerDown: (event: PointerEvent) => {
      if (event.button === 0) {
        event.currentTarget.setPointerCapture(event.pointerId);
        setDrag({ from: pointOf(event), to: pointOf(event) });
      }
    },
    onPointerMove: (event: PointerEvent) => {
      if (drag) {
        setDrag({ from: drag.from, to: pointOf(event) });
      }
    },
    onPointerUp: (event: PointerEvent) => {
      const picked = drag && areaBetween(drag.from, pointOf(event));
      setDrag(null);
      if (picked && picked.width > 0 && picked.height > 0) {
        onPick(picked);
      }
    },
    onPointerCancel: () => setDrag(null),
  };
  // A click is the last event of a tap. Ending before it would let the composition receive it.
  const handlers = mode === 'area' ? dragHandlers : { onClick: (event: MouseEvent) => onPick(pointOf(event)) };

  return (
    <div
      data-freemotion-pick={mode}
      {...handlers}
      style={{ position: 'absolute', inset: 0, cursor: 'crosshair', touchAction: 'none', boxShadow: `inset 0 0 0 2px ${ui.accent}` }}
    >
      {area && (
        <div
          style={{
            position: 'absolute',
            left: percent(area.x),
            top: percent(area.y),
            width: percent(area.width),
            height: percent(area.height),
            boxSizing: 'border-box',
            border: `1px solid ${ui.accent}`,
            background: `${ui.accent}33`,
          }}
        />
      )}
    </div>
  );
};
