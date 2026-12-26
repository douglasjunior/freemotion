import { execFile, spawn, type ExecFileException } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';


export type VideoFormat = 'mp4' | 'webm' | 'mov' | 'gif';
/** `png` is a still, `svg` an animated vector file; they only need ffmpeg to read a `<Video>`. */
export type OutputFormat = VideoFormat | 'png' | 'svg';

export const OUTPUT_FORMATS: readonly OutputFormat[] = ['mp4', 'webm', 'mov', 'gif', 'png', 'svg'];

export type Codec = 'h264' | 'h265' | 'vp9' | 'prores';
export const CODECS: readonly Codec[] = ['h264', 'h265', 'vp9', 'prores'];

export type ContainerFormat = 'mp4' | 'webm' | 'mov';

export type ImageFormat = 'png' | 'jpeg';
export const IMAGE_FORMATS: readonly ImageFormat[] = ['png', 'jpeg'];

export type PixelFormat = 'yuv420p' | 'yuv422p' | 'yuv444p' | 'yuv420p10le' | 'yuva420p' | 'yuv422p10le' | 'yuva444p10le';
export const PIXEL_FORMATS: readonly PixelFormat[] = [
  'yuv420p',
  'yuv422p',
  'yuv444p',
  'yuv420p10le',
  'yuva420p',
  'yuv422p10le',
  'yuva444p10le',
];

export type ProResProfile = 'proxy' | 'lt' | 'standard' | 'hq' | '4444' | '4444-xq';
export const PRORES_PROFILES: readonly ProResProfile[] = ['proxy', 'lt', 'standard', 'hq', '4444', '4444-xq'];

export const FORMAT_CODECS: Record<ContainerFormat, readonly Codec[]> = {
  mp4: ['h264', 'h265'],
  webm: ['vp9'],
  mov: ['prores', 'h264'],
};

export const DEFAULT_CODEC: Record<ContainerFormat, Codec> = {
  mp4: 'h264',
  webm: 'vp9',
  mov: 'prores',
};

export type AudioCodec = 'aac' | 'opus';
export const AUDIO_CODECS: readonly AudioCodec[] = ['aac', 'opus'];

export const FORMAT_AUDIO_CODECS: Record<ContainerFormat, readonly AudioCodec[]> = {
  mp4: ['aac'],
  webm: ['opus'],
  mov: ['aac'],
};

export const DEFAULT_AUDIO_CODEC: Record<ContainerFormat, AudioCodec> = {
  mp4: 'aac',
  webm: 'opus',
  mov: 'aac',
};

export const CODEC_PIXEL_FORMATS: Record<Codec, readonly PixelFormat[]> = {
  h264: ['yuv420p', 'yuv422p', 'yuv444p', 'yuv420p10le'],
  h265: ['yuv420p', 'yuv422p', 'yuv444p', 'yuv420p10le'],
  vp9: ['yuv420p', 'yuva420p'],
  prores: ['yuv422p10le', 'yuva444p10le'],
};

export const PRORES_PROFILE_NUMBERS: Record<ProResProfile, string> = {
  proxy: '0',
  lt: '1',
  standard: '2',
  hq: '3',
  4444: '4',
  '4444-xq': '5',
};

/** Formats encoded by ffmpeg from PNG or JPEG frames. */
export const isVideoFormat = (format: OutputFormat): format is VideoFormat => format !== 'png' && format !== 'svg';

export const DEFAULT_CRF: Record<Exclude<Codec, 'prores'>, number> = {
  h264: 18,
  h265: 20,
  vp9: 32,
};

export function formatFromPath(path: string): OutputFormat | null {
  const extension = extname(path).slice(1).toLowerCase();
  return (OUTPUT_FORMATS as readonly string[]).includes(extension) ? (extension as OutputFormat) : null;
}

/**
 * ffmpeg starts as many threads as the machine has cores, and each one holds frames in memory. These
 * limits keep what it uses about the same on any machine.
 */
const threads = (max: number) => String(Math.min(max, availableParallelism()));
export const DECODING_THREADS = threads(4);
/** For the images of a decoded video, which take much less work than the video itself. */
export const IMAGE_THREADS = threads(2);
export const ENCODING_THREADS = threads(8);

export const SOFTWARE_ENCODERS: Record<Codec, string> = {
  h264: 'libx264',
  h265: 'libx265',
  vp9: 'libvpx-vp9',
  prores: 'prores_ks',
};

