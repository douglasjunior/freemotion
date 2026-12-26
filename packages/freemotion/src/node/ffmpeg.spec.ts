import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { hasFfmpeg } from '../../test/ffmpeg.js';

import { assertFfmpeg, DECODING_THREADS, ENCODING_THREADS, ffmpegArgs, formatFromPath, hasEncoder, resolveEncoding, resolveFfmpeg, runFfmpeg } from './ffmpeg.js';


describe('formatFromPath', () => {
  it('reads the extension', () => {
    expect(formatFromPath('out/a.mp4')).toBe('mp4');
    expect(formatFromPath('A.WEBM')).toBe('webm');
    expect(formatFromPath('a.gif')).toBe('gif');
    expect(formatFromPath('a.png')).toBe('png');
    expect(formatFromPath('a.mov')).toBe('mov');
    expect(formatFromPath('a.avi')).toBeNull();
    expect(formatFromPath('a')).toBeNull();
  });
});

describe.runIf(hasFfmpeg)('hasEncoder', () => {
  it('finds only the whole name of an encoder', async () => {
    expect(await hasEncoder('ffmpeg', 'libx264')).toBe(true);
    expect(await hasEncoder('ffmpeg', 'libx26')).toBe(false);
  });
});

describe('resolveEncoding', () => {
  it('keeps GIF capture settings without a video codec or pixel format', () => {
    expect(resolveEncoding('gif', { imageFormat: 'jpeg' })).toEqual({ format: 'gif', imageFormat: 'jpeg', alpha: false });
  });

  it('uses PNG capture when the resolved pixel format carries alpha', () => {
    expect(resolveEncoding('mov', { proresProfile: '4444', imageFormat: 'jpeg' })).toMatchObject({
      codec: 'prores', pixelFormat: 'yuva444p10le', alpha: true, imageFormat: 'png',
    });
  });
});

describe('ffmpegArgs', () => {
  const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

  it('reads PNG frames from stdin at the composition frame rate', () => {
    const args = ffmpegArgs(resolveEncoding('mp4', {}), 24, 'o.mp4');
    expect(args.slice(0, 14)).toEqual([
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'image2pipe', '-framerate', '24', '-c:v', 'png', '-threads', DECODING_THREADS, '-i', '-',
    ]);
    expect(args.at(-1)).toBe('o.mp4');
  });

  it('encodes H.264 tagged as BT.709', () => {
    const args = ffmpegArgs(resolveEncoding('mp4', {}), 30, 'o.mp4');
    expect(after(args.slice(12), '-c:v')).toBe('libx264');
    expect(after(args, '-crf')).toBe('18');
    expect(after(args, '-vf')).toContain('out_color_matrix=bt709');
    expect(after(args, '-vf')).toContain('colorspace=bt709');
    expect(args).toContain('+faststart');
  });

  it('encodes VP9 for webm', () => {
    const args = ffmpegArgs(resolveEncoding('webm', { crf: 28 }), 30, 'o.webm');
    expect(after(args.slice(12), '-c:v')).toBe('libvpx-vp9');
    expect(after(args, '-crf')).toBe('28');
  });

  it.each([
    { format: 'mp4', codec: 'h264' },
    { format: 'mp4', codec: 'h265' },
    { format: 'webm', codec: 'vp9' },
  ] as const)('uses the target bitrate in place of constant quality for $codec', ({ format, codec }) => {
    const args = ffmpegArgs(resolveEncoding(format, { codec, videoBitrate: 1_500_000 }), 24, 'out');
    expect(args).not.toContain('-crf');
    expect(after(args, '-b:v')).toBe('1500000');
    expect(args.filter(arg => arg === '-b:v')).toHaveLength(1);
  });

  it('stores the frames of a gif as they come', () => {
    const args = ffmpegArgs(resolveEncoding('gif', {}), 15, 'frames.nut');
    expect(args.slice(-3)).toEqual(['-c:v', 'copy', 'frames.nut']);
  });

  it('matches snapshot: h264 yuv420p', () => {
    expect(ffmpegArgs(resolveEncoding('mp4', { codec: 'h264', pixelFormat: 'yuv420p' }), 30, 'o.mp4')).toEqual([
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'image2pipe',
      '-framerate',
      '30',
      '-c:v',
      'png',
      '-threads',
      DECODING_THREADS,
      '-i',
      '-',
      '-vf',
      'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setsar=1,setparams=range=tv:color_primaries=bt709:color_trc=iec61966-2-1:colorspace=bt709',
      '-c:v',
      'libx264',
      '-threads',
      ENCODING_THREADS,
      '-crf',
      '18',
      '-video_track_timescale',
      '90000',
      '-movflags',
      '+faststart',
      'o.mp4',
    ]);
  });

  it('matches snapshot: h265 with hvc1', () => {
    expect(ffmpegArgs(resolveEncoding('mp4', { codec: 'h265' }), 30, 'o.mp4')).toEqual([
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'image2pipe',
      '-framerate',
      '30',
      '-c:v',
      'png',
      '-threads',
      DECODING_THREADS,
      '-i',
      '-',
      '-vf',
      'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setsar=1,setparams=range=tv:color_primaries=bt709:color_trc=iec61966-2-1:colorspace=bt709',
      '-c:v',
      'libx265',
      '-x265-params',
      `pools=${ENCODING_THREADS}:log-level=error`,
      '-tag:v',
      'hvc1',
      '-crf',
      '20',
      '-video_track_timescale',
      '90000',
      '-movflags',
      '+faststart',
      'o.mp4',
    ]);
  });

  it('matches snapshot: vp9 yuva420p', () => {
    expect(ffmpegArgs(resolveEncoding('webm', { codec: 'vp9', pixelFormat: 'yuva420p' }), 30, 'o.webm')).toEqual([
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'image2pipe',
      '-framerate',
      '30',
      '-c:v',
      'png',
      '-threads',
      DECODING_THREADS,
      '-i',
      '-',
      '-vf',
      'scale=out_color_matrix=bt709:out_range=tv,format=yuva420p,setsar=1,setparams=range=tv:color_primaries=bt709:color_trc=iec61966-2-1:colorspace=bt709',
      '-c:v',
      'libvpx-vp9',
      '-threads',
      ENCODING_THREADS,
      '-crf',
      '32',
      '-b:v',
      '0',
      '-row-mt',
      '1',
      '-auto-alt-ref',
      '0',
      'o.webm',
    ]);
  });

  it('matches snapshot: prores 4444', () => {
    expect(ffmpegArgs(resolveEncoding('mov', { codec: 'prores', proresProfile: '4444' }), 24, 'o.mov')).toEqual([
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'image2pipe',
      '-framerate',
      '24',
      '-c:v',
      'png',
      '-threads',
      DECODING_THREADS,
      '-i',
      '-',
      '-vf',
      'scale=out_color_matrix=bt709:out_range=tv,format=yuva444p10le,setsar=1,setparams=range=tv:color_primaries=bt709:color_trc=iec61966-2-1:colorspace=bt709',
      '-c:v',
      'prores_ks',
      '-threads',
      ENCODING_THREADS,
      '-profile:v',
      '4',
      'o.mov',
    ]);
  });

  it('matches snapshot: mjpeg input converted from BT.601 to BT.709', () => {
    expect(ffmpegArgs(resolveEncoding('mp4', { imageFormat: 'jpeg' }), 30, 'o.mp4')).toEqual([
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'image2pipe',
      '-framerate',
      '30',
      '-c:v',
      'mjpeg',
      '-threads',
      DECODING_THREADS,
      '-i',
      '-',
      '-vf',
      'scale=in_range=pc:in_color_matrix=bt601:out_color_matrix=bt709:out_range=tv,format=yuv420p,setsar=1,setparams=range=tv:color_primaries=bt709:color_trc=iec61966-2-1:colorspace=bt709',
      '-c:v',
      'libx264',
      '-threads',
      ENCODING_THREADS,
      '-crf',
      '18',
      '-video_track_timescale',
      '90000',
      '-movflags',
      '+faststart',
      'o.mp4',
    ]);
  });
});

