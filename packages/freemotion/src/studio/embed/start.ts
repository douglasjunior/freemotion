import { EMBED_OPTIONS_ID, type EmbedOptions } from '../../shared/embed-options.js';
import { PROJECT_CHANGE_EVENT } from '../../shared/project-change.js';
import type { HotImportMeta } from '../hot.js';

import { EmbedChannel } from './channel.js';


type ViteError = { readonly err: { readonly message: string; readonly stack: string; readonly id?: string } };

/** Asks Vite for the file, which answers with the status 500 when it does not compile. */
async function compiles(file: string): Promise<boolean> {
  const { status } = await fetch(`/@fs/${file.replace(/^\//, '')}`);
  return status !== 500;
}

/** Tells the page when the project stops compiling, and when all of it compiles again. */
function reportBuildErrors(channel: EmbedChannel): void {
  const brokenFiles = new Set<string>();
  const hot = (import.meta as HotImportMeta).hot;
  hot?.on<ViteError>('vite:error', ({ err: { message, stack, id } }) => {
    if (id) {
      brokenFiles.add(id);
    }
    channel.setError('build', { message, stack });
  });
  hot?.on(PROJECT_CHANGE_EVENT, async () => {
    await Promise.all([...brokenFiles].map(async (file) => {
      if (await compiles(file)) {
        brokenFiles.delete(file);
      }
    }));
    if (brokenFiles.size === 0) {
      channel.setError('build');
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
