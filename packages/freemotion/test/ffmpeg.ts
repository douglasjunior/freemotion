import { spawnSync } from 'node:child_process';


/** Specs that need ffmpeg are skipped on machines without it. */
export const hasFfmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;

if (process.env.CI && !hasFfmpeg) {
  throw new Error('ffmpeg was not found. CI must install it, or the specs that need it would be skipped.');
}
