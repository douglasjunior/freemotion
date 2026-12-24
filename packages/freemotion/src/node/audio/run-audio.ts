import { open, writeFile } from 'node:fs/promises';

import { runFfmpeg } from '../ffmpeg.js';

import type { AudioPlan } from './audio-plan.js';


export type MixAudioOptions = {
  readonly ffmpeg?: string;
};

/** Fails when the file is missing, truncated or not a WAV. */
async function assertWavFile(path: string): Promise<void> {
  let file;
  try {
    file = await open(path);
  } catch (error) {
    throw new Error(`freemotion: audio mixing did not produce "${path}".`, { cause: error });
  }
  try {
    const { size } = await file.stat();
    if (size < 44) {
      throw new Error(`freemotion: audio mixing produced an empty or truncated file (${size} bytes) at "${path}".`);
    }
    const { buffer: header } = await file.read(Buffer.alloc(12), 0, 12, 0);
    const riff = header.toString('latin1', 0, 4);
    const wave = header.toString('latin1', 8, 12);
    if (riff !== 'RIFF' || wave !== 'WAVE') {
      throw new Error(`freemotion: audio mixing produced an invalid WAV header (expected RIFF...WAVE, got ${riff}...${wave}) at "${path}".`);
    }
  } finally {
    await file.close();
  }
}

/**
 * Runs the passes of an audio plan with ffmpeg and returns the path of the mixed file. Everything is
 * written to the plan's `tempDir`, which the caller deletes.
 */
export async function mixAudio(plan: AudioPlan, { ffmpeg = 'ffmpeg' }: MixAudioOptions = {}): Promise<string> {
  for (const { path, data } of plan.envelopeFiles) {
    await writeFile(path, data);
  }
  for (const [i, pass] of plan.passes.entries()) {
    await runFfmpeg(ffmpeg, pass.args, `mixing the audio, pass ${i + 1} of ${plan.passes.length}`);
  }
  if (plan.passes.length > 0) {
    await assertWavFile(plan.outputPath);
  }
  return plan.outputPath;
}
