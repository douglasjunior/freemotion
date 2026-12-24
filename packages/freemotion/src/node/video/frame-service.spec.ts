import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter, PassThrough } from 'node:stream';

import { hasFfmpeg } from '../../../test/ffmpeg.js';
import * as ffmpegModule from '../ffmpeg.js';
import type { MemoryLevel } from '../memory.js';

import { FrameService } from './frame-service.js';
import * as probeModule from './probe.js';


function toRgb24(buffer: Buffer): Buffer {
  const res = spawnSync('ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'image2pipe',
    '-i',
    '-',
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgb24',
    '-',
  ], { input: buffer });
  return res.stdout;
}

let memoryLevel: MemoryLevel = 'plenty';
const memory = { getLevel: () => Promise.resolve(memoryLevel) };

const JPEG_FRAME = Buffer.from([0xFF, 0xD8, 0x00, 0xFF, 0xD9]);

function jpegFrames(count: number): Buffer {
  return Buffer.concat(Array.from({ length: count }, () => JPEG_FRAME));
}

/** Stands in for an ffmpeg process that decodes 10 frames, and 100 more once the reader catches up. */
function fakeFfmpeg(): ChildProcess {
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    exitCode: null,
    kill: (): boolean => child.emit('close', null),
  });
  child.stdout.write(jpegFrames(10));
  child.stdout.write(jpegFrames(100));
  return child as unknown as ChildProcess;
}

