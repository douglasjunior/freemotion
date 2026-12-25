import type { Browser } from 'playwright-core';

import { BrowserPool } from './browser-pool.js';


describe('BrowserPool', () => {
  const newBrowser = () => {
    const page = { close: vi.fn(async () => undefined) };
    return { page, newPage: vi.fn(async () => page), close: vi.fn(async () => undefined) };
  };
  const asBrowser = (browser: ReturnType<typeof newBrowser>) => browser as unknown as Browser;

  let main: ReturnType<typeof newBrowser>;
  let extras: ReturnType<typeof newBrowser>[];
  const launch = vi.fn<() => Promise<Browser>>();
  let pool: BrowserPool;

  beforeEach(() => {
    main = newBrowser();
    extras = [];
    launch.mockReset().mockImplementation(async () => {
      const browser = newBrowser();
      extras.push(browser);
      return asBrowser(browser);
    });
    pool = new BrowserPool(asBrowser(main), launch);
  });

  it('opens one page after the other in the main browser', async () => {
    const first = await pool.openPage();
    await first.close();
    const second = await pool.openPage({ deviceScaleFactor: 2 });

    expect(second.page).toBe(main.page);
    expect(main.newPage).toHaveBeenLastCalledWith({ deviceScaleFactor: 2 });
    expect(main.close).not.toHaveBeenCalled();
    expect(launch).not.toHaveBeenCalled();
  });

  it('gives each page that is open at the same time its own browser, which closes with it', async () => {
    const [first, second, third] = await Promise.all([pool.openPage(), pool.openPage(), pool.openPage()]);
    expect([first.page, second.page, third.page]).toEqual([main.page, extras[0]!.page, extras[1]!.page]);

    await second.close();
    expect(extras.map(({ close }) => close.mock.calls.length)).toEqual([1, 0]);

    await pool.close();
    expect([main, ...extras].map(({ close }) => close.mock.calls.length)).toEqual([1, 1, 1]);
  });

  it('closes a browser that was still starting', async () => {
    const late = newBrowser();
    let start!: (browser: Browser) => void;
    let finishClose!: () => void;
    launch.mockReturnValue(new Promise(resolve => (start = resolve)));
    late.close.mockReturnValue(new Promise(resolve => (finishClose = () => resolve(undefined))));
    await pool.openPage();
    const opening = pool.openPage();

    const closing = pool.close();
    start(asBrowser(late));
    await opening;
    expect(late.close).toHaveBeenCalledOnce();
    expect(await Promise.race([closing, Promise.resolve('pending')])).toBe('pending');

    finishClose();
    await closing;
  });

  it('closes the others when a browser does not start', async () => {
    launch.mockRejectedValue(new Error('No memory'));
    await pool.openPage();
    await expect(pool.openPage()).rejects.toThrow('No memory');

    await pool.close();
    expect(main.close).toHaveBeenCalledOnce();
  });

  it('starts no browser after it closes', async () => {
    await pool.openPage();
    await pool.close();
    await expect(pool.openPage()).rejects.toThrow('The render has ended.');
    expect(launch).not.toHaveBeenCalled();
  });
});
