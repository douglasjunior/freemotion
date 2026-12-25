import { useCallback, useEffect, useState, type Dispatch } from 'react';
import { flushSync } from 'react-dom';

import type { PickedArea, StudioComposition, StudioRange } from '../../embed/protocol.js';
import type { AnyComposition } from '../../runtime/composition.js';
import type { TimelineEntry } from '../../runtime/timeline-registry.js';
import type { StudioView, StudioViewAction } from '../studio-view.js';

import { isAudioBlocked } from './audio-permission.js';
import type { EmbedChannel, EmbeddedStudio } from './channel.js';
import { CommandRefusal } from './commands.js';
import { usePick, type PickControls } from './pick.js';


const toStudioComposition = ({ id, folder, width, height, fps, durationInFrames }: AnyComposition): StudioComposition =>
  ({ id, folder, width, height, fps, durationInFrames });
const toSequence = ({ name, track, from, to }: TimelineEntry) => ({ name, track, from, to });

/** The frames of a range that a composition has. */
function partOf(durationInFrames: number, range: StudioRange): StudioRange {
  const from = Math.max(0, Math.round(range.from));
  const to = Math.min(Math.round(range.to), durationInFrames);
  if (from >= to) {
    throw new CommandRefusal('invalid', 'There are no frames between "from" and "to".');
  }
  return { from, to };
}

function createHandlers(
  compositions: readonly AnyComposition[],
  dispatch: Dispatch<StudioViewAction>,
  pick: Pick<PickControls, 'start' | 'cancel'>,
): EmbeddedStudio['handlers'] {
  // At once, so that the next command already finds the state that this one leaves.
  const update = (action: StudioViewAction) => flushSync(() => dispatch(action));

  /** Shows a composition, paused. */
  const show = (id: string, frame?: number) => {
    const composition = compositions.find(item => item.id === id);
    if (!composition) {
      throw new CommandRefusal('unknown-composition', `There is no composition "${id}".`);
    }
    dispatch({ type: 'pause' });
    update({ type: 'show', composition, frame });
  };

  return {
    seek: ({ frame, compositionId }, state) => show(compositionId ?? state.compositionId, frame),
    'select-composition': ({ compositionId, frame }) => show(compositionId, frame),
    play: async ({ from, to }, { frame, durationInFrames, muted }) => {
      const part = partOf(durationInFrames, { from: from ?? frame, to: to ?? durationInFrames });
      update({ type: 'play', from: from === undefined ? undefined : part.from, to: to === undefined ? undefined : part.to });
      return { audioBlocked: !muted && await isAudioBlocked() };
    },
    pause: () => update({ type: 'pause' }),
    set: ({ loop, muted, range }, { durationInFrames }) => {
      update({ type: 'set', loop, muted, range: range && partOf(durationInFrames, range) });
    },
    focus: () => window.focus(),
    pick: ({ mode }) => {
      window.focus(); // The person is about to use the Studio, and Esc only cancels if it has the keyboard.
      update({ type: 'pause' });
      return pick.start(mode);
    },
    'cancel-pick': pick.cancel,
  };
}

type RenderError = { readonly compositionId: string; readonly error: Error };

/**
 * Connects the Studio with the page around it, if there is one. Messages go out in effects, so they never
 * draw the Studio again. What it returns is for the Studio to say what happens in its parts.
 */
export function useEmbed(
  embed: EmbedChannel | undefined,
  compositions: readonly AnyComposition[],
  { composition, frame, playing, loop, muted, range }: StudioView,
  dispatch: Dispatch<StudioViewAction>,
) {
  const { pick, start: startPick, finish: finishPick, cancel: cancelPick } = usePick();
  const [renderError, setRenderError] = useState<RenderError | null>(null);

  useEffect(() => {
    if (composition) {
      const { id, fps, durationInFrames } = composition;
      embed?.setState({ compositionId: id, frame, fps, durationInFrames, playing, loop, muted, range });
    }
  }, [embed, composition, frame, playing, loop, muted, range]);

  useEffect(() => {
    embed?.attach({
      compositions: compositions.map(toStudioComposition),
      handlers: createHandlers(compositions, dispatch, { start: startPick, cancel: cancelPick }),
    });
  }, [embed, compositions, dispatch, startPick, cancelPick]);

  useEffect(() => {
    if (renderError) {
      cancelPick(); // The error took the place of the picture.
    }
    embed?.setError('render', renderError && {
      compositionId: renderError.compositionId,
      message: renderError.error.message,
      stack: renderError.error.stack,
    });
  }, [embed, renderError, cancelPick]);

  const onDiscover = useCallback(({ id }: AnyComposition, entries: readonly TimelineEntry[]) => {
    embed?.setTimeline({ compositionId: id, sequences: entries.map(toSequence) });
  }, [embed]);
  const onSelect = useCallback(({ id }: AnyComposition, entry: TimelineEntry) => {
    embed?.select(id, toSequence(entry));
  }, [embed]);
  const onPick = (area: PickedArea) => {
    if (composition) {
      finishPick({ compositionId: composition.id, frame, ...area });
    }
  };

  return { pick, onPick, cancelPick, onDiscover, onSelect, onRenderError: setRenderError };
}
