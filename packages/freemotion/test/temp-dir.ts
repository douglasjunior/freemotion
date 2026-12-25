import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';


/** Gives each run of the tests its own temporary folder, which is deleted in the end with all that the tests leave in it. */
export default function setup(): () => void {
  // The real path, because on Windows it may come as a short name (`RUNNER~1`), and Vite refuses to serve files from those.
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'freemotion-test-')));
  // TMPDIR on Linux and macOS. On Windows, Node reads TEMP first and the other programs read TMP.
  Object.assign(process.env, { TMPDIR: dir, TEMP: dir, TMP: dir });
  return () => rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}
