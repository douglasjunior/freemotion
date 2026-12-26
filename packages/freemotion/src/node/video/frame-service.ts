import { spawn } from 'node:child_process';

import { assertFfmpeg } from '../ffmpeg.js';
import type { MemoryMonitor } from '../memory.js';

import { FrameDecoder } from './frame-decoder.js';
import { sourceFrameIndex } from './frame-math.js';
import { ByteLruCache } from './lru-cache.js';
import { probeMedia } from './probe.js';


export type FrameResult = {
  readonly buffer: Buffer;
  readonly contentType: 'image/jpeg' | 'image/png';
  readonly format: 'jpeg' | 'png';
  readonly frameIndex: number;
};

export type GetFrameOptions = {
  readonly src: string;
  readonly time: number;
  readonly transparent?: boolean;
};

export type FrameServiceOptions = {
  readonly ffmpeg?: string;
  readonly cacheBytes?: number;
  readonly memory: Pick<MemoryMonitor, 'getStatus'>;
  readonly spawn?: typeof spawn;
};

/** The frames of a video in one image format, which is what a decoder produces. */
type FrameSource = {
  readonly key: string;
  readonly src: string;
  readonly fps: number;
  readonly format: 'jpeg' | 'png';
  readonly isVp9Alpha: boolean;
};

const DEFAULT_CACHE_BYTES = 512 * 1024 * 1024; // 512 MB
/**
 * Every decoder is an ffmpeg process that holds several frames of its video, which adds up to hundreds of
 * megabytes in 4K. A composition can show more videos than this at once: they take turns, a few frames each.
 */
const MAX_DECODERS = 4;
/** How far a decoder reads forward to reach a frame. Beyond that, seeking with a new one is faster. */
const MAX_JUMP_SECONDS = 2;

const toResult = ({ format }: FrameSource, frameIndex: number, buffer: Buffer): FrameResult => ({
  buffer,
  contentType: `image/${format}`,
  format,
  frameIndex,
});

export class FrameService {
  private readonly ffmpeg: string;
  private readonly cache: ByteLruCache<FrameResult>;
  private readonly spawnFn: typeof spawn;
  private readonly memory: Pick<MemoryMonitor, 'getStatus'>;
  private decoders: { readonly sourceKey: string; readonly decoder: FrameDecoder }[] = [];
  /** Requests waiting for a decoder to become idle. */
  private waiting: (() => void)[] = [];
  private readonly inflight = new Map<string, Promise<FrameResult>>();
  /** Checked with the first video, since a render without any may not need ffmpeg. */
  private ffmpegCheck: Promise<void> | undefined;
  private isClosed = false;

  constructor(options: FrameServiceOptions) {
    this.ffmpeg = options.ffmpeg ?? 'ffmpeg';
    this.cache = new ByteLruCache<FrameResult>(options.cacheBytes ?? DEFAULT_CACHE_BYTES);
    this.memory = options.memory;
    this.spawnFn = options.spawn ?? spawn;
  }

  get cacheBytes(): number {
    return this.cache.bytes;
  }

  get cacheSize(): number {
    return this.cache.size;
  }

  async getFrame({ src, time, transparent = false }: GetFrameOptions): Promise<FrameResult> {
    if (this.isClosed) {
      throw new Error('freemotion: FrameService is closed.');
    }

    this.ffmpegCheck ??= assertFfmpeg(this.ffmpeg);
    await this.ffmpegCheck;
    const info = await probeMedia(src, this.ffmpeg);

    if (this.isClosed) {
      throw new Error('freemotion: FrameService is closed.');
    }

    const frameIndex = sourceFrameIndex(time, info.fps);
    const format = transparent && info.hasAlpha ? 'png' : 'jpeg';
    const source: FrameSource = {
      key: `${src}:${format}`,
      src,
      fps: info.fps,
      format,
      isVp9Alpha: info.codec.includes('vp9') && info.hasAlpha,
    };

    const cacheKey = `${source.key}:${frameIndex}`;
    const pending = this.inflight.get(cacheKey);
    if (pending) {
      return pending;
    }

    const loading = this.loadFrame(source, frameIndex);
    this.inflight.set(cacheKey, loading);

    try {
      return await loading;
    } finally {
      this.inflight.delete(cacheKey);
    }
  }

