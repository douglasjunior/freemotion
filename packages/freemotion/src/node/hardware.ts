import { FfmpegExitError, runFfmpeg, SOFTWARE_ENCODERS, videoEncodingArgs, type Codec, type HardwareEncoder, type PixelFormat, type VideoEncodingOptions } from './ffmpeg.js';


export const HARDWARE_ACCELERATION_MODES = ['disable', 'if-possible', 'required'] as const;
export type HardwareAcceleration = typeof HARDWARE_ACCELERATION_MODES[number];

export function isHardwareAcceleration(value: string): value is HardwareAcceleration {
  return HARDWARE_ACCELERATION_MODES.some(mode => mode === value);
}

type Backend = {
  readonly encoders: Partial<Record<Codec, Pick<HardwareEncoder, 'name' | 'profile'>>>;
  readonly qualityArgs: readonly string[];
};

const videoToolbox: Backend = {
  encoders: {
    h264: { name: 'h264_videotoolbox', profile: 'high' },
    h265: { name: 'hevc_videotoolbox' },
    prores: { name: 'prores_videotoolbox' },
  },
  qualityArgs: ['-q:v', '70'],
};

const nvenc: Backend = {
  encoders: { h264: { name: 'h264_nvenc' }, h265: { name: 'hevc_nvenc' } },
  qualityArgs: ['-rc', 'vbr', '-cq', '19', '-b:v', '0'],
};

const backends: Partial<Record<NodeJS.Platform, Backend>> = { darwin: videoToolbox, linux: nvenc, win32: nvenc };

type EncoderInput = Pick<HardwareEncoder, 'pixelFormat' | 'profile'>;

const inputFormats: Partial<Record<Codec, Partial<Record<PixelFormat, EncoderInput>>>> = {
  h264: { yuv420p: { pixelFormat: 'yuv420p' } },
  h265: { yuv420p: { pixelFormat: 'yuv420p' }, yuv420p10le: { pixelFormat: 'p010le', profile: 'main10' } },
  prores: { yuv422p10le: { pixelFormat: 'p210le' }, yuva444p10le: { pixelFormat: 'ayuv64le' } },
};

type EncoderChoice = { readonly encoder?: HardwareEncoder; readonly message?: string };

type EncoderRequest = Omit<VideoEncodingOptions, 'encoder' | 'pixelFormat'> & {
  readonly pixelFormat: PixelFormat;
  readonly mode: HardwareAcceleration;
  readonly ffmpeg: string;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly platform?: NodeJS.Platform;
  readonly probe?: typeof runFfmpeg;
};

/** Encodes one frame to check that ffmpeg can start the encoder with the available GPU, driver and render settings. */
export async function chooseEncoder({
  mode, ffmpeg, width, height, fps, platform = process.platform, probe = runFfmpeg, ...encoding
}: EncoderRequest): Promise<EncoderChoice> {
  if (mode === 'disable') {
    return {};
  }

  const { codec, pixelFormat, crf, imageFormat } = encoding;
  const decline = (reason: string): EncoderChoice => {
    const explanation = /[.!?]$/.test(reason) ? reason : `${reason}.`;
    if (mode === 'required') {
      throw new Error(`--hardware-acceleration required, but ${explanation} Use "if-possible" to fall back to software, or "disable".`);
    }
    return { message: `Hardware acceleration unavailable: ${explanation} Encoding with ${SOFTWARE_ENCODERS[codec]} (software).` };
  };

  const backend = backends[platform];
  if (!backend) {
    return decline(`no hardware encoder is supported on ${platform}`);
  }
  const candidate = backend.encoders[codec];
  if (!candidate) {
    return decline(`${codec} has no supported hardware encoder on ${platform}`);
  }
  const { name } = candidate;
  const input = inputFormats[codec]?.[pixelFormat];
  if (!input) {
    return decline(`${name} does not support --pixel-format ${pixelFormat}`);
  }
  if (crf !== undefined) {
    return decline('--crf is only available in software (use --video-bitrate for hardware encoding)');
  }

  const encoder: HardwareEncoder = { ...candidate, ...input, qualityArgs: backend.qualityArgs };
  const sourceFormat = imageFormat === 'jpeg' ? 'yuvj420p' : 'rgba';
  try {
    await probe(ffmpeg, [
      '-f', 'lavfi', '-i', `color=c=black:s=${width}x${height}:r=${fps},format=${sourceFormat}`,
      ...videoEncodingArgs({ ...encoding, encoder }),
      '-frames:v', '1', '-f', 'null', '-',
    ], `probing ${name}`);
  } catch (error) {
    const details = error instanceof FfmpegExitError ? error.diagnostic : error instanceof Error ? error.message : String(error);
    return decline(`${name} could not encode a ${width}×${height} frame: ${details}`);
  }
  return { encoder, message: `Encoding with ${name} (hardware accelerated).` };
}
