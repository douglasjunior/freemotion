import { useEffect, useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';

import type { StudioState } from '../../embed/protocol.js';
import type { AnyComposition } from '../../runtime/composition.js';

import { isAudioBlocked } from './audio-permission.js';
import type { EmbedChannel, StudioAction } from './channel.js';
import { CommandRefusal } from './commands.js';


export type StudioControls = {
  /** Goes to a composition and to the closest frame that it has. */
  readonly show: (composition: AnyComposition, frame: number) => void;
  readonly play: (range: { readonly from: number; readonly to?: number }) => void;
  readonly pause: () => void;
  readonly setLoop: (loop: boolean) => void;
  readonly setMuted: (muted: boolean) => void;
};

function runAction(action: StudioAction, compositions: readonly AnyComposition[], state: StudioState, controls: StudioControls): unknown {
  const find = (id: string) => {
    const composition = compositions.find(item => item.id === id);
    if (!composition) {
      throw new CommandRefusal('unknown-composition', `There is no composition "${id}".`);
    }
    return composition;
  };

  switch (action.type) {
    case 'seek':
      return controls.show(find(action.compositionId ?? state.compositionId), action.frame);
    case 'select-composition':
      return controls.show(find(action.compositionId), action.frame ?? state.frame);
    case 'play': {
      const from = Math.max(0, action.from ?? state.frame);
      const to = action.to === undefined ? undefined : Math.min(action.to, state.durationInFrames);
      if (from >= (to ?? state.durationInFrames)) {
        throw new CommandRefusal('invalid', 'There are no frames to play between "from" and "to".');
      }
      controls.play({ from, to });
      return state.muted ? { audioBlocked: false } : isAudioBlocked().then(audioBlocked => ({ audioBlocked }));
    }
    case 'pause':
      return controls.pause();
    case 'set':
      if (action.loop !== undefined) controls.setLoop(action.loop);
      if (action.muted !== undefined) controls.setMuted(action.muted);
      return undefined;
    case 'focus':
      return window.focus();
  }
}

/** Connects the Studio with the page around it. Messages go out in effects, so they never draw the Studio again. */
export function useEmbed(
  embed: EmbedChannel | undefined,
  compositions: readonly AnyComposition[],
  state: StudioState | undefined,
  controls: StudioControls,
): void {
  const latestControls = useRef(controls);
  useLayoutEffect(() => {
    latestControls.current = controls;
  });

  useEffect(() => {
    if (state) {
      embed?.setState(state);
    }
  }, [embed, state]);

  useEffect(() => {
    embed?.attach({
      compositions: compositions.map(({ id, folder, width, height, fps, durationInFrames }) => ({ id, folder, width, height, fps, durationInFrames })),
      // At once, so that the next command already finds the state that this one leaves.
      run: (action, state) => flushSync(() => runAction(action, compositions, state, latestControls.current)),
    });
  }, [embed, compositions]);
}
