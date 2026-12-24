import { spawn, type ChildProcess } from 'node:child_process';

import { DECODING_THREADS, IMAGE_THREADS } from '../ffmpeg.js';

import { sourceFrameIndex } from './frame-math.js';


const JPEG_SOI = Buffer.from([0xFF, 0xD8]);
const JPEG_EOI = Buffer.from([0xFF, 0xD9]);
const PNG_HEADER = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);

export type FrameDecoderOptions = {
  readonly ffmpeg?: string;
  readonly src: string;
  readonly fps: number;
  readonly startTime?: number;
  readonly targetFrameIndex?: number;
  readonly transparent?: boolean;
  readonly isVp9Alpha?: boolean;
  readonly spawn?: typeof spawn;
  readonly onFrame?: (frameIndex: number, buffer: Buffer) => void;
  /** Called when it stops: after reading ahead of the last request, at the end of the video or on an error. */
  readonly onIdle?: () => void;
};

type FrameWaiter = {
  readonly resolve: (buffer: Buffer) => void;
  readonly reject: (error: Error) => void;
};

/**
 * Long-lived sequential frame decoder driven by ffmpeg stdout pipe.
 */
export class FrameDecoder {
  readonly startFrame: number;
  private currentFrameIndex: number;
  private maxRequestedFrame: number;
  private isPaused = false;
  private isClosed = false;
  private isExited = false;
  private exitError: Error | null = null;

  private child: ChildProcess | null = null;
  private chunks: Buffer[] = [];
  private accumulated = Buffer.alloc(0);
  private stderrOutput = '';
  private readonly pendingWaiters = new Map<number, FrameWaiter>();

  lastUsedAt: number;

  constructor(private readonly options: FrameDecoderOptions) {
    const startTime = options.startTime ?? 0;
    this.startFrame = options.targetFrameIndex ?? sourceFrameIndex(startTime, options.fps);
    this.currentFrameIndex = this.startFrame;
    this.maxRequestedFrame = this.startFrame;
    this.lastUsedAt = Date.now();

    this.startProcess();
  }

  /** The next frame it decodes. The ones before it are only in the cache of whoever listens to `onFrame`. */
  get position(): number {
    return this.currentFrameIndex;
  }

  get pid(): number | undefined {
    return this.child?.pid;
  }

  get closed(): boolean {
    return this.isClosed;
  }

  get exited(): boolean {
    return this.isExited;
  }

  /** It answered every request and read a few frames ahead, so closing it now wastes no work. */
  get idle(): boolean {
    return this.isPaused;
  }

