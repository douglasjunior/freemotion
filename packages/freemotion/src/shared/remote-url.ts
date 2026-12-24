/** Whether a source is on the web, instead of in the project's `public/` folder. */
export const isRemoteUrl = (src: string): boolean => /^https?:\/\//i.test(src);