describe('assertFfmpeg', () => {
  it('explains how to install a missing binary', async () => {
    await expect(assertFfmpeg('/nonexistent/ffmpeg-binary')).rejects.toThrow(/was not found \("\/nonexistent\/ffmpeg-binary"\).*brew install ffmpeg/s);
  });

  it('explains a file that the system can not run', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'freemotion-ffmpeg-')), 'ffmpeg.exe');
    writeFileSync(file, 'half a download');
    await expect(assertFfmpeg(file)).rejects.toThrow(/does not work .* could not start: .*may be damaged.*brew install ffmpeg/s);
  });

  it('shows what a broken binary says', async () => {
    // Node.js has no `-version` option.
    await expect(assertFfmpeg(process.execPath)).rejects.toThrow(/does not work .* code 9: .*bad option: -version.*may be damaged.*brew install ffmpeg/s);
  });

  it.skipIf(process.platform === 'win32')('refuses another program', async () => {
    await expect(assertFfmpeg('/bin/echo')).rejects.toThrow(/"\/bin\/echo" is not ffmpeg.*brew install ffmpeg/s);
  });

  it.skipIf(!hasFfmpeg)('accepts an ffmpeg that works', async () => {
    await expect(assertFfmpeg('ffmpeg')).resolves.toBeUndefined();
  });
});

describe('resolveFfmpeg', () => {
  const project = (withStatic: boolean) => {
    const root = mkdtempSync(join(tmpdir(), 'freemotion-ffmpeg-'));
    writeFileSync(join(root, 'package.json'), '{}');
    if (withStatic) {
      const dir = join(root, 'node_modules/ffmpeg-static');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'ffmpeg'), '');
      writeFileSync(join(dir, 'index.js'), `module.exports = ${JSON.stringify(join(dir, 'ffmpeg'))};`);
    }
    return root;
  };

  it('prefers an explicit binary', () => {
    expect(resolveFfmpeg(project(true), '/opt/ffmpeg')).toBe('/opt/ffmpeg');
  });

  it('uses the project\'s ffmpeg-static', () => {
    const root = project(true);
    expect(resolveFfmpeg(root)).toBe(join(root, 'node_modules/ffmpeg-static/ffmpeg'));
  });

  it('falls back to ffmpeg on PATH', () => {
    expect(resolveFfmpeg(project(false))).toBe('ffmpeg');
  });
});

describe('runFfmpeg', () => {
  it.skipIf(!hasFfmpeg)('says what failed and why', async () => {
    await expect(runFfmpeg('ffmpeg', ['-i', 'missing.wav', 'out.wav'], 'mixing the audio'))
      .rejects.toThrow(/ffmpeg failed mixing the audio \(code \d+\): .*missing\.wav/s);
  });

  it('says which binary could not start', async () => {
    await expect(runFfmpeg('/nonexistent/ffmpeg-binary', [], 'mixing the audio')).rejects.toThrow(/could not start ffmpeg \("\/nonexistent\/ffmpeg-binary"\)/);
  });
});
