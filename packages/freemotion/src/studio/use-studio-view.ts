import { useEffect, useReducer } from 'react';

import type { AnyComposition } from '../runtime/composition.js';

import { closestFrame, initialView, updateView, type StudioView } from './studio-view.js';


/** Reads the composition and the frame that the URL has, or gives the first ones. */
export function readUrl(
  list: readonly AnyComposition[],
  search = typeof location !== 'undefined' ? location.search : '',
): { composition: AnyComposition | undefined; frame: number } {
  const params = new URLSearchParams(search);
  const composition = list.find(item => item.id === params.get('composition')) ?? list[0];
  const frame = Number(params.get('frame')) || 0;
  return { composition, frame: composition ? closestFrame(composition, frame) : 0 };
}

function openFromUrl(compositions: readonly AnyComposition[]): StudioView {
  const { composition, frame } = readUrl(compositions);
  return initialView(composition, frame);
}

/** Keeps what the Studio shows, in the URL too, and moves it forward while it plays. */
export function useStudioView(compositions: readonly AnyComposition[]) {
  const [view, dispatch] = useReducer(updateView, compositions, openFromUrl);
  const { composition, frame, playing } = view;
  const fps = composition?.fps ?? 0;

  useEffect(() => {
    if (composition) {
      history.replaceState(null, '', `?composition=${encodeURIComponent(composition.id)}&frame=${frame}`);
    }
  }, [composition, frame]);

  useEffect(() => {
    if (!playing) {
      return;
    }
    const startedAt = performance.now();
    let played = 0;
    let raf = requestAnimationFrame(function tick(now) {
      const elapsed = Math.floor(((now - startedAt) / 1000) * fps);
      if (elapsed > played) {
        dispatch({ type: 'advance', frames: elapsed - played });
        played = elapsed;
      }
      raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [playing, fps]);

  return [view, dispatch] as const;
}