  private startProcess(): void {
    const {
      ffmpeg = 'ffmpeg',
      src,
      startTime = 0,
      transparent = false,
      isVp9Alpha = false,
      spawn: spawnFn = spawn,
    } = this.options;

    const args: string[] = ['-hide_banner', '-loglevel', 'error'];

    if (isVp9Alpha) {
      args.push('-c:v', 'libvpx-vp9');
    }

    args.push('-threads', DECODING_THREADS);

    if (startTime > 0) {
      args.push('-ss', startTime.toFixed(6));
    }

    args.push('-i', src, '-an', '-fps_mode', 'passthrough', '-threads', IMAGE_THREADS);

    if (transparent) {
      args.push('-c:v', 'png', '-pix_fmt', 'rgba', '-f', 'image2pipe', '-');
    } else {
      args.push(
        '-vf',
        'scale=out_color_matrix=bt601:out_range=pc,format=yuvj420p',
        '-c:v',
        'mjpeg',
        '-q:v',
        '2',
        '-f',
        'image2pipe',
        '-',
      );
    }

    const child = spawnFn(ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    this.child = child;

    child.stdout?.on('data', (chunk: Buffer) => {
      this.chunks.push(chunk);
      this.parseFrames();
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      this.stderrOutput += chunk.toString('utf-8');
    });

    child.on('error', (err: NodeJS.ErrnoException) => {
      this.isExited = true;
      const formattedErr = err.code === 'ENOENT'
        ? new Error([
          `ffmpeg was not found ("${ffmpeg}"). freemotion needs it to decode videos. Either:`,
          '  add it to the project:  npm install ffmpeg-static  (with pnpm, also run: pnpm approve-builds)',
          '  or install it system-wide:',
          '    macOS:   brew install ffmpeg',
          '    Ubuntu:  sudo apt install ffmpeg',
          '    Windows: winget install ffmpeg',
          'or point to a binary with --ffmpeg <path> or the FREEMOTION_FFMPEG environment variable.',
        ].join('\n'))
        : err;
      this.exitError = formattedErr;
      this.rejectAll(formattedErr);
      this.options.onIdle?.();
    });

    child.on('close', (code: number | null) => {
      this.isExited = true;
      const errorMsg = this.stderrOutput.trim()
        || `freemotion: ffmpeg process exited with code ${code}.`;
      this.exitError = new Error(errorMsg);
      if (this.pendingWaiters.size > 0 && !this.isClosed) {
        this.rejectAll(this.exitError);
      }
      this.options.onIdle?.();
    });
  }

  private parseFrames(): void {
    if (this.chunks.length > 0) {
      this.accumulated = Buffer.concat([this.accumulated, ...this.chunks]);
      this.chunks = [];
    }

    const isPng = Boolean(this.options.transparent);

    while (this.accumulated.length > 0) {
      if (isPng) {
        const startIndex = this.accumulated.indexOf(PNG_HEADER);
        if (startIndex === -1) {
          break;
        }

        let offset = startIndex + 8; // skip 8-byte PNG header
        let frameEnd = -1;

        while (offset + 8 <= this.accumulated.length) {
          const chunkLen = this.accumulated.readUInt32BE(offset);
          const chunkType = this.accumulated.toString('ascii', offset + 4, offset + 8);
          const totalChunkLen = 12 + chunkLen;

          if (offset + totalChunkLen > this.accumulated.length) {
            // Incomplete chunk, wait for more data
            break;
          }

          if (chunkType === 'IEND') {
            frameEnd = offset + totalChunkLen;
            break;
          }

          offset += totalChunkLen;
        }

        if (frameEnd === -1) {
          // Frame not yet complete
          break;
        }

        const frameBuffer = this.accumulated.subarray(startIndex, frameEnd);
        this.accumulated = this.accumulated.subarray(frameEnd);
        this.emitFrame(frameBuffer);
      } else {
        const startIndex = this.accumulated.indexOf(JPEG_SOI);
        if (startIndex === -1) {
          break;
        }
        const endIndex = this.accumulated.indexOf(JPEG_EOI, startIndex + 2);
        if (endIndex === -1) {
          break;
        }

        const frameBuffer = this.accumulated.subarray(startIndex, endIndex + 2);
        this.accumulated = this.accumulated.subarray(endIndex + 2);
        this.emitFrame(frameBuffer);
      }
    }

    this.checkBackpressure();
  }

  private emitFrame(buffer: Buffer): void {
    const frameIndex = this.currentFrameIndex++;
    this.options.onFrame?.(frameIndex, buffer);

    const waiter = this.pendingWaiters.get(frameIndex);
    if (waiter) {
      this.pendingWaiters.delete(frameIndex);
      waiter.resolve(buffer);
    }
  }

  private checkBackpressure(): void {
    if (!this.child?.stdout) {
      return;
    }

    // Pause stdout if we are 8 or more frames ahead of the highest requested frame
    if (this.currentFrameIndex >= this.maxRequestedFrame + 8) {
      if (!this.isPaused) {
        this.isPaused = true;
        this.child.stdout.pause();
        this.options.onIdle?.();
      }
    } else if (this.isPaused) {
      this.isPaused = false;
      this.child.stdout.resume();
    }
  }

  requestFrame(frameIndex: number): Promise<Buffer> {
    this.lastUsedAt = Date.now();

    if (this.isClosed) {
      return Promise.reject(new Error('freemotion: decoder is closed.'));
    }

    if (this.isExited) {
      return Promise.reject(
        this.exitError ?? new Error(`freemotion: decoder process exited before frame ${frameIndex}.`),
      );
    }

    if (frameIndex < this.position) {
      return Promise.reject(
        new Error(`freemotion: frame ${frameIndex} is behind the decoder, which is at frame ${this.position}.`),
      );
    }

    this.maxRequestedFrame = Math.max(this.maxRequestedFrame, frameIndex);
    if (this.isPaused && this.currentFrameIndex < this.maxRequestedFrame + 8) {
      this.isPaused = false;
      this.child?.stdout?.resume();
    }

    return new Promise<Buffer>((resolve, reject) => {
      this.pendingWaiters.set(frameIndex, { resolve, reject });
    });
  }

  private rejectAll(error: Error): void {
    for (const waiter of this.pendingWaiters.values()) {
      waiter.reject(error);
    }
    this.pendingWaiters.clear();
  }

  async close(): Promise<void> {
    if (this.isClosed) {
      return;
    }
    this.isClosed = true;
    this.rejectAll(new Error('freemotion: decoder was closed.'));

    const child = this.child;
    this.child = null;
    this.accumulated = Buffer.alloc(0);
    this.chunks = [];

    if (child && child.exitCode === null) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 500);
        child.once('close', () => {
          clearTimeout(timer);
          resolve();
        });
        try {
          child.kill('SIGKILL');
        } catch {
          clearTimeout(timer);
          resolve();
        }
      });
    }
  }
}
