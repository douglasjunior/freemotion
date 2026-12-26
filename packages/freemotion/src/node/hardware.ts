import { FfmpegExitError, hasEncoder, runFfmpeg, SOFTWARE_ENCODERS, videoEncodingArgs, type Codec, type HardwareEncoder, type PixelFormat, type ContainerEncoding } from './ffmpeg.js';


export const HARDWARE_ACCELERATION_MODES = ['disable', 'if-possible', 'required'] as const;
export type HardwareAcceleration = typeof HARDWARE_ACCELERATION_MODES[number];

export function isHardwareAcceleration(value: string): value is HardwareAcceleration {
  return HARDWARE_ACCELERATION_MODES.some(mode => mode === value);
}

type Backend = {
  readonly encoders: Partial<Record<Codec, Pick<HardwareEncoder, 'name' | 'profile' | 'transferFilter'>>>;
  readonly qualityArgs: readonly string[];
  readonly harmlessError?: RegExp;
};

// With ffmpeg 6, the one of `ffmpeg-static`, VideoToolbox reports that it does not support the transfer function and
// leaves it out of the video. The filters write it: they call sRGB 13.
const videoToolbox: Backend = {
  encoders: {
    h264: { name: 'h264_videotoolbox', profile: 'high', transferFilter: 'h264_metadata=transfer_characteristics=13' },
    h265: { name: 'hevc_videotoolbox', transferFilter: 'hevc_metadata=transfer_characteristics=13' },
    prores: { name: 'prores_videotoolbox', transferFilter: 'prores_metadata=color_trc=13' },
  },
  qualityArgs: ['-q:v', '70'],
  harmlessError: /Transfer function iec61966-2-1 is not supported\.$/,
};

const nvenc: Backend = {
  encoders: { h264: { name: 'h264_nvenc', profile: 'high' }, h265: { name: 'hevc_nvenc' } },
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
  return { encoder: { ...candidate, ...input, qualityArgs: backend.qualityArgs, harmlessError: backend.harmlessError } };
}

/** Encodes one frame, because an encoder that ffmpeg includes may not work with this GPU, driver or render size. */
async function probeEncoder(request: EncoderRequest, encoder: HardwareEncoder): Promise<EncoderUnavailable | undefined> {
  const { ffmpeg, width, height, fps, imageFormat } = request;
  if (!await hasEncoder(ffmpeg, encoder.name)) {
    return { reason: `this ffmpeg was built without ${encoder.name} (${ffmpeg}). Choose another ffmpeg with --ffmpeg.` };
  }
  const sourceFormat = imageFormat === 'jpeg' ? 'yuvj420p' : 'rgba';
  try {
    await runFfmpeg(ffmpeg, [
      '-f', 'lavfi', '-i', `color=c=black:s=${width}x${height}:r=${fps},format=${sourceFormat}`,
      ...videoEncodingArgs(request, encoder),
      '-frames:v', '1', '-f', 'null', '-',
    ], `probing ${encoder.name}`);
  } catch (error) {
    return { reason: `${encoder.name} could not encode a ${width}×${height} frame: ${causeOf(error, encoder)}` };
  }
  return undefined;
}

function causeOf(error: unknown, { harmlessError }: HardwareEncoder): string {
  const cause = error instanceof FfmpegExitError
    ? error.errors.find(line => !harmlessError?.test(line)) ?? error.message
    : String(error instanceof Error ? error.message : error);
  return /[.!?]$/.test(cause) ? cause : `${cause}.`;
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
