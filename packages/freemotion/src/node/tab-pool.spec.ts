import type { MemoryLevel } from './memory.js';
import { TabPool } from './tab-pool.js';


describe('TabPool', () => {
  let level: MemoryLevel;
  const open = vi.fn<() => Promise<string>>();
  const close = vi.fn(async () => undefined);
  const onLowMemory = vi.fn();

  const newPool = (options: { size?: number; recycleAfter?: number } = {}) => new TabPool<string>({
    first: 'first',
    size: 3,
    recycleAfter: 0,
    memory: { getLevel: async () => level },
    open,
    close,
    onLowMemory,
    ...options,
  });
  const draw = async (tab: string) => tab;

  /** A pool with every tab open. */
  const newFullPool = async () => {
    const pool = newPool();
    for (const slot of pool.slots) {
      await pool.canWork(slot);
      await pool.use(slot, draw);
    }
    return pool;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    level = 'plenty';
    let opened = 1;
    open.mockImplementation(async () => `tab ${++opened}`);
  });

  it('starts with one tab and opens the others one at a time', async () => {
    const pool = newPool();
    const [, second, third] = pool.slots;
    expect(pool.openTabs).toEqual(['first']);

    await expect(pool.canWork(second!)).resolves.toBe(true);
    await expect(pool.canWork(third!)).resolves.toBe(false);

    await expect(pool.use(second!, draw)).resolves.toBe('tab 2');
    await expect(pool.canWork(third!)).resolves.toBe(true);
  });

  it('opens no more tabs without memory to spare', async () => {
    const pool = newPool();
    level = 'enough';
    await expect(pool.canWork(pool.slots[1]!)).resolves.toBe(false);
    await expect(pool.canWork(pool.slots[0]!)).resolves.toBe(true);
  });

  it('closes every tab but the first when memory runs low, and says so once', async () => {
    const pool = await newFullPool();
    level = 'low';

    const working = await Promise.all(pool.slots.map(slot => pool.canWork(slot)));
    expect(working).toEqual([true, false, false]);
    expect(pool.openTabs).toEqual(['first']);
    expect(close.mock.calls).toEqual([['tab 2'], ['tab 3']]);
    expect(onLowMemory).toHaveBeenCalledTimes(1);
  });

  it('waits longer to open them again each time memory runs low', async () => {
    const pool = await newFullPool();
    const [first, second] = pool.slots;
    const framesUntilReopened = async () => {
      level = 'low';
      await pool.canWork(second!);
      level = 'plenty';
      let frames = 0;
      while (!(await pool.canWork(second!))) {
        await pool.use(first!, draw);
        frames++;
      }
      await pool.use(second!, draw);
      return frames;
    };

    await expect(framesUntilReopened()).resolves.toBe(100);
    await expect(framesUntilReopened()).resolves.toBe(200);
  });

  it('stops the render when memory is critical and only the first tab is left', async () => {
    const pool = await newFullPool();
    const [first, second, third] = pool.slots;
    level = 'critical';

    await expect(pool.canWork(first!)).resolves.toBe(true);
    await pool.canWork(second!);
    await pool.canWork(third!);
    await expect(pool.canWork(first!)).rejects.toThrow(/almost out of memory/);
  });

  it('counts a tab that is still opening as one that can be closed', async () => {
    const pool = newPool();
    const [first, second] = pool.slots;
    await pool.canWork(second!);

    level = 'critical';
    await expect(pool.canWork(first!)).resolves.toBe(true);
  });

  it('replaces a tab after the frames it can draw', async () => {
    const pool = newPool({ size: 1, recycleAfter: 2 });
    const slot = pool.slots[0]!;
    const tabs = [await pool.use(slot, draw), await pool.use(slot, draw), await pool.use(slot, draw)];

    expect(tabs).toEqual(['first', 'first', 'tab 2']);
    expect(close.mock.calls).toEqual([['first']]);
  });

  it('closes the tabs left at the end', async () => {
    const pool = await newFullPool();
    await pool.closeAll();
    expect(close.mock.calls).toEqual([['first'], ['tab 2'], ['tab 3']]);
    expect(pool.openTabs).toEqual([]);
  });
});
