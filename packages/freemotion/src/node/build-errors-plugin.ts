import { stripVTControlCharacters } from 'node:util';
import { normalizePath, type Plugin } from 'vite';

import { BUILD_ERROR_EVENT, CHECK_BUILD_EVENT, type BuildAnswer } from '../shared/studio-events.js';

import { findCompileError } from './compile-error.js';


/** Tells the Studio what keeps the project from compiling. Vite only tells when something breaks, and not when it is fixed. */
export function buildErrorsPlugin(entry: string): Plugin {
  return {
    name: 'freemotion:build-errors',
    configureServer({ environments: { client } }) {
      client.hot.on(CHECK_BUILD_EVENT, async (question: number, sender) => {
        const project = client.moduleGraph.getModuleById(normalizePath(entry));
        const found = project ? await findCompileError(client, project) : null;
        const answer: BuildAnswer = {
          question,
          error: found && {
            file: found.file,
            message: stripVTControlCharacters(found.error.message),
            stack: stripVTControlCharacters(found.error.stack ?? ''),
          },
        };
        sender.send(BUILD_ERROR_EVENT, answer);
      });
    },
  };
}
