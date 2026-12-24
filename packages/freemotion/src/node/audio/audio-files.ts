import { writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

import { isRemoteUrl, withoutQuery } from '../../shared/remote-url.js';
import type { AudioAsset } from '../../shared/render-api.js';

import type { AudioSource } from './audio-plan.js';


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

export type LocateAudioOptions = {
  readonly publicDir: string;
  /** Where to save the audio that comes from a URL. */
  readonly downloadDir: string;
  readonly onDownload?: (url: string) => void;
};

/** Finds the file of each asset: in the public folder or, for a URL, downloaded once. */
export async function locateAudio(assets: readonly AudioAsset[], { publicDir, downloadDir, onDownload }: LocateAudioOptions): Promise<AudioSource[]> {
  const downloads = new Map<string, string>();
  const sources: AudioSource[] = [];
  for (const asset of assets) {
    const { src } = asset;
    if (isRemoteUrl(src) && !downloads.has(src)) {
      const file = join(downloadDir, `download_${downloads.size}`);
      onDownload?.(src);
      await download(src, file);
      downloads.set(src, file);
    }
    sources.push({ ...asset, file: downloads.get(src) ?? (isAbsolute(src) ? src : resolve(publicDir, src)) });
  }
  return sources;
}
