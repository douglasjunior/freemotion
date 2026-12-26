import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';

import { startEncoder } from './encoder.js';


/** Stands in for ffmpeg with a Node script. */
const startScript = (script: string, ...args: string[]) => startEncoder(process.execPath, ['-e', script, ...args]);
/** The same, for an encoder that has an error to leave out of what it reports. */
const startReportingScript = (script: string) => startEncoder(process.execPath, ['-e', script], /^harmless$/);
const IMAGE = Buffer.alloc(1024 * 1024, 7);

/** Replaces stderr with one that takes one line at a time, and returns the lines it has written. */
function replaceStderr(): string[] {
  const lines: string[] = [];
  const stderr = new Writable({
    decodeStrings: false,
    write: (line: string, _encoding, done) => {
      setImmediate(() => {
        lines.push(line);
        done();
      });
    },
  });
  vi.spyOn(process, 'stderr', 'get').mockReturnValue(stderr as typeof process.stderr);
  return lines;
}

describe('startEncoder', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'freemotion-encoder-'));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('hands every image to ffmpeg', async () => {
    const output = join(dir, 'out');
    const encoder = startScript('process.stdin.pipe(fs.createWriteStream(process.argv[1]))', output);
    await encoder.write(IMAGE);
    await encoder.write(IMAGE);
    await encoder.finish();
    expect(readFileSync(output).equals(Buffer.concat([IMAGE, IMAGE]))).toBe(true);
  });

  it('fails when ffmpeg fails', async () => {
    const encoder = startScript('process.stdin.resume().on("end", () => process.exit(3))');
    await encoder.write(IMAGE);
    await expect(encoder.finish()).rejects.toThrow('ffmpeg exited with code 3 while encoding.');
  });

  it('fails instead of waiting for an ffmpeg that ended early', async () => {
    const encoder = startScript('process.exit(3)');
    await expect(encoder.write(IMAGE)).rejects.toThrow('ffmpeg exited with code 3 while encoding.');
  });

  it('passes on what ffmpeg reports, except the harmless error', async () => {
    const reported = replaceStderr();
    const encoder = startReportingScript('console.error("harmless\\nNo space left on device"); process.stdin.resume()');
    await encoder.finish();
    expect(reported).toEqual(['No space left on device\n']);
  });

  it('ends only after passing on all that ffmpeg reports, however slowly it is read', async () => {
    const reported = replaceStderr();
    const encoder = startReportingScript('for (let i = 0; i < 1000; i++) console.error(i); process.stdin.resume()');
    await encoder.finish();
    expect(reported).toHaveLength(1000);
  });

  // Windows has no signals: there, a process that is ended reports an exit code.
  it.skipIf(process.platform === 'win32')('suggests a lack of memory when the system ends ffmpeg', async () => {
    const encoder = startScript('process.kill(process.pid, "SIGKILL")');
    await expect(encoder.write(IMAGE)).rejects.toThrow(/ended by the system \(SIGKILL\).*lack of memory/);
  });

  it('ends ffmpeg when aborted, even if it ignores the request to end', async () => {
    const encoder = startScript('process.on("SIGTERM", () => {}); process.stdin.resume().on("end", () => setInterval(() => {}, 1000))');
    // The image does not fit in the pipe, so it is only taken once the script is reading and ignoring the signal.
    await encoder.write(IMAGE);
    await expect(encoder.abort()).resolves.toBeUndefined();
  });
});
