import type { DevEnvironment, Plugin } from 'vite';

import { CHECK_FILES_EVENT, FIXED_FILES_EVENT } from '../shared/studio-events.js';


/** Whether a file that did not compile does now, or the project no longer uses it. */
async function isFixed(environment: DevEnvironment, file: string): Promise<boolean> {
  const modules = [...environment.moduleGraph.getModulesByFile(file) ?? []].filter(({ importers }) => importers.size > 0);
  try {
    await Promise.all(modules.map(({ url }) => environment.transformRequest(url)));
    return true;
  } catch {
    return false;
  }
}

/** Tells the studio which of the files that did not compile are fixed. Vite only tells when one breaks. */
export function buildErrorsPlugin(): Plugin {
  return {
    name: 'freemotion:build-errors',
    configureServer({ environments: { client } }) {
      client.hot.on(CHECK_FILES_EVENT, async (files: readonly string[], sender) => {
        const fixed = await Promise.all(files.map(file => isFixed(client, file)));
        sender.send(FIXED_FILES_EVENT, files.filter((_, i) => fixed[i]));
      });
    },
  };
}
