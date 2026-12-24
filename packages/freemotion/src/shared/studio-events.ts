// Events between the dev server and the Studio, through Vite's connection.

/** To the Studio: a file of the project changed. Vite itself says nothing about a file that never loaded. */
export const PROJECT_CHANGE_EVENT = 'freemotion:project-change';

/** To the server, with the files that did not compile: asks which ones the project still uses and can't compile. */
export const CHECK_FILES_EVENT = 'freemotion:check-files';

/** The answer, with those files. */
export const BROKEN_FILES_EVENT = 'freemotion:broken-files';
