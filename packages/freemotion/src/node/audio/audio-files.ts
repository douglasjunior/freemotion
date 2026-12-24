import { writeFile } from 'node:fs/promises';
import { join, posix, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

import { isRemoteUrl } from '../../shared/remote-url.js';
import type { AudioAsset } from '../../shared/render-api.js';

import type { AudioProbeFunction } from './audio-plan.js';


const ATTEMPTS = 3;
/** Far more than any soundtrack. */
const MAX_BYTES = 2 * 1024 ** 3;

const LIMITS = {
  /** Longest wait for the next piece of the file. */
  stallMs: 20_000,
  /** Longest download. It ends a live stream, which always has a next piece. */
  totalMs: 10 * 60_000,
  /** Wait before the second attempt. The next ones wait longer. */
  retryMs: 1_000,
};

/** A URL as it can appear in a message: the query of a signed one gives access to the file. */
const withoutQuery = (url: string) => url.replace(/[?#].*$/, '');

class HttpError extends Error {
  constructor(readonly status: number, statusText: string) {
    super(`HTTP ${status} ${statusText}`.trim());
  }
}

class StallError extends Error {}

/** Whether another attempt can work: `fetch` throws a `TypeError` when the connection fails. */
function isTemporary(error: unknown): boolean {
  if (error instanceof HttpError) {
    return error.status >= 500 || error.status === 408 || error.status === 429;
  }
  return error instanceof StallError || error instanceof TypeError;
}

/** `fetch` fails with a generic message and leaves the reason in the cause. */
function reasonOf(error: unknown): string {
  const { message, cause } = error as Error & { cause?: NodeJS.ErrnoException };
  return cause?.message || cause?.code || message;
}

async function fetchToFile(url: string, file: string, { stallMs, totalMs }: typeof LIMITS): Promise<void> {
  const controller = new AbortController();
  const abortIn = (ms: number, error: Error) => setTimeout(() => controller.abort(error), ms);
  const watchStall = () => abortIn(stallMs, new StallError(`the server sent nothing for ${stallMs / 1000} seconds`));
  const total = abortIn(totalMs, new Error(`it did not finish in ${totalMs / 1000} seconds`));
  let stall = watchStall();

  async function* watch(body: AsyncIterable<Uint8Array>) {
    let received = 0;
    for await (const chunk of body) {
      clearTimeout(stall);
      stall = watchStall();
      received += chunk.byteLength;
      if (received > MAX_BYTES) {
        throw new Error(`it has more than ${MAX_BYTES / 1024 ** 3} GB`);
      }
      yield chunk;
    }
  }

  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) {
      throw new HttpError(response.status, response.statusText);
    }
    await writeFile(file, response.body ? watch(response.body) : '');
  } finally {
    clearTimeout(stall);
    clearTimeout(total);
  }
}

export async function download(url: string, file: string, limits: Partial<typeof LIMITS> = {}): Promise<void> {
  const allLimits = { ...LIMITS, ...limits };
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetchToFile(url, file, allLimits);
    } catch (error) {
      if (attempt === ATTEMPTS || !isTemporary(error)) {
        throw new Error(`freemotion: could not download "${withoutQuery(url)}": ${reasonOf(error)}.`, { cause: error });
      }
      await wait(allLimits.retryMs * attempt);
    }
  }
}

/** The name of the file in a URL, with only what every system accepts, so that messages can refer to it. */
const fileNameOf = (url: string) => posix.basename(withoutQuery(url)).replace(/[^\w.-]/g, '_').slice(-60);

export type LocateAudioOptions = {
  readonly publicDir: string;
  /** Where to save the audio that comes from a URL. */
  readonly downloadDir: string;
  readonly probe: AudioProbeFunction;
  readonly onDownload?: (url: string) => void;
};

async function downloadAudio(url: string, file: string, { probe, onDownload }: LocateAudioOptions): Promise<void> {
  onDownload?.(withoutQuery(url));
  await download(url, file);
  if (!(await probe(file))?.hasAudio) {
    // Servers answer with a web page when a link expired or needs a login.
    throw new Error(`freemotion: "${withoutQuery(url)}" is not an audio file.`);
  }
}

/** Points the `src` of each asset to a file: in the public folder or, for a URL, downloaded once. */
export async function locateAudio(assets: readonly AudioAsset[], options: LocateAudioOptions): Promise<AudioAsset[]> {
  const files = new Map<string, string>();
  for (const src of new Set(assets.map(asset => asset.src))) {
    if (isRemoteUrl(src)) {
      const file = join(options.downloadDir, `${files.size}-${fileNameOf(src)}`);
      await downloadAudio(src, file, options);
      files.set(src, file);
    } else {
      files.set(src, resolve(options.publicDir, src));
    }
  }
  return assets.map(asset => ({ ...asset, src: files.get(asset.src)! }));
}