export type HardwareEncoder = {
  readonly name: string;
  readonly pixelFormat: PixelFormat | 'p010le' | 'p210le' | 'ayuv64le';
  readonly profile?: string;
  /** Bitstream filter that writes the sRGB transfer function into the video, for encoders that leave it out in some ffmpeg versions. */
  readonly transferFilter?: string;
  readonly qualityArgs: readonly string[];
};

type EncodingRate = {
  readonly crf?: number;
  readonly videoBitrate?: number;
};

type EncodingOptions = EncodingRate & {
  readonly codec?: Codec;
  readonly pixelFormat?: PixelFormat;
  readonly proresProfile?: ProResProfile;
  readonly imageFormat?: ImageFormat;
};

export type ContainerEncoding = EncodingRate & {
  readonly format: ContainerFormat;
  readonly codec: Codec;
  readonly pixelFormat: PixelFormat;
  readonly proresProfile: ProResProfile;
  readonly imageFormat: ImageFormat;
  readonly alpha: boolean;
};

export type VideoEncoding = ContainerEncoding | {
  readonly format: 'gif';
  readonly imageFormat: ImageFormat;
  readonly alpha: false;
};

export function resolveEncoding(format: VideoFormat, options: EncodingOptions): VideoEncoding {
  const { imageFormat = 'png' } = options;
  if (format === 'gif') {
    return { format, imageFormat, alpha: false };
  }

  const { proresProfile = 'hq', crf, videoBitrate } = options;
  const codec = options.codec ?? DEFAULT_CODEC[format];
  const alphaProfile = proresProfile === '4444' || proresProfile === '4444-xq';
  const pixelFormat = options.pixelFormat ?? (codec === 'prores' ? (alphaProfile ? 'yuva444p10le' : 'yuv422p10le') : 'yuv420p');
  const alpha = pixelFormat === 'yuva420p' || pixelFormat === 'yuva444p10le';
  return { format, codec, pixelFormat, proresProfile, crf, videoBitrate, alpha, imageFormat: alpha ? 'png' : imageFormat };
}

function rateArgs(codec: Exclude<Codec, 'prores'>, { crf, videoBitrate }: EncodingRate, encoder?: HardwareEncoder): readonly string[] {
  if (videoBitrate !== undefined) {
    return ['-b:v', String(videoBitrate)];
  }
  if (encoder) {
    return encoder.qualityArgs;
  }
  const quality = ['-crf', String(crf ?? DEFAULT_CRF[codec])];
  return codec === 'vp9' ? [...quality, '-b:v', '0'] : quality;
}

/** The filter and encoder settings shared by the render and the hardware probe. */
export function videoEncodingArgs(encoding: ContainerEncoding, encoder?: HardwareEncoder): string[] {
  const { codec, pixelFormat, imageFormat, proresProfile } = encoding;
  const encoderPixelFormat = encoder?.pixelFormat ?? pixelFormat;
  const scale = imageFormat === 'jpeg'
    ? 'scale=in_range=pc:in_color_matrix=bt601:out_color_matrix=bt709:out_range=tv'
    : 'scale=out_color_matrix=bt709:out_range=tv';
  const vf = `${scale},format=${encoderPixelFormat},setsar=1,setparams=range=tv:color_primaries=bt709:color_trc=iec61966-2-1:colorspace=bt709`;

  const args = ['-vf', vf, '-c:v', encoder?.name ?? SOFTWARE_ENCODERS[codec]];
  if (encoder || codec !== 'h265') {
    args.push('-threads', ENCODING_THREADS);
  }
  if (encoder) {
    // A build that lacks the required input format must fail the probe rather than substitute one.
    args.push('-pix_fmt', `+${encoderPixelFormat}`);
    if (encoder.transferFilter) {
      args.push('-bsf:v', encoder.transferFilter);
    }
  }
  const profile = codec === 'prores' ? PRORES_PROFILE_NUMBERS[proresProfile] : encoder?.profile;
  if (profile) {
    args.push('-profile:v', profile);
  }

  switch (codec) {
    case 'h264':
      return [...args, ...rateArgs(codec, encoding, encoder)];
    case 'h265':
      if (!encoder) {
        args.push('-x265-params', `pools=${ENCODING_THREADS}:log-level=error`);
      }
      return [...args, '-tag:v', 'hvc1', ...rateArgs(codec, encoding, encoder)];
    case 'vp9': {
      const alphaArgs = pixelFormat === 'yuva420p' ? ['-auto-alt-ref', '0'] : [];
      return [...args, ...rateArgs(codec, encoding, encoder), '-row-mt', '1', ...alphaArgs];
    }
    case 'prores':
      return args;
  }
}

