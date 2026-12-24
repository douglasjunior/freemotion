// Events between the dev server and the Studio, through Vite's connection.

/** To the Studio: a file of the project changed. Vite itself says nothing about a file that never loaded. */
export const PROJECT_CHANGE_EVENT = 'freemotion:project-change';

/** To the server, with the files that did not compile: asks which ones are fixed. */
export const CHECK_FILES_EVENT = 'freemotion:check-files';

/** The answer, with the ones that compile now or that the project no longer uses. */
export const FIXED_FILES_EVENT = 'freemotion:fixed-files';
