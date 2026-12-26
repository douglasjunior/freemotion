import * as ffmpegModule from './ffmpeg.js';
import { ENCODING_THREADS, FfmpegExitError, ffmpegArgs, type Codec, type PixelFormat } from './ffmpeg.js';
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
} as const;

describe('chooseEncoder', () => {
  const runFfmpeg = vi.spyOn(ffmpegModule, 'runFfmpeg');
  const hasEncoder = vi.spyOn(ffmpegModule, 'hasEncoder');

  beforeEach(() => {
    runFfmpeg.mockReset().mockResolvedValue();
    hasEncoder.mockReset().mockResolvedValue(true);
  });
  afterAll(() => {
    vi.restoreAllMocks();
  });

  it('does not probe or log when acceleration is disabled', async () => {
    expect(await chooseEncoder({ ...request, mode: 'disable' })).toEqual({});
    expect(runFfmpeg).not.toHaveBeenCalled();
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
    const { encoder, message } = await chooseEncoder(options);
    expect(encoder).toMatchObject({ name, pixelFormat: input });
    expect(message).toBe(`Encoding with ${name} (hardware accelerated).`);

    const probeArgs = runFfmpeg.mock.calls[0]?.[1] ?? [];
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
    await chooseEncoder({ ...request, ...options });
    const args = runFfmpeg.mock.calls[0]?.[1] ?? [];
    expect(argument(args, '-vf')).toContain('color_trc=iec61966-2-1:');
    expect(argument(args, '-bsf:v')).toBe(filter);
  });

  it('says when ffmpeg was built without the encoder', async () => {
    hasEncoder.mockResolvedValue(false);
    const options = { ...request, platform: 'linux' } as const;
    const cause = 'this ffmpeg was built without h264_nvenc (ffmpeg). Choose another ffmpeg with --ffmpeg.';
    await expect(chooseEncoder(options)).rejects.toThrow(cause);
    expect(await chooseEncoder({ ...options, mode: 'if-possible' })).toEqual({ message: expect.stringContaining(cause) });
    expect(runFfmpeg).not.toHaveBeenCalled();
  });

  it('probes at the requested bitrate instead of the encoder quality default', async () => {
    await chooseEncoder({ ...request, videoBitrate: 8_000_000 });
    const args = runFfmpeg.mock.calls[0]![1];
    expect(args.slice(args.indexOf('-b:v'), args.indexOf('-b:v') + 2)).toEqual(['-b:v', '8000000']);
    expect(args).not.toContain('-q:v');
  });

  it.each([
    { options: { crf: 18 }, reason: '--video-bitrate' },
    { options: { platform: 'freebsd' }, reason: 'freebsd' },
    { options: { codec: 'vp9', crf: 18 }, reason: 'vp9 has no supported hardware encoder' },
    { options: { pixelFormat: 'yuv444p', crf: 18 }, reason: '--pixel-format yuv444p' },
  ] as const)('declines without probing when blocked by $reason', async ({ options, reason }) => {
    const result = await chooseEncoder({ ...request, ...options, mode: 'if-possible' });
    expect(result.encoder).toBeUndefined();
    expect(result.message).toContain(reason);
    await expect(chooseEncoder({ ...request, ...options })).rejects.toThrow(reason);
    expect(runFfmpeg).not.toHaveBeenCalled();
  });

  it('reports the probe error and tries again on a later render', async () => {
    runFfmpeg.mockRejectedValueOnce(new Error('Cannot load libcuda.so.1'));
    const options = { ...request, platform: 'linux', mode: 'if-possible' } as const;
    const fallback = await chooseEncoder(options);
    expect(fallback).toEqual({
      message: expect.stringMatching(/h264_nvenc.*Cannot load libcuda\.so\.1.*Encoding with libx264/),
    });
    const accelerated = await chooseEncoder(options);
    expect(accelerated.encoder?.name).toBe('h264_nvenc');
    expect(runFfmpeg).toHaveBeenCalledTimes(2);
  });

  it.each([
    { lineEnding: 'LF', newline: '\n' },
    { lineEnding: 'CRLF', newline: '\r\n' },
  ])('reports the first ffmpeg diagnostic with $lineEnding line endings', async ({ newline }) => {
    const stderr = `[h264_videotoolbox @ 0x1] -q:v qscale not available for encoder. Use -b:v bitrate instead.${newline}Error while opening encoder`;
    runFfmpeg.mockRejectedValue(new FfmpegExitError('probing h264_videotoolbox', 1, stderr));
    const { message } = await chooseEncoder({ ...request, mode: 'if-possible' });
    expect(message).toBe('Hardware acceleration unavailable: h264_videotoolbox could not encode a 1920×1080 frame: -q:v qscale not available for encoder. Use -b:v bitrate instead. Encoding with libx264 (software).');
  });

  it('leaves out the harmless error of VideoToolbox when it gives the cause', async () => {
    const stderr = '[h264_videotoolbox @ 0x1] Transfer function iec61966-2-1 is not supported.\n[h264_videotoolbox @ 0x1] Error: cannot create compression session: -12908';
    runFfmpeg.mockRejectedValue(new FfmpegExitError('probing h264_videotoolbox', 1, stderr));
    await expect(chooseEncoder(request)).rejects.toThrow('frame: Error: cannot create compression session: -12908.');
  });
});
