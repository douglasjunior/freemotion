import type { Plugin } from 'vite';

import { FAILED_START_EVENT } from '../shared/studio-events.js';

import { findCompileError } from './compile-error.js';


const FAILED_UPDATE_EVENT = 'freemotion:failed-update';
const PROJECT_SCRIPT = /^(?!.*\/node_modules\/)[^?]+\.[cm]?[jt]sx?$/;

/** What Vite looks for in the code to know which modules update on their own. No other one can fail to update. */
const ACCEPTS_UPDATES = /import\.meta\.hot\??\.accept/;

/**
 * Code for the end of a module, that tells the server when its next version fails. It is not written with
 * `import.meta.hot.accept`, because a module that only accepts updates of others would then accept its own.
 */
const reportFailure = (file: string) => `
;((hot) => hot?.accept((updated) => updated || hot.send('${FAILED_UPDATE_EVENT}', ${JSON.stringify(file)})))(import.meta.hot);
`;

/**
 * Tells the Studio when the new version of a file compiles but throws while it starts. Vite only writes it
 * in the console and keeps the previous version, even after the file is fixed. What doesn't compile needs
 * nothing: Vite shows the error over the page, and updates it once it is fixed.
 */
export function failedUpdatesPlugin(): Plugin {
  return {
    name: 'freemotion:failed-updates',
    apply: 'serve',
    enforce: 'post',
    transform: {
      filter: { id: PROJECT_SCRIPT, code: ACCEPTS_UPDATES },
      handler: (code, id) => ({ code: code + reportFailure(id), map: null }),
    },
    configureServer({ environments: { client } }) {
      client.hot.on(FAILED_UPDATE_EVENT, async (file: string, sender) => {
        const modules = [...client.moduleGraph.getModulesByFile(file) ?? []];
        const errors = await Promise.all(modules.map(module => findCompileError(client, module)));
        if (errors.every(error => error === null)) {
          sender.send(FAILED_START_EVENT);
        }
      });
    },
  };
}
