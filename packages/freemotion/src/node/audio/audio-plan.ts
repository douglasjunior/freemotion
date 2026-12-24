import { join } from 'node:path';

import { withoutQuery } from '../../shared/remote-url.js';
import type { AudioAsset } from '../../shared/render-api.js';

import { buildEnvelope, isConstantVolume } from './envelope.js';


/** Assets mixed by one ffmpeg command. Also keeps it under the 32,767 characters of a Windows command line. */
export const MAX_INPUTS_PER_PASS = 32;

export type AudioProbeInfo = {
  readonly hasAudio: boolean;
  readonly duration: number; // in seconds
  readonly sampleRate?: number;
};

export type AudioProbeFunction = (
  file: string,
) => Promise<AudioProbeInfo | undefined> | AudioProbeInfo | undefined;

export type AudioSource = AudioAsset & {
  /** Path of the file, which was downloaded when `src` is a URL. */
  readonly file: string;
};

export type PlanAudioOptions = {
  readonly assets: readonly AudioSource[];
  readonly fps: number;
  readonly range?: { readonly from: number; readonly to: number };
  readonly step?: number;
  readonly sampleRate?: number;
  readonly probe: AudioProbeFunction;
  readonly tempDir: string;
};

export type EnvelopeFile = {
  readonly path: string;
  readonly data: Float32Array;
};

export type AudioPass = {
  readonly args: readonly string[];
  readonly outputPath: string;
};

export type AudioPlan = {
  readonly passes: readonly AudioPass[];
  readonly envelopeFiles: readonly EnvelopeFile[];
  readonly outputPath: string;
  readonly duration: number; // in seconds
  readonly warnings: readonly string[];
};

/**
 * Decomposes a playback rate into a chain of `atempo` filters (each between 0.5 and 2.0).
 */
export function buildAtempoFilters(rate: number): string[] {
  if (Math.abs(rate - 1) < 1e-6) {
    return [];
  }
  const filters: string[] = [];
  let current = rate;
  while (current > 2.00001) {
    filters.push('atempo=2.0');
    current /= 2.0;
  }
  while (current < 0.49999) {
    filters.push('atempo=0.5');
    current /= 0.5;
  }
  if (Math.abs(current - 1) > 1e-6) {
    const formatted = current.toFixed(6).replace(/\.?0+$/, '');
    filters.push(`atempo=${formatted}`);
  }
  return filters;
}

type PreparedAsset = {
  readonly asset: AudioSource;
  readonly outputTimeSec: number;
  readonly outputDurationSec: number;
  readonly sourceStartSec: number;
  readonly loopSamples?: number;
  readonly loopOffsetSec: number;
  readonly constantVolume: number;
  /** Set when the volume changes over time. */
  readonly envelopePath?: string;
};

/** Mixes the labeled streams into one, without lowering their volumes. */
function mixFilter(labels: readonly string[], outputLabel: string): string {
  return `${labels.join('')}amix=inputs=${labels.length}:normalize=0:duration=longest${outputLabel}`;
}

/** Cuts the stream, or fills it with silence, to last exactly `durationSec`. */
function fitDurationFilter(label: string, durationSec: number, outputLabel: string): string {
  const duration = durationSec.toFixed(6);
  return `${label}atrim=duration=${duration},apad=whole_dur=${duration}${outputLabel}`;
}

function wavOutputArgs(codec: 'pcm_s16le' | 'pcm_f32le', sampleRate: number, outputPath: string): string[] {
  return ['-c:a', codec, '-ar', String(sampleRate), '-ac', '2', '-f', 'wav', outputPath];
}

/**
 * Plans ffmpeg audio mixing passes and envelope files from collected AudioAssets.
 * Pure function: no file system or child process I/O.
 */
