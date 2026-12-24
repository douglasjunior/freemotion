import { produceInOrder } from './ordered-frames.js';


/** Frames that finish only when the test says so. */
function manualFrames() {
  const started = new Map<number, () => void>();
  return {
    produce: (_worker: unknown, frame: number) => new Promise<number>((resolve) => {
      started.set(frame, () => resolve(frame));
    }),
    started: () => [...started.keys()],
    finish: (frame: number) => started.get(frame)!(),
  };
}

describe('produceInOrder', () => {
  it('consumes in order even when workers finish out of order', async () => {
    const { produce, finish } = manualFrames();
    const consumed: number[] = [];
    const done = produceInOrder({
      frames: [100, 101, 102],
      workers: ['a', 'b', 'c'],
      ahead: 3,
      produce,
      consume: (item) => {
        consumed.push(item);
      },
    });

    finish(102);
    finish(101);
    finish(100);
    await done;
    expect(consumed).toEqual([100, 101, 102]);
  });

  it('starts a frame only when it is close enough to the next one to consume', async () => {
    const { produce, started, finish } = manualFrames();
    const done = produceInOrder({
      frames: [0, 1, 2, 3],
      workers: ['a', 'b', 'c', 'd'],
      ahead: 2,
      produce,
      consume: () => undefined,
    });

    expect(started()).toEqual([0, 1, 2]);
    finish(0);
    await vi.waitFor(() => expect(started()).toEqual([0, 1, 2, 3]));

    [1, 2, 3].forEach(finish);
    await done;
  });

  it('gives a frame to every worker', async () => {
    const used: string[] = [];
    await produceInOrder({
      frames: [0, 1, 2],
      workers: ['a', 'b', 'c'],
      ahead: 3,
      produce: async (worker, frame) => {
        used.push(worker);
        return frame;
      },
      consume: () => undefined,
    });
    expect(used).toEqual(['a', 'b', 'c']);
  });

  it('rejects when a frame fails', async () => {
    await expect(produceInOrder({
      frames: [0, 1, 2, 3],
      workers: [0, 1],
      ahead: 4,
      produce: async (_, frame) => {
        if (frame === 2) {
          throw new Error('frame 2 broke');
        }
        return frame;
      },
      consume: () => undefined,
    })).rejects.toThrow('frame 2 broke');
  });
});