  private async loadFrame(source: FrameSource, frameIndex: number): Promise<FrameResult> {
    for (;;) {
      const maxDecoders = await this.maxDecoders();
      if (this.isClosed) {
        throw new Error('freemotion: FrameService is closed.');
      }

      const cached = this.cache.get(`${source.key}:${frameIndex}`);
      if (cached) {
        return cached;
      }

      const decoder = this.findDecoder(source, frameIndex) ?? this.startDecoder(source, frameIndex, maxDecoders);
      if (decoder) {
        const decoding = decoder.requestFrame(frameIndex);
        this.closeIdleDecoders(maxDecoders);
        return toResult(source, frameIndex, await decoding);
      }

      await new Promise<void>(resolve => this.waiting.push(resolve));
    }
  }

  private async maxDecoders(): Promise<number> {
    const { level } = await this.memory.getStatus();
    return level === 'low' || level === 'critical' ? 1 : MAX_DECODERS;
  }

  /** The running decoder that reaches the frame soonest. */
  private findDecoder({ key, fps }: FrameSource, frameIndex: number): FrameDecoder | undefined {
    const maxJump = Math.round(MAX_JUMP_SECONDS * fps);
    return this.runningDecoders()
      .filter(({ sourceKey, decoder }) => sourceKey === key && decoder.position <= frameIndex && frameIndex - decoder.position <= maxJump)
      .sort((a, b) => b.decoder.position - a.decoder.position)[0]?.decoder;
  }

  /** Starts a decoder at the frame, or returns null when the ones running are all busy and there is no room for another. */
  private startDecoder(source: FrameSource, frameIndex: number, maxDecoders: number): FrameDecoder | null {
    this.closeIdleDecoders(maxDecoders - 1);
    if (this.runningDecoders().length >= maxDecoders) {
      return null;
    }

    const decoder = new FrameDecoder({
      ffmpeg: this.ffmpeg,
      src: source.src,
      fps: source.fps,
      // Seek half a frame before the target so that the first decoded frame is the target.
      startTime: Math.max(0, (frameIndex - 0.5) / source.fps),
      targetFrameIndex: frameIndex,
      transparent: source.format === 'png',
      isVp9Alpha: source.isVp9Alpha,
      spawn: this.spawnFn,
      onFrame: (index, buffer) => this.cache.set(`${source.key}:${index}`, toResult(source, index, buffer), buffer.byteLength),
      onIdle: () => this.wakeWaiting(),
    });
    this.decoders.push({ sourceKey: source.key, decoder });
    return decoder;
  }

  private runningDecoders() {
    this.decoders = this.decoders.filter(({ decoder }) => !decoder.closed && !decoder.exited);
    return this.decoders;
  }

  /** Closes the idle decoders used least recently until `max` are left, or only busy ones. */
  private closeIdleDecoders(max: number): void {
    const running = this.runningDecoders();
    running
      .map(({ decoder }) => decoder)
      .filter(decoder => decoder.idle)
      .sort((a, b) => a.lastUsedAt - b.lastUsedAt)
      .slice(0, Math.max(0, running.length - max))
      .forEach(decoder => void decoder.close());
  }

  private wakeWaiting(): void {
    this.waiting.splice(0).forEach(wake => wake());
  }

  async close(): Promise<void> {
    this.isClosed = true;
    this.wakeWaiting();

    // Wait for in-flight requests to complete or abort
    if (this.inflight.size > 0) {
      await Promise.allSettled(Array.from(this.inflight.values()));
    }

    await Promise.all(this.decoders.map(({ decoder }) => decoder.close()));
    this.decoders = [];
    this.cache.clear();
    this.inflight.clear();
  }
}