describe('FrameService', () => {
  const spawnFfmpeg = vi.fn(fakeFfmpeg);
  const newService = () => new FrameService({ memory, spawn: spawnFfmpeg as unknown as typeof spawn });

  beforeEach(() => {
    vi.spyOn(ffmpegModule, 'assertFfmpeg').mockResolvedValue();
    vi.spyOn(probeModule, 'probeMedia').mockResolvedValue({
      width: 64,
      height: 64,
      fps: 30,
      duration: 10,
      start: 0,
      codec: 'h264',
      pixFmt: 'yuv420p',
      hasAlpha: false,
      hasAudio: false,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    spawnFfmpeg.mockClear();
  });

  it('decodes a frame once when it is requested twice at the same time', async () => {
    const service = newService();
    const [first, second] = await Promise.all([
      service.getFrame({ src: 'sample.mp4', time: 0 }),
      service.getFrame({ src: 'sample.mp4', time: 0 }),
    ]);

    expect(first.buffer).toEqual(JPEG_FRAME);
    expect(second.buffer).toEqual(JPEG_FRAME);
    expect(spawnFfmpeg).toHaveBeenCalledTimes(1);
    await service.close();
  });

  it('reads forward to a frame up to two seconds ahead of the decoder', async () => {
    const service = newService();
    await service.getFrame({ src: 'sample.mp4', time: 0 }); // the decoder stops at frame 10
    await service.getFrame({ src: 'sample.mp4', time: 70 / 30 });

    expect(spawnFfmpeg).toHaveBeenCalledTimes(1);
    await service.close();
  });

  it('starts another decoder for a frame further ahead', async () => {
    const service = newService();
    await service.getFrame({ src: 'sample.mp4', time: 0 }); // the decoder stops at frame 10
    await service.getFrame({ src: 'sample.mp4', time: 71 / 30 });

    expect(spawnFfmpeg).toHaveBeenCalledTimes(2);
    await service.close();
  });

  it('starts another decoder for a frame before the first one', async () => {
    const service = newService();
    await service.getFrame({ src: 'sample.mp4', time: 20 / 30 });
    await service.getFrame({ src: 'sample.mp4', time: 0 });

    expect(spawnFfmpeg).toHaveBeenCalledTimes(2);
    await service.close();
  });

  it('rejects requests once closed', async () => {
    const service = newService();
    await service.close();

    await expect(service.getFrame({ src: 'sample.mp4', time: 0 })).rejects.toThrow(/closed/);
    expect(spawnFfmpeg).not.toHaveBeenCalled();
  });
});

describe('the decoders FrameService keeps', () => {
  /** An ffmpeg process that decodes only when the test says so. */
  type ManualFfmpeg = ChildProcess & { readonly decode: (frames?: number) => void; readonly killed: boolean };

  const processes: ManualFfmpeg[] = [];
  const spawnManual = () => {
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      exitCode: null,
      killed: false,
      decode: (frames = 10) => void child.stdout.write(jpegFrames(frames)),
      kill: () => {
        child.killed = true;
        return child.emit('close', null);
      },
    });
    processes.push(child as unknown as ManualFfmpeg);
    return child;
  };
  const running = () => processes.filter(({ killed }) => !killed).length;
  const newService = () => new FrameService({ memory, spawn: spawnManual as unknown as typeof spawn });

  /** Shows one video after another, as a composition with cuts does. */
  const playInTurn = async (service: FrameService, videos: readonly string[]) => {
    for (const src of videos) {
      const frame = service.getFrame({ src, time: 0 });
      const started = processes.length + 1;
      await vi.waitFor(() => expect(processes).toHaveLength(started));
      processes.at(-1)!.decode();
      await frame;
    }
  };

  beforeEach(() => {
    processes.length = 0;
    memoryLevel = 'plenty';
    vi.spyOn(ffmpegModule, 'assertFfmpeg').mockResolvedValue();
    vi.spyOn(probeModule, 'probeMedia').mockResolvedValue({
      width: 64, height: 64, fps: 30, duration: 10, start: 0, codec: 'h264', pixFmt: 'yuv420p', hasAlpha: false, hasAudio: false,
    });
  });

  afterEach(() => {
    memoryLevel = 'plenty';
    vi.restoreAllMocks();
  });

  it('closes the ones used least recently as more videos are shown', async () => {
    const service = newService();
    await playInTurn(service, ['a.mp4', 'b.mp4', 'c.mp4', 'd.mp4', 'e.mp4', 'f.mp4']);

    expect(processes.map(({ killed }) => killed)).toEqual([true, true, false, false, false, false]);
    await service.close();
  });

  it('makes a video wait while all of them are busy', async () => {
    const service = newService();
    const videos = ['a.mp4', 'b.mp4', 'c.mp4', 'd.mp4', 'e.mp4'];
    const frames = videos.map(src => service.getFrame({ src, time: 0 }));
    await vi.waitFor(() => expect(processes).toHaveLength(4));

    processes[0]!.decode();
    await vi.waitFor(() => expect(processes).toHaveLength(5));
    expect(running()).toBe(4);

    processes.slice(1).forEach(({ decode }) => decode());
    await expect(Promise.all(frames)).resolves.toHaveLength(5);
    await service.close();
  });

  it('keeps a single one while memory is low', async () => {
    const service = newService();
    await playInTurn(service, ['a.mp4', 'b.mp4', 'c.mp4']);
    expect(running()).toBe(3);

    memoryLevel = 'low';
    await playInTurn(service, ['d.mp4']);
    expect(running()).toBe(1);
    await service.close();
  });

  it('lets a decoder read a few frames ahead before another video takes its place', async () => {
    memoryLevel = 'low';
    const service = newService();
    const first = service.getFrame({ src: 'a.mp4', time: 0 });
    await vi.waitFor(() => expect(processes).toHaveLength(1));
    processes[0]!.decode(1);
    await first;

    const second = service.getFrame({ src: 'b.mp4', time: 0 });
    // Requests are attended in order, so once this one is answered the other had its chance to start.
    await service.getFrame({ src: 'a.mp4', time: 0 });
    expect(processes).toHaveLength(1);

    processes[0]!.decode(8);
    await vi.waitFor(() => expect(processes).toHaveLength(2));
    expect(processes[0]!.killed).toBe(true);
    processes[1]!.decode();
    await second;
    await service.close();
  });

  it('rejects the requests that are waiting when it closes', async () => {
    const service = newService();
    const frames = ['a.mp4', 'b.mp4', 'c.mp4', 'd.mp4', 'e.mp4'].map(src => service.getFrame({ src, time: 0 }));
    await vi.waitFor(() => expect(processes).toHaveLength(4));

    const waiting = expect(frames[4]).rejects.toThrow(/closed/);
    const closing = service.close();
    processes.forEach(({ decode }) => decode());
    await waiting;
    await closing;
  });
});

