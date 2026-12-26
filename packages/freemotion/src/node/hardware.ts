import { FfmpegExitError, runFfmpeg, SOFTWARE_ENCODERS, videoEncodingArgs, type Codec, type HardwareEncoder, type PixelFormat, type ContainerEncoding } from './ffmpeg.js';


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

type EncoderUnavailable = { readonly reason: string };

type EncoderChoice = { readonly encoder?: HardwareEncoder; readonly message?: string };

type EncoderRequest = ContainerEncoding & {
  readonly mode: HardwareAcceleration;
  readonly ffmpeg: string;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly platform?: NodeJS.Platform;
  readonly probe?: typeof runFfmpeg;
};

/** Looks up an encoder compatible with the platform and the requested settings. */
function findEncoder(
  { codec, pixelFormat, crf }: ContainerEncoding,
  platform: NodeJS.Platform,
): { encoder: HardwareEncoder } | EncoderUnavailable {
  const backend = backends[platform];
  if (!backend) {
    return { reason: `no hardware encoder is supported on ${platform}.` };
  }
  const candidate = backend.encoders[codec];
  if (!candidate) {
    return { reason: `${codec} has no supported hardware encoder on ${platform}.` };
  }
  const input = inputFormats[codec]?.[pixelFormat];
  if (!input) {
    return { reason: `${candidate.name} does not support --pixel-format ${pixelFormat}.` };
  }
  if (crf !== undefined) {
    return { reason: '--crf is only available in software (use --video-bitrate for hardware encoding).' };
  }
  return { encoder: { ...candidate, ...input, qualityArgs: backend.qualityArgs } };
}

/** Encodes one frame because a listed encoder can still fail with the available GPU, driver or render size. */
async function probeEncoder(request: EncoderRequest, encoder: HardwareEncoder): Promise<EncoderUnavailable | undefined> {
  const { ffmpeg, width, height, fps, imageFormat, probe = runFfmpeg } = request;
  const sourceFormat = imageFormat === 'jpeg' ? 'yuvj420p' : 'rgba';
  try {
    await probe(ffmpeg, [
      '-f', 'lavfi', '-i', `color=c=black:s=${width}x${height}:r=${fps},format=${sourceFormat}`,
      ...videoEncodingArgs(request, encoder),
      '-frames:v', '1', '-f', 'null', '-',
    ], `probing ${encoder.name}`);
  } catch (error) {
    const details = error instanceof FfmpegExitError ? error.diagnostic : error instanceof Error ? error.message : String(error);
    const diagnostic = /[.!?]$/.test(details) ? details : `${details}.`;
    return { reason: `${encoder.name} could not encode a ${width}×${height} frame: ${diagnostic}` };
  }
  return undefined;
}

/** Selects a working hardware encoder or applies the requested fallback policy. */
export async function chooseEncoder(request: EncoderRequest): Promise<EncoderChoice> {
  const { mode, codec, platform = process.platform } = request;
  if (mode === 'disable') {
    return {};
  }

  function unavailable(reason: string): EncoderChoice {
    if (mode === 'required') {
      throw new Error(`--hardware-acceleration required, but ${reason} Use "if-possible" to fall back to software, or "disable".`);
    }
    return { message: `Hardware acceleration unavailable: ${reason} Encoding with ${SOFTWARE_ENCODERS[codec]} (software).` };
  }

  const candidate = findEncoder(request, platform);
  if ('reason' in candidate) {
    return unavailable(candidate.reason);
  }
  const { encoder } = candidate;
  const failure = await probeEncoder(request, encoder);
  if (failure !== undefined) {
    return unavailable(failure.reason);
  }
  return { encoder, message: `Encoding with ${encoder.name} (hardware accelerated).` };
}
