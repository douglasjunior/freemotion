// Events between the dev server and the Studio, through Vite's connection.

/** To the Studio: a file that the project uses changed. Vite itself says nothing about a file that never loaded. */
export const PROJECT_CHANGE_EVENT = 'freemotion:project-change';

/** To the Studio: a file that changed compiles, but throws while it starts, so the previous version is still there. */
export const FAILED_START_EVENT = 'freemotion:failed-start';

/** To the server, with the number of the question: asks if the project compiles. */
export const CHECK_BUILD_EVENT = 'freemotion:check-build';

/** The answer, a `BuildAnswer`. */
export const BUILD_ERROR_EVENT = 'freemotion:build-error';

export type BuildAnswer = {
  /** The number of the question, because a slow answer can come after a newer one. */
  readonly question: number;
  /** `null` when all that the project uses compiles. */
  readonly error: { readonly file?: string; readonly message: string; readonly stack: string } | null;
};
