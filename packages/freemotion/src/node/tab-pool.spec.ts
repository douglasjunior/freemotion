import { MemoryMonitor, type MemoryStatus } from './memory.js';
import { produceInOrder } from './ordered-frames.js';
import { TabPool, type TabPoolOptions } from './tab-pool.js';


const MB = 1024 ** 2;
const GB = 1024 * MB;
const PLENTY: MemoryStatus = { level: 'enough', spare: 8 * GB };
const LOW: MemoryStatus = { level: 'low', spare: -GB };
const CRITICAL: MemoryStatus = { level: 'critical', spare: -3 * GB };

describe('TabPool', () => {
  let memory: MemoryStatus;
  let opened: number;
  const open = vi.fn<() => Promise<string>>();
  const close = vi.fn<(tab: string) => Promise<void>>();
  const onLowMemory = vi.fn();

  const newPool = (options: Partial<TabPoolOptions<string>> = {}) => new TabPool<string>({
    first: 'first',
    size: 3,
    recycleAfter: 0,
    memory: { getStatus: async () => memory, refreshStatus: async () => memory },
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
    vi.resetAllMocks();
    memory = PLENTY;
    opened = 1;
    open.mockImplementation(async () => `tab ${++opened}`);
  });

  it('starts with one tab and opens the others one at a time', async () => {
    const pool = newPool();
    const [first, second, third] = pool.slots;
    expect(pool.openTabs).toEqual(['first']);

    await expect(pool.canWork(second!)).resolves.toBe(false);
    await pool.use(first!, draw);
    await expect(pool.canWork(second!)).resolves.toBe(true);
    await expect(pool.canWork(third!)).resolves.toBe(false);

    await expect(pool.use(second!, draw)).resolves.toBe('tab 2');
    await expect(pool.canWork(third!)).resolves.toBe(true);
  });

  it.each([
    { withOneTab: 1000, withTwo: 600, opens: true },
    { withOneTab: 1000, withTwo: 400, opens: false },
    { withOneTab: 9000, withTwo: 1100, opens: false },
    { withOneTab: 300, withTwo: 200, opens: false },
  ])('opens a third tab when there is room for one like the second: $opens with $withOneTab MB to spare before it and $withTwo after', async ({ withOneTab, withTwo, opens }) => {
    const pool = newPool();
    const [first, second, third] = pool.slots;
    await pool.use(first!, draw);
    memory = { level: 'enough', spare: withOneTab * MB };
    await pool.canWork(second!);
    memory = { level: 'enough', spare: withTwo * MB };
    await pool.use(second!, draw);

    await expect(pool.canWork(third!)).resolves.toBe(opens);
  });

  it('opens a tab once other programs return what they took while the last one was opening', async () => {
    const pool = newPool();
    const [first, second, third] = pool.slots;
    await pool.use(first!, draw);
    memory = { level: 'enough', spare: 1000 * MB };
    await pool.canWork(second!);
    memory = { level: 'enough', spare: 200 * MB };
    await pool.use(second!, draw);
    await expect(pool.canWork(third!)).resolves.toBe(false);

    memory = { level: 'enough', spare: 700 * MB };
    await expect(pool.canWork(third!)).resolves.toBe(true);
  });

  it('says once that memory keeps it from opening tabs', async () => {
    const pool = newPool();
    memory = { level: 'enough', spare: 0 };
    await pool.use(pool.slots[0]!, draw);
    for (const slot of [...pool.slots, ...pool.slots]) {
      await pool.canWork(slot);
    }
    expect(pool.openTabs).toEqual(['first']);
    expect(onLowMemory).toHaveBeenCalledTimes(1);
  });

  it('closes every tab but the first when memory runs low, and says so once', async () => {
    const pool = await newFullPool();
    memory = LOW;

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
      memory = LOW;
      await pool.canWork(second!);
      memory = PLENTY;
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
    memory = CRITICAL;

    await expect(pool.canWork(first!)).resolves.toBe(true);
    await pool.canWork(second!);
    await pool.canWork(third!);
    await expect(pool.canWork(first!)).rejects.toThrow(/almost out of memory/);
  });

  it('counts a tab that is still opening as one that can be closed', async () => {
    const pool = newPool();
    const [first, second] = pool.slots;
    await pool.use(first!, draw);
    await pool.canWork(second!);

    memory = CRITICAL;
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

  describe('in a render on a machine of 24 GB, which keeps 3.6 GB free', () => {
    /**
     * Renders with up to four tabs that take `tabCost` once they draw, while other programs take and return `others`.
     * Returns the tabs open in the end and the least memory that was left. Sizes are in GB.
     */
    const renderWith = async ({ available, tabCost, others = 0, recycleAfter = 0 }: { available: number; tabCost: number; others?: number; recycleAfter?: number }) => {
      const drawingTabs = new Set<string>();
      let time = 0;
      let leastLeft = available;
      const memoryLeft = () => {
        const takenByOthers = others * (Math.floor(time / 3000) % 2);
        return available - drawingTabs.size * tabCost - takenByOthers;
      };
      const monitor = new MemoryMonitor(async () => ({ machine: { total: 24 * GB, available: memoryLeft() * GB } }), () => time);
      close.mockImplementation(async tab => void drawingTabs.delete(tab));
      const pool = newPool({ size: 4, memory: monitor, recycleAfter });

      await produceInOrder({
        frames: Array.from({ length: 1000 }, (_, frame) => frame),
        workers: pool.slots,
        ahead: 8,
        canWork: slot => pool.canWork(slot),
        produce: slot => pool.use(slot, async (tab) => {
          drawingTabs.add(tab);
          time += 50;
          leastLeft = Math.min(leastLeft, memoryLeft());
        }),
        consume: () => undefined,
      });
      return { tabs: pool.openTabs.length, leastLeft };
    };

    it.each([
      { available: 5.3, tabCost: 0.2, tabs: 4 },
      { available: 5.3, tabCost: 0.6, tabs: 2 },
      { available: 4.4, tabCost: 0.2, tabs: 1 },
      { available: 12, tabCost: 3, tabs: 2 },
      { available: 6.5, tabCost: 0.7, others: 0.3, tabs: 3 },
    ])('settles on $tabs tabs of $tabCost GB with $available GB available', async ({ tabs, ...machine }) => {
      const result = await renderWith(machine);
      expect(result.tabs).toBe(tabs);
      expect(result.leastLeft).toBeGreaterThan(3.6);
      expect(close).not.toHaveBeenCalled();
      expect(onLowMemory).toHaveBeenCalledTimes(tabs === 4 ? 0 : 1);
    });

    it('opens every tab once other programs return the memory they took', async () => {
      await expect(renderWith({ available: 5.15, tabCost: 0.2, others: 0.6 })).resolves.toMatchObject({ tabs: 4 });
      expect(close).not.toHaveBeenCalled();
    });

    it('keeps the room of a tab that is being replaced', async () => {
      open.mockImplementation(async () => {
        await new Promise(setImmediate);
        return `tab ${++opened}`;
      });
      const { tabs, leastLeft } = await renderWith({ available: 7.5, tabCost: 1, recycleAfter: 100 });
      expect(tabs).toBe(3);
      expect(leastLeft).toBeGreaterThan(3.6);
      expect(open.mock.calls.length).toBe(close.mock.calls.length + 2);
    });

    it('does not open again a tab that turned out not to fit', async () => {
      await expect(renderWith({ available: 8, tabCost: 2.5 })).resolves.toMatchObject({ tabs: 1 });
      expect(close).toHaveBeenCalledTimes(1);
    });
  });
});
