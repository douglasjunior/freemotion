import { dirname, join } from 'node:path';

import { DECODING_THREADS, runFfmpeg } from './ffmpeg.js';


export type EncodeGifOptions = {
  readonly ffmpeg: string;
  /** Video with the captured frames. The palette is written next to it. */
  readonly frames: string;
  /** Play again from the start, or stop on the last frame. */
  readonly loop: boolean;
  readonly output: string;
};

/**
 * Encodes the frames as a GIF with a palette made for them. It reads the file twice, first for the
 * palette: in a single pass ffmpeg would keep every frame in memory until the palette is ready.
 */
export async function encodeGif({ ffmpeg, frames, loop, output }: EncodeGifOptions): Promise<void> {
  const palette = join(dirname(frames), 'palette.png');
  await runFfmpeg(ffmpeg, ['-threads', DECODING_THREADS, '-i', frames, '-vf', 'palettegen=stats_mode=full', palette], 'building the GIF palette');
  await runFfmpeg(ffmpeg, [
    '-threads', DECODING_THREADS, '-i', frames,
    '-i', palette,
    '-filter_complex', 'paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle',
    '-loop', loop ? '0' : '-1',
    output,
  ], 'encoding the GIF');
}
