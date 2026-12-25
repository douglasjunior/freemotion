import type { Browser, BrowserContextOptions, Page } from 'playwright-core';


export type PooledPage = {
  readonly page: Page;
  readonly close: () => Promise<void>;
};

/**
 * The browsers of a render. The pages of one browser wait for each other to be captured, so each page
 * that is open at the same time as another one gets a browser of its own, which closes with it.
 */
export class BrowserPool {
  /** The browsers besides the main one, also those that are still starting. */
  private readonly extras = new Set<Promise<Browser>>();
  private isMainFree = true;
  private isClosed = false;

  constructor(private readonly main: Browser, private readonly launch: () => Promise<Browser>) {}

  async openPage(options?: BrowserContextOptions): Promise<PooledPage> {
    // When a render fails, its other tabs may still be about to open.
    if (this.isClosed) {
      throw new Error('The render has ended.');
    }
    return this.isMainFree ? this.openInMain(options) : this.openInExtra(options);
  }

  /** Closes every browser. The ones that are still starting are closed as soon as they start. */
  async close(): Promise<void> {
    this.isClosed = true;
    const extras = await Promise.allSettled(this.extras);
    const started = extras.flatMap(extra => (extra.status === 'fulfilled' ? [extra.value] : []));
    await Promise.all([this.main, ...started].map(browser => browser.close()));
  }

  private async openInMain(options?: BrowserContextOptions): Promise<PooledPage> {
    this.isMainFree = false;
    const page = await this.main.newPage(options);
    return {
      page,
      close: async () => {
        await page.close();
        this.isMainFree = true;
      },
    };
  }

  private async openInExtra(options?: BrowserContextOptions): Promise<PooledPage> {
    const starting = this.launch();
    this.extras.add(starting);
    const browser = await starting;
    return {
      page: await browser.newPage(options),
      close: async () => {
        await browser.close();
        this.extras.delete(starting);
      },
    };
  }
}