export async function planAudio({
  assets,
  fps,
  range,
  step = 1,
  sampleRate = 48000,
  probe,
  tempDir,
}: PlanAudioOptions): Promise<AudioPlan> {
  const warnings: string[] = [];
  const envelopeFiles: EnvelopeFile[] = [];
  const probeCache = new Map<string, AudioProbeInfo | undefined>();

  const rangeFrom = range?.from ?? 0;
  const rangeTo = range?.to;

  const validAssets: PreparedAsset[] = [];

  for (const asset of assets) {
    if (asset.volumes.length === 0) {
      continue;
    }

    const { file } = asset;
    let info = probeCache.get(file);
    if (!probeCache.has(file)) {
      info = await probe(file);
      probeCache.set(file, info);
    }

    if (!info || !info.hasAudio) {
      warnings.push(`freemotion: discarded audio asset "${withoutQuery(asset.src)}" (no audio stream found).`);
      continue;
    }

    const firstObserved = asset.volumes[0]![0];
    const lastObserved = asset.volumes[asset.volumes.length - 1]![0];

    const effectiveFrom = Math.max(rangeFrom, firstObserved);
    const effectiveTo = rangeTo !== undefined ? Math.min(rangeTo, lastObserved + step) : (lastObserved + step);

    if (effectiveFrom >= effectiveTo) {
      continue;
    }

    const outputTimeSec = Math.max(0, (effectiveFrom - rangeFrom) / fps);
    const outputDurationSec = (effectiveTo - effectiveFrom) / fps;

    let loopSamples: number | undefined;
    let loopDurationSec: number | undefined;
    if (asset.loop) {
      loopDurationSec = asset.trimAfter !== undefined
        ? (asset.trimAfter - asset.trimBefore) / fps
        : (info.duration - (asset.trimBefore / fps));

      if (loopDurationSec <= 0 || !Number.isFinite(loopDurationSec)) {
        throw new Error(
          `freemotion: cannot loop audio asset "${withoutQuery(asset.src)}" with duration <= 0 (probed ${info.duration}s, trimBefore ${asset.trimBefore}).`,
        );
      }
      const assetSampleRate = info.sampleRate || sampleRate;
      loopSamples = Math.round(loopDurationSec * assetSampleRate);
    }

    let sourceStartSec: number;
    let loopOffsetSec = 0;

    if (asset.loop && loopDurationSec !== undefined && loopDurationSec > 0) {
      sourceStartSec = asset.trimBefore / fps;
      const elapsedSrc = ((effectiveFrom - asset.startFrame) * asset.playbackRate) / fps;
      loopOffsetSec = ((elapsedSrc % loopDurationSec) + loopDurationSec) % loopDurationSec;
    } else {
      const elapsedSrc = ((effectiveFrom - asset.startFrame) * asset.playbackRate) / fps;
      sourceStartSec = (asset.trimBefore / fps) + elapsedSrc;
    }

    const volCheck = isConstantVolume(asset.volumes);
    let envelopePath: string | undefined;

    if (!volCheck.constant) {
      const data = buildEnvelope({
        volumes: asset.volumes,
        fromFrame: effectiveFrom,
        toFrame: effectiveTo,
        fps,
        sampleRate: 1000,
      });
      envelopePath = join(tempDir, `env_${asset.id}.f32`);
      envelopeFiles.push({ path: envelopePath, data });
    }

    validAssets.push({
      asset,
      outputTimeSec,
      outputDurationSec,
      sourceStartSec: Math.max(0, sourceStartSec),
      loopSamples,
      loopOffsetSec,
      constantVolume: volCheck.value,
      envelopePath,
    });
  }

  // Sort assets by timeline start time ascending
  validAssets.sort((a, b) => a.outputTimeSec - b.outputTimeSec);

  // Compute total composition duration
  let totalDurationSec = 0;
  if (rangeTo !== undefined) {
    totalDurationSec = Math.max(0, (rangeTo - rangeFrom) / fps);
  } else if (validAssets.length > 0) {
    totalDurationSec = Math.max(...validAssets.map(a => a.outputTimeSec + a.outputDurationSec));
  }

  const finalOutputPath = join(tempDir, 'mixed_audio.wav');

  // Case 0: No audio assets
  if (validAssets.length === 0) {
    if (totalDurationSec <= 0) {
      return {
        passes: [],
        envelopeFiles: [],
        outputPath: finalOutputPath,
        duration: 0,
        warnings,
      };
    }

    const silencePass: AudioPass = {
      args: [
        '-f', 'lavfi',
        '-i', `anullsrc=r=${sampleRate}:cl=stereo`,
        '-t', totalDurationSec.toFixed(6),
        ...wavOutputArgs('pcm_s16le', sampleRate, finalOutputPath),
      ],
      outputPath: finalOutputPath,
    };

    return {
      passes: [silencePass],
      envelopeFiles: [],
      outputPath: finalOutputPath,
      duration: totalDurationSec,
      warnings,
    };
  }

  /**
   * Mixes assets into one file whose time 0 is `startSec` of the composition. With `durationSec` the
   * file is the final mix; without it, an intermediate one, in 32-bit float to not clip.
   */
  const buildPass = (
    passAssets: readonly PreparedAsset[],
    outputPath: string,
    { startSec = 0, durationSec }: { readonly startSec?: number; readonly durationSec?: number },
  ): AudioPass => {
    const args: string[] = [];
    const filterLines: string[] = [];
    const assetLabels: string[] = [];
    let inputCount = 0;

    passAssets.forEach((item, i) => {
      const { asset } = item;
      const audioInput = inputCount++;
      args.push('-i', asset.file);

      // The part of the source to play. When it loops, `loopOffsetSec` is where in the loop it starts.
      const trimEnd = asset.trimAfter === undefined ? '' : `:end=${(asset.trimAfter / fps).toFixed(6)}`;
      const filters = [`atrim=start=${item.sourceStartSec.toFixed(6)}${trimEnd}`, 'asetpts=PTS-STARTPTS'];
      if (item.loopSamples !== undefined) {
        filters.push(`aloop=loop=-1:size=${item.loopSamples}`);
        if (item.loopOffsetSec > 1e-6) {
          filters.push(`atrim=start=${item.loopOffsetSec.toFixed(6)}`, 'asetpts=PTS-STARTPTS');
        }
      }

      filters.push(
        ...buildAtempoFilters(asset.playbackRate),
        `atrim=duration=${item.outputDurationSec.toFixed(6)}`,
        'asetpts=PTS-STARTPTS',
      );
      if (item.envelopePath === undefined) {
        filters.push(`volume=${item.constantVolume.toFixed(6)}`);
      }
      filters.push(`aformat=channel_layouts=stereo:sample_rates=${sampleRate}`);

      const delayMs = Math.round(Math.max(0, item.outputTimeSec - startSec) * 1000);
      const delayFilters = delayMs > 0 ? [`adelay=${delayMs}|${delayMs}`] : [];

      const label = `[a_${i}]`;
      if (item.envelopePath === undefined) {
        filterLines.push(`[${audioInput}:a]${[...filters, ...delayFilters].join(',')}${label}`);
      } else {
        // The delay comes after the multiplication, so that the envelope starts together with the audio.
        const envelopeInput = inputCount++;
        args.push('-f', 'f32le', '-ar', '1000', '-ac', '1', '-i', item.envelopePath);
        filterLines.push(
          `[${audioInput}:a]${filters.join(',')}[pre_vol_${i}]`,
          `[${envelopeInput}:a]aresample=${sampleRate},aformat=sample_fmts=fltp,pan=stereo|c0=c0|c1=c0[env_${i}]`,
          `[pre_vol_${i}][env_${i}]${['amultiply', ...delayFilters].join(',')}${label}`,
        );
      }
      assetLabels.push(label);
    });

    let outputLabel = assetLabels[0]!;
    if (assetLabels.length > 1) {
      outputLabel = '[mixed]';
      filterLines.push(mixFilter(assetLabels, outputLabel));
    }
    if (durationSec !== undefined) {
      filterLines.push(fitDurationFilter(outputLabel, durationSec, '[out_final]'));
      outputLabel = '[out_final]';
    }

    args.push(
      '-filter_complex',
      filterLines.join(';\n'),
      '-map',
      outputLabel,
      ...wavOutputArgs(durationSec === undefined ? 'pcm_f32le' : 'pcm_s16le', sampleRate, outputPath),
    );
    return { args, outputPath };
  };

  const plan = { envelopeFiles, outputPath: finalOutputPath, duration: totalDurationSec, warnings };

  if (validAssets.length <= MAX_INPUTS_PER_PASS) {
    return { ...plan, passes: [buildPass(validAssets, finalOutputPath, { durationSec: totalDurationSec })] };
  }

  // Too many assets for one command: mix them in batches, then mix the batches.
  const batchPasses: AudioPass[] = [];
  const combinerInputs: string[] = [];
  const combinerFilterLines: string[] = [];
  const batchLabels: string[] = [];

  for (let i = 0; i < validAssets.length; i += MAX_INPUTS_PER_PASS) {
    const batch = validAssets.slice(i, i + MAX_INPUTS_PER_PASS);
    const batchIdx = batchPasses.length;
    const batchPath = join(tempDir, `batch_${batchIdx}.wav`);
    const startSec = batch[0]!.outputTimeSec; // The assets are sorted by start time.
    batchPasses.push(buildPass(batch, batchPath, { startSec }));

    const delayMs = Math.round(startSec * 1000);
    const label = `[b_${batchIdx}]`;
    combinerInputs.push('-i', batchPath);
    combinerFilterLines.push(`[${batchIdx}:a]${delayMs > 0 ? `adelay=${delayMs}|${delayMs}` : 'anull'}${label}`);
    batchLabels.push(label);
  }
  combinerFilterLines.push(
    mixFilter(batchLabels, '[mixed]'),
    fitDurationFilter('[mixed]', totalDurationSec, '[out_final]'),
  );

  const combinerPass: AudioPass = {
    args: [
      ...combinerInputs,
      '-filter_complex', combinerFilterLines.join(';\n'),
      '-map', '[out_final]',
      ...wavOutputArgs('pcm_s16le', sampleRate, finalOutputPath),
    ],
    outputPath: finalOutputPath,
  };
  return { ...plan, passes: [...batchPasses, combinerPass] };
}
