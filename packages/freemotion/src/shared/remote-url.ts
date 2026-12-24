/** Whether a source is on the web, instead of in the project's `public/` folder. */
export const isRemoteUrl = (src: string): boolean => /^https?:\/\//i.test(src);

/** A source as it can appear in a log: the query of a signed URL gives access to the file. */
export const withoutQuery = (src: string): string => (isRemoteUrl(src) ? src.replace(/[?#].*$/, '') : src);
