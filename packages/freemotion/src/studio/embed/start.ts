import { EMBED_OPTIONS_ID, type EmbedOptions } from '../../shared/embed-options.js';
import { BUILD_ERROR_EVENT, CHECK_BUILD_EVENT, PROJECT_CHANGE_EVENT, type BuildAnswer } from '../../shared/studio-events.js';
import type { HotImportMeta } from '../hot.js';

import { EmbedChannel } from './channel.js';


/** Tells the page when the project stops compiling, and when all that it uses compiles again. */
function reportBuildErrors(channel: EmbedChannel): void {
  const hot = (import.meta as HotImportMeta).hot;
  let mayBeBroken = false;
  let lastQuestion = 0;
  const check = () => {
    if (mayBeBroken) {
      lastQuestion += 1;
      hot?.send(CHECK_BUILD_EVENT, lastQuestion);
    }
  };
  hot?.on('vite:error', () => {
    mayBeBroken = true;
    check();
  });
  hot?.on(PROJECT_CHANGE_EVENT, check);
  hot?.on('vite:afterUpdate', check);
  hot?.on<BuildAnswer>(BUILD_ERROR_EVENT, ({ question, error }) => {
    if (question === lastQuestion) {
      mayBeBroken = error !== null;
      channel.setError('build', error);
    }
  });
}

/** Opens the channel with the page around the Studio, when there is one and `--embed-origin` allows it. */
export function startEmbed(): EmbedChannel | undefined {
  const options = document.getElementById(EMBED_OPTIONS_ID)?.textContent;
  if (!options || window.parent === window) {
    return undefined;
  }
  const channel = new EmbedChannel(JSON.parse(options) as EmbedOptions);
  reportBuildErrors(channel);
  return channel;
}
