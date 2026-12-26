import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';


export type Encoder = {
  /** Resolves when ffmpeg can take the next image. */
  readonly write: (image: Buffer) => Promise<void>;
  /** Resolves when the file is complete. */
  readonly finish: () => Promise<void>;
  /** Ends ffmpeg without completing the file, and resolves when it no longer holds it open. */
  readonly abort: () => Promise<void>;
};

/** Passes on what ffmpeg reports, except the harmless error. Waits for each line to be written, so that none is lost if the process exits right after. */
async function reportErrors(stderr: Readable, harmlessError?: RegExp): Promise<void> {
  for await (const line of createInterface({ input: stderr })) {
    if (!harmlessError?.test(line)) {
      await new Promise(resolve => process.stderr.write(`${line}\n`, resolve));
    }
  }
}

/** Starts an ffmpeg that encodes the images written to its stdin. `harmlessError` is left out of what it reports. */
export function startEncoder(ffmpeg: string, args: readonly string[], harmlessError?: RegExp): Encoder {
  // Nothing has to be left out for most encoders, so they write to the terminal themselves.
  const child = harmlessError
    ? spawn(ffmpeg, args, { stdio: ['pipe', 'inherit', 'pipe'] })
    : spawn(ffmpeg, args, { stdio: ['pipe', 'inherit', 'inherit'] });
  const { stdin, stderr } = child;
  const exited = Promise.all([once(child, 'close'), stderr && reportErrors(stderr, harmlessError)]);
  // The pipe only breaks when ffmpeg ends, and the way it ended is what tells what happened.
  stdin.on('error', () => undefined);

  const assertNotFailed = () => {
    if (child.signalCode) {
      throw new Error(`ffmpeg was ended by the system (${child.signalCode}) while encoding. The usual cause is a lack of memory: close other programs, or render at a smaller size with --scale.`);
    }
    if (child.exitCode) {
      throw new Error(`ffmpeg exited with code ${child.exitCode} while encoding.`);
    }
  };

  return {
    write: async (image) => {
      if (!stdin.write(image)) {
        await Promise.race([once(stdin, 'drain').catch(() => exited), exited]);
      }
      assertNotFailed();
    },
    finish: async () => {
      stdin.end();
      await exited;
      assertNotFailed();
    },
    abort: async () => {
      // While it waits for an image, ffmpeg doesn't react to a gentler signal.
      child.kill('SIGKILL');
      await exited.catch(() => undefined);
    },
  };
}