/** ffmpeg arguments that read frames from stdin. For a GIF they are stored as they come, for encodeGif. */
export function ffmpegArgs(encoding: VideoEncoding, fps: number, output: string, encoder?: HardwareEncoder): string[] {
  const inputCodec = encoding.imageFormat === 'jpeg' ? 'mjpeg' : 'png';
  const input = [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'image2pipe', '-framerate', String(fps), '-c:v', inputCodec, '-threads', DECODING_THREADS, '-i', '-',
  ];

  if (encoding.format === 'gif') {
    return [...input, '-c:v', 'copy', output];
  }

  const { codec } = encoding;
  const container = codec === 'h264' || codec === 'h265' ? ['-video_track_timescale', '90000', '-movflags', '+faststart'] : [];
  return [...input, ...videoEncodingArgs(encoding, encoder), ...container, output];
}

/**
 * The ffmpeg binary to use: an explicit path, else the `ffmpeg-static` package installed in the
 * project (projects created by `freemotion init` have it), else `ffmpeg` on PATH. freemotion never
 * ships ffmpeg itself.
 */
export function resolveFfmpeg(root: string, explicit?: string): string {
  if (explicit) {
    return explicit;
  }
  try {
    const path = createRequire(join(root, 'package.json'))('ffmpeg-static') as string | null;
    if (path && existsSync(path)) {
      return path;
    }
  } catch {
    // Not installed in this project.
  }
  return 'ffmpeg';
}

const HOW_TO_GET_FFMPEG = `freemotion needs ffmpeg to read and write videos. Either:
  add it to the project:  npm install ffmpeg-static  (with pnpm, also run: pnpm approve-builds)
  or install it system-wide:
    macOS:   brew install ffmpeg
    Ubuntu:  sudo apt install ffmpeg
    Windows: winget install ffmpeg
or point to a binary with --ffmpeg <path> or the FREEMOTION_FFMPEG environment variable.`;

/** Why `ffmpeg -version` failed: `code` is a name when the system could not start it, and a number when it ran. */
function whyItFailed(binary: string, { code, signal, message, stderr }: ExecFileException): string {
  if (code === 'ENOENT') {
    return `ffmpeg was not found ("${binary}").`;
  }
  const problem = typeof code === 'string'
    ? `could not start: ${message}`
    : `ended with ${signal ?? `code ${code}`}: ${stderr?.trim() || 'no message'}`;
  return `ffmpeg does not work ("${binary}"). It ${problem}\nThe file may be damaged, made for another system or not allowed to run.`;
}

/** Fails, saying how to get ffmpeg, unless the binary runs and is ffmpeg. */
export async function assertFfmpeg(binary: string): Promise<void> {
  let version: string;
  try {
    version = (await promisify(execFile)(binary, ['-version'])).stdout;
  } catch (error) {
    throw new Error(`${whyItFailed(binary, error as ExecFileException)}\n${HOW_TO_GET_FFMPEG}`, { cause: error });
  }
  if (!/^ffmpeg version/m.test(version)) {
    throw new Error(`"${binary}" is not ffmpeg.\n${HOW_TO_GET_FFMPEG}`);
  }
}

/** Whether the ffmpeg build includes an encoder. It may still not work on this machine. */
export async function hasEncoder(binary: string, name: string): Promise<boolean> {
  const { stdout } = await promisify(execFile)(binary, ['-hide_banner', '-encoders']);
  return stdout.split(/\r?\n/).some(line => line.trim().split(/\s+/)[1] === name);
}

/** VideoToolbox reports this with ffmpeg 6. It has no effect on the video, because `transferFilter` writes the transfer function. */
export const HARMLESS_ERROR = /Transfer function iec61966-2-1 is not supported\.$/;

export class FfmpegExitError extends Error {
  /** The first error that ffmpeg reported. */
  readonly diagnostic: string;

  constructor(task: string, code: number | null, stderr: string) {
    const output = stderr.trim();
    super(`freemotion: ffmpeg failed ${task} (code ${code}): ${output}`);
    const firstError = output.split(/\r?\n/).find(line => !HARMLESS_ERROR.test(line))?.replace(/^\[[^\]]+ @ [^\]]+\]\s*/, '');
    this.diagnostic = firstError || `ffmpeg exited with code ${code}`;
  }
}

/** Runs ffmpeg to completion. `task` names what it was doing in the error message. */
export function runFfmpeg(binary: string, args: readonly string[], task: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk;
    });
    child.on('error', error => reject(new Error(`freemotion: could not start ffmpeg ("${binary}"): ${error.message}`)));
    child.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new FfmpegExitError(task, code, stderr));
      }
    });
  });
}
