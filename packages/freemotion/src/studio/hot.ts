/**
 * `import.meta` as Vite provides it in development. It only provides `hot` to the files that have
 * `import.meta.hot` in their code, so each one has to read it by itself.
 */
export type HotImportMeta = ImportMeta & {
  readonly hot?: {
    readonly on: <Payload = unknown>(event: string, listener: (payload: Payload) => void) => void;
    readonly send: (event: string, payload: unknown) => void;
    readonly off: <Payload = unknown>(event: string, listener: (payload: Payload) => void) => void;
  };
};
