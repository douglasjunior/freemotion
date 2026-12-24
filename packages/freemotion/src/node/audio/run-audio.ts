import { spawn } from 'node:child_process';
import { open, rm, stat, writeFile } from 'node:fs/promises';

import { filterGraphFileOption, readFfmpegVersion } from '../ffmpeg.js';

import type { AudioPass, AudioPlan } from './audio-plan.js';


export type MixAudioOptions = {
  readonly ffmpeg?: string;
  readonly cleanup?: boolean;
};

/** ffmpeg reads the filtergraph from a file, because with many tracks it does not fit in a command line. */
function filterGraphPath(pass: AudioPass): string {
  return `${pass.outputPath}.filtergraph`;
}

/**
 * Executes planned audio passes in sequence with ffmpeg.
 * Writes envelope files, executes ffmpeg passes, and cleans up temporary files in finally.
 * Returns the path to the final mixed audio file.
 */
export async function mixAudio(
  plan: AudioPlan,
  options: MixAudioOptions = {},
): Promise<string> {
  const ffmpeg = options.ffmpeg ?? 'ffmpeg';
  const shouldCleanup = options.cleanup ?? true;

  try {
    // 1. Write envelope files
    for (const envFile of plan.envelopeFiles) {
      await writeFile(
        envFile.path,
        Buffer.from(envFile.data.buffer, envFile.data.byteOffset, envFile.data.byteLength),
      );
    }

    // 2. Write filtergraph files
    for (const pass of plan.passes) {
      if (pass.filterGraph) {
        await writeFile(filterGraphPath(pass), pass.filterGraph);
      }
    }

    // 3. Execute all passes in sequence
    const filterGraphOption = filterGraphFileOption(await readFfmpegVersion(ffmpeg));
    for (let passIdx = 0; passIdx < plan.passes.length; passIdx++) {
      const pass = plan.passes[passIdx]!;
      const filterGraphArgs = pass.filterGraph ? [filterGraphOption, filterGraphPath(pass)] : [];
      const fullArgs = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...filterGraphArgs, ...pass.args];
      await new Promise<void>((resolve, reject) => {
        const proc = spawn(ffmpeg, fullArgs, {
          stdio: ['ignore', 'ignore', 'pipe'],
        });
        let stderr = '';
        proc.stderr?.on('data', (chunk) => {
          stderr += chunk;
        });
        proc.on('error', (err) => {
          reject(
            new Error(
              `freemotion: failed to spawn ffmpeg for audio mixing pass ${passIdx + 1}/${plan.passes.length}: ${err.message}`,
            ),
          );
        });
        proc.on('close', (code) => {
          if (code !== 0) {
            reject(
              new Error(
                `freemotion: ffmpeg audio mixing pass ${passIdx + 1}/${plan.passes.length} failed with code ${code}: ${stderr.trim()}`,
              ),
            );
          } else {
            resolve();
          }
        });
      });
    }

    if (plan.passes.length > 0) {
      try {
        const s = await stat(plan.outputPath);
        if (s.size < 44) {
          throw new Error(
            `freemotion: audio mixing produced an empty or truncated file (${s.size} bytes) at "${plan.outputPath}".`,
          );
        }
        const fd = await open(plan.outputPath, 'r');
        try {
          const header = Buffer.alloc(12);
          await fd.read(header, 0, 12, 0);
          const magicRiff = header.toString('utf8', 0, 4);
          const magicWave = header.toString('utf8', 8, 12);
          if (magicRiff !== 'RIFF' || magicWave !== 'WAVE') {
            throw new Error(
              `freemotion: audio mixing produced an invalid WAV header (expected RIFF...WAVE, got ${magicRiff}...${magicWave}) at "${plan.outputPath}".`,
            );
          }
        } finally {
          await fd.close();
        }
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          throw new Error(`freemotion: audio mixing failed to produce output file at "${plan.outputPath}".`);
        }
        throw err;
      }
    }

    return plan.outputPath;
  } finally {
    if (shouldCleanup) {
      for (const envFile of plan.envelopeFiles) {
        await rm(envFile.path, { force: true }).catch(() => undefined);
      }
      for (const pass of plan.passes) {
        await rm(filterGraphPath(pass), { force: true }).catch(() => undefined);
      }
      if (plan.passes.length > 1) {
        for (let i = 0; i < plan.passes.length - 1; i++) {
          await rm(plan.passes[i]!.outputPath, { force: true }).catch(() => undefined);
        }
      }
    }
  }
}
