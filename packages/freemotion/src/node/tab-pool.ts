import type { MemoryMonitor } from './memory.js';


export type TabPoolOptions<Tab> = {
  /** A tab that is already open. There is always one in its place. */
  readonly first: Tab;
  /** The most tabs to have open at once. */
  readonly size: number;
  readonly memory: Pick<MemoryMonitor, 'getLevel'>;
  /** Replaces a tab after it draws this many frames; `0` never does. */
  readonly recycleAfter: number;
  readonly open: () => Promise<Tab>;
  /** Takes what the render needs from a tab and closes it. */
  readonly close: (tab: Tab) => Promise<void>;
  /** Called the first time tabs are closed to free memory. */
  readonly onLowMemory: () => void;
};

/** Frames to draw before opening tabs again after memory ran low. Each time it happens, the wait doubles. */
const FRAMES_BEFORE_REOPENING = 100;

/** A place for a tab, which is open or not depending on the memory the machine has left. */
export type TabSlot<Tab> = {
  tab: Tab | null;
  frames: number;
};

/**
 * The browser tabs of a render. It starts with one, opens the others while there is memory to spare
 * and closes them when it runs low, down to the first one: the render gets slower but goes on.
 */
export class TabPool<Tab> {
  readonly slots: readonly TabSlot<Tab>[];
  /** The slot whose tab has not drawn a frame yet. */
  private opening: TabSlot<Tab> | null = null;
  private drawnFrames = 0;
  private reopenAt = 0;
  private reopenAfter = FRAMES_BEFORE_REOPENING;

  constructor(private readonly options: TabPoolOptions<Tab>) {
    this.slots = Array.from({ length: options.size }, (_, i) => ({ tab: i === 0 ? options.first : null, frames: 0 }));
  }

  get openTabs(): Tab[] {
    return this.slots.flatMap(slot => (slot.tab ? [slot.tab] : []));
  }

  /** Whether the slot can take a frame now, given the memory left. Closes its tab when it can't. */
  async canWork(slot: TabSlot<Tab>): Promise<boolean> {
    const level = await this.options.memory.getLevel();

    if (slot === this.slots[0]) {
      if (level === 'critical' && this.openTabs.length === 1 && !this.opening) {
        throw new Error('The render was stopped because the machine is almost out of memory, even with a single browser tab. Close other programs, or render at a smaller size with --scale.');
      }
      return true;
    }

    if (level === 'low' || level === 'critical') {
      if (slot.tab) {
        this.holdReopening();
        await this.close(slot);
      }
      return false;
    }

    if (slot.tab) {
      return true;
    }

    // One tab at a time, because a tab only takes its share of memory once it draws.
    if (level !== 'plenty' || this.opening || this.drawnFrames < this.reopenAt) {
      return false;
    }
    this.opening = slot;
    return true;
  }

  /** Runs `draw` with the slot's tab, which is opened or replaced first when needed. */
  async use<Result>(slot: TabSlot<Tab>, draw: (tab: Tab) => Promise<Result>): Promise<Result> {
    const { recycleAfter, open } = this.options;
    if (recycleAfter > 0 && slot.frames >= recycleAfter) {
      await this.close(slot);
    }
    slot.tab ??= await open();
    const result = await draw(slot.tab);
    slot.frames++;
    this.drawnFrames++;
    if (this.opening === slot) {
      this.opening = null;
    }
    return result;
  }

  async closeAll(): Promise<void> {
    for (const slot of this.slots) {
      await this.close(slot);
    }
  }

  private async close(slot: TabSlot<Tab>): Promise<void> {
    if (slot.tab) {
      await this.options.close(slot.tab);
      slot.tab = null;
      slot.frames = 0;
    }
  }

  /** The memory that comes back may be just what the closed tabs were using, and opening them would take it again. */
  private holdReopening(): void {
    if (this.drawnFrames < this.reopenAt) {
      return;
    }
    if (this.reopenAt === 0) {
      this.options.onLowMemory();
    }
    this.reopenAt = this.drawnFrames + this.reopenAfter;
    this.reopenAfter *= 2;
  }
}
