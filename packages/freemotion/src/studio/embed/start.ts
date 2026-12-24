import { EMBED_OPTIONS_ID, type EmbedOptions } from '../../shared/embed-options.js';
import { BROKEN_FILES_EVENT, CHECK_FILES_EVENT, PROJECT_CHANGE_EVENT } from '../../shared/studio-events.js';
import type { HotImportMeta } from '../hot.js';

import { EmbedChannel } from './channel.js';


type BuildError = { readonly message: string; readonly stack: string };
type ViteError = { readonly err: BuildError & { readonly id?: string } };

/** Tells the page when the project stops compiling, and when all that it uses compiles again. */
function reportBuildErrors(channel: EmbedChannel): void {
  const errors = new Map<string, BuildError>();
  const report = () => channel.setError('build', [...errors.values()].at(-1));

  const hot = (import.meta as HotImportMeta).hot;
  hot?.on<ViteError>('vite:error', ({ err: { id = '', message, stack } }) => {
    errors.set(id, { message, stack });
    report();
  });

  // An update can come from another file, so only the server knows if the ones that failed still do.
  const checkFiles = () => {
    if (errors.size > 0) {
      hot?.send(CHECK_FILES_EVENT, [...errors.keys()]);
    }
  };
  hot?.on(PROJECT_CHANGE_EVENT, checkFiles);
  hot?.on('vite:afterUpdate', checkFiles);
  hot?.on<readonly string[]>(BROKEN_FILES_EVENT, (broken) => {
    [...errors.keys()].filter(file => !broken.includes(file)).forEach(file => errors.delete(file));
    report();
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
