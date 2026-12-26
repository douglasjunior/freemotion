import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { hasFfmpeg } from '../../test/ffmpeg.js';
import { TEMPLATE_FFMPEG, transferOfFirstFrame } from '../../test/helpers.js';

import { ENCODING_THREADS, FfmpegExitError, ffmpegArgs, runFfmpeg, SOFTWARE_ENCODERS, type Codec, type PixelFormat } from './ffmpeg.js';
import { chooseEncoder } from './hardware.js';


function argument(args: readonly string[], flag: string): string | undefined {
  const index = args.lastIndexOf(flag);
  return index === -1 ? undefined : args[index + 1];
}

const request = {
  format: 'mp4',
  imageFormat: 'png',
  proresProfile: 'hq',
  alpha: false,
  codec: 'h264',
  pixelFormat: 'yuv420p',
  mode: 'required',
  ffmpeg: 'ffmpeg',
  width: 1920,
  height: 1080,
  fps: 24,
  platform: 'darwin',
  isIncluded: () => Promise.resolve(true),
} as const;

describe('chooseEncoder', () => {
  it('does not probe or log when acceleration is disabled', async () => {
    const probe = vi.fn();
    expect(await chooseEncoder({ ...request, mode: 'disable', probe })).toEqual({});
    expect(probe).not.toHaveBeenCalled();
  });

  it.each<{
    platform: NodeJS.Platform; codec: Codec; pixelFormat: PixelFormat; name: string; input: string; args: string[];
  }>([
    { platform: 'darwin', codec: 'h264', pixelFormat: 'yuv420p', name: 'h264_videotoolbox', input: 'yuv420p', args: ['-profile:v', 'high', '-q:v', '70'] },
    { platform: 'darwin', codec: 'h265', pixelFormat: 'yuv420p', name: 'hevc_videotoolbox', input: 'yuv420p', args: ['-q:v', '70'] },
    { platform: 'darwin', codec: 'h265', pixelFormat: 'yuv420p10le', name: 'hevc_videotoolbox', input: 'p010le', args: ['-profile:v', 'main10'] },
    { platform: 'darwin', codec: 'prores', pixelFormat: 'yuv422p10le', name: 'prores_videotoolbox', input: 'p210le', args: ['-profile:v', '3'] },
    { platform: 'darwin', codec: 'prores', pixelFormat: 'yuva444p10le', name: 'prores_videotoolbox', input: 'ayuv64le', args: ['-profile:v', '4'] },
    { platform: 'linux', codec: 'h264', pixelFormat: 'yuv420p', name: 'h264_nvenc', input: 'yuv420p', args: ['-profile:v', 'high', '-rc', 'vbr', '-cq', '19', '-b:v', '0'] },
    { platform: 'win32', codec: 'h265', pixelFormat: 'yuv420p10le', name: 'hevc_nvenc', input: 'p010le', args: ['-profile:v', 'main10'] },
  ])('uses $name on $platform with $input', async ({ platform, codec, pixelFormat, name, input, args }) => {
    const probe = vi.fn<typeof import('./ffmpeg.js').runFfmpeg>().mockResolvedValue(undefined);
    const alpha = pixelFormat === 'yuva444p10le';
    const options = {
      ...request,
      platform,
      format: codec === 'prores' ? 'mov' : 'mp4',
      codec,
      pixelFormat,
      proresProfile: alpha ? '4444' : 'hq',
      alpha,
    } satisfies Parameters<typeof chooseEncoder>[0];
    const { encoder, message } = await chooseEncoder({ ...options, probe });
    expect(encoder).toMatchObject({ name, pixelFormat: input });
    expect(message).toBe(`Encoding with ${name} (hardware accelerated).`);

    const probeArgs = probe.mock.calls[0]?.[1] ?? [];
    expect(probeArgs.slice(0, 4)).toEqual(['-f', 'lavfi', '-i', 'color=c=black:s=1920x1080:r=24,format=rgba']);
    expect(probeArgs.slice(-5)).toEqual(['-frames:v', '1', '-f', 'null', '-']);
    expect(argument(probeArgs, '-c:v')).toBe(name);
    expect(argument(probeArgs, '-pix_fmt')).toBe(`+${input}`);
    expect(argument(probeArgs, '-vf')).toContain(`format=${input},`);
    expect(argument(probeArgs, '-threads')).toBe(ENCODING_THREADS);
    expect(probeArgs.join(' ')).toContain(args.join(' '));

    const renderArgs = ffmpegArgs(options, options.fps, 'out', encoder);
    for (const flag of ['-vf', '-c:v', '-threads', '-pix_fmt', '-bsf:v', '-profile:v', '-q:v', '-rc', '-cq', '-b:v', '-tag:v']) {
      expect(argument(renderArgs, flag), flag).toBe(argument(probeArgs, flag));
    }
  });

  it.each([
    { platform: 'darwin', codec: 'h264', pixelFormat: 'yuv420p', filter: 'h264_metadata=transfer_characteristics=13' },
    { platform: 'darwin', codec: 'h265', pixelFormat: 'yuv420p', filter: 'hevc_metadata=transfer_characteristics=13' },
    { platform: 'darwin', codec: 'prores', pixelFormat: 'yuv422p10le', filter: 'prores_metadata=color_trc=13' },
    { platform: 'linux', codec: 'h264', pixelFormat: 'yuv420p', filter: undefined },
  ] as const)('marks $codec as sRGB on $platform', async ({ filter, ...options }) => {
    const probe = vi.fn<typeof import('./ffmpeg.js').runFfmpeg>().mockResolvedValue(undefined);
    await chooseEncoder({ ...request, ...options, probe });
    const args = probe.mock.calls[0]?.[1] ?? [];
    expect(argument(args, '-vf')).toContain('color_trc=iec61966-2-1:');
    expect(argument(args, '-bsf:v')).toBe(filter);
  });

  describe.runIf(hasFfmpeg).each([
    { version: 'the system', ffmpeg: 'ffmpeg' },
    { version: 'the template', ffmpeg: TEMPLATE_FFMPEG },
  ])('with the ffmpeg of $version', ({ ffmpeg }) => {
    it.each([
      { codec: 'h264', pixelFormat: 'yuv420p', extension: 'mp4' },
      { codec: 'h265', pixelFormat: 'yuv420p', extension: 'mp4' },
      { codec: 'prores', pixelFormat: 'yuv422p10le', extension: 'mov' },
    ] as const)('writes sRGB into a $codec video that lacks a transfer function', async ({ codec, pixelFormat, extension }) => {
      const { encoder } = await chooseEncoder({ ...request, codec, pixelFormat, probe: () => Promise.resolve() });
      const encode = async (name: string, filter: readonly string[]) => {
        const file = join(tmpdir(), `${name}-${codec}.${extension}`);
        const source = `color=c=red:s=64x64:d=0.1,format=${pixelFormat},setparams=color_primaries=bt709:color_trc=unknown:colorspace=bt709`;
        await runFfmpeg(ffmpeg, ['-f', 'lavfi', '-i', source, '-c:v', SOFTWARE_ENCODERS[codec], ...filter, file], 'encoding a sample');
        return transferOfFirstFrame(file);
      };
      expect(await encode('unmarked', [])).toBeUndefined();
      expect(await encode('marked', ['-bsf:v', encoder!.transferFilter!])).toBe('iec61966-2-1');
    });
  });

  it.each(['if-possible', 'required'] as const)('says when ffmpeg was built without the encoder, with %s', async (mode) => {
    const probe = vi.fn();
    const outcome = chooseEncoder({ ...request, platform: 'linux', mode, probe, isIncluded: () => Promise.resolve(false) })
      .then(({ message }) => message, (error: Error) => error.message);
    expect(await outcome).toContain('this ffmpeg was built without h264_nvenc (ffmpeg). Choose another ffmpeg with --ffmpeg.');
    expect(probe).not.toHaveBeenCalled();
  });

  it('falls back to software when the encoders of ffmpeg cannot be listed', async () => {
    const isIncluded = () => Promise.reject(new Error('spawn EACCES'));
    const { encoder, message } = await chooseEncoder({ ...request, mode: 'if-possible', probe: vi.fn(), isIncluded });
    expect(encoder).toBeUndefined();
    expect(message).toContain('spawn EACCES. Encoding with libx264 (software).');
  });

  it('probes at the requested bitrate instead of the encoder quality default', async () => {
    const probe = vi.fn<typeof import('./ffmpeg.js').runFfmpeg>().mockResolvedValue(undefined);
    await chooseEncoder({ ...request, videoBitrate: 8_000_000, probe });
    const args = probe.mock.calls[0]![1];
    expect(args.slice(args.indexOf('-b:v'), args.indexOf('-b:v') + 2)).toEqual(['-b:v', '8000000']);
    expect(args).not.toContain('-q:v');
  });

  it.each([
    { options: { crf: 18 }, reason: '--video-bitrate' },
    { options: { platform: 'freebsd' }, reason: 'freebsd' },
    { options: { codec: 'vp9', crf: 18 }, reason: 'vp9 has no supported hardware encoder' },
    { options: { pixelFormat: 'yuv444p', crf: 18 }, reason: '--pixel-format yuv444p' },
  ] as const)('declines without probing when blocked by $reason', async ({ options, reason }) => {
    const probe = vi.fn();
    const result = await chooseEncoder({ ...request, ...options, mode: 'if-possible', probe });
    expect(result.encoder).toBeUndefined();
    expect(result.message).toContain(reason);
    await expect(chooseEncoder({ ...request, ...options, probe })).rejects.toThrow(reason);
    expect(probe).not.toHaveBeenCalled();
  });

  it('reports the probe error and tries again on a later render', async () => {
    const probe = vi.fn().mockRejectedValueOnce(new Error('Cannot load libcuda.so.1')).mockResolvedValue(undefined);
    const options = { ...request, platform: 'linux', mode: 'if-possible', probe } as const;
    const fallback = await chooseEncoder(options);
    expect(fallback).toEqual({
      message: expect.stringMatching(/h264_nvenc.*Cannot load libcuda\.so\.1.*Encoding with libx264/),
    });
    const accelerated = await chooseEncoder(options);
    expect(accelerated.encoder?.name).toBe('h264_nvenc');
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it.each([
    { lineEnding: 'LF', newline: '\n' },
    { lineEnding: 'CRLF', newline: '\r\n' },
  ])('reports the first ffmpeg diagnostic with $lineEnding line endings', async ({ newline }) => {
    const stderr = `[h264_videotoolbox @ 0x1] -q:v qscale not available for encoder. Use -b:v bitrate instead.${newline}Error while opening encoder`;
    const probe = vi.fn().mockRejectedValue(new FfmpegExitError('probing h264_videotoolbox', 1, stderr));
    const { message } = await chooseEncoder({ ...request, mode: 'if-possible', probe });
    expect(message).toBe('Hardware acceleration unavailable: h264_videotoolbox could not encode a 1920×1080 frame: -q:v qscale not available for encoder. Use -b:v bitrate instead. Encoding with libx264 (software).');
  });

  it('leaves out the harmless error of VideoToolbox when it gives the cause', async () => {
    const stderr = '[h264_videotoolbox @ 0x1] Transfer function iec61966-2-1 is not supported.\n[h264_videotoolbox @ 0x1] Error: cannot create compression session: -12908';
    const probe = vi.fn().mockRejectedValue(new FfmpegExitError('probing h264_videotoolbox', 1, stderr));
    await expect(chooseEncoder({ ...request, probe })).rejects.toThrow('frame: Error: cannot create compression session: -12908.');
  });
});