describe.runIf(hasFfmpeg)('FrameService with real ffmpeg', () => {
  let tmpDir: string;
  let testVideoPath: string;
  let testVideo60FpsPath: string;

  beforeAll(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'freemotion-test-frames-'));
    testVideoPath = join(tmpDir, 'test.mp4');
    testVideo60FpsPath = join(tmpDir, 'test60.mp4');

    // Generate 4-second 30 fps video (120 frames total)
    spawnSync('ffmpeg', [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=64x64:rate=30',
      '-t',
      '4',
      testVideoPath,
    ]);

    // Generate 2-second 60 fps video (120 frames total)
    spawnSync('ffmpeg', [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=64x64:rate=60',
      '-t',
      '2',
      testVideo60FpsPath,
    ]);
  });

  afterAll(() => {
    try {
      rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error
    }
  });

  it('maps arbitrary composition time to correct frame on a 60 fps source', async () => {
    const service = new FrameService({ memory });

    // Composition at 30 fps, frame 1 -> time = 1 / 30 s -> should be source frame 2
    const f1 = await service.getFrame({ src: testVideo60FpsPath, time: 1 / 30 });
    expect(f1.frameIndex).toBe(2);

    // Composition at 30 fps, frame 2 -> time = 2 / 30 s -> should be source frame 4
    const f2 = await service.getFrame({ src: testVideo60FpsPath, time: 2 / 30 });
    expect(f2.frameIndex).toBe(4);

    // Composition at 30 fps, frame 15 -> time = 0.5 s -> should be source frame 30
    const f15 = await service.getFrame({ src: testVideo60FpsPath, time: 0.5 });
    expect(f15.frameIndex).toBe(30);

    await service.close();
  });

  it('uses 1 spawn for sequential requests and reads forward on small jumps', async () => {
    let spawnCount = 0;
    const trackingSpawn = ((...args: [string, readonly string[], object]) => {
      spawnCount++;
      return spawn(args[0], args[1], args[2]);
    }) as unknown as typeof spawn;

    const service = new FrameService({ memory, spawn: trackingSpawn });

    // Frame 0 (time = 0)
    const f0 = await service.getFrame({ src: testVideoPath, time: 0 });
    expect(f0.frameIndex).toBe(0);
    expect(spawnCount).toBe(1);

    // Frame 1 (time = 1/30) - sequential
    const f1 = await service.getFrame({ src: testVideoPath, time: 1 / 30 });
    expect(f1.frameIndex).toBe(1);
    expect(spawnCount).toBe(1);

    // Frame 15 (jump of 14 frames = ~0.46s <= 2s) - reads forward without new spawn
    const f15 = await service.getFrame({ src: testVideoPath, time: 15 / 30 });
    expect(f15.frameIndex).toBe(15);
    expect(spawnCount).toBe(1);

    // Frame 5 was read on the way to 15, should be in cache
    const f5 = await service.getFrame({ src: testVideoPath, time: 5 / 30 });
    expect(f5.frameIndex).toBe(5);
    expect(spawnCount).toBe(1);

    await service.close();
  });

  it('matches single-frame ffmpeg extraction pixel-for-pixel on multiple frames', async () => {
    const service = new FrameService({ memory });

    for (const frame of [2, 5, 7, 10, 110]) {
      const time = frame / 30;
      const frameResult = await service.getFrame({ src: testVideoPath, time });

      const seekTime = Math.max(0, (frame - 0.5) / 30);
      const single = spawnSync('ffmpeg', [
        '-hide_banner',
        '-loglevel',
        'error',
        '-ss',
        seekTime.toFixed(6),
        '-i',
        testVideoPath,
        '-vf',
        'scale=out_color_matrix=bt601:out_range=pc,format=yuvj420p',
        '-frames:v',
        '1',
        '-c:v',
        'mjpeg',
        '-q:v',
        '2',
        '-f',
        'image2pipe',
        '-',
      ]);

      expect(single.status).toBe(0);

      const rgbService = toRgb24(frameResult.buffer);
      const rgbSingle = toRgb24(single.stdout);

      expect(rgbService.length).toBe(rgbSingle.length);

      let delta = 0;
      for (let i = 0; i < rgbService.length; i++) {
        delta += Math.abs((rgbService[i] ?? 0) - (rgbSingle[i] ?? 0));
      }
      const avgDelta = delta / rgbService.length;
      expect(avgDelta).toBeLessThan(1.0); // exact pixel match within JPEG compression tolerance
    }

    await service.close();
  });
});
