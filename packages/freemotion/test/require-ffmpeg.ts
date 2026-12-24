import { spawnSync } from 'node:child_process';


/** The specs that use ffmpeg skip themselves without it. In CI that would hide them, so fail instead. */
export default function requireFfmpeg(): void {
  if (process.env.CI && spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0) {
    throw new Error('ffmpeg was not found, and the unit tests that need it would be skipped. Install it in the CI job.');
  }
}
