/** What the dev server tells the Studio about `--embed-origin`, as JSON in an element of the page. */
export type EmbedOptions = {
  /** Version of freemotion. */
  readonly version: string;
  /** The pages that can show the Studio in an iframe and talk to it. */
  readonly origins: readonly string[];
};

export const EMBED_OPTIONS_ID = 'freemotion-embed';
